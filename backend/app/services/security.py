"""Password hashing, behind an interface.

Only BcryptHasher knows which library is in use, so replacing it touches
one class and no endpoint.
"""

from typing import Protocol

import bcrypt

# bcrypt only ever uses the first 72 bytes. Version 5 raises on longer input
# where older ones ignored the rest, and we accept 128 characters, so without
# this cut anyone with a long password could no longer log in.
MAX_BCRYPT_BYTES = 72


class PasswordHasher(Protocol):
    def hash(self, password: str) -> str: ...

    def verify(self, password: str, password_hash: str) -> bool: ...


def _to_bytes(password: str) -> bytes:
    return password.encode()[:MAX_BCRYPT_BYTES]


class BcryptHasher:
    def hash(self, password: str) -> str:
        return bcrypt.hashpw(_to_bytes(password), bcrypt.gensalt()).decode()

    def verify(self, password: str, password_hash: str) -> bool:
        return bcrypt.checkpw(_to_bytes(password), password_hash.encode())


password_hasher: PasswordHasher = BcryptHasher()


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return password_hasher.verify(plain_password, hashed_password)
