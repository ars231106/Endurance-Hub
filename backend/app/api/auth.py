import logging
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import utcnow
from app.config import settings
from app.databases.database import get_db
from app.dependencies import get_current_token_payload, get_current_user, get_uow
from app.domain.account import AccountEvent, AccountState
from app.models.user import User
from app.schemas.user_schemas import (
    AccountDelete,
    LogoutRequest,
    OTPResend,
    OTPVerify,
    PasswordChange,
    PasswordResetConfirm,
    PasswordResetRequest,
    ProfileUpdate,
    RefreshRequest,
    Token,
    UserCreate,
    UserLogin,
    UserOut,
)
from app.services import account_service, rate_limit
from app.services.auth_services import (
    REFRESH,
    create_token_pair,
    decode_token,
    end_all_sessions,
    refresh_token_spent,
    revoke_token,
    session_ended,
    spend_refresh_token,
)
from app.services.email_service import send_otp_email, send_password_reset_email
from app.services.otp_service import check_otp, issue_otp, seconds_until_resend_allowed
from app.services.password_reset_service import consume_reset_token, issue_reset_token
from app.services.security import check_password, hash_password, verify_password
from app.unit_of_work import UnitOfWork

log = logging.getLogger(__name__)
router = APIRouter(tags=["auth"])


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(user: UserCreate, request: Request, db: Session = Depends(get_db)):
    rate_limit.enforce(request, "register", user.email)

    # Check for duplicates first so the client gets a clear 409
    # instead of a raw database "unique constraint" crash.
    if db.query(User).filter(User.email == user.email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        )

    # Account starts unverified; only the bcrypt hash is stored.
    new_user = User(
        name=user.name,
        email=user.email,
        password_hash=hash_password(user.password),
        is_verified=False,
    )
    db.add(new_user)
    try:
        db.commit()
    except IntegrityError:
        # A second click got here between the check above and this insert.
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        ) from None
    db.refresh(new_user)

    # Committed before the email goes out: delivery must never be able to
    # turn a successful registration into a failed request.
    send_otp_email(new_user.email, issue_otp(db, new_user.email))
    log.info("user registered", extra={"user_id": new_user.id})
    return new_user


@router.post("/verify-email", response_model=Token)
def verify_email(payload: OTPVerify, request: Request, db: Session = Depends(get_db)):
    rate_limit.enforce(request, "otp_verify", payload.email)

    user = db.query(User).filter(User.email == payload.email).first()
    if user is None:
        raise HTTPException(status_code=404, detail="No account with that email")
    if user.is_verified:
        raise HTTPException(status_code=400, detail="Email already verified")

    result = check_otp(db, payload.email, payload.code)
    errors = {
        "expired": "Code expired - request a new one",
        "locked": "Too many wrong attempts - request a new code",
        "wrong": "Incorrect code",
    }
    if result != "ok":
        raise HTTPException(status_code=400, detail=errors[result])

    # Verified! Log them straight in so the flow feels seamless.
    account_service.advance(user, AccountEvent.VERIFY)
    db.commit()
    return create_token_pair(user.email)


@router.post("/resend-otp")
def resend_otp(payload: OTPResend, request: Request, db: Session = Depends(get_db)):
    rate_limit.enforce(request, "otp_resend", payload.email)

    user = db.query(User).filter(User.email == payload.email).first()
    if user is None:
        raise HTTPException(status_code=404, detail="No account with that email")
    if user.is_verified:
        raise HTTPException(status_code=400, detail="Email already verified")

    # 60-second cooldown so the endpoint can't be used to spam inboxes.
    wait = seconds_until_resend_allowed(db, payload.email)
    if wait > 0:
        raise HTTPException(status_code=429, detail=f"Wait {wait}s before resending")

    send_otp_email(user.email, issue_otp(db, user.email))
    return {"message": "Verification code sent"}


