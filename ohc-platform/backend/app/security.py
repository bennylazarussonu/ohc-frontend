import hashlib
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

hasher = PasswordHasher()
DUMMY_HASH = hasher.hash(secrets.token_urlsafe(32))


def hash_password(password: str) -> str:
    return hasher.hash(password)


def verify_password(password: str, digest: str) -> bool:
    try:
        return hasher.verify(digest, password)
    except (VerificationError, InvalidHashError):
        return False


def new_token() -> str:
    return secrets.token_urlsafe(48)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def cookie_name(audience: str) -> str:
    return f"ohc_{audience}_session"


PERMISSIONS = {
    "ADMIN": [
        "organisation:read",
        "users:manage",
        "audit:read",
        "workers:read",
        "workers:create",
        "workers:update",
        "workers:manage",
    ],
    "DOCTOR": ["organisation:read", "workers:read", "workers:create", "workers:update"],
    "EMPLOYEE": ["organisation:read", "workers:read", "workers:create"],
}
