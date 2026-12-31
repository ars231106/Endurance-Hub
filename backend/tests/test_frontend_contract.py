"""The frontend keeps its own copy of the sport list and the response shapes.
TypeScript cannot see the Python side, so drift is caught here instead."""

import re
from pathlib import Path

import pytest

from app.domain.sports import DISTANCE_SPORTS, SPORTS
from app.schemas.activity_schemas import ActivityCreate, ActivityOut, ImportJobOut, RpeQuery
from app.schemas.user_schemas import ProfileUpdate, Token, UserOut

SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"


def interface(name):
    """{field: is_optional} for one interface in the frontend's types.ts."""
    source = (SRC / "api" / "types.ts").read_text("utf-8")
    body = re.search(rf"export interface {name} \{{(.*?)\}}", source, re.S).group(1)
    return {field: bool(mark) for field, mark in re.findall(r"(\w+)(\??):", body)}


def assert_matches(name, payload):
    fields = interface(name)
    assert set(payload) <= set(fields), name
    assert {f for f, optional in fields.items() if not optional} <= set(payload), name


def test_the_frontend_lists_the_same_sports():
    source = (SRC / "lib" / "sports.ts").read_text("utf-8")
    listed = dict(re.findall(r'^\s*"?(\w+)"?:\s*\{[^\n]*?cat:\s*"(\w+)"', source, re.M))
    assert listed == {name: sport.category for name, sport in SPORTS.items()}
    assert {n for n, cat in listed.items() if cat == "distance"} == set(DISTANCE_SPORTS)


@pytest.mark.parametrize("name, schema", [
    ("User", UserOut), ("ProfileUpdate", ProfileUpdate), ("Token", Token),
    ("Activity", ActivityOut), ("ActivityInput", ActivityCreate), ("RpeQuery", RpeQuery),
    ("ImportJob", ImportJobOut),
])
def test_the_frontend_has_the_same_fields(name, schema):
    assert set(interface(name)) == set(schema.model_fields)


# These endpoints declare no response model, so only a real answer shows
# their shape.
def test_the_analytics_answers_match_the_frontend(client, verified_user):
    headers = verified_user["headers"]

    def call(method, path, **kwargs):
        response = client.request(method, path, headers=headers, **kwargs)
        assert response.status_code < 300, response.text
        return response.json()

    run = {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 6}
    call("POST", "/activities", json=run)

    assert_matches("Summary", call("GET", "/analytics/summary"))
    assert_matches("Week", call("GET", "/analytics/weekly?weeks=1")[0])
    records = call("GET", "/analytics/records")
    assert_matches("Records", records)
    assert_matches("RecordEntry", records["best_pace"])
    race = call("GET", "/analytics/race-predictions")[0]
    assert_matches("RacePrediction", race)
    assert_matches("ThresholdBasis", race["based_on"])
    assert_matches("Streak", call("GET", "/analytics/streak"))
    assert_matches("LoadMetrics", call("GET", "/analytics/load-metrics"))
    thresholds = call("GET", "/analytics/thresholds")
    for sport in ("run", "swim"):  # one personal, one still the default
        assert_matches("Threshold", thresholds[sport])
    assert_matches("ThresholdBasis", thresholds["run"]["based_on"])

    pace = call("POST", "/activities/suggest-rpe", json={k: run[k] for k in run if k != "rpe"})
    assert pace["via"] == "pace"
    assert_matches("PaceBasis", pace["basis"])
    call("PUT", "/me/profile", json={"max_hr": 190})
    hr = call("POST", "/activities/suggest-rpe", json={"activity_type": "yoga", "avg_hr": 120})
    assert hr["via"] == "hr"
    assert_matches("HrBasis", hr["basis"])
