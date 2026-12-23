import httpx
import pytest

import phone_verification


def configure_twilio(monkeypatch):
    monkeypatch.setenv("SHADISYNC_TWILIO_ACCOUNT_SID", "AC" + "1" * 32)
    monkeypatch.setenv("SHADISYNC_TWILIO_AUTH_TOKEN", "test-auth-token")
    monkeypatch.setenv("SHADISYNC_TWILIO_VERIFY_SERVICE_SID", "VA" + "2" * 32)


def test_twilio_verify_uses_sms_and_checks_approval(monkeypatch):
    configure_twilio(monkeypatch)
    requests = []

    def fake_post(url, **kwargs):
        requests.append((url, kwargs))
        if url.endswith("/Verifications"):
            return httpx.Response(201, json={"status": "pending"})
        return httpx.Response(200, json={"status": "approved"})

    monkeypatch.setattr(phone_verification.httpx, "post", fake_post)
    phone_verification.start_verification("+919001234567")
    assert phone_verification.check_verification("+919001234567", "123456") is True
    assert requests[0][0].endswith("/Verifications")
    assert requests[0][1]["data"] == {"To": "+919001234567", "Channel": "sms"}
    assert requests[1][0].endswith("/VerificationCheck")
    assert requests[1][1]["data"] == {"To": "+919001234567", "Code": "123456"}


def test_twilio_verify_requires_credentials(monkeypatch):
    for key in (
        "SHADISYNC_TWILIO_ACCOUNT_SID",
        "SHADISYNC_TWILIO_AUTH_TOKEN",
        "SHADISYNC_TWILIO_VERIFY_SERVICE_SID",
    ):
        monkeypatch.delenv(key, raising=False)

    with pytest.raises(phone_verification.PhoneVerificationNotConfigured):
        phone_verification.start_verification("+919001234567")
