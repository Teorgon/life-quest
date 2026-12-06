import hashlib
import os
import secrets
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .db import session
from .models import CompletionEvent, DemoSession, Task

app = FastAPI(title="LIFE QUEST", version="0.0.1")
api = "/api/v1"
Db = Annotated[Session, Depends(session)]
cookie = "lifequest_session"


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def now() -> datetime:
    return datetime.now(UTC)


def csrf_guard(x_life_quest: Annotated[str | None, Header()] = None) -> None:
    # Cross-origin forms cannot send this header. CORS is disabled.
    if x_life_quest != "1":
        raise HTTPException(403, "Missing request header")


def current_owner(request: Request, db: Db) -> str:
    token = request.cookies.get(cookie)
    active = db.get(DemoSession, digest(token)) if token else None
    if (
        not active
        or active.expires_at <= now()
        or os.getenv("LIFE_QUEST_DEMO") != "true"
    ):
        raise HTTPException(401, "Session required")
    return active.owner


Owner = Annotated[str, Depends(current_owner)]


def tab_owner(
    owner: Owner, x_life_quest_account: Annotated[str | None, Header()] = None
) -> str:
    if x_life_quest_account is None:
        raise HTTPException(428, "Expected account required")
    if x_life_quest_account != owner:
        raise HTTPException(412, "Account changed")
    return owner


TabOwner = Annotated[str, Depends(tab_owner)]


class Login(BaseModel):
    account: Literal["demo-a", "demo-b"]


class TaskInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    description: str = Field("", max_length=2000)
    status: Literal["todo", "doing", "done"] = "todo"
    priority: Literal["low", "medium", "high"] = "medium"
    due_date: date | None = None
    due_at: AwareDatetime | None = None

    @field_validator("title", "description")
    @classmethod
    def reject_null_character(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Null characters are not allowed")
        return value

    @model_validator(mode="after")
    def check_deadline(self):
        if self.due_date is not None and self.due_at is not None:
            raise ValueError("Choose either a date or a time")
        if self.due_at is not None:
            self.due_at = self.due_at.astimezone(UTC)
        return self


class TaskUpdate(TaskInput):
    version: int = Field(ge=1)


class TaskView(TaskInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    version: int


@app.get(f"{api}/health")
def health(db: Db):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        raise HTTPException(503, "Database unavailable") from None
    return {"status": "ok"}


@app.post(f"{api}/session", dependencies=[Depends(csrf_guard)])
def login(body: Login, request: Request, response: Response, db: Db):
    if os.getenv("LIFE_QUEST_DEMO") != "true":
        raise HTTPException(404, "Demo unavailable")
    previous = request.cookies.get(cookie)
    if previous and (active := db.get(DemoSession, digest(previous))):
        db.delete(active)
    token = secrets.token_urlsafe(32)
    lifetime = timedelta(hours=8)
    db.add(
        DemoSession(
            digest=digest(token), owner=body.account, expires_at=now() + lifetime
        )
    )
    db.commit()
    response.set_cookie(
        cookie,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        secure=os.getenv("LIFE_QUEST_SECURE_COOKIE") == "true",
        samesite="strict",
        path="/api",
    )
    return {"account": body.account}


@app.get(f"{api}/session")
def identity(owner: Owner):
    return {"account": owner}


@app.delete(f"{api}/session", status_code=204, dependencies=[Depends(csrf_guard)])
def logout(request: Request, db: Db, owner: TabOwner):
    db.delete(db.get(DemoSession, digest(request.cookies[cookie])))
    db.commit()
    response = Response(status_code=204)
    response.delete_cookie(cookie, path="/api")
    return response


def task_for(db: Session, owner: str, task_id: UUID, *, lock: bool = False) -> Task:
    query = select(Task).where(
        Task.id == task_id, Task.owner == owner, Task.archived.is_(False)
    )
    if lock:
        query = query.with_for_update()
    task = db.scalar(query)
    if task is None:
        raise HTTPException(404, "Task not found")
    return task


def record_completion(db: Session, task_id: UUID, before: str, after: str) -> None:
    if (before == "done") != (after == "done"):
        db.add(
            CompletionEvent(
                task_id=task_id, completed=after == "done", occurred_at=now()
            )
        )


@app.get(f"{api}/tasks", response_model=list[TaskView])
def tasks(db: Db, owner: TabOwner):
    return db.scalars(
        select(Task)
        .where(Task.owner == owner, Task.archived.is_(False))
        .order_by(Task.id)
    ).all()


@app.get(f"{api}/tasks/{{task_id}}", response_model=TaskView)
def read_task(task_id: UUID, db: Db, owner: TabOwner):
    return task_for(db, owner, task_id)


@app.post(
    f"{api}/tasks",
    response_model=TaskView,
    status_code=201,
    dependencies=[Depends(csrf_guard)],
)
def create_task(
    body: TaskInput, db: Db, owner: TabOwner, idempotency_key: Annotated[UUID, Header()]
):
    fingerprint = digest(body.model_dump_json())
    statement = insert(Task).values(
        **body.model_dump(),
        owner=owner,
        version=1,
        archived=False,
        creation_key=idempotency_key,
        creation_digest=fingerprint,
    )
    created = db.scalar(
        statement.on_conflict_do_nothing(
            index_elements=["owner", "creation_key"]
        ).returning(Task)
    )
    if created is not None:
        record_completion(db, created.id, "todo", created.status)
        result = TaskView.model_validate(created)
    else:
        existing = db.scalar(
            select(Task).where(
                Task.owner == owner, Task.creation_key == idempotency_key
            )
        )
        if existing.creation_digest != fingerprint or existing.archived:
            raise HTTPException(409, "Idempotency key already used")
        result = TaskView.model_validate(existing)
    db.commit()
    return result


@app.put(
    f"{api}/tasks/{{task_id}}",
    response_model=TaskView,
    dependencies=[Depends(csrf_guard)],
)
def update_task(task_id: UUID, body: TaskUpdate, db: Db, owner: TabOwner):
    task = task_for(db, owner, task_id, lock=True)
    values = body.model_dump(exclude={"version"})
    if task.version != body.version:
        if all(getattr(task, key) == value for key, value in values.items()):
            return task
        raise HTTPException(409, "Task changed")
    record_completion(db, task.id, task.status, body.status)
    for key, value in values.items():
        setattr(task, key, value)
    task.version += 1
    result = TaskView.model_validate(task)
    db.commit()
    return result


@app.delete(
    f"{api}/tasks/{{task_id}}", status_code=204, dependencies=[Depends(csrf_guard)]
)
def archive_task(task_id: UUID, version: int, db: Db, owner: TabOwner):
    task = task_for(db, owner, task_id, lock=True)
    if task.version != version:
        raise HTTPException(409, "Task changed")
    task.archived = True
    task.version += 1
    db.commit()
