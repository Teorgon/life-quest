"""add goals habits and stable completion dates"""

import sqlalchemy as sa
from alembic import op

revision = "88d1a0295216"
down_revision = "66830452715d"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "goals",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=2000), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("status IN ('active', 'achieved', 'archived')"),
        sa.CheckConstraint("version > 0"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_goals_owner"), "goals", ["owner"], unique=False)
    op.create_table(
        "habits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=2000), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("archived_on", sa.Date(), nullable=True),
        sa.Column("mode", sa.String(length=6), nullable=False),
        sa.Column("weekdays", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "(mode = 'weekly' AND weekdays > 0) OR (mode <> 'weekly' AND weekdays = 0)"
        ),
        sa.CheckConstraint("mode IN ('daily', 'weekly', 'actual')"),
        sa.CheckConstraint("version > 0"),
        sa.CheckConstraint("weekdays BETWEEN 0 AND 127"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_habits_owner"), "habits", ["owner"], unique=False)
    op.create_table(
        "habit_logs",
        sa.Column("habit_id", sa.Uuid(), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.ForeignKeyConstraint(["habit_id"], ["habits.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("habit_id", "local_date"),
    )
    op.add_column(
        "completion_events", sa.Column("local_date", sa.Date(), nullable=True)
    )
    op.execute("""
        UPDATE completion_events AS event
        SET local_date = (event.occurred_at AT TIME ZONE COALESCE(zone.name, 'UTC'))::date
        FROM tasks AS task
        LEFT JOIN accounts AS account ON account.id = task.owner
        LEFT JOIN pg_timezone_names AS zone ON zone.name = account.timezone
        WHERE task.id = event.task_id
    """)
    op.alter_column("completion_events", "local_date", nullable=False)
    op.create_index(
        "ix_completion_events_local_date", "completion_events", ["local_date"]
    )
    op.add_column("tasks", sa.Column("goal_id", sa.Uuid(), nullable=True))
    op.create_index(op.f("ix_tasks_goal_id"), "tasks", ["goal_id"], unique=False)
    op.create_foreign_key("fk_tasks_goal", "tasks", "goals", ["goal_id"], ["id"])


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT 1 FROM goals UNION ALL SELECT 1 FROM habits)")
    ):
        raise RuntimeError("E2 contains data. Restore a pre-E2 backup instead.")
    op.drop_constraint("fk_tasks_goal", "tasks", type_="foreignkey")
    op.drop_index(op.f("ix_tasks_goal_id"), table_name="tasks")
    op.drop_column("tasks", "goal_id")
    op.drop_index("ix_completion_events_local_date", table_name="completion_events")
    op.drop_column("completion_events", "local_date")
    op.drop_table("habit_logs")
    op.drop_index(op.f("ix_habits_owner"), table_name="habits")
    op.drop_table("habits")
    op.drop_index(op.f("ix_goals_owner"), table_name="goals")
    op.drop_table("goals")
