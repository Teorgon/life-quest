"""initial E0 schema"""

from alembic import op
import sqlalchemy as sa


revision = "8f41fcee163a"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "demo_sessions",
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("owner", sa.String(length=16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("digest"),
    )
    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=2000), nullable=False),
        sa.Column("priority", sa.String(length=8), nullable=False),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("creation_key", sa.Uuid(), nullable=False),
        sa.Column("creation_digest", sa.String(length=64), nullable=False),
        sa.CheckConstraint("priority IN ('low', 'medium', 'high')"),
        sa.CheckConstraint("status IN ('todo', 'doing', 'done')"),
        sa.CheckConstraint("due_date IS NULL OR due_at IS NULL"),
        sa.CheckConstraint("version > 0"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner", "creation_key"),
    )
    op.create_index(op.f("ix_tasks_owner"), "tasks", ["owner"], unique=False)
    op.create_table(
        "completion_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("completed", sa.Boolean(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["tasks.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_completion_events_task_id"),
        "completion_events",
        ["task_id"],
        unique=False,
    )


def downgrade():
    op.drop_index(op.f("ix_completion_events_task_id"), table_name="completion_events")
    op.drop_table("completion_events")
    op.drop_index(op.f("ix_tasks_owner"), table_name="tasks")
    op.drop_table("tasks")
    op.drop_table("demo_sessions")
