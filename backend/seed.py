import os

from sqlalchemy import select
from sqlalchemy.orm import Session

from auth import hash_password
from models import User


def bootstrap_admin(db: Session) -> None:
    email = os.getenv("SHADISYNC_ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("SHADISYNC_ADMIN_PASSWORD", "")
    if not email and not password:
        return
    if not email or "@" not in email or len(password) < 12:
        raise RuntimeError(
            "Set SHADISYNC_ADMIN_EMAIL and a SHADISYNC_ADMIN_PASSWORD of at least 12 characters"
        )

    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        if existing.role != "admin":
            raise RuntimeError("The configured admin email already belongs to a non-admin account")
        return

    name = os.getenv("SHADISYNC_ADMIN_NAME", "Admin").strip() or "Admin"
    db.add(
        User(
            name=name,
            email=email,
            password_hash=hash_password(password),
            role="admin",
        )
    )
    db.commit()
