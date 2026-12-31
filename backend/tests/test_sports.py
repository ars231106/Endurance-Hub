"""The sport registry, with no database or web framework involved."""

import re
from pathlib import Path

import pytest

from app.domain.sports import DISTANCE_SPORTS, SPORTS, sport_named


def test_a_distance_sport_requires_a_distance():
    assert SPORTS["run"].distance_to_store(5.0) == 5.0
    with pytest.raises(ValueError, match="'run' requires a distance in km"):
        SPORTS["run"].distance_to_store(None)


def test_a_duration_sport_never_keeps_one():
    assert SPORTS["yoga"].distance_to_store(5.0) is None


def test_an_unknown_legacy_name_is_duration_only():
    assert sport_named("zorbing").distance_to_store(5.0) is None


def test_the_frontend_lists_the_same_sports():
    html = (Path(__file__).resolve().parents[2] / "frontend" / "index.html").read_text("utf-8")
    listed = dict(re.findall(r'^\s*"?(\w+)"?:\s*\{[^\n]*?cat:\s*"(\w+)"', html, re.M))
    assert listed == {name: sport.category for name, sport in SPORTS.items()}
    assert {n for n, cat in listed.items() if cat == "distance"} == set(DISTANCE_SPORTS)
