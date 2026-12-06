import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import engine
from app.main import app
from app.models import CompletionEvent

API = "/api/v1"
WRITE = {"X-Life-Quest": "1"}


@pytest.fixture(scope="session", autouse=True)
def require_test_database():
    assert os.getenv("POSTGRES_DB") == "lifequest_test"
    assert os.getenv("POSTGRES_PORT") == os.getenv("TEST_POSTGRES_PORT", "55433")
    assert os.getenv("LIFE_QUEST_DEMO") == "true"


def client(account):
    result = TestClient(app)
    assert (
        result.post(
            f"{API}/session", headers=WRITE, json={"account": account}
        ).status_code
        == 200
    )
    result.headers["X-Life-Quest-Account"] = account
    return result


def create(user, **values):
    return user.post(
        f"{API}/tasks", headers={**WRITE, "Idempotency-Key": str(uuid4())}, json=values
    )


def test_health_and_session():
    with TestClient(app) as anonymous:
        assert anonymous.get(f"{API}/health").json() == {"status": "ok"}
        assert anonymous.get(f"{API}/tasks").status_code == 401
        assert (
            anonymous.post(f"{API}/session", json={"account": "demo-a"}).status_code
            == 403
        )
        anonymous.cookies.set("lifequest_session", "invalid")
        assert anonymous.get(f"{API}/tasks").status_code == 401

    with client("demo-a") as user:
        assert user.delete(f"{API}/session", headers=WRITE).status_code == 204
        assert user.get(f"{API}/tasks").status_code == 401


def test_two_account_isolation():
    with client("demo-a") as first, client("demo-b") as second:
        task = create(first, title="Private task").json()
        path = f"{API}/tasks/{task['id']}"
        assert first.get(path).status_code == 200
        assert task["id"] not in {
            row["id"] for row in second.get(f"{API}/tasks").json()
        }
        assert second.get(path).status_code == 404
        assert (
            second.put(
                path, headers=WRITE, json={"title": "Changed", "version": 1}
            ).status_code
            == 404
        )
        assert (
            second.delete(path, headers=WRITE, params={"version": 1}).status_code == 404
        )


def test_duplicate_create():
    with client("demo-a") as user:
        headers = {**WRITE, "Idempotency-Key": str(uuid4())}
        route = f"{API}/tasks"
        first = user.post(route, headers=headers, json={"title": "Once"})
        second = user.post(route, headers=headers, json={"title": "Once"})
        assert first.status_code == second.status_code == 201
        assert first.json() == second.json()
        assert (
            user.post(route, headers=headers, json={"title": "Changed"}).status_code
            == 409
        )


@pytest.mark.parametrize(
    "data",
    [
        {"title": "  "},
        {"title": "Task", "status": "invalid"},
        {"title": "Task", "due_at": "2026-12-07T08:00:00"},
        {"title": "Task", "due_date": "2026-12-07", "due_at": "2026-12-07T08:00:00Z"},
    ],
)
def test_validation(data):
    with client("demo-a") as user:
        assert create(user, **data).status_code == 422


def test_dates():
    with client("demo-a") as user:
        date_only = create(user, title="Date", due_date="2026-12-07").json()
        timed = create(user, title="Time", due_at="2026-12-07T08:00:00+05:00").json()
        assert date_only["due_date"] == "2026-12-07" and date_only["due_at"] is None
        assert timed["due_at"] == "2026-12-07T03:00:00Z" and timed["due_date"] is None


def test_concurrent_updates():
    with client("demo-a") as first, client("demo-a") as second:
        task = create(first, title="Before").json()
        path = f"{API}/tasks/{task['id']}"

        def update(user, title):
            return user.put(
                path, headers=WRITE, json={"version": 1, "title": title}
            ).status_code

        with ThreadPoolExecutor(max_workers=2) as workers:
            updates = [
                workers.submit(update, first, "First"),
                workers.submit(update, second, "Second"),
            ]
            assert sorted(result.result() for result in updates) == [200, 409]


def test_completion_undo_archive():
    with client("demo-a") as user:
        task = create(user, title="Finish").json()
        path = f"{API}/tasks/{task['id']}"
        completion = {"title": "Finish", "status": "done", "version": 1}
        for _ in range(2):
            assert user.put(path, headers=WRITE, json=completion).json()["version"] == 2
        undo = {"title": "Finish", "status": "todo", "version": 2}
        assert user.put(path, headers=WRITE, json=undo).json()["status"] == "todo"
        with Session(engine()) as db:
            events = db.scalars(
                select(CompletionEvent.completed)
                .where(CompletionEvent.task_id == task["id"])
                .order_by(CompletionEvent.occurred_at)
            ).all()
        assert events == [True, False]
        assert (
            user.delete(path, headers=WRITE, params={"version": 3}).status_code == 204
        )
        assert user.get(path).status_code == 404


def test_stale_tab_cannot_act_as_new_account():
    with client("demo-a") as browser:
        assert (
            browser.post(
                f"{API}/session", headers=WRITE, json={"account": "demo-b"}
            ).status_code
            == 200
        )
        assert browser.get(f"{API}/session").json() == {"account": "demo-b"}

        new_tab = {"X-Life-Quest-Account": "demo-b"}
        existing = browser.post(
            f"{API}/tasks",
            headers={**WRITE, **new_tab, "Idempotency-Key": str(uuid4())},
            json={"title": "Account B task"},
        ).json()
        path = f"{API}/tasks/{existing['id']}"
        assert browser.get(f"{API}/tasks").status_code == 412
        assert browser.get(path).status_code == 412
        assert create(browser, title="Stale draft").status_code == 412
        assert (
            browser.put(
                path, headers=WRITE, json={"title": "Stale edit", "version": 1}
            ).status_code
            == 412
        )
        assert (
            browser.delete(path, headers=WRITE, params={"version": 1}).status_code
            == 412
        )
        assert browser.delete(f"{API}/session", headers=WRITE).status_code == 412
        assert browser.get(f"{API}/session").json() == {"account": "demo-b"}
        assert browser.get(path, headers=new_tab).json() == existing
        assert "Stale draft" not in {
            task["title"]
            for task in browser.get(f"{API}/tasks", headers=new_tab).json()
        }

        del browser.headers["X-Life-Quest-Account"]
        assert create(browser, title="Missing account").status_code == 428


@pytest.mark.parametrize("field", ["title", "description"])
def test_null_character_rejected_on_create_and_update(field):
    with client("demo-a") as user:
        task = create(user, title="Valid task").json()
        payload = {"title": "Valid task", field: "invalid\x00text"}
        invalid_create = create(user, **payload)
        assert invalid_create.status_code == 422
        assert invalid_create.json()["detail"][0]["loc"] == ["body", field]

        path = f"{API}/tasks/{task['id']}"
        invalid_update = user.put(path, headers=WRITE, json={**payload, "version": 1})
        assert invalid_update.status_code == 422
        assert invalid_update.json()["detail"][0]["loc"] == ["body", field]
        assert user.get(path).json() == task
