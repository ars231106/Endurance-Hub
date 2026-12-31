"""The metric registry: the maths with no database, then the endpoint."""

import pytest

from app.domain.metrics import METRICS, TrainingHistory


def history(week, earlier=0.0, days=60, km=()):
    return TrainingHistory(
        daily_load=tuple(week) + (earlier,) * 21,
        daily_km=tuple(km) + (0.0,) * (28 - len(km)),
        history_days=days,
    )


@pytest.mark.parametrize("today_load, expected", [
    (70, (0.4, "detraining")),
    (210, (1.0, "optimal")),
    (300, (1.29, "optimal")),
    (350, (1.43, "elevated")),
    (400, (1.55, "spike")),
])
def test_acwr_bands(today_load, expected):
    # 21 earlier days at 30 put 630 in the window before this week starts.
    assert METRICS["acwr"].compute(history([today_load] + [0] * 6, earlier=30)) == expected


def test_acwr_needs_two_weeks_of_history():
    assert METRICS["acwr"].compute(history([100] * 7, 100, days=13)) == (None, "building baseline")
    assert METRICS["acwr"].compute(history([100] * 7, 100, days=14)).value == 1.0


@pytest.mark.parametrize("week, expected", [
    ([0] * 7, (None, "no training logged this week")),
    ([100, 100, 0, 0, 0, 0, 0], (None, "needs 3+ training days")),
    ([100] * 7, (5.0, "too uniform")),
    ([300, 0, 100, 0, 200, 0, 0], (0.76, "good variation")),
])
def test_monotony(week, expected):
    assert METRICS["monotony"].compute(history(week)) == expected


def test_strain_is_load_times_monotony_and_explains_its_absence():
    assert METRICS["strain"].compute(history([100] * 7)).value == 3500
    assert METRICS["strain"].compute(history([0] * 7)) == (None, "no training logged this week")


def test_mileage_counts_only_the_last_seven_days():
    assert METRICS["mileage"].compute(history([0] * 7, km=[5.0] * 8)).value == 35.0


def test_the_endpoint_serves_every_registered_metric(client, verified_user):
    h = verified_user["headers"]
    client.post("/activities", headers=h, json={
        "activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 5})
    card = client.get("/analytics/load-metrics", headers=h).json()
    for name in METRICS:
        body = client.get(f"/analytics/{name}", headers=h).json()
        assert body["name"] == name
        if name in card:
            assert body["value"] == card[name]
    assert client.get("/analytics/mileage", headers=h).json()["value"] == 5.0


def test_an_unknown_metric_is_404_and_a_metric_needs_a_login(client, verified_user):
    assert client.get("/analytics/bogus", headers=verified_user["headers"]).status_code == 404
    assert client.get("/analytics/acwr").status_code == 401
