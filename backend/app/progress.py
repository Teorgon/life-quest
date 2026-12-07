from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from .main import Db, TabOwner, TaskView, csrf_guard, now
from .models import CompletionEvent, Goal, Habit, HabitLog, Task
from .periods import (
    account_zone,
    days_between,
    fraction,
    habit_summary,
    scheduled,
    task_day,
)

router = APIRouter(prefix="/api/v1")
DateBound = Annotated[date, Field(ge=date(1900, 1, 1))]


class TextFields(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    description: str = Field("", max_length=2000)

    @field_validator("title", "description")
    @classmethod
    def reject_null(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Null characters are not allowed")
        return value


class GoalData(TextFields):
    due_date: date | None = None


class GoalUpdate(GoalData):
    version: int = Field(ge=1)
    status: Literal["active", "achieved", "archived"]
    confirm_incomplete: bool = False


class HabitData(TextFields):
    start_date: DateBound
    mode: Literal["daily", "weekly", "actual"] = "daily"
    weekdays: int = Field(0, ge=0, le=127)

    @model_validator(mode="after")
    def check_weekdays(self):
        if (self.mode == "weekly") != bool(self.weekdays):
            raise ValueError("Select weekdays only for a weekly schedule")
        return self


class HabitUpdate(HabitData):
    version: int = Field(ge=1)
    archived: bool = False


class Mark(BaseModel):
    model_config = ConfigDict(extra="forbid")
    done: bool
    version: int = Field(ge=1)
    expected_today: DateBound | None = None


def owned(db, model, item_id, owner, *, lock=False):
    stmt = select(model).where(model.id == item_id, model.owner == owner)
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if row is None:
        raise HTTPException(404, "Not found")
    return row


def add_owned(db, model, owner, key, values, immutable):
    item_id = uuid5(NAMESPACE_URL, f"lifequest/{model.__tablename__}/{owner}/{key}")
    stmt = insert(model).values(id=item_id, owner=owner, version=1, **values)
    row = db.scalar(stmt.on_conflict_do_nothing(index_elements=["id"]).returning(model))
    if row is not None:
        return row
    row = db.scalar(select(model).where(model.id == item_id, model.owner == owner))
    if row is None or any(getattr(row, field) != values[field] for field in immutable):
        raise HTTPException(409, "Creation key already used")
    return row


def goal_snapshot(goal: Goal, done: int, total: int):
    return {
        **GoalData.model_validate(goal).model_dump(),
        "id": goal.id,
        "status": goal.status,
        "version": goal.version,
        "done": done,
        "total": total,
        "percent": fraction(done, total),
    }


def goal_list(db, owner: str):
    counts = (
        select(
            Task.goal_id,
            func.count().filter(Task.status == "done").label("done"),
            func.count().label("total"),
        )
        .where(Task.owner == owner, Task.archived.is_(False), Task.goal_id.is_not(None))
        .group_by(Task.goal_id)
        .subquery()
    )
    rows = db.execute(
        select(Goal, counts.c.done, counts.c.total)
        .outerjoin(counts, Goal.id == counts.c.goal_id)
        .where(Goal.owner == owner)
        .order_by(Goal.title, Goal.id)
    )
    return [goal_snapshot(goal, done or 0, total or 0) for goal, done, total in rows]


@router.get("/goals")
def goals(owner: TabOwner, db: Db):
    return goal_list(db, owner)


@router.post("/goals", status_code=201, dependencies=[Depends(csrf_guard)])
def create_goal(
    body: GoalData, owner: TabOwner, db: Db, idempotency_key: Annotated[UUID, Header()]
):
    row = add_owned(
        db,
        Goal,
        owner,
        idempotency_key,
        {**body.model_dump(), "status": "active"},
        type(body).model_fields,
    )
    result = next(goal for goal in goal_list(db, owner) if goal["id"] == row.id)
    db.commit()
    return result


@router.get("/goals/{item_id}")
def goal_detail(item_id: UUID, owner: TabOwner, db: Db):
    owned(db, Goal, item_id, owner)
    rows = db.scalars(
        select(Task)
        .where(Task.owner == owner, Task.goal_id == item_id, Task.archived.is_(False))
        .order_by(Task.title)
    )
    return {"tasks": [TaskView.model_validate(row) for row in rows]}


@router.put("/goals/{item_id}", dependencies=[Depends(csrf_guard)])
def update_goal(item_id: UUID, body: GoalUpdate, owner: TabOwner, db: Db):
    row = owned(db, Goal, item_id, owner, lock=True)
    if row.version != body.version:
        raise HTTPException(409, "Goal changed")
    if (
        body.status == "achieved"
        and row.status != "achieved"
        and not body.confirm_incomplete
    ):
        pending = db.scalar(
            select(Task.id)
            .where(
                Task.owner == owner,
                Task.goal_id == item_id,
                Task.archived.is_(False),
                Task.status != "done",
            )
            .limit(1)
        )
        if pending:
            raise HTTPException(409, "Confirm unfinished steps")
    for field, value in body.model_dump(
        exclude={"version", "confirm_incomplete"}
    ).items():
        setattr(row, field, value)
    row.version += 1
    db.commit()
    return {"id": item_id}


def habit_rows(db, owner):
    return list(
        db.scalars(
            select(Habit).where(Habit.owner == owner).order_by(Habit.title, Habit.id)
        )
    )


def habit_history(db, owner):
    rows = db.execute(
        select(HabitLog.habit_id, HabitLog.local_date)
        .join(Habit)
        .where(Habit.owner == owner)
    )
    history = {}
    for habit_id, day in rows:
        history.setdefault(habit_id, set()).add(day)
    return history


def habit_snapshot(row, dates, today):
    return {
        **HabitData.model_validate(row).model_dump(),
        "id": row.id,
        "archived_on": row.archived_on,
        "version": row.version,
        "marked": sorted(dates),
        "today": today,
        "scheduled_today": row.archived_on is None
        and row.start_date <= today
        and scheduled(row, today),
        "stats": habit_summary(row, dates, today),
    }


@router.get("/habits")
def habits(owner: TabOwner, db: Db):
    today = now().astimezone(account_zone(db, owner)).date()
    history = habit_history(db, owner)
    return [
        habit_snapshot(row, history.get(row.id, set()), today)
        for row in habit_rows(db, owner)
    ]


@router.post("/habits", status_code=201, dependencies=[Depends(csrf_guard)])
def create_habit(
    body: HabitData, owner: TabOwner, db: Db, idempotency_key: Annotated[UUID, Header()]
):
    row = add_owned(
        db, Habit, owner, idempotency_key, body.model_dump(), type(body).model_fields
    )
    result = {"id": row.id}
    db.commit()
    return result


@router.put("/habits/{item_id}", dependencies=[Depends(csrf_guard)])
def update_habit(item_id: UUID, body: HabitUpdate, owner: TabOwner, db: Db):
    row = owned(db, Habit, item_id, owner, lock=True)
    if row.version != body.version:
        raise HTTPException(409, "Habit changed")
    for field, value in body.model_dump(exclude={"version", "archived"}).items():
        setattr(row, field, value)
    today = now().astimezone(account_zone(db, owner)).date()
    if body.archived and row.archived_on is None:
        row.archived_on = today
    row.version += 1
    db.commit()
    return {"id": item_id}


@router.put("/habits/{item_id}/marks/{day}", dependencies=[Depends(csrf_guard)])
def mark_habit(item_id: UUID, day: DateBound, body: Mark, owner: TabOwner, db: Db):
    row = owned(db, Habit, item_id, owner, lock=True)
    today = now().astimezone(account_zone(db, owner)).date()
    if body.expected_today is not None and body.expected_today != today:
        raise HTTPException(409, "Local date changed")
    if row.archived_on is not None or not row.start_date <= day <= today:
        raise HTTPException(422, "Date outside active habit")
    existing = db.get(HabitLog, (item_id, day))
    if body.done and not existing and row.mode != "actual" and not scheduled(row, day):
        raise HTTPException(422, "Date outside habit schedule")
    if bool(existing) != body.done:
        if row.version != body.version:
            raise HTTPException(409, "Habit changed")
        if body.done:
            db.add(HabitLog(habit_id=item_id, local_date=day))
        else:
            db.delete(existing)
        row.version += 1
    result = {"version": row.version, "done": body.done}
    db.commit()
    return result


def period_totals(tasks, event_days, start, end):
    selected = [task for task, day in tasks if day is not None and start <= day <= end]
    done = sum(task.status == "done" for task in selected)
    daily = {day: 0 for day in days_between(start, end)}
    for day in event_days:
        if day in daily:
            daily[day] += 1
    return {
        "start": start,
        "end": end,
        "scheduled": len(selected),
        "done": done,
        "percent": fraction(done, len(selected)),
        "daily": [{"date": day, "count": count} for day, count in daily.items()],
    }


@router.get("/statistics")
def statistics(owner: TabOwner, db: Db):
    zone = account_zone(db, owner)
    instant = now()
    today = instant.astimezone(zone).date()
    week = today - timedelta(days=today.weekday())
    month = today.replace(day=1)
    week_end = week + timedelta(days=6)
    month_end = (month + timedelta(days=32)).replace(day=1) - timedelta(days=1)
    rows = list(
        db.scalars(select(Task).where(Task.owner == owner, Task.archived.is_(False)))
    )
    dated = [(task, task_day(task.due_date, task.due_at, zone)) for task in rows]
    events = list(
        db.execute(
            select(CompletionEvent.local_date, CompletionEvent.task_id)
            .distinct()
            .join(Task)
            .where(
                Task.owner == owner,
                CompletionEvent.completed.is_(True),
                CompletionEvent.local_date.between(min(week, month), today),
            )
        )
    )
    event_days = [day for day, _task_id in events]
    totals = period_totals(dated, event_days, today, today)
    goals = goal_list(db, owner)
    return {
        "today": {
            **totals,
            "remaining": totals["scheduled"] - totals["done"],
            "overdue": sum(
                task.status != "done"
                and day is not None
                and (day < today or (task.due_at is not None and task.due_at < instant))
                for task, day in dated
            ),
            "unscheduled": sum(
                task.status != "done" and day is None for task, day in dated
            ),
        },
        "week": period_totals(dated, event_days, week, week_end),
        "month": period_totals(dated, event_days, month, month_end),
        "goals": {
            "active": sum(goal["status"] == "active" for goal in goals),
            "achieved": sum(goal["status"] == "achieved" for goal in goals),
        },
    }