@router.post("/login", response_model=Token)
def login(credentials: UserLogin, request: Request, db: Session = Depends(get_db)):
    # Before the password check, so a brute-force attempt is rejected
    # without paying bcrypt's cost - the limiter protects the CPU as much
    # as it protects the account.
    rate_limit.enforce(request, "login", credentials.email)

    # Opportunistic cleanup: accounts past their 5-day grace period are
    # permanently removed here (and at startup) - no cron job needed.
    account_service.purge_expired_accounts(db)

    user = db.query(User).filter(User.email == credentials.email).first()

    # Same vague 401 for "no such user" and "wrong password", so an
    # attacker can't probe which emails have accounts.
    stored_hash = user.password_hash if user else None
    if not check_password(credentials.password, stored_hash) or user is None:
        log.info("failed login", extra={"ip": rate_limit.client_ip(request)})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )

    # Correct password but unverified email -> 403 tells the frontend
    # to switch to the OTP screen.
    if not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email not verified",
        )

    log.info("login", extra={"user_id": user.id})
    return create_token_pair(user.email)


@router.post("/refresh", response_model=Token)
def refresh(payload: RefreshRequest, db: Session = Depends(get_db)):
    """Exchanges a refresh token for a new pair, and burns the old one.

    Rotation is the point: if a refresh token is stolen and replayed, the
    legitimate client's next refresh fails, so silent theft turns into a
    visible logout instead of indefinite access.
    """
    claims = decode_token(payload.refresh_token, REFRESH)
    if claims is None or refresh_token_spent(db, claims):
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token")

    # The account must still exist and still be usable.
    user = db.query(User).filter(User.email == claims["sub"]).first()
    if user is None or not user.is_verified or session_ended(user, claims):
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token")

    if not spend_refresh_token(db, claims):
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token")
    return create_token_pair(user.email)


