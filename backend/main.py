import hashlib
import hmac
import mimetypes
import os
import uuid
from datetime import date, timedelta
from pathlib import Path
import re
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy import create_engine, delete, func, inspect, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from starlette.middleware.httpsredirect import HTTPSRedirectMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from auth import APP_ENV, SECRET_KEY, TOKEN_MINUTES, create_access_token, hash_password, user_from_token, verify_password
from models import AuthAttempt, Base, Budget, ChatMessage, Inquiry, PendingRegistration, PhoneOtpRequest, Shortlist, User, Vendor, utc_now
from phone_verification import (
    PhoneVerificationError,
    PhoneVerificationNotConfigured,
    PhoneVerificationRateLimited,
    check_verification,
    ensure_configured,
    start_verification,
)
from schemas import (
    AdminReviewIn,
    AvailabilityIn,
    BudgetIn,
    BudgetUpdate,
    InquiryIn,
    LoginIn,
    MessageIn,
    PasswordResetCompleteIn,
    PasswordResetStartIn,
    PhoneChangeStartIn,
    PhoneChangeVerifyIn,
    RegisterIn,
    RegistrationVerifyIn,
    VendorIn,
)
from seed import bootstrap_admin

ROOT = Path(__file__).resolve().parent
UPLOAD_DIR = Path(os.getenv("SHADISYNC_UPLOAD_DIR", str(ROOT / "uploads")))
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
CHAT_UPLOAD_DIR = Path(os.getenv("SHADISYNC_CHAT_UPLOAD_DIR", str(ROOT / "private_chat_uploads")))
CHAT_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def normalize_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+psycopg://", 1)
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url


