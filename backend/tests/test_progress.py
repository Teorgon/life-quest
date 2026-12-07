from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from test_api import API, WRITE, client, create

from app.models import Habit
from app.periods import habit_summary

FIXED = datetime(2028, 2, 29, 1, tzinfo=UTC)


def add(client, collection, **fields):
    response = client.post(
        f"{API}/{collection}",
        headers={**WRITE, "Idempotency-Key": str(uuid4())},
        json=fields,
    )
    assert response.status_code == 201
    return response.json()


def owned(client, collection, identifier):
    return next(
        row
        for row in client.get(f"{API}/{collection}").json()
        if row["id"] == identifier
    )


def write(client, path, **payload):
    return client.put(f"{API}/{path}", headers=WRITE, json=payload)


def test_goal_lifecycle_and_isolation():
    with client("demo-a") as first, client("demo-b") as second:
        goal = add(first, "goals", title="Learning")
        destination = add(first, "goals", title="Next")
        id_ = goal["id"]
        assert goal["percent"] is None
        assert second.get(f"{API}/goals/{id_}").status_code == 404
        assert (
            write(
                second, f"goals/{id_}", title="Unknown", version=1, status="active"
            ).status_code
            == 404
        )
        assert create(second, title="Invalid", goal_id=id_).status_code == 422
        result = create(first, title="Step", goal_id=id_).json()
        task = f"tasks/{result['id']}"
        assert first.get(f"{API}/goals/{id_}").json()["tasks"][0]["id"] == result["id"]
        assert (
            write(
                first, f"goals/{id_}", title="Renamed", status="achieved", version=1
            ).status_code
            == 409
        )
        assert (
            write(
                first,
                f"goals/{id_}",
                title="Renamed",
                status="achieved",
                version=1,
                confirm_incomplete=True,
            ).status_code
            == 200
        )
        assert owned(first, "goals", id_)["title"] == "Renamed"
        assert owned(first, "goals", id_)["percent"] == 0
        assert (
            write(
                first, task, title="Step", status="done", version=1, goal_id=id_
            ).status_code
            == 200
        )
        assert owned(first, "goals", id_)["percent"] == 100
        assert (
            write(
                first, task, title="Step", status="todo", version=2, goal_id=id_
            ).status_code
            == 200
        )
        assert owned(first, "goals", id_)["percent"] == 0
        assert (
            write(
                first, task, title="Step", version=3, goal_id=destination["id"]
            ).status_code
            == 200
        )
        assert owned(first, "goals", id_)["percent"] is None
        assert owned(first, "goals", destination["id"])["total"] == 1
        assert (
            write(first, task, title="Step", version=4, goal_id=None).status_code == 200
        )
        assert owned(first, "goals", destination["id"])["total"] == 0
        assert (
            write(
                first, task, title="Step", version=5, goal_id=destination["id"]
            ).status_code
            == 200
        )
        assert (
            first.delete(
                f"{API}/{task}", params={"version": 6}, headers=WRITE
            ).status_code
            == 204
        )
        assert owned(first, "goals", destination["id"])["percent"] is None
        assert (
            write(
                first, f"goals/{id_}", title="Renamed", status="archived", version=2
            ).status_code
            == 200
        )
        assert (
            create(first, title="No new archived steps", goal_id=id_).status_code == 422
        )


def test_habit_idempotency_versions_and_archive(monkeypatch):
    monkeypatch.setattr("app.progress.now", lambda: FIXED)
    with client("demo-a") as first, client("demo-b") as second:
        key = str(uuid4())
        payload = {
            "title": "Leap",
            "start_date": "2028-02-27",
            "mode": "weekly",
            "weekdays": 2,
        }
        url = f"{API}/habits"
        headers = {**WRITE, "Idempotency-Key": key}
        row = first.post(url, headers=headers, json=payload).json()
        assert first.post(url, headers=headers, json=payload).json() == row
        id_ = row["id"]
        path = f"habits/{id_}/marks/2028-02-29"
        assert (
            write(
                first, path, done=True, version=1, expected_today="2028-02-28"
            ).status_code
            == 409
        )
        assert write(second, path, done=True, version=1).status_code == 404
        assert (
            write(
                first, f"habits/{id_}/marks/2028-03-01", done=True, version=1
            ).status_code
            == 422
        )
        assert (
            write(
                first, f"habits/{id_}/marks/2028-02-28", done=True, version=1
            ).status_code
            == 422
        )
        with client("demo-a") as peer, ThreadPoolExecutor(max_workers=2) as pool:
            writes = [
                pool.submit(write, browser, path, done=True, version=1)
                for browser in (first, peer)
            ]
            assert all(
                item.result().json() == {"version": 2, "done": True} for item in writes
            )
        assert owned(first, "habits", id_)["marked"] == ["2028-02-29"]
        assert write(first, path, done=False, version=1).status_code == 409
        assert write(first, path, done=False, version=2).json()["version"] == 3
        assert owned(first, "habits", id_)["marked"] == []
        assert (
            write(
                first,
                f"habits/{id_}",
                **{**payload, "title": "Edited"},
                version=3,
                archived=True,
            ).status_code
            == 200
        )
        assert owned(first, "habits", id_)["archived_on"] == "2028-02-29"
        assert write(first, path, done=True, version=4).status_code == 422
        assert all(row["id"] != id_ for row in second.get(url).json())


