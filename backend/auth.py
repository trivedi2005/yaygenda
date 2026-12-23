import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from models import User

APP_ENV = os.getenv("SHADISYNC_ENV", "development").strip().lower()
SECRET_KEY = os.getenv("SHADISYNC_SECRET", "").strip()
if APP_ENV not in ("development", "test", "production"):
    raise RuntimeError("SHADISYNC_ENV must be development, test, or production")
if APP_ENV == "production" and len(SECRET_KEY) < 32:
    raise RuntimeError("Set SHADISYNC_SECRET to a random value of at least 32 characters in production")
if not SECRET_KEY:
    SECRET_KEY = "local-dev-key-change-before-deployment"
ALGORITHM = "HS256"
TOKEN_MINUTES = 60
PASSWORD_ITERATIONS = 600_000


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PASSWORD_ITERATIONS)
    return f"pbkdf2_sha256${PASSWORD_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, iterations, salt, digest = stored.split("$")
        if scheme != "pbkdf2_sha256":
            return False
        iteration_count = int(iterations)
        if not 100_000 <= iteration_count <= 1_000_000:
            return False
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt), iteration_count
        )
        return hmac.compare_digest(actual.hex(), digest)
    except (ValueError, TypeError):
        return False


def create_access_token(user: User) -> str:
    expires = datetime.now(timezone.utc) + timedelta(minutes=TOKEN_MINUTES)
    return jwt.encode(
        {"sub": str(user.id), "role": user.role, "ver": user.token_version, "exp": expires},
        SECRET_KEY,
        algorithm=ALGORITHM,
    )


def user_from_token(token: str, db: Session) -> User:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account not found")
    if payload.get("ver", 0) != user.token_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has expired; sign in again")
    return user
