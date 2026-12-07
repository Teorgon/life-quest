from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from .models import Account, Habit


def account_zone(db: Session, owner: str) -> ZoneInfo:
    account = db.get(Account, owner)
    return ZoneInfo(account.timezone if account else "UTC")


def days_between(start: date, end: date):
    return (start + timedelta(days=index) for index in range((end - start).days + 1))


def fraction(done: int, total: int) -> float | None:
    return 100 * done / total if total else None


def scheduled(habit: Habit, day: date) -> bool:
    return habit.mode == "daily" or bool(habit.weekdays & (1 << day.weekday()))


def scheduled_count(habit: Habit, start: date, end: date) -> int:
    length = max(0, (end - start).days + 1)
    if habit.mode == "daily":
        return length
    weeks, remainder = divmod(length, 7)
    return weeks * habit.weekdays.bit_count() + sum(
        bool(habit.weekdays & (1 << ((start.weekday() + offset) % 7)))
        for offset in range(remainder)
    )


def habit_summary(habit: Habit, marked: set[date], today: date) -> dict:
    end = min(today, habit.archived_on or today)
    valid = {day for day in marked if habit.start_date <= day <= end}
    selected = (
        valid
        if habit.mode == "actual"
        else {day for day in valid if scheduled(habit, day)}
    )

    def period(start: date) -> dict:
        count = sum(day >= start for day in selected)
        total = (
            None
            if habit.mode == "actual"
            else scheduled_count(habit, max(start, habit.start_date), end)
        )
        return {
            "count": count,
            "scheduled": total,
            "percent": fraction(count, total) if total else None,
        }

    current = best = None
    if habit.mode != "actual":
        current = best = 0
        previous = None
        for day in sorted(selected):
            consecutive = (
                previous is not None
                and scheduled_count(habit, previous + timedelta(days=1), day) == 1
            )
            current = current + 1 if consecutive else 1
            best = max(best, current)
            previous = day
        cutoff = min(end, today - timedelta(days=1))
        if previous is not None and scheduled_count(
            habit, previous + timedelta(days=1), cutoff
        ):
            current = 0

    return {
        "lifetime": period(habit.start_date),
        "last7": period(today - timedelta(days=6)),
        "last30": period(today - timedelta(days=29)),
        "current_streak": current,
        "best_streak": best,
    }


def task_day(
    due_date: date | None, due_at: datetime | None, zone: ZoneInfo
) -> date | None:
    return due_at.astimezone(zone).date() if due_at else due_date
