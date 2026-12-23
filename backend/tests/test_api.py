import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.websockets import WebSocketDisconnect

import main as main_module
from auth import create_access_token, hash_password
from main import app, get_db
from models import Base, PendingRegistration, User, Vendor, utc_now
from seed import bootstrap_admin


@pytest.fixture
def client(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with test_sessions() as db:
        customer = User(name="Test Customer", email="customer@example.test", password_hash=hash_password("TestPassword123!"), role="customer")
        vendor_user = User(name="Test Vendor", email="vendor@example.test", password_hash=hash_password("TestPassword123!"), role="vendor")
        admin = User(name="Test Admin", email="admin@example.test", password_hash=hash_password("TestPassword123!"), role="admin")
        db.add_all([customer, vendor_user, admin])
        db.flush()
        vendor = Vendor(
            owner_id=vendor_user.id,
            business_name="Test Venue",
            category="Banquet Halls",
            city="Bengaluru",
            phone="+919000000000",
            whatsapp="+919000000000",
            min_price=100000,
            max_price=200000,
            event_types=["Birthday party", "Wedding"],
            status="approved",
        )
        db.add(vendor)
        db.commit()
        customer_token = create_access_token(customer)
        vendor_token = create_access_token(vendor_user)
        admin_token = create_access_token(admin)
        vendor_id = vendor.id

    def override_get_db():
        with test_sessions() as db:
            yield db

    monkeypatch.setattr(main_module, "SessionLocal", test_sessions)
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        test_client.customer_headers = {"Authorization": f"Bearer {customer_token}"}
        test_client.vendor_headers = {"Authorization": f"Bearer {vendor_token}"}
        test_client.admin_headers = {"Authorization": f"Bearer {admin_token}"}
        test_client.customer_token = customer_token
        test_client.vendor_token = vendor_token
        test_client.vendor_id = vendor_id
        yield test_client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def test_role_access_and_shortlist_contact_privacy(client):
    marketplace = client.get("/api/vendors", headers=client.customer_headers)
    assert marketplace.status_code == 200
    assert [vendor["business_name"] for vendor in marketplace.json()] == ["Test Venue"]
    assert marketplace.json()[0]["phone"] == ""

    vendor_id = client.vendor_id
    assert client.get("/api/admin/stats", headers=client.vendor_headers).status_code == 403
    assert client.post(f"/api/shortlist/{vendor_id}", headers=client.customer_headers).status_code == 200
    revealed = client.get(f"/api/vendors/{vendor_id}", headers=client.customer_headers)
    assert revealed.json()["phone"] == "+919000000000"


def test_root_reports_yaygenda_brand(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["name"] == "Yaygenda"


def test_postgres_urls_use_psycopg_driver():
    assert main_module.normalize_database_url("postgres://db.example/yaygenda") == "postgresql+psycopg://db.example/yaygenda"
    assert main_module.normalize_database_url("postgresql://db.example/yaygenda") == "postgresql+psycopg://db.example/yaygenda"
    assert main_module.normalize_database_url("sqlite:///yaygenda.db") == "sqlite:///yaygenda.db"


def test_budget_persists_exact_selected_events(client):
    payload = {
        "city": "Bengaluru",
        "wedding_date": "2027-01-15",
        "guests": 250,
        "event_count": 2,
        "events": ["Haldi", "Reception"],
        "tier": "Standard",
        "total": 1000000,
        "allocations": {"venue": 400000},
    }
    created = client.post("/api/budgets", json=payload, headers=client.customer_headers)
    assert created.status_code == 200
    assert created.json()["events"] == ["Haldi", "Reception"]

    changed = client.patch(
        f"/api/budgets/{created.json()['id']}",
        json={"events": ["Sangeet", "Muhurtham"]},
        headers=client.customer_headers,
    )
    assert changed.status_code == 200
    assert changed.json()["event_count"] == 2
    assert changed.json()["events"] == ["Sangeet", "Muhurtham"]

    payload["events"] = ["Haldi"]
    assert client.post("/api/budgets", json=payload, headers=client.customer_headers).status_code == 422
    payload["events"] = []
    payload["event_count"] = 1
    assert client.post("/api/budgets", json=payload, headers=client.customer_headers).status_code == 422


def test_generic_event_date_and_custom_events_are_supported(client):
    payload = {
        "city": "Bengaluru",
        "event_date": "2027-02-14",
        "guests": 40,
        "event_count": 2,
        "events": ["Birthday party", "Family dinner"],
        "tier": "Budget",
        "total": 72000,
        "allocations": {"Cakes & Desserts": 8000},
    }
    created = client.post("/api/budgets", json=payload, headers=client.customer_headers)
    assert created.status_code == 200
    assert created.json()["event_date"] == "2027-02-14"
    assert created.json()["wedding_date"] == "2027-02-14"
    assert created.json()["events"] == payload["events"]

    updated = client.patch(
        f"/api/budgets/{created.json()['id']}",
        json={"event_date": "2027-02-15", "events": ["Graduation celebration"]},
        headers=client.customer_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["event_date"] == "2027-02-15"
    assert updated.json()["events"] == ["Graduation celebration"]


def test_vendor_can_use_general_event_categories(client):
    response = client.post(
        "/api/vendors/mine",
        json={
            "business_name": "Sweet Moments",
            "category": "Cakes & Desserts",
            "city": "Bengaluru",
            "min_price": 5000,
            "max_price": 15000,
            "event_types": ["Birthday party", "Family dinner"],
        },
        headers=client.vendor_headers,
    )
    assert response.status_code == 200
    assert response.json()["category"] == "Cakes & Desserts"
    assert response.json()["event_types"] == ["Birthday party", "Family dinner"]


def test_vendor_search_filters_by_city_and_event_coverage(client):
    with main_module.SessionLocal() as db:
        vendor_user_id = db.scalar(select(User.id).where(User.email == "vendor@example.test"))
        db.add(Vendor(
            owner_id=vendor_user_id,
            business_name="General Event Services",
            category="Event Planning",
            city="Bengaluru",
            min_price=25000,
            max_price=80000,
            event_types=[],
            status="approved",
        ))
        db.commit()

    birthday_results = client.get("/api/vendors?city=bengaluru&event_type=birthday")
    assert birthday_results.status_code == 200
    assert {vendor["business_name"] for vendor in birthday_results.json()} == {
        "Test Venue",
        "General Event Services",
    }

    graduation_results = client.get("/api/vendors?city=Bengaluru&event_type=Graduation")
    assert graduation_results.status_code == 200
    assert [vendor["business_name"] for vendor in graduation_results.json()] == ["General Event Services"]


def test_only_vendor_can_send_structured_quotes(client):
    inquiry = client.post(
        "/api/inquiries",
        json={"vendor_id": client.vendor_id},
        headers=client.customer_headers,
    )
    assert inquiry.status_code == 200
    inquiry_id = inquiry.json()["id"]
    quote = {"kind": "quote", "quote": {"package": "Classic", "total": 150000}}

    rejected = client.post(
        f"/api/inquiries/{inquiry_id}/messages",
        json=quote,
        headers=client.customer_headers,
    )
    assert rejected.status_code == 403

    accepted = client.post(
        f"/api/inquiries/{inquiry_id}/messages",
        json=quote,
        headers=client.vendor_headers,
    )
    assert accepted.status_code == 200
    assert accepted.json()["quote"] == quote["quote"]


def test_cookie_auth_enforces_csrf_and_logout_clears_session(client):
    login = client.post(
        "/api/auth/login",
        json={"email": "customer@example.test", "password": "TestPassword123!"},
    )
    assert login.status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    assert client.post("/api/auth/logout").status_code == 403

    logged_out = client.post(
        "/api/auth/logout",
        headers={"Origin": "http://localhost:5173"},
    )
    assert logged_out.status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=client.customer_headers).status_code == 401


def test_login_issues_http_only_session_cookie(client):
    response = client.post(
        "/api/auth/login",
        json={"email": "customer@example.test", "password": "TestPassword123!"},
    )
    assert response.status_code == 200
    assert set(response.json()) == {"user"}
    assert "httponly" in response.headers["set-cookie"].lower()
    assert client.get("/api/auth/me").status_code == 200


def test_websocket_auth_uses_cookie_and_rejects_customer_quote(client):
    inquiry = client.post(
        "/api/inquiries",
        json={"vendor_id": client.vendor_id},
        headers=client.customer_headers,
    )
    inquiry_id = inquiry.json()["id"]
    client.cookies.set("shadisync_session", client.customer_token)

    with client.websocket_connect(
        f"/ws/chat/{inquiry_id}",
        subprotocols=["shadisync"],
        headers={"Origin": "http://localhost:5173"},
    ) as socket:
        assert socket.accepted_subprotocol == "shadisync"
        socket.send_json({"kind": "quote", "quote": {"package": "Classic", "total": 150000}})
        assert socket.receive_json()["error"] == "Only the vendor can send a price quote"


def test_chat_images_are_private_to_conversation_members(client):
    inquiry = client.post(
        "/api/inquiries",
        json={"vendor_id": client.vendor_id},
        headers=client.customer_headers,
    )
    inquiry_id = inquiry.json()["id"]
    png = b"\x89PNG\r\n\x1a\n" + b"test-image-content"

    uploaded = client.post(
        "/api/chat/upload",
        data={"inquiry_id": str(inquiry_id)},
        files={"file": ("message.png", png, "image/png")},
        headers=client.customer_headers,
    )
    assert uploaded.status_code == 200
    image_url = uploaded.json()["image_url"]
    assert image_url.startswith(f"/api/chat/media/{inquiry_id}/")

    message = client.post(
        f"/api/inquiries/{inquiry_id}/messages",
        json={"kind": "image", "image_url": image_url},
        headers=client.customer_headers,
    )
    assert message.status_code == 200
    assert client.get(image_url, headers=client.customer_headers).status_code == 200
    assert client.get(image_url).status_code == 401
    with main_module.SessionLocal() as db:
        outsider = User(
            name="Unrelated User",
            email="outsider@example.test",
            password_hash=hash_password("OutsiderPassword123!"),
            role="customer",
        )
        db.add(outsider)
        db.commit()
        outsider_token = create_access_token(outsider)
    assert client.get(
        image_url,
        headers={"Authorization": f"Bearer {outsider_token}"},
    ).status_code == 403


def test_websocket_rejects_untrusted_origin(client):
    client.cookies.set("shadisync_session", client.customer_token)
    with pytest.raises(WebSocketDisconnect) as disconnected:
        with client.websocket_connect(
            "/ws/chat/1",
            subprotocols=["shadisync"],
            headers={"Origin": "https://attacker.example"},
        ):
            pass
    assert disconnected.value.code == 1008


def test_vendor_location_is_public_only_when_enabled(client):
    profile = {
        "business_name": "Test Venue",
        "category": "Banquet Halls",
        "city": "Bengaluru",
        "area": "Central",
        "location_address": "12 Test Street",
        "latitude": 12.9716,
        "longitude": 77.5946,
        "location_visible": True,
        "min_price": 100000,
        "max_price": 200000,
    }
    saved = client.post("/api/vendors/mine", json=profile, headers=client.vendor_headers)
    assert saved.status_code == 200
    assert saved.json()["location_address"] == "12 Test Street"

    public = client.get("/api/vendors", headers=client.customer_headers).json()[0]
    assert public["location_visible"] is True
    assert public["location_address"] == "12 Test Street"
    assert public["latitude"] == 12.9716

    profile["location_visible"] = False
    client.post("/api/vendors/mine", json=profile, headers=client.vendor_headers)
    client.post(f"/api/shortlist/{client.vendor_id}", headers=client.customer_headers)
    private = client.get(f"/api/vendors/{client.vendor_id}", headers=client.customer_headers).json()
    assert private["location_visible"] is False
    assert private["location_address"] == ""
    assert private["latitude"] is None

    profile["longitude"] = None
    profile["location_visible"] = True
    invalid = client.post("/api/vendors/mine", json=profile, headers=client.vendor_headers)
    assert invalid.status_code == 422


def test_admin_is_created_only_when_explicitly_configured(monkeypatch):
    monkeypatch.delenv("SHADISYNC_ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("SHADISYNC_ADMIN_PASSWORD", raising=False)
    engine = create_engine("sqlite://", poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    test_sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    with test_sessions() as db:
        bootstrap_admin(db)
        assert db.scalar(select(User.id).where(User.role == "admin")) is None

        monkeypatch.setenv("SHADISYNC_ADMIN_EMAIL", "admin@example.test")
        monkeypatch.setenv("SHADISYNC_ADMIN_PASSWORD", "SecureTestPassword123!")
        bootstrap_admin(db)
        bootstrap_admin(db)
        admins = db.scalars(select(User).where(User.role == "admin")).all()
        assert len(admins) == 1
        assert admins[0].email == "admin@example.test"

    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def mock_phone_verification(monkeypatch, sent_numbers):
    monkeypatch.setattr(main_module, "ensure_configured", lambda: None)
    monkeypatch.setattr(main_module, "start_verification", lambda phone: sent_numbers.append(phone))
    monkeypatch.setattr(main_module, "check_verification", lambda phone, code: code == "123456")


def test_registration_creates_account_only_after_mobile_otp(client, monkeypatch):
    sent_numbers = []
    mock_phone_verification(monkeypatch, sent_numbers)
    registration = {
        "name": "New Customer",
        "email": "new.customer@example.test",
        "password": "NewCustomer123!",
        "phone": "+919001234567",
        "role": "customer",
    }

    started = client.post("/api/auth/register", json=registration)
    assert started.status_code == 202
    assert sent_numbers == [registration["phone"]]
    blocked = client.post(
        "/api/auth/register",
        json={**registration, "email": "another.customer@example.test"},
    )
    assert blocked.status_code == 429
    with main_module.SessionLocal() as db:
        assert len(db.scalars(select(PendingRegistration)).all()) == 1
    assert client.post(
        "/api/auth/login",
        json={"email": registration["email"], "password": registration["password"]},
    ).status_code == 401

    invalid_code = client.post(
        "/api/auth/register/verify",
        json={"email": registration["email"], "code": "000000"},
    )
    assert invalid_code.status_code == 400

    verified = client.post(
        "/api/auth/register/verify",
        json={"email": registration["email"], "code": "123456"},
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["phone"] == registration["phone"]
    assert verified.json()["user"]["phone_verified"] is True
    assert client.post(
        "/api/auth/login",
        json={"email": registration["email"], "password": registration["password"]},
    ).status_code == 200


def test_password_reset_requires_verified_mobile_and_revokes_old_sessions(client, monkeypatch):
    sent_numbers = []
    mock_phone_verification(monkeypatch, sent_numbers)
    with main_module.SessionLocal() as db:
        user = User(
            name="Recovery Customer",
            email="recovery@example.test",
            password_hash=hash_password("OldPassword123!"),
            role="customer",
            phone="+919001234568",
            phone_verified_at=utc_now(),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        previous_token = create_access_token(user)

    started = client.post(
        "/api/auth/password-reset/start",
        json={"email": "recovery@example.test"},
    )
    assert started.status_code == 202
    assert sent_numbers == ["+919001234568"]
    assert client.post(
        "/api/auth/password-reset/start",
        json={"email": "unknown@example.test"},
    ).status_code == 202
    assert sent_numbers == ["+919001234568"]

    completed = client.post(
        "/api/auth/password-reset/complete",
        json={
            "email": "recovery@example.test",
            "code": "123456",
            "new_password": "NewPassword456!",
        },
    )
    assert completed.status_code == 200
    assert client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {previous_token}"},
    ).status_code == 401
    assert client.post(
        "/api/auth/login",
        json={"email": "recovery@example.test", "password": "OldPassword123!"},
    ).status_code == 401
    assert client.post(
        "/api/auth/login",
        json={"email": "recovery@example.test", "password": "NewPassword456!"},
    ).status_code == 200


def test_existing_account_can_verify_mobile_from_account_security(client, monkeypatch):
    sent_numbers = []
    mock_phone_verification(monkeypatch, sent_numbers)

    unauthorized = client.post(
        "/api/auth/phone/start",
        json={"phone": "+919001234569", "password": "IncorrectPassword!"},
        headers=client.customer_headers,
    )
    assert unauthorized.status_code == 401

    started = client.post(
        "/api/auth/phone/start",
        json={"phone": "+919001234569", "password": "TestPassword123!"},
        headers=client.customer_headers,
    )
    assert started.status_code == 202
    assert sent_numbers == ["+919001234569"]
    throttled = client.post(
        "/api/auth/phone/start",
        json={"phone": "+919001234569", "password": "TestPassword123!"},
        headers=client.customer_headers,
    )
    assert throttled.status_code == 429
    assert sent_numbers == ["+919001234569"]

    verified = client.post(
        "/api/auth/phone/verify",
        json={"code": "123456"},
        headers=client.customer_headers,
    )
    assert verified.status_code == 200
    assert verified.json()["phone"] == "+919001234569"
    assert verified.json()["phone_verified"] is True


def test_otp_registration_fails_explicitly_without_provider_configuration(client, monkeypatch):
    import phone_verification

    for key in (
        "SHADISYNC_TWILIO_ACCOUNT_SID",
        "SHADISYNC_TWILIO_AUTH_TOKEN",
        "SHADISYNC_TWILIO_VERIFY_SERVICE_SID",
    ):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(main_module, "ensure_configured", phone_verification.ensure_configured)

    response = client.post(
        "/api/auth/register",
        json={
            "name": "Unconfigured Customer",
            "email": "unconfigured@example.test",
            "password": "SomePassword123!",
            "phone": "+919001234570",
            "role": "customer",
        },
    )
    assert response.status_code == 503
    assert "Twilio Verify environment variables" in response.json()["detail"]
