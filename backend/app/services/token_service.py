"""Signing and verifying tokens, behind an interface.

Only this module knows which JWT library is in use, so replacing it touches
one class. Token types, lifetimes and revocation are policy and stay in
auth_services.
"""

from typing import Optional, Protocol

import jwt

from app.config import settings

ALGORITHM = "HS256"


class TokenService(Protocol):
    def encode(self, claims: dict) -> str: ...

    def decode(self, token: str) -> Optional[dict]:
        """The claims, or None if the signature or expiry is invalid."""
        ...


class PyJwtTokenService:
    def __init__(self, secret_key: str):
        self._secret_key = secret_key

    def encode(self, claims: dict) -> str:
        return jwt.encode(claims, self._secret_key, algorithm=ALGORITHM)

    def decode(self, token: str) -> Optional[dict]:
        # Pinning `algorithms` is not optional: letting the token declare its
        # own allows an attacker to set it to "none" and present an unsigned
        # token as valid.
        try:
            return jwt.decode(
                token,
                self._secret_key,
                algorithms=[ALGORITHM],
                # PyJWT refuses tokens issued "in the future", so a second of
                # clock drift between two servers would reject a fresh login.
                options={"verify_iat": False},
            )
        except jwt.PyJWTError:
            return None


token_service: TokenService = PyJwtTokenService(settings.secret_key)
