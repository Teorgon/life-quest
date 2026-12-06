from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import engine
from app.main import app, digest, now
from app.models import Account, DemoSession

AUTH = "/api/v1/accounts"
API = "/api/v1"
WRITE = {"X-Life-Quest": "1"}
PASSWORD = "local test password 123"


@pytest.fixture
def outbox(monkeypatch, require_test_database):
    messages = {}

    class Mailbox:
        def __init__(self, host, port, timeout):
            assert (host, port) == ("127.0.0.1", 1025)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def send_message(self, message):
            messages[message["To"]] = message.get_content().split()[5]

    monkeypatch.setattr("app.accounts.smtplib.SMTP", Mailbox)
    monkeypatch.setenv("LIFE_QUEST_SECURE_COOKIE", "true")
    return messages


def new_email():
    return f"{uuid4()}@example.org"


def register(browser, email, outbox):
    payload = {"email": email, "password": PASSWORD}
    assert browser.post(f"{AUTH}/register", json=payload).status_code == 202
    return outbox[email]


def sign_in(browser, email, password=PASSWORD):
    response = browser.post(
        f"{AUTH}/login", json={"email": email, "password": password}
    )
    assert response.status_code == 200
    assert "HttpOnly" in response.headers["Set-Cookie"]
    assert "Secure" in response.headers["Set-Cookie"]
    browser.headers["X-Life-Quest-Account"] = response.json()["account"]
    return response.json()["account"]


def browser():
    return TestClient(app, base_url="https://testserver", headers=WRITE)


def test_verification_reset_and_revocation(outbox):
    email = new_email()
    with browser() as first, browser() as second:
        code = register(first, email, outbox)
        assert (
            first.post(
                f"{AUTH}/login", json={"email": email, "password": PASSWORD}
            ).status_code
            == 401
        )
        assert first.post(f"{AUTH}/verify", json={"token": code}).status_code == 200
        assert first.post(f"{AUTH}/verify", json={"token": code}).status_code == 400
        owner = sign_in(first, email)
        sign_in(second, email)
        active = first.get(f"{AUTH}/sessions").json()
        assert len(active) == 2
        other = next(row["id"] for row in active if not row["current"])
        assert first.delete(f"{AUTH}/sessions/{other}").status_code == 204
        assert second.get(f"{API}/session").status_code == 401
        sign_in(second, email)
        with Session(engine()) as db:
            row = db.get(DemoSession, digest(first.cookies["lifequest_session"]))
            row.expires_at = now() - timedelta(seconds=1)
            assert db.get(Account, owner).password_hash.startswith("$argon2id$")
            db.commit()
        assert first.get(f"{API}/session").status_code == 401
        assert first.post(f"{AUTH}/forgot", json={"email": email}).status_code == 202
        update = {"token": outbox[email], "password": "replacement password 456"}
        assert first.post(f"{AUTH}/reset", json=update).status_code == 200
        assert first.post(f"{AUTH}/reset", json=update).status_code == 400
        assert second.get(f"{API}/session").status_code == 401
        sign_in(second, email, update["password"])


def test_csrf_and_rate_limit(outbox):
    email = new_email()
    with TestClient(app) as anonymous:
        assert (
            anonymous.post(
                f"{AUTH}/register", json={"email": email, "password": PASSWORD}
            ).status_code
            == 403
        )
    with TestClient(app, headers=WRITE, client=("192.0.2.10", 1234)) as client:
        for _ in range(8):
            assert (
                client.post(
                    f"{AUTH}/login", json={"email": email, "password": PASSWORD}
                ).status_code
                == 401
            )
        assert (
            client.post(
                f"{AUTH}/login", json={"email": email, "password": PASSWORD}
            ).status_code
            == 429
        )


def test_isolated_categories_export_and_delete(outbox):
    with browser() as first, browser() as second:
        for client in (first, second):
            email = new_email()
            code = register(client, email, outbox)
            assert (
                client.post(f"{AUTH}/verify", json={"token": code}).status_code == 200
            )
            sign_in(client, email)
        category = first.post(f"{API}/categories", json={"name": "Private"}).json()
        payload = {"title": "Private task", "category_id": category["id"]}
        assert (
            second.post(
                f"{API}/tasks", json=payload, headers={"Idempotency-Key": str(uuid4())}
            ).status_code
            == 422
        )
        assert (
            first.post(
                f"{API}/tasks", json=payload, headers={"Idempotency-Key": str(uuid4())}
            ).status_code
            == 201
        )
        settings = {
            "timezone": "Europe/Berlin",
            "language": "en",
            "week_start": 0,
            "gamification": True,
        }
        assert first.put(f"{API}/settings", json=settings).json() == settings
        own = first.get(f"{API}/account/export").json()
        assert own["tasks"][0]["title"] == payload["title"]
        assert own["settings"] == settings
        assert second.get(f"{API}/account/export").json()["tasks"] == []
        assert (
            first.post(
                f"{API}/account/delete", json={"confirm": True, "password": PASSWORD}
            ).status_code
            == 204
        )
        assert first.get(f"{API}/session").status_code == 401
        assert second.get(f"{API}/session").status_code == 200
        with Session(engine()) as db:
            assert (
                db.scalar(select(Account).where(Account.email == own["email"])) is None
            )