@router.post("/logout")
def logout(
    payload: Optional[LogoutRequest] = None,
    claims: dict = Depends(get_current_token_payload),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Ends this session.

    Revoking the access token alone is not enough: the refresh token would
    still be live, so "logging out" would last thirty minutes and then the
    client could quietly let itself back in. The client sends both.
    """
    revoked = revoke_token(claims)

    if payload is not None and payload.refresh_token:
        refresh_claims = decode_token(payload.refresh_token, REFRESH)
        # Only this user's own refresh token - a caller must not be able to
        # revoke someone else's session by sending their token.
        if refresh_claims and refresh_claims.get("sub") == current_user.email:
            spend_refresh_token(db, refresh_claims)

    return {
        "message": "Logged out",
        # Honest about the degraded mode rather than silently pretending.
        "immediate": revoked,
    }


@router.post("/logout-all")
def logout_all(
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    """Invalidates every token issued to this account before now."""
    end_all_sessions(current_user)
    db.commit()
    log.info("logout all devices", extra={"user_id": current_user.id})
    return {"message": "Logged out on all devices", "immediate": True}


# --- password reset -------------------------------------------------------

@router.post("/forgot-password", status_code=status.HTTP_202_ACCEPTED)
def forgot_password(
    payload: PasswordResetRequest,
    request: Request,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Starts a reset. Always answers the same way.

    Returning 404 for an unknown address would turn this endpoint into a
    free account-enumeration oracle, so the response is identical whether
    or not the email exists - only the side effect differs.
    """
    rate_limit.enforce(request, "password_reset", payload.email)

    user = db.query(User).filter(User.email == payload.email).first()
    # Accounts awaiting deletion too: cancelling needs a login, so refusing
    # them a new password would make a forgotten one fatal.
    if user is not None:
        token = issue_reset_token(db, user.email, rate_limit.client_ip(request))
        link = f"{_frontend_base(request)}/?reset={token}"
        # After the response: waiting for the mail provider made a known
        # address answer noticeably slower than an unknown one.
        background.add_task(send_password_reset_email, user.email, link)
        log.info("password reset requested", extra={"user_id": user.id})

    return {"message": "If that email has an account, a reset link is on its way."}


@router.post("/reset-password", response_model=Token)
def reset_password(payload: PasswordResetConfirm, request: Request, db: Session = Depends(get_db)):
    rate_limit.enforce(request, "password_reset")

    email, result = consume_reset_token(db, payload.token)
    errors = {
        "invalid": "That reset link is not valid",
        "expired": "That reset link has expired - request a new one",
        "used": "That reset link has already been used",
    }
    if result != "ok":
        raise HTTPException(status_code=400, detail=errors[result])

    user = db.query(User).filter(User.email == email).first()
    if user is None:
        raise HTTPException(status_code=400, detail=errors["invalid"])

    user.password_hash = hash_password(payload.new_password)
    # Resetting a password almost always means "someone may have had
    # access". Every existing session dies, including the attacker's.
    end_all_sessions(user)
    account_service.advance(user, AccountEvent.RESET_PASSWORD)
    db.commit()

    log.info("password reset completed", extra={"user_id": user.id})
    return create_token_pair(user.email)


@router.post("/me/change-password", response_model=Token)
def change_password(
    payload: PasswordChange,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rate_limit.enforce(request, "password_reset", current_user.email)

    if not verify_password(payload.current_password, current_user.password_hash):
        # Not 401: that means "your session is over", and clients act on it
        # by logging the user out over a typo.
        raise HTTPException(status_code=403, detail="Current password is incorrect")

    current_user.password_hash = hash_password(payload.new_password)
    end_all_sessions(current_user)
    db.commit()

    # Old sessions are gone, including this one, so issue a fresh pair.
    return create_token_pair(current_user.email)


# --- profile --------------------------------------------------------------

@router.get("/me", response_model=UserOut)
def read_me(current_user: User = Depends(get_current_user)):
    # get_current_user already verified the token and loaded the user;
    # by the time this body runs, authentication is guaranteed.
    return current_user


@router.put("/me/profile", response_model=UserOut)
def update_profile(
    payload: ProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # exclude_unset so omitting a field leaves it alone, while explicitly
    # sending null clears it (useful for removing a bad max-HR override).
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(current_user, field, value)
    db.commit()
    db.refresh(current_user)
    return current_user


@router.get("/me/export")
def export_my_data(
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
):
    """Everything this service holds about the caller, as JSON.

    Data portability is a legal requirement in several jurisdictions and
    a reasonable thing to offer regardless. It also makes the deletion
    feature honest: a user can take their training history with them
    before erasing the account, rather than choosing between the two.
    """
    activities = uow.activities.all_oldest_first(current_user.id)
    return {
        "exported_at": utcnow().isoformat(),
        "account": {
            "name": current_user.name,
            "email": current_user.email,
            "verified": current_user.is_verified,
            "birth_year": current_user.birth_year,
            "resting_hr": current_user.resting_hr,
            "max_hr": current_user.max_hr,
            "deletion_requested_at": (
                current_user.delete_requested_at.isoformat()
                if current_user.delete_requested_at else None
            ),
        },
        "activities": [
            {
                "date": a.date.isoformat(),
                "activity_type": a.activity_type,
                "distance_km": a.distance_km,
                "duration_min": a.duration_min,
                "rpe": a.rpe,
                "avg_hr": a.avg_hr,
                "notes": a.notes,
            }
            for a in activities
        ],
        "activity_count": len(activities),
    }


@router.post("/me/delete", response_model=UserOut)
def request_account_deletion(
    payload: AccountDelete,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Password re-entry required: a leaked token alone must not be able
    # to schedule the destruction of someone's account.
    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Incorrect password")
    if account_service.state(current_user) is AccountState.PENDING_DELETION:
        raise HTTPException(status_code=400, detail="Deletion already scheduled")

    # Soft delete: mark now, purge permanently after the grace period so an
    # accidental click is recoverable.
    account_service.advance(current_user, AccountEvent.REQUEST_DELETION)
    db.commit()
    db.refresh(current_user)
    log.info("account deletion requested", extra={"user_id": current_user.id})
    return current_user


@router.post("/me/cancel-deletion", response_model=UserOut)
def cancel_account_deletion(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if account_service.state(current_user) is not AccountState.PENDING_DELETION:
        raise HTTPException(status_code=400, detail="No deletion scheduled")

    account_service.advance(current_user, AccountEvent.CANCEL_DELETION)
    db.commit()
    db.refresh(current_user)
    return current_user


def _frontend_base(request: Request) -> str:
    """Where reset links should point.

    Prefers an explicitly configured origin. Falling back to the request's
    own host is safe here only because the frontend is served by this same
    app; if they ever separate, PUBLIC_BASE_URL must be set, otherwise a
    spoofed Host header could redirect reset links to an attacker.
    """
    if settings.cors_origins:
        return settings.cors_origins[0].rstrip("/")
    return str(request.base_url).rstrip("/")