DATABASE_URL = normalize_database_url(os.getenv("SHADISYNC_DATABASE_URL", f"sqlite:///{ROOT / 'shadisync.db'}"))

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {})
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
Base.metadata.create_all(bind=engine)
if engine.dialect.name == "sqlite":
    budget_columns = {column["name"] for column in inspect(engine).get_columns("budgets")}
    vendor_columns = {column["name"] for column in inspect(engine).get_columns("vendors")}
    user_columns = {column["name"] for column in inspect(engine).get_columns("users")}
    with engine.begin() as connection:
        if "events" not in budget_columns:
            connection.execute(text("ALTER TABLE budgets ADD COLUMN events JSON NOT NULL DEFAULT '[]'"))
        vendor_migrations = {
            "location_address": "VARCHAR(300) NOT NULL DEFAULT ''",
            "latitude": "FLOAT",
            "longitude": "FLOAT",
            "location_visible": "BOOLEAN NOT NULL DEFAULT 0",
            "event_types": "JSON NOT NULL DEFAULT '[]'",
        }
        for column, definition in vendor_migrations.items():
            if column not in vendor_columns:
                connection.execute(text(f"ALTER TABLE vendors ADD COLUMN {column} {definition}"))
        user_migrations = {
            "phone": "VARCHAR(32)",
            "phone_verified_at": "DATETIME",
            "pending_phone": "VARCHAR(32)",
            "pending_phone_expires_at": "DATETIME",
            "token_version": "INTEGER NOT NULL DEFAULT 0",
        }
        for column, definition in user_migrations.items():
            if column not in user_columns:
                connection.execute(text(f"ALTER TABLE users ADD COLUMN {column} {definition}"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_phone ON users (phone)"))
elif engine.dialect.name == "postgresql":
    vendor_columns = {column["name"] for column in inspect(engine).get_columns("vendors")}
    if "event_types" not in vendor_columns:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE vendors ADD COLUMN event_types JSON NOT NULL DEFAULT '[]'"))
with SessionLocal() as setup_session:
    legacy_chat_uploads = set()
    gallery_urls = {
        photo
        for vendor in setup_session.scalars(select(Vendor)).all()
        for photo in (vendor.photos or [])
    }
    for message in setup_session.scalars(select(ChatMessage).where(ChatMessage.kind == "image")).all():
        if not message.image_url.startswith("/uploads/"):
            continue
        filename = message.image_url.removeprefix("/uploads/")
        if Path(filename).name != filename or Path(filename).suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
            continue
        source = UPLOAD_DIR / filename
        if not source.is_file():
            continue
        private_dir = CHAT_UPLOAD_DIR / str(message.inquiry_id)
        private_dir.mkdir(parents=True, exist_ok=True)
        target = private_dir / filename
        if not target.exists():
            target.write_bytes(source.read_bytes())
        message.image_url = f"/api/chat/media/{message.inquiry_id}/{filename}"
        legacy_chat_uploads.add(source)
    setup_session.commit()
    for source in legacy_chat_uploads:
        if source.name and f"/uploads/{source.name}" not in gallery_urls:
            source.unlink(missing_ok=True)
    bootstrap_admin(setup_session)

configured_origins = os.getenv("SHADISYNC_ORIGINS", "").strip()
if APP_ENV == "production" and not configured_origins:
    raise RuntimeError("Set SHADISYNC_ORIGINS to the trusted HTTPS frontend origins in production")
ALLOWED_ORIGINS = {
    origin.strip()
    for origin in (configured_origins or "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if origin.strip()
}
COOKIE_SAMESITE = os.getenv("SHADISYNC_COOKIE_SAMESITE", "lax").strip().lower()
if COOKIE_SAMESITE not in ("lax", "strict", "none"):
    raise RuntimeError("SHADISYNC_COOKIE_SAMESITE must be lax, strict, or none")
if APP_ENV == "production" and any(not origin.startswith("https://") for origin in ALLOWED_ORIGINS):
    raise RuntimeError("Production frontend origins must use HTTPS")
ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("SHADISYNC_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if host.strip()
]
if APP_ENV == "production" and not os.getenv("SHADISYNC_ALLOWED_HOSTS", "").strip():
    raise RuntimeError("Set SHADISYNC_ALLOWED_HOSTS to the trusted API hostnames in production")
SESSION_COOKIE_NAME = "shadisync_session"

app = FastAPI(title="Yaygenda API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
if APP_ENV == "production":
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
    if os.getenv("SHADISYNC_ENFORCE_HTTPS", "true").strip().lower() not in ("0", "false", "no"):
        app.add_middleware(HTTPSRedirectMiddleware)
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
security = HTTPBearer(auto_error=False)
connections: dict[int, set[WebSocket]] = {}
DUMMY_PASSWORD_HASH = hash_password(os.urandom(32).hex())


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(self)"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    if APP_ENV == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


def set_session_cookie(response: Response, user: User) -> None:
    response.set_cookie(
        SESSION_COOKIE_NAME,
        create_access_token(user),
        max_age=TOKEN_MINUTES * 60,
        httponly=True,
        secure=APP_ENV == "production" or COOKIE_SAMESITE == "none",
        samesite=COOKIE_SAMESITE,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        SESSION_COOKIE_NAME,
        httponly=True,
        secure=APP_ENV == "production" or COOKIE_SAMESITE == "none",
        samesite=COOKIE_SAMESITE,
        path="/",
    )


def current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    token = credentials.credentials if credentials is not None else request.cookies.get(SESSION_COOKIE_NAME)
    if token is None:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    if credentials is None and request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get("origin") not in ALLOWED_ORIGINS:
            raise HTTPException(status_code=403, detail="Request origin is not allowed")
    return user_from_token(token, db)


def optional_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    token = credentials.credentials if credentials is not None else request.cookies.get(SESSION_COOKIE_NAME)
    if token is None:
        return None
    return user_from_token(token, db)


def require_role(*roles: str):
    def role_guard(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="You do not have permission to do that")
        return user
    return role_guard


def user_payload(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "phone": user.phone or "",
        "phone_verified": user.phone_verified_at is not None,
    }


def rate_subject_hash(scope: str, subject: str) -> str:
    value = f"{scope}:{subject}".encode()
    return hmac.new(SECRET_KEY.encode(), value, hashlib.sha256).hexdigest()


def request_ip(request: Request) -> str:
    return request.client.host if request.client is not None else "unknown"


def recent_auth_attempts(db: Session, scope: str, subject_hash: str, since) -> int:
    count = db.scalar(
        select(func.count())
        .select_from(AuthAttempt)
        .where(
            AuthAttempt.scope == scope,
            AuthAttempt.subject_hash == subject_hash,
            AuthAttempt.created_at >= since,
        )
    )
    return count or 0


def enforce_login_rate_limit(db: Session, email: str, source_ip: str) -> tuple[str, str]:
    now = utc_now()
    email_hash = rate_subject_hash("login-email", email)
    ip_hash = rate_subject_hash("login-ip", source_ip)
    if recent_auth_attempts(db, "login-email", email_hash, now - timedelta(minutes=15)) >= 10:
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again later.")
    if recent_auth_attempts(db, "login-ip", ip_hash, now - timedelta(minutes=15)) >= 50:
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again later.")
    return email_hash, ip_hash


def record_login_failure(db: Session, email_hash: str, ip_hash: str) -> None:
    now = utc_now()
    db.execute(delete(AuthAttempt).where(AuthAttempt.created_at < now - timedelta(days=1)))
    db.add_all(
        [
            AuthAttempt(scope="login-email", subject_hash=email_hash, created_at=now),
            AuthAttempt(scope="login-ip", subject_hash=ip_hash, created_at=now),
        ]
    )
    db.commit()


def reserve_phone_otp_request(db: Session, phone: str, purpose: str, source_ip: str) -> None:
    try:
        ensure_configured()
    except PhoneVerificationNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    now = utc_now()
    phone_hash = hmac.new(SECRET_KEY.encode(), phone.encode(), hashlib.sha256).hexdigest()
    ip_hash = rate_subject_hash("otp-ip", source_ip)
    recent_requests = db.scalar(
        select(func.count())
        .select_from(PhoneOtpRequest)
        .where(
            PhoneOtpRequest.phone_hash == phone_hash,
            PhoneOtpRequest.requested_at >= now - timedelta(hours=1),
        )
    )
    if recent_requests is None:
        recent_requests = 0
    latest_request = db.scalar(
        select(func.max(PhoneOtpRequest.requested_at)).where(PhoneOtpRequest.phone_hash == phone_hash)
    )
    if recent_requests >= 3 or latest_request and now - latest_request < timedelta(seconds=30):
        raise HTTPException(status_code=429, detail="Please wait before requesting another verification code.")
    if recent_auth_attempts(db, "otp-ip", ip_hash, now - timedelta(hours=1)) >= 20:
        raise HTTPException(status_code=429, detail="Too many code requests from this network. Please try again later.")

    db.execute(delete(PhoneOtpRequest).where(PhoneOtpRequest.requested_at < now - timedelta(days=1)))
    db.execute(delete(AuthAttempt).where(AuthAttempt.created_at < now - timedelta(days=1)))
    db.add(PhoneOtpRequest(phone_hash=phone_hash, purpose=purpose, requested_at=now))
    db.add(AuthAttempt(scope="otp-ip", subject_hash=ip_hash, created_at=now))
    db.commit()


def send_phone_otp(phone: str) -> None:
    try:
        start_verification(phone)
    except PhoneVerificationRateLimited as exc:
        raise HTTPException(status_code=429, detail="Too many code requests. Please try again later.") from exc
    except PhoneVerificationError as exc:
        raise HTTPException(status_code=503, detail="The phone verification service is unavailable. Please try again later.") from exc


def verify_phone_otp(phone: str, code: str) -> bool:
    try:
        return check_verification(phone, code)
    except PhoneVerificationRateLimited as exc:
        raise HTTPException(status_code=429, detail="Too many code attempts. Please try again later.") from exc
    except PhoneVerificationError as exc:
        raise HTTPException(status_code=503, detail="The phone verification service is unavailable. Please try again later.") from exc


def vendor_payload(vendor: Vendor, reveal_contact: bool = False, reveal_location: bool = False) -> dict:
    return {
        "id": vendor.id,
        "owner_id": vendor.owner_id,
        "business_name": vendor.business_name,
        "category": vendor.category,
        "description": vendor.description,
        "city": vendor.city,
        "area": vendor.area,
        "location_address": vendor.location_address if vendor.location_visible or reveal_location else "",
        "latitude": vendor.latitude if vendor.location_visible or reveal_location else None,
        "longitude": vendor.longitude if vendor.location_visible or reveal_location else None,
        "location_visible": vendor.location_visible,
        "phone": vendor.phone if reveal_contact else "",
        "whatsapp": vendor.whatsapp if reveal_contact else "",
        "min_price": vendor.min_price,
        "max_price": vendor.max_price,
        "per_plate": vendor.per_plate,
        "capacity": vendor.capacity,
        "inclusions": vendor.inclusions or [],
        "exclusions": vendor.exclusions or [],
        "event_types": vendor.event_types or [],
        "photos": vendor.photos or [],
        "blocked_dates": vendor.blocked_dates or [],
        "status": vendor.status,
        "is_verified": vendor.is_verified,
    }


def is_shortlisted(db: Session, user: Optional[User], vendor_id: int) -> bool:
    return bool(user and db.scalar(select(Shortlist.id).where(Shortlist.user_id == user.id, Shortlist.vendor_id == vendor_id)))


def can_access_inquiry(db: Session, inquiry_id: int, user: User) -> Inquiry:
    inquiry = db.get(Inquiry, inquiry_id)
    if inquiry is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    vendor = db.get(Vendor, inquiry.vendor_id)
    if user.role != "admin" and user.id != inquiry.customer_id and (vendor is None or vendor.owner_id != user.id):
        raise HTTPException(status_code=403, detail="This conversation is not yours")
    return inquiry


def is_uploaded_image_url(value: str, inquiry_id: int) -> bool:
    prefix = f"/api/chat/media/{inquiry_id}/"
    if not value.startswith(prefix):
        return False
    filename = Path(value).name
    return (
        value == f"{prefix}{filename}"
        and Path(filename).suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
        and (CHAT_UPLOAD_DIR / str(inquiry_id) / filename).is_file()
    )


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/auth/register", status_code=202)
def register(payload: RegisterIn, request: Request, db: Session = Depends(get_db)):
    role = payload.role.lower()
    if role not in ("customer", "vendor"):
        raise HTTPException(status_code=422, detail="Choose a customer or vendor account")
    email = payload.email.strip().lower()
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    if db.scalar(select(User.id).where(User.phone == payload.phone)):
        raise HTTPException(status_code=409, detail="This mobile number is already linked to an account")

    now = utc_now()
    db.execute(delete(PendingRegistration).where(PendingRegistration.expires_at <= now))
    pending = db.scalar(select(PendingRegistration).where(PendingRegistration.email == email))
    reserve_phone_otp_request(db, payload.phone, "registration", request_ip(request))
    if pending is None:
        pending = PendingRegistration(
            name=payload.name.strip(),
            email=email,
            password_hash=hash_password(payload.password),
            role=role,
            phone=payload.phone,
            expires_at=now + timedelta(minutes=10),
        )
        db.add(pending)
    else:
        pending.name = payload.name.strip()
        pending.password_hash = hash_password(payload.password)
        pending.role = role
        pending.phone = payload.phone
        pending.expires_at = now + timedelta(minutes=10)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    send_phone_otp(payload.phone)
    return {"message": "A verification code has been sent to your mobile number."}


@app.post("/api/auth/register/verify")
def verify_registration(payload: RegistrationVerifyIn, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    pending = db.scalar(select(PendingRegistration).where(PendingRegistration.email == email))
    now = utc_now()
    if pending is None or pending.expires_at <= now:
        if pending is not None:
            db.delete(pending)
            db.commit()
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    if not verify_phone_otp(pending.phone, payload.code):
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    user = User(
        name=pending.name,
        email=pending.email,
        password_hash=pending.password_hash,
        role=pending.role,
        phone=pending.phone,
        phone_verified_at=now,
    )
    db.add(user)
    db.delete(pending)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="The email or mobile number is already linked to an account")
    db.refresh(user)
    set_session_cookie(response, user)
    return {"user": user_payload(user)}


@app.post("/api/auth/login")
def login(payload: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    email_hash, ip_hash = enforce_login_rate_limit(db, email, request_ip(request))
    user = db.scalar(select(User).where(User.email == email))
    stored_hash = user.password_hash if user is not None else DUMMY_PASSWORD_HASH
    password_matches = verify_password(payload.password, stored_hash)
    if user is None or not password_matches:
        record_login_failure(db, email_hash, ip_hash)
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    set_session_cookie(response, user)
    return {"user": user_payload(user)}


@app.post("/api/auth/password-reset/start", status_code=202)
def start_password_reset(payload: PasswordResetStartIn, request: Request, db: Session = Depends(get_db)):
    try:
        ensure_configured()
    except PhoneVerificationNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is not None and user.phone and user.phone_verified_at is not None:
        reserve_phone_otp_request(db, user.phone, "password-reset", request_ip(request))
        send_phone_otp(user.phone)
    return {
        "message": "If an account with a verified mobile exists, a password reset code has been sent."
    }


@app.post("/api/auth/password-reset/complete")
def complete_password_reset(payload: PasswordResetCompleteIn, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if user is None or user.phone is None or user.phone_verified_at is None:
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    if not verify_phone_otp(user.phone, payload.code):
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    user.password_hash = hash_password(payload.new_password)
    user.token_version += 1
    db.commit()
    clear_session_cookie(response)
    return {"message": "Password updated. Sign in with your new password."}


@app.post("/api/auth/phone/start", status_code=202)
def start_phone_change(
    payload: PhoneChangeStartIn,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Your current password is incorrect")
    if user.phone == payload.phone and user.phone_verified_at is not None:
        raise HTTPException(status_code=400, detail="This mobile number is already verified for your account")
    if db.scalar(select(User.id).where(User.phone == payload.phone, User.id != user.id)):
        raise HTTPException(status_code=409, detail="This mobile number is already linked to another account")
    reserve_phone_otp_request(db, payload.phone, "phone-change", request_ip(request))
    user.pending_phone = payload.phone
    user.pending_phone_expires_at = utc_now() + timedelta(minutes=10)
    db.commit()
    send_phone_otp(payload.phone)
    return {"message": "A verification code has been sent to your mobile number."}


@app.post("/api/auth/phone/verify")
def verify_phone_change(
    payload: PhoneChangeVerifyIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    now = utc_now()
    if (
        user.pending_phone is None
        or user.pending_phone_expires_at is None
        or user.pending_phone_expires_at <= now
    ):
        user.pending_phone = None
        user.pending_phone_expires_at = None
        db.commit()
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    if not verify_phone_otp(user.pending_phone, payload.code):
        raise HTTPException(status_code=400, detail="The verification code is invalid or expired.")
    if db.scalar(select(User.id).where(User.phone == user.pending_phone, User.id != user.id)):
        raise HTTPException(status_code=409, detail="This mobile number is already linked to another account")
    user.phone = user.pending_phone
    user.phone_verified_at = now
    user.pending_phone = None
    user.pending_phone_expires_at = None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="This mobile number is already linked to another account")
    return user_payload(user)


@app.get("/api/auth/me")
def me(user: User = Depends(current_user)):
    return user_payload(user)


@app.post("/api/auth/logout")
def logout(response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.token_version += 1
    db.commit()
    clear_session_cookie(response)
    return {"logged_out": True}


@app.get("/api/vendors")
def list_vendors(
    category: str | None = None,
    city: str | None = None,
    event_type: str | None = Query(default=None, max_length=80),
    min_price: float | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, ge=0),
    min_capacity: int | None = Query(default=None, ge=0),
    search: str | None = None,
    user: User | None = Depends(optional_user),
    db: Session = Depends(get_db),
):
    query = select(Vendor).where(Vendor.status == "approved")
    if category:
        query = query.where(Vendor.category == category)
    if city:
        query = query.where(or_(Vendor.city.ilike(f"%{city}%"), Vendor.area.ilike(f"%{city}%")))
    if min_price is not None:
        query = query.where(Vendor.min_price >= min_price)
    if max_price is not None:
        query = query.where(Vendor.min_price <= max_price)
    if min_capacity is not None:
        query = query.where(Vendor.capacity >= min_capacity)
    if search:
        query = query.where(or_(Vendor.business_name.ilike(f"%{search}%"), Vendor.description.ilike(f"%{search}%")))
    vendors = db.scalars(query.order_by(Vendor.is_verified.desc(), Vendor.business_name)).all()
    if event_type and event_type.strip():
        requested_event = event_type.strip().casefold()
        vendors = [
            vendor for vendor in vendors
            if not vendor.event_types
            or any(
                requested_event in supported.casefold() or supported.casefold() in requested_event
                for supported in vendor.event_types
            )
        ]
    return [vendor_payload(v, is_shortlisted(db, user, v.id)) for v in vendors]


@app.get("/api/vendors/mine")
def my_vendor(user: User = Depends(require_role("vendor")), db: Session = Depends(get_db)):
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    return vendor_payload(vendor, True, True) if vendor else None


@app.post("/api/vendors/mine")
def save_vendor(payload: VendorIn, user: User = Depends(require_role("vendor")), db: Session = Depends(get_db)):
    if payload.max_price < payload.min_price:
        raise HTTPException(status_code=422, detail="Maximum price must be greater than minimum price")
    values = payload.model_dump()
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    if vendor is None:
        vendor = Vendor(owner_id=user.id, status="pending", **values)
        db.add(vendor)
    else:
        for key, value in values.items():
            setattr(vendor, key, value)
    db.commit()
    db.refresh(vendor)
    return vendor_payload(vendor, True, True)


@app.get("/api/vendors/{vendor_id}")
def get_vendor(vendor_id: int, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    vendor = db.get(Vendor, vendor_id)
    if vendor is None or (vendor.status != "approved" and (user is None or user.id != vendor.owner_id and user.role != "admin")):
        raise HTTPException(status_code=404, detail="Vendor not found")
    owner_access = bool(user and (user.id == vendor.owner_id or user.role == "admin"))
    return vendor_payload(vendor, is_shortlisted(db, user, vendor.id) or owner_access, owner_access)


async def store_media(file: UploadFile, directory: Path = UPLOAD_DIR, image_only: bool = False) -> str:
    allowed = {
        ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
        ".jpeg": ("image/jpeg", b"\xff\xd8\xff"),
        ".png": ("image/png", b"\x89PNG\r\n\x1a\n"),
        ".webp": ("image/webp", b"RIFF"),
        ".mp4": ("video/mp4", b"\x00\x00\x00"),
        ".webm": ("video/webm", b"\x1aE\xdf\xa3"),
    }
    if image_only:
        allowed = {suffix: metadata for suffix, metadata in allowed.items() if suffix in (".jpg", ".jpeg", ".png", ".webp")}
    suffix = Path(file.filename or "").suffix.lower()
    metadata = allowed.get(suffix)
    if metadata is None or file.content_type != metadata[0]:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG, WebP, MP4, or WebM file with a matching content type")
    content = await file.read(5 * 1024 * 1024 + 1)
    if not content or len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Files must be between 1 byte and 5 MB")
    if not content.startswith(metadata[1]):
        raise HTTPException(status_code=415, detail="The file content does not match its extension")
    if suffix == ".webp" and content[8:12] != b"WEBP":
        raise HTTPException(status_code=415, detail="Invalid WebP image")
    if suffix == ".mp4" and b"ftyp" not in content[:16]:
        raise HTTPException(status_code=415, detail="Invalid MP4 video")
    filename = f"{uuid.uuid4().hex}{suffix}"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / filename).write_bytes(content)
    return filename


@app.post("/api/vendors/mine/media")
async def upload_vendor_media(
    files: list[UploadFile] = File(...),
    user: User = Depends(require_role("vendor")),
    db: Session = Depends(get_db),
):
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    if vendor is None:
        raise HTTPException(status_code=409, detail="Complete your vendor profile before uploading media")
    if len(files) > 10:
        raise HTTPException(status_code=413, detail="Upload at most 10 files at a time")
    added = [f"/uploads/{await store_media(file)}" for file in files]
    vendor.photos = (vendor.photos or []) + added
    db.commit()
    return {"photos": vendor.photos}


@app.post("/api/shortlist/{vendor_id}")
def add_shortlist(vendor_id: int, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    if db.get(Vendor, vendor_id) is None:
        raise HTTPException(status_code=404, detail="Vendor not found")
    if not is_shortlisted(db, user, vendor_id):
        db.add(Shortlist(user_id=user.id, vendor_id=vendor_id))
        db.commit()
    return {"saved": True}


@app.delete("/api/shortlist/{vendor_id}")
def remove_shortlist(vendor_id: int, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    item = db.scalar(select(Shortlist).where(Shortlist.user_id == user.id, Shortlist.vendor_id == vendor_id))
    if item:
        db.delete(item)
        db.commit()
    return {"saved": False}


@app.get("/api/shortlist")
def shortlist(user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    vendors = db.scalars(select(Vendor).join(Shortlist, Shortlist.vendor_id == Vendor.id).where(Shortlist.user_id == user.id)).all()
    return [vendor_payload(v, True) for v in vendors]


@app.post("/api/budgets")
def create_budget(payload: BudgetIn, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    if payload.tier not in ("Budget", "Standard", "Luxury"):
        raise HTTPException(status_code=422, detail="Tier must be Budget, Standard, or Luxury")
    values = payload.model_dump()
    if not values["events"]:
        values["events"] = [f"Event {index + 1}" for index in range(values["event_count"])]
    budget = Budget(user_id=user.id, **values)
    db.add(budget)
    db.commit()
    db.refresh(budget)
    return budget_payload(budget)


def budget_payload(budget: Budget) -> dict:
    return {
        "id": budget.id, "city": budget.city, "event_date": budget.wedding_date, "wedding_date": budget.wedding_date,
        "guests": budget.guests, "event_count": budget.event_count, "events": budget.events or [], "tier": budget.tier,
        "total": budget.total, "allocations": budget.allocations, "actuals": budget.actuals,
    }


@app.get("/api/budgets")
def list_budgets(user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    return [budget_payload(item) for item in db.scalars(select(Budget).where(Budget.user_id == user.id).order_by(Budget.id.desc())).all()]


@app.patch("/api/budgets/{budget_id}")
def update_budget(budget_id: int, payload: BudgetUpdate, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    budget = db.get(Budget, budget_id)
    if budget is None or budget.user_id != user.id:
        raise HTTPException(status_code=404, detail="Budget not found")
    updates = payload.model_dump(exclude_unset=True, exclude_none=True)
    if "tier" in updates and updates["tier"] not in ("Budget", "Standard", "Luxury"):
        raise HTTPException(status_code=422, detail="Tier must be Budget, Standard, or Luxury")
    if "events" in updates:
        updates["event_count"] = len(updates["events"])
    elif "event_count" in updates and updates["event_count"] != len(budget.events or []):
        updates["events"] = [f"Event {index + 1}" for index in range(updates["event_count"])]
    for key, value in updates.items():
        setattr(budget, key, value)
    db.commit()
    return budget_payload(budget)


@app.post("/api/inquiries")
def create_inquiry(payload: InquiryIn, user: User = Depends(require_role("customer")), db: Session = Depends(get_db)):
    vendor = db.get(Vendor, payload.vendor_id)
    if vendor is None or vendor.status != "approved":
        raise HTTPException(status_code=404, detail="Vendor not found")
    inquiry = db.scalar(select(Inquiry).where(Inquiry.customer_id == user.id, Inquiry.vendor_id == vendor.id))
    if inquiry is None:
        inquiry = Inquiry(customer_id=user.id, vendor_id=vendor.id)
        db.add(inquiry)
        db.commit()
        db.refresh(inquiry)
    return inquiry_payload(inquiry, vendor)


def inquiry_payload(inquiry: Inquiry, vendor: Vendor) -> dict:
    return {"id": inquiry.id, "customer_id": inquiry.customer_id, "vendor_id": vendor.id, "vendor_name": vendor.business_name, "category": vendor.category, "customer_name": ""}


@app.get("/api/inquiries")
def list_inquiries(user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = select(Inquiry, Vendor, User).join(Vendor, Inquiry.vendor_id == Vendor.id).join(User, Inquiry.customer_id == User.id)
    if user.role == "customer":
        query = query.where(Inquiry.customer_id == user.id)
    elif user.role == "vendor":
        query = query.where(Vendor.owner_id == user.id)
    elif user.role != "admin":
        raise HTTPException(status_code=403, detail="Not permitted")
    results = db.execute(query.order_by(Inquiry.created_at.desc())).all()
    return [{"id": i.id, "customer_id": i.customer_id, "vendor_id": v.id, "vendor_name": v.business_name, "category": v.category, "customer_name": c.name} for i, v, c in results]


@app.get("/api/inquiries/{inquiry_id}/messages")
def get_messages(inquiry_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    can_access_inquiry(db, inquiry_id, user)
    messages = db.scalars(select(ChatMessage).where(ChatMessage.inquiry_id == inquiry_id).order_by(ChatMessage.created_at)).all()
    return [message_payload(m, db) for m in messages]


def message_payload(message: ChatMessage, db: Session) -> dict:
    sender = db.get(User, message.sender_id)
    return {
        "id": message.id, "inquiry_id": message.inquiry_id, "sender_id": message.sender_id,
        "sender_name": sender.name if sender else "User", "kind": message.kind, "text": message.text,
        "image_url": message.image_url, "quote": message.quote or "",
        "created_at": message.created_at.isoformat(),
    }


@app.post("/api/chat/upload")
async def upload_chat_image(
    inquiry_id: int = Form(...),
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    can_access_inquiry(db, inquiry_id, user)
    filename = await store_media(file, CHAT_UPLOAD_DIR / str(inquiry_id), image_only=True)
    return {"image_url": f"/api/chat/media/{inquiry_id}/{filename}"}


@app.get("/api/chat/media/{inquiry_id}/{filename}")
def get_chat_image(
    inquiry_id: int,
    filename: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    can_access_inquiry(db, inquiry_id, user)
    if Path(filename).name != filename or Path(filename).suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
        raise HTTPException(status_code=404, detail="Chat image not found")
    image_path = CHAT_UPLOAD_DIR / str(inquiry_id) / filename
    if not image_path.is_file():
        raise HTTPException(status_code=404, detail="Chat image not found")
    media_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    return FileResponse(image_path, media_type=media_type)


@app.post("/api/inquiries/{inquiry_id}/messages")
def send_message(inquiry_id: int, payload: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    inquiry = can_access_inquiry(db, inquiry_id, user)
    if payload.kind == "image" and not is_uploaded_image_url(payload.image_url, inquiry_id):
        raise HTTPException(status_code=422, detail="Invalid chat image")
    if payload.kind == "quote":
        vendor = db.get(Vendor, inquiry.vendor_id)
        if vendor is None or vendor.owner_id != user.id:
            raise HTTPException(status_code=403, detail="Only the vendor can send a price quote")
    message = ChatMessage(inquiry_id=inquiry_id, sender_id=user.id, kind=payload.kind, text=payload.text, image_url=payload.image_url, quote=payload.quote)
    db.add(message)
    db.commit()
    db.refresh(message)
    return message_payload(message, db)


@app.get("/api/vendors/mine/availability")
def get_availability(user: User = Depends(require_role("vendor")), db: Session = Depends(get_db)):
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    return {"blocked_dates": vendor.blocked_dates if vendor else []}


@app.post("/api/vendors/mine/availability")
def block_date(payload: AvailabilityIn, user: User = Depends(require_role("vendor")), db: Session = Depends(get_db)):
    try:
        normalized = date.fromisoformat(payload.date).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="Date must use YYYY-MM-DD format")
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    if vendor is None:
        raise HTTPException(status_code=409, detail="Create your vendor profile first")
    vendor.blocked_dates = sorted(set((vendor.blocked_dates or []) + [normalized]))
    db.commit()
    return {"blocked_dates": vendor.blocked_dates}


@app.delete("/api/vendors/mine/availability/{blocked_date}")
def unblock_date(blocked_date: str, user: User = Depends(require_role("vendor")), db: Session = Depends(get_db)):
    vendor = db.scalar(select(Vendor).where(Vendor.owner_id == user.id))
    if vendor is None:
        raise HTTPException(status_code=404, detail="Vendor profile not found")
    vendor.blocked_dates = [item for item in (vendor.blocked_dates or []) if item != blocked_date]
    db.commit()
    return {"blocked_dates": vendor.blocked_dates}


@app.get("/api/admin/stats")
def admin_stats(user: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    return {
        "users": db.scalar(select(func.count(User.id))) or 0,
        "vendors": db.scalar(select(func.count(Vendor.id))) or 0,
        "inquiries": db.scalar(select(func.count(Inquiry.id))) or 0,
        "pending": db.scalar(select(func.count(Vendor.id)).where(Vendor.status == "pending")) or 0,
    }


@app.get("/api/admin/vendors")
def admin_vendors(status: str = "pending", user: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    return [vendor_payload(v, True, True) for v in db.scalars(select(Vendor).where(Vendor.status == status).order_by(Vendor.created_at.desc())).all()]


@app.patch("/api/admin/vendors/{vendor_id}")
def review_vendor(vendor_id: int, payload: AdminReviewIn, user: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    if payload.status not in ("pending", "approved", "rejected"):
        raise HTTPException(status_code=422, detail="Status must be pending, approved, or rejected")
    vendor = db.get(Vendor, vendor_id)
    if vendor is None:
        raise HTTPException(status_code=404, detail="Vendor not found")
    vendor.status = payload.status
    vendor.is_verified = payload.is_verified if payload.status == "approved" else False
    db.commit()
    return vendor_payload(vendor, True, True)


@app.websocket("/ws/chat/{inquiry_id}")
async def websocket_chat(websocket: WebSocket, inquiry_id: int):
    db = SessionLocal()
    try:
        if websocket.headers.get("origin") not in ALLOWED_ORIGINS:
            await websocket.close(code=1008, reason="Request origin is not allowed")
            return
        token = websocket.cookies.get(SESSION_COOKIE_NAME)
        try:
            if not token:
                raise HTTPException(status_code=401, detail="Sign in to continue")
            user = user_from_token(token, db)
        except HTTPException:
            user = None
        inquiry = db.get(Inquiry, inquiry_id)
        vendor = db.get(Vendor, inquiry.vendor_id) if inquiry else None
        if user is None or inquiry is None or (user.role != "admin" and user.id != inquiry.customer_id and (vendor is None or vendor.owner_id != user.id)):
            await websocket.close(code=1008, reason="Not authorized for this conversation")
            return
        await websocket.accept(subprotocol="shadisync")
        connections.setdefault(inquiry_id, set()).add(websocket)
        while True:
            try:
                message_input = MessageIn.model_validate(await websocket.receive_json())
            except (ValidationError, ValueError, TypeError):
                await websocket.send_json({"error": "Invalid chat message"})
                continue
            if message_input.kind == "image" and not is_uploaded_image_url(message_input.image_url, inquiry_id):
                await websocket.send_json({"error": "Invalid chat image"})
                continue
            if message_input.kind == "quote" and (vendor is None or vendor.owner_id != user.id):
                await websocket.send_json({"error": "Only the vendor can send a price quote"})
                continue
            message = ChatMessage(
                inquiry_id=inquiry_id,
                sender_id=user.id,
                kind=message_input.kind,
                text=message_input.text,
                image_url=message_input.image_url,
                quote=message_input.quote,
            )
            db.add(message)
            db.commit()
            db.refresh(message)
            rendered = message_payload(message, db)
            for connection in list(connections.get(inquiry_id, set())):
                await connection.send_json(rendered)
    except WebSocketDisconnect:
        pass
    finally:
        connections.get(inquiry_id, set()).discard(websocket)
        if not connections.get(inquiry_id):
            connections.pop(inquiry_id, None)
        db.close()


@app.get("/")
def root():
    return {"name": "Yaygenda", "api_docs": "/docs"}
