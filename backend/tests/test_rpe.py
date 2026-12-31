"""RPE suggestions: the estimators alone, then the endpoint."""

import pytest

from app.domain.rpe import Athlete, Session, suggest_rpe


@pytest.mark.parametrize("hr, rpe", [(60, 1), (125, 5), (138, 6), (190, 10), (200, 10)])
def test_heart_rate_reserve_comes_first(hr, rpe):
    athlete = Athlete(recorded_max_hr=190, resting_hr=60, threshold_pace=5.0)
    found = suggest_rpe(Session(50, 10, hr), athlete)
    assert (found.rpe, found.basis["method"]) == (rpe, "heart rate reserve")


@pytest.mark.parametrize("athlete", [
    Athlete(recorded_max_hr=200),
    # A resting rate at or above the max cannot be a real reserve.
    Athlete(recorded_max_hr=200, resting_hr=200),
])
def test_percent_of_max_without_a_usable_resting_rate(athlete):
    found = suggest_rpe(Session(avg_hr=160), athlete)
    assert (found.rpe, found.basis) == (
        6, {"method": "% of max HR", "percent": 80, "max_hr": 200})


def test_max_heart_rate_is_estimated_from_age():
    assert Athlete(age=30).max_hr == 187
    assert Athlete(age=30, recorded_max_hr=195).max_hr == 195
    assert Athlete().max_hr is None


@pytest.mark.parametrize("athlete, hr", [
    (Athlete(threshold_pace=5.0), 150),  # no max on file
    (Athlete(recorded_max_hr=180, threshold_pace=5.0), 191),  # not believable
    (Athlete(recorded_max_hr=180, threshold_pace=5.0), None),
])
def test_pace_is_the_fallback(athlete, hr):
    found = suggest_rpe(Session(50, 10, hr), athlete)
    assert (found.rpe, found.via, found.basis["intensity"]) == (9, "pace", 1.0)


@pytest.mark.parametrize("session, pace", [
    (Session(50, 10), None),
    (Session(None, 10), 5.0),
    (Session(50, None), 5.0),
    (Session(1, 0.2), 5.0),
])
def test_nothing_to_go_on_means_no_suggestion(session, pace):
    assert suggest_rpe(session, Athlete(threshold_pace=pace)) is None


def test_the_endpoint_uses_the_athletes_own_profile_and_threshold(client, verified_user):
    h = verified_user["headers"]

    def ask(**body):
        return client.post("/activities/suggest-rpe", headers=h, json=body)

    run = {"activity_type": "run", "distance_km": 10, "duration_min": 55}
    assert ask(**run).json()["basis"] == {"intensity": 1.0, "threshold_pace": 5.5}
    client.post("/activities", headers=h, json={**run, "duration_min": 50, "rpe": 8})
    assert ask(**run).json()["basis"]["threshold_pace"] == 5.0

    assert ask(activity_type="yoga", duration_min=60, avg_hr=125).json() is None
    client.put("/me/profile", headers=h, json={"max_hr": 190, "resting_hr": 60})
    assert ask(activity_type="yoga", duration_min=60, avg_hr=125).json()["rpe"] == 5
    assert ask(**run, avg_hr=138).json()["via"] == "hr"


def test_the_endpoint_needs_a_login_and_survives_odd_input(client, verified_user):
    assert client.post("/activities/suggest-rpe", json={"activity_type": "run"}).status_code == 401
    h = verified_user["headers"]
    for body, code in [
        ({"activity_type": "zorbing", "distance_km": 5, "duration_min": 30}, 200),
        ({"activity_type": "run", "distance_km": 1000, "duration_min": 0.1}, 200),
        ({"activity_type": "run", "distance_km": 5, "duration_min": 0}, 422),
    ]:
        assert client.post("/activities/suggest-rpe", headers=h, json=body).status_code == code