def test_weekday_series_grace_gaps_and_empty():
    habit = Habit(start_date=date(2028, 2, 21), mode="weekly", weekdays=1 | 2)
    marks = {date(2028, 2, 21), date(2028, 2, 22), date(2028, 2, 28), date(2028, 3, 1)}
    report = habit_summary(habit, marks, date(2028, 2, 29))
    assert report["current_streak"] == report["best_streak"] == 3
    assert report["lifetime"] == {"count": 3, "scheduled": 4, "percent": 75}
    assert habit_summary(habit, marks, date(2028, 3, 1))["current_streak"] == 0
    assert habit_summary(habit, marks, date(2028, 2, 20))["lifetime"]["percent"] is None
    habit.archived_on = date(2028, 2, 28)
    assert habit_summary(habit, marks, date(2028, 3, 31))["lifetime"]["scheduled"] == 3


def test_actual_habit_has_counts_only():
    habit = Habit(start_date=date(2028, 2, 20), mode="actual", weekdays=0)
    report = habit_summary(
        habit,
        {date(2028, 2, 21), date(2028, 2, 28), date(2028, 3, 1)},
        date(2028, 2, 29),
    )
    assert report["current_streak"] is None
    assert report["best_streak"] is None
    assert report["last7"] == {"count": 1, "scheduled": None, "percent": None}
    assert report["last30"]["count"] == 2


def test_statistics_with_stable_calendar_date(monkeypatch):
    monkeypatch.setattr("app.main.now", lambda: FIXED)
    monkeypatch.setattr("app.progress.now", lambda: FIXED)
    from zoneinfo import ZoneInfo

    monkeypatch.setattr(
        "app.main.account_zone", lambda *_: ZoneInfo("America/Los_Angeles")
    )
    with client("demo-a") as first, client("demo-b") as second:
        before = first.get(f"{API}/statistics").json()
        peer_before = second.get(f"{API}/statistics").json()
        assert (
            create(
                first, title="Finished", status="done", due_date="2028-02-29"
            ).status_code
            == 201
        )
        stats = first.get(f"{API}/statistics").json()
        assert stats["today"]["done"] == before["today"]["done"] + 1
        assert stats["week"]["start"] == "2028-02-28"
        assert (
            stats["week"]["daily"][0]["count"]
            == before["week"]["daily"][0]["count"] + 1
        )
        assert stats["week"]["daily"][1] == before["week"]["daily"][1]
        assert second.get(f"{API}/statistics").json() == peer_before


@pytest.mark.parametrize(
    "zone, expected",
    [
        ("America/Los_Angeles", "2028-02-28"),
        ("Asia/Tokyo", "2028-02-29"),
    ],
)
def test_local_habit_dates_are_stored_without_rewriting(monkeypatch, zone, expected):
    from zoneinfo import ZoneInfo

    monkeypatch.setattr("app.progress.now", lambda: FIXED)
    monkeypatch.setattr("app.progress.account_zone", lambda *_: ZoneInfo(zone))
    with client("demo-a") as first:
        row = add(first, "habits", title="Zone", start_date="2028-02-27")
        id_ = row["id"]
        assert owned(first, "habits", id_)["today"] == expected
        assert (
            write(
                first, f"habits/{id_}/marks/{expected}", done=True, version=1
            ).status_code
            == 200
        )
        monkeypatch.setattr(
            "app.progress.account_zone", lambda *_: ZoneInfo("Pacific/Honolulu")
        )
        assert owned(first, "habits", id_)["marked"] == [expected]
