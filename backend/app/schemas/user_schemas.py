import re
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_validator

# Each rule is a pattern plus the wording used in the error message, so the
# API can tell the user exactly what's missing instead of a vague "invalid
# password". The frontend shows the same list as a live checklist.
PASSWORD_RULES = [
    (r"[a-z]", "a lowercase letter"),
    (r"[A-Z]", "an uppercase letter"),
    (r"\d", "a number"),
    (r"[^A-Za-z0-9]", "a special character"),
]
PASSWORD_MIN_LENGTH = 8


def normalize_email(value: str) -> str:
    """Lower-cases and trims an address.

    Email local-parts are technically case-sensitive per RFC 5321, but no
    real provider treats them that way. Storing them as typed means
    "Aryan@x.com" and "aryan@x.com" become two accounts, and whoever
    registers second can never sign in to the first. Normalising at the
    schema boundary means every endpoint - register, login, OTP, reset -
    gets the same behaviour without each remembering to.
    """
    return value.strip().lower()


def check_password_strength(value: str) -> str:
    """Shared by every endpoint that accepts a NEW password.

    Defined once so registration, reset and change can never drift apart -
    a reset endpoint with weaker rules than registration is a real and
    common way for password policy to be quietly bypassed.
    """
    missing = [label for pattern, label in PASSWORD_RULES if not re.search(pattern, value)]
    if missing:
        raise ValueError("Password must contain " + ", ".join(missing))
    return value


class UserCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=128)

    @field_validator("password")
    @classmethod
    def password_is_strong(cls, value: str) -> str:
        return check_password_strength(value)

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -> str:
        return normalize_email(value)


class UserLogin(BaseModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -> str:
        return normalize_email(value)


class ProfileUpdate(BaseModel):
    # Ranges are deliberately wide but physiologically sane, so a typo
    # like a resting HR of 400 is rejected before it skews any maths.
    birth_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    resting_hr: Optional[int] = Field(default=None, ge=25, le=120)
    max_hr: Optional[int] = Field(default=None, ge=100, le=230)


class UserOut(BaseModel):
    # Response shape for a user: note there is NO password field here,
    # so a hash can never leak into an API response by accident.
    id: int
    name: str
    email: str
    # Non-null when the account is scheduled for deletion; the frontend
    # uses it to show the "cancel deletion" banner.
    delete_requested_at: Optional[datetime] = None

    # Optional physiology for heart-rate based effort estimates.
    birth_year: Optional[int] = None
    resting_hr: Optional[int] = None
    max_hr: Optional[int] = None

    # Lets FastAPI build this schema directly from a SQLAlchemy User object.
    model_config = {"from_attributes": True}


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    # Present since the refresh-token rollout. Optional so any client
    # written against the previous shape keeps parsing responses.
    refresh_token: Optional[str] = None
    expires_in: Optional[int] = None


class RefreshRequest(BaseModel):
    refresh_token: str


class LogoutRequest(BaseModel):
    # Optional: a client that only holds an access token can still log out,
    # it just leaves its refresh token to expire on its own.
    refresh_token: Optional[str] = None


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -> str:
        return normalize_email(value)


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=16, max_length=512)
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=128)

    @field_validator("new_password")
    @classmethod
    def password_is_strong(cls, value: str) -> str:
        return check_password_strength(value)


class PasswordChange(BaseModel):
    # Current password required even though the caller is authenticated:
    # a stolen access token must not be enough to seize an account.
    current_password: str
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=128)

    @field_validator("new_password")
    @classmethod
    def password_is_strong(cls, value: str) -> str:
        return check_password_strength(value)


class OTPVerify(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -> str:
        return normalize_email(value)

    # Exactly 6 digits - anything else is rejected before our code runs.
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class OTPResend(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def lowercase_email(cls, value: str) -> str:
        return normalize_email(value)


class AccountDelete(BaseModel):
    # Deleting an account requires re-entering the password, so a stolen
    # (still-valid) token alone can't destroy someone's data.
    password: str
