from sqlalchemy.orm import Session

from app.clock import as_aware, utcnow
from app.domain.account import (
    GRACE_PERIOD,
    AccountEvent,
    AccountState,
    next_state,
    purge_due,
    state_of,
)
from app.models.activity import Activity
from app.models.import_job import ImportJob
from app.models.otp import EmailOTP
from app.models.password_reset import PasswordReset
from app.models.user import User


def state(user: User) -> AccountState:
    return state_of(user.is_verified, user.delete_requested_at)


def advance(user: User, event: AccountEvent) -> AccountState:
    """Moves an account along its lifecycle, or raises IllegalTransition.

    The caller commits, so the move lands together with whatever caused it.
    """
    reached = next_state(state(user), event)
    if reached is AccountState.PENDING_DELETION:
        if user.delete_requested_at is None:
            user.delete_requested_at = utcnow()
    else:
        user.delete_requested_at = None
        user.is_verified = True
    if event is AccountEvent.RESET_PASSWORD:
        user.is_verified = True
    return reached


def purge_expired_accounts(db: Session) -> int:
    """Permanently deletes every account whose grace period has passed,
    along with all its data. Runs at startup and on each login."""
    now = utcnow()
    due = (
        db.query(User)
        .filter(User.delete_requested_at.isnot(None), User.delete_requested_at <= now - GRACE_PERIOD)
        .all()
    )
    purged = 0
    for user in due:
        # Asked again of the domain, because this is the one step that
        # cannot be undone.
        if not purge_due(as_aware(user.delete_requested_at), now):
            continue
        next_state(state(user), AccountEvent.PURGE)
        # Children first, so foreign-key constraints are never violated.
        # Codes and reset links are tied to the address, not the row.
        db.query(Activity).filter(Activity.user_id == user.id).delete()
        db.query(ImportJob).filter(ImportJob.user_id == user.id).delete()
        db.query(EmailOTP).filter(EmailOTP.email == user.email).delete()
        db.query(PasswordReset).filter(PasswordReset.email == user.email).delete()
        db.delete(user)
        purged += 1
    db.commit()
    return purged
