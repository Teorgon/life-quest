import os
import subprocess
import sys
from uuid import uuid4

from sqlalchemy import create_engine, text

from app.db import database_url


def migrate(database, revision):
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", revision],
        env={**os.environ, "POSTGRES_DB": database},
        check=True,
        timeout=30,
    )


def test_upgrade_copy_of_e1_preserves_account_task_and_completion():
    suffix = uuid4().hex[:16]
    source = f"lifequest_e1_fixture_{suffix}"
    copy = f"lifequest_e2_fixture_{suffix}"
    user = str(uuid4())
    task = uuid4()
    base = database_url()
    admin = create_engine(base.set(database="postgres"), isolation_level="AUTOCOMMIT")
    source_engine = create_engine(base.set(database=source))
    copy_engine = create_engine(base.set(database=copy))
    with admin.connect() as control:
        control.exec_driver_sql(f"CREATE DATABASE {source}")
        try:
            migrate(source, "66830452715d")
            with source_engine.begin() as db:
                db.execute(
                    text("""
                        INSERT INTO accounts (id, email, password_hash, verified, timezone, language, week_start, gamification)
                        VALUES (:owner, 'migration-fixture@example.org', 'fixture', TRUE, 'America/Los_Angeles', 'ru', 1, FALSE)
                    """),
                    {"owner": user},
                )
                db.execute(
                    text("""
                        INSERT INTO tasks (id, owner, title, description, priority, status, version, archived, creation_key, creation_digest)
                        VALUES (:task, :owner, 'Existing task', 'E1 fixture', 'medium', 'done', 3, FALSE, :key, 'fixture')
                    """),
                    {"task": task, "owner": user, "key": uuid4()},
                )
                db.execute(
                    text("""
                        INSERT INTO completion_events (id, task_id, completed, occurred_at)
                        VALUES (:event, :task, TRUE, '2026-03-08T07:30:00Z')
                    """),
                    {"event": uuid4(), "task": task},
                )
            source_engine.dispose()
            control.exec_driver_sql(f"CREATE DATABASE {copy} TEMPLATE {source}")
            migrate(copy, "head")
            with copy_engine.connect() as db:
                assert db.execute(text("SELECT id, email FROM accounts")).one() == (
                    user,
                    "migration-fixture@example.org",
                )
                assert db.execute(
                    text("SELECT id, owner, title, version, goal_id FROM tasks")
                ).one() == (
                    task,
                    user,
                    "Existing task",
                    3,
                    None,
                )
                assert (
                    db.scalar(text("SELECT local_date::text FROM completion_events"))
                    == "2026-03-07"
                )
                assert (
                    db.scalar(text("SELECT version_num FROM alembic_version"))
                    == "88d1a0295216"
                )
        finally:
            source_engine.dispose()
            copy_engine.dispose()
            control.exec_driver_sql(f"DROP DATABASE IF EXISTS {copy}")
            control.exec_driver_sql(f"DROP DATABASE {source}")
    admin.dispose()
