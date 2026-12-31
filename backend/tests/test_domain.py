"""The rules of training and accounts, with no database and no web server."""
import ast
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.domain import account
from app.domain.account import AccountEvent, AccountState, IllegalTransition, next_state, state_of
from app.domain.events import ActivityDeleted, ActivityLogged, ActivityUpdated, EventBus
from app.domain.pacing import Effort, race_predictions
from app.domain.streaks import streaks
from app.services import activity_service

DAY = date(2026, 3, 10)


def test_the_domain_imports_no_framework():
    """What keeps these rules testable without a server or a database."""
    allowed = {"abc", "app", "collections", "dataclasses", "datetime", "enum", "logging", "math",
               "statistics", "typing"}
    for path in Path(account.__file__).parent.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text("utf-8"))):
            names = [node.module] if isinstance(node, ast.ImportFrom) else (
                [a.name for a in node.names] if isinstance(node, ast.Import) else [])
            for name in names:
                assert name.split(".")[0] in allowed, f"{path.name} imports {name}"
                assert not name.startswith("app.") or name.startswith("app.domain"), path.name


@pytest.mark.parametrize("ago, expected", [
    ([], (0, 0)),
    ([0], (1, 1)),
    ([1, 2], (2, 2)),          # today is not logged yet, so not broken
    ([2, 3, 4], (0, 3)),
    ([0, 0, 1, 5, 6, 7], (2, 3)),
])
def test_streaks(ago, expected):
    assert streaks([DAY - timedelta(days=n) for n in ago], DAY) == expected


class TestAccountLifecycle:
    def test_the_whole_life(self):
        state = state_of(False, None)
        for event, expected in [
            (AccountEvent.VERIFY, AccountState.ACTIVE),
            (AccountEvent.REQUEST_DELETION, AccountState.PENDING_DELETION),
            (AccountEvent.CANCEL_DELETION, AccountState.ACTIVE),
            (AccountEvent.REQUEST_DELETION, AccountState.PENDING_DELETION),
            (AccountEvent.PURGE, AccountState.PURGED),
        ]:
            state = next_state(state, event)
            assert state is expected

    @pytest.mark.parametrize("event", list(AccountEvent))
    def test_nothing_leaves_purged(self, event):
        with pytest.raises(IllegalTransition):
            next_state(AccountState.PURGED, event)

    def test_only_an_account_awaiting_deletion_can_be_purged(self):
        for state in AccountState:
            if state is not AccountState.PENDING_DELETION:
                with pytest.raises(IllegalTransition):
                    next_state(state, AccountEvent.PURGE)

    def test_the_grace_period_is_five_days(self):
        asked = datetime(2026, 1, 1, tzinfo=timezone.utc)
        assert not account.purge_due(asked, asked + timedelta(days=5, seconds=-1))
        assert account.purge_due(asked, asked + timedelta(days=5))


class TestRacePredictions:
    def predict(self, *runs):
        efforts = [Effort(i, sport, DAY, km, minutes) for i, (sport, km, minutes) in enumerate(runs)]
        return {p["race"]: p["predicted_min"] for p in race_predictions(efforts)}

    def test_riegel(self):
        # 10 km in 50:00 is 1:50:19 over a half by Riegel's own formula.
        assert self.predict(("run", 10, 50))["Half marathon"] == pytest.approx(110.3, abs=0.1)

    def test_a_longer_run_never_promises_a_faster_shorter_one(self):
        assert self.predict(("run", 20, 100))["5K"] == 25.0

    def test_a_short_run_says_nothing_about_a_marathon(self):
        got = self.predict(("run", 5, 25))
        assert got["10K"] and got["Marathon"] is None

    def test_only_running_counts(self):
        assert set(self.predict(("ride", 40, 80)).values()) == {None}

    def test_the_best_evidence_wins(self):
        assert self.predict(("run", 5, 30), ("run", 5, 25))["5K"] == 25.0


class MemoryUnitOfWork:
    """What the Unit of Work buys: the service runs on a dictionary."""

    def __init__(self):
        self.rows, self.events, self.published = {}, [], []
        self.activities = self

    def add(self, user_id, **fields):
        row = SimpleNamespace(id=len(self.rows) + 1, user_id=user_id, updated_at=None, **fields)
        self.rows[row.id] = row
        return row

    def get(self, user_id, activity_id, for_update=False):
        row = self.rows.get(activity_id)
        return row if row and row.user_id == user_id else None

    def delete(self, row):
        del self.rows[row.id]

    def record(self, event):
        self.events.append(event)

    def commit(self):
        self.published, self.events = self.published + self.events, []


class TestActivityService:
    RUN = {"activity_type": "run", "distance_km": 5.0, "duration_min": 30.0, "rpe": 5}

    @pytest.fixture
    def uow(self):
        return MemoryUnitOfWork()

    def test_every_change_is_announced_once_saved(self, uow):
        made = activity_service.log_session(uow, 1, self.RUN)
        activity_service.edit_session(uow, 1, made.id, {"rpe": 7})
        activity_service.delete_session(uow, 1, made.id)
        assert [type(e) for e in uow.published] == [ActivityLogged, ActivityUpdated, ActivityDeleted]

    def test_someone_elses_session_does_not_exist(self, uow):
        made = activity_service.log_session(uow, 1, self.RUN)
        with pytest.raises(activity_service.ActivityNotFound):
            activity_service.delete_session(uow, 2, made.id)
        assert made.id in uow.rows

    def test_a_stale_edit_is_refused_and_changes_nothing(self, uow):
        made = activity_service.log_session(uow, 1, self.RUN)
        with pytest.raises(activity_service.StaleActivity):
            activity_service.edit_session(uow, 1, made.id, {"rpe": 9}, 'W/"older"')
        assert made.rpe == 5

    def test_a_new_type_is_checked_against_the_old_distance(self, uow):
        made = activity_service.log_session(uow, 1, {**self.RUN, "activity_type": "yoga", "distance_km": None})
        with pytest.raises(activity_service.InvalidActivity):
            activity_service.edit_session(uow, 1, made.id, {"activity_type": "run"})
        assert made.activity_type == "yoga"


def test_a_failing_observer_does_not_fail_the_save():
    bus, heard = EventBus(), []

    def broken(event):
        raise RuntimeError("cache down")

    bus.subscribe(broken, ActivityLogged)
    bus.subscribe(heard.append, ActivityLogged)
    event = ActivityLogged(1, 2)
    bus.publish(event)
    bus.publish(ActivityDeleted(1, 2))  # nobody asked for these
    assert heard == [event]
