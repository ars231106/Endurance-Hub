"""The life of an account.

    Unverified --verify--> Active --request deletion--> Pending deletion
                             ^                             |        |
                             +------ cancel deletion ------+      purge
                                                                    v
                                                                 Purged

The state is derived from the columns, not stored beside them, so the two
can never disagree.
"""

from datetime import datetime, timedelta
from enum import Enum
from typing import Dict, Optional, Tuple

GRACE_PERIOD = timedelta(days=5)


class AccountState(Enum):
    UNVERIFIED = "unverified"
    ACTIVE = "active"
    PENDING_DELETION = "pending deletion"
    PURGED = "purged"


class AccountEvent(Enum):
    VERIFY = "verify"
    # A reset link proves ownership of the address as well as a code does.
    RESET_PASSWORD = "reset password"  # nosec B105 - the name of an event
    REQUEST_DELETION = "request deletion"
    CANCEL_DELETION = "cancel deletion"
    PURGE = "purge"


class IllegalTransition(Exception):
    def __init__(self, state: AccountState, event: AccountEvent) -> None:
        super().__init__(f"An account that is {state.value} cannot {event.value}")
        self.state, self.event = state, event


_S, _E = AccountState, AccountEvent
TRANSITIONS: Dict[Tuple[AccountState, AccountEvent], AccountState] = {
    (_S.UNVERIFIED, _E.VERIFY): _S.ACTIVE,
    (_S.UNVERIFIED, _E.RESET_PASSWORD): _S.ACTIVE,
    (_S.ACTIVE, _E.RESET_PASSWORD): _S.ACTIVE,
    (_S.ACTIVE, _E.REQUEST_DELETION): _S.PENDING_DELETION,
    (_S.PENDING_DELETION, _E.RESET_PASSWORD): _S.PENDING_DELETION,
    (_S.PENDING_DELETION, _E.CANCEL_DELETION): _S.ACTIVE,
    (_S.PENDING_DELETION, _E.PURGE): _S.PURGED,
}


def state_of(is_verified: bool, delete_requested_at: Optional[datetime]) -> AccountState:
    if delete_requested_at is not None:
        return AccountState.PENDING_DELETION
    return AccountState.ACTIVE if is_verified else AccountState.UNVERIFIED


def next_state(state: AccountState, event: AccountEvent) -> AccountState:
    try:
        return TRANSITIONS[state, event]
    except KeyError:
        raise IllegalTransition(state, event) from None


def purge_due(delete_requested_at: datetime, now: datetime) -> bool:
    return now >= delete_requested_at + GRACE_PERIOD
