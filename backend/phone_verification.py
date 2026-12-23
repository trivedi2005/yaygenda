import os

import httpx


class PhoneVerificationError(Exception):
    pass


class PhoneVerificationNotConfigured(PhoneVerificationError):
    pass


class PhoneVerificationRateLimited(PhoneVerificationError):
    pass


class PhoneVerificationUnavailable(PhoneVerificationError):
    pass


def _settings() -> tuple[str, str, str]:
    account_sid = os.getenv("SHADISYNC_TWILIO_ACCOUNT_SID", "").strip()
    auth_token = os.getenv("SHADISYNC_TWILIO_AUTH_TOKEN", "").strip()
    service_sid = os.getenv("SHADISYNC_TWILIO_VERIFY_SERVICE_SID", "").strip()
    if not account_sid or not auth_token or not service_sid:
        raise PhoneVerificationNotConfigured(
            "Phone verification is not configured. Set the Twilio Verify environment variables."
        )
    return account_sid, auth_token, service_sid


def ensure_configured() -> None:
    _settings()


def _post(url: str, data: dict[str, str], auth: tuple[str, str]) -> httpx.Response:
    try:
        response = httpx.post(url, data=data, auth=auth, timeout=httpx.Timeout(10.0, connect=3.0))
    except httpx.RequestError as exc:
        raise PhoneVerificationUnavailable("The phone verification service could not be reached.") from exc
    if response.status_code == 429:
        raise PhoneVerificationRateLimited("The phone verification service is temporarily rate-limiting requests.")
    if not response.is_success and response.status_code != 404:
        raise PhoneVerificationUnavailable("The phone verification service returned an error.")
    return response


def _response_data(response: httpx.Response) -> dict:
    try:
        data = response.json()
    except ValueError as exc:
        raise PhoneVerificationUnavailable("The phone verification service returned an invalid response.") from exc
    if not isinstance(data, dict):
        raise PhoneVerificationUnavailable("The phone verification service returned an invalid response.")
    return data


def start_verification(phone: str) -> None:
    account_sid, auth_token, service_sid = _settings()
    url = f"https://verify.twilio.com/v2/Services/{service_sid}/Verifications"
    response = _post(url, {"To": phone, "Channel": "sms"}, (account_sid, auth_token))
    if not response.is_success or _response_data(response).get("status") != "pending":
        raise PhoneVerificationUnavailable("The phone verification service could not start a code.")


def check_verification(phone: str, code: str) -> bool:
    account_sid, auth_token, service_sid = _settings()
    url = f"https://verify.twilio.com/v2/Services/{service_sid}/VerificationCheck"
    response = _post(url, {"To": phone, "Code": code}, (account_sid, auth_token))
    if response.status_code == 404:
        return False
    return _response_data(response).get("status") == "approved"
