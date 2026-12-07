from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from .accounts import hasher, limit
from .main import Db, TabOwner, TaskView, cookie, csrf_guard, digest, now
from .models import (
    Account,
    Category,
    CompletionEvent,
    DemoSession,
    Goal,
    Habit,
    HabitLog,
    Task,
)

router = APIRouter(prefix="/api/v1", dependencies=[Depends(csrf_guard)])


class CategoryInput(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]

    @field_validator("name")
    @classmethod
    def validate_name(cls, value):
        if "\x00" in value:
            raise ValueError("Null characters are not allowed")
        return value


class CategoryView(CategoryInput):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class Settings(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")
    timezone: str = Field(max_length=64)
    language: Literal["ru", "en"]
    week_start: Literal[0, 1]
    gamification: bool

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Unknown IANA timezone") from None
        return value


class DeleteConfirmation(BaseModel):
    password: str = Field(min_length=12, max_length=128)
    confirm: Literal[True]


def get_account(db, owner, *, lock=False):
    account = db.get(
        Account, owner, with_for_update={"key_share": True} if lock else None
    )
    if account is None:
        raise HTTPException(404, "Account unavailable")
    return account


@router.get("/categories", response_model=list[CategoryView])
def categories(owner: TabOwner, db: Db):
    return db.scalars(
        select(Category).where(Category.owner == owner).order_by(Category.name)
    ).all()


@router.post("/categories", response_model=CategoryView, status_code=201)
def add_category(body: CategoryInput, owner: TabOwner, db: Db):
    row = db.scalar(
        insert(Category)
        .values(owner=owner, name=body.name)
        .on_conflict_do_nothing(index_elements=["owner", "name"])
        .returning(Category)
    )
    if row is None:
        raise HTTPException(409, "Category already exists")
    result = CategoryView.model_validate(row)
    db.commit()
    return result


@router.get("/settings", response_model=Settings)
def settings(owner: TabOwner, db: Db):
    return get_account(db, owner)


@router.put("/settings", response_model=Settings)
def save_settings(body: Settings, owner: TabOwner, db: Db):
    account = get_account(db, owner, lock=True)
    for field, value in body.model_dump().items():
        setattr(account, field, value)
    db.commit()
    return body


@router.get("/account/export")
def export(owner: TabOwner, db: Db):
    account = get_account(db, owner)
    tasks = db.scalars(select(Task).where(Task.owner == owner)).all()
    categories = db.scalars(select(Category).where(Category.owner == owner)).all()
    events = db.scalars(
        select(CompletionEvent).join(Task).where(Task.owner == owner)
    ).all()
    goals = db.scalars(select(Goal).where(Goal.owner == owner))
    habits = db.scalars(select(Habit).where(Habit.owner == owner))
    marks = db.scalars(select(HabitLog).join(Habit).where(Habit.owner == owner))
    return {
        "goals": [
            {
                field: getattr(row, field)
                for field in ("id", "title", "description", "due_date", "status")
            }
            for row in goals
        ],
        "habits": [
            {
                field: getattr(row, field)
                for field in (
                    "id",
                    "title",
                    "description",
                    "start_date",
                    "mode",
                    "weekdays",
                    "archived_on",
                )
            }
            for row in habits
        ],
        "habit_logs": [
            {"habit_id": row.habit_id, "local_date": row.local_date} for row in marks
        ],
        "email": account.email,
        "settings": Settings.model_validate(account),
        "categories": [
            CategoryView.model_validate(category) for category in categories
        ],
        "tasks": [
            {
                **TaskView.model_validate(task).model_dump(mode="json"),
                "archived": task.archived,
            }
            for task in tasks
        ],
        "completion_events": [
            {
                "task_id": event.task_id,
                "completed": event.completed,
                "occurred_at": event.occurred_at,
                "local_date": event.local_date,
            }
            for event in events
        ],
    }


@router.post("/account/delete", status_code=204)
def delete_account(body: DeleteConfirmation, request: Request, owner: TabOwner, db: Db):
    limit(db, request, "delete", owner)
    account = db.get(Account, owner, with_for_update=True)
    if account is None or not db.scalar(
        select(DemoSession.digest).where(
            DemoSession.digest == digest(request.cookies[cookie]),
            DemoSession.owner == owner,
            DemoSession.expires_at > now(),
        )
    ):
        raise HTTPException(401, "Session required")
    try:
        hasher.verify(account.password_hash, body.password)
    except VerificationError:
        raise HTTPException(403, "Invalid password") from None
    ids = select(Task.id).where(Task.owner == owner)
    db.execute(delete(CompletionEvent).where(CompletionEvent.task_id.in_(ids)))
    db.execute(delete(Task).where(Task.owner == owner))
    db.execute(delete(Habit).where(Habit.owner == owner))
    db.execute(delete(Goal).where(Goal.owner == owner))
    db.execute(delete(Category).where(Category.owner == owner))
    db.execute(delete(DemoSession).where(DemoSession.owner == owner))
    db.delete(account)
    db.commit()
    response = Response(status_code=204)
    response.delete_cookie(cookie, path="/api", secure=request.url.scheme == "https")
    return response
