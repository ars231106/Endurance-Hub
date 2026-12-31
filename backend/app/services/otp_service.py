import secrets
from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.clock import as_aware, utc_in, utcnow
from app.models.otp import EmailOTP


@dataclass(frozen=True)
class OtpPolicy:
    """The rules for a code, in one place so the email can't contradict them."""

    lifetime_minutes: int = 10
    max_attempts: int = 5
    resend_cooldown_seconds: int = 60


OTP_POLICY = OtpPolicy()


def issue_otp(db: Session, email: str, policy: OtpPolicy = OTP_POLICY) -> str:
    # One active code per email: delete old ones so a resend invalidates
    # any previous (possibly intercepted) code.
    db.query(EmailOTP).filter(EmailOTP.email == email).delete()

    # secrets (not random) - cryptographically unpredictable digits.
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(EmailOTP(
        email=email,
        code=code,
        expires_at=utc_in(minutes=policy.lifetime_minutes),
    ))
    db.commit()
    return code


def seconds_until_resend_allowed(
    db: Session, email: str, policy: OtpPolicy = OTP_POLICY
) -> int:
    otp = db.query(EmailOTP).filter(EmailOTP.email == email).first()
    if otp is None or otp.created_at is None:
        return 0
    elapsed = (utcnow() - as_aware(otp.created_at)).total_seconds()
    return max(0, int(policy.resend_cooldown_seconds - elapsed))


def check_otp(db: Session, email: str, code: str, policy: OtpPolicy = OTP_POLICY) -> str:
    """Returns 'ok', 'expired', 'locked', or 'wrong'."""
    otp = db.query(EmailOTP).filter(EmailOTP.email == email).first()
    if otp is None or utcnow() > as_aware(otp.expires_at):
        return "expired"
    # Read before the commit below expires the row: a resend may delete it.
    otp_id, expected = otp.id, otp.code

    # Claim an attempt BEFORE comparing, with the limit inside the UPDATE.
    # Checking and incrementing separately let simultaneous guesses all read
    # the same count and all get past the limit.
    claimed = (
        db.query(EmailOTP)
        .filter(EmailOTP.id == otp_id, EmailOTP.attempts < policy.max_attempts)
        .update({EmailOTP.attempts: EmailOTP.attempts + 1}, synchronize_session=False)
    )
    db.commit()
    if not claimed:
        return "locked"

    # Constant-time compare: a plain != leaks how many leading digits
    # matched through timing, which narrows a 6-digit space fast.
    if not secrets.compare_digest(expected, code):
        return "wrong"

    # Success: the code is single-use, so remove it immediately.
    db.query(EmailOTP).filter(EmailOTP.email == email).delete()
    db.commit()
    return "ok"
