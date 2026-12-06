"""add E1 accounts and categories"""

import sqlalchemy as sa
from alembic import op

revision = "66830452715d"
down_revision = "8f41fcee163a"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "accounts",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("verified", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("language", sa.String(length=5), nullable=False),
        sa.Column("week_start", sa.Integer(), nullable=False),
        sa.Column("gamification", sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email"),
    )
    op.create_table(
        "auth_limits",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("window", sa.Integer(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )
    op.create_table(
        "categories",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner", "name"),
    )
    op.create_index(op.f("ix_categories_owner"), "categories", ["owner"], unique=False)
    op.create_table(
        "account_tokens",
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("owner", sa.String(length=36), nullable=False),
        sa.Column("purpose", sa.String(length=16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["owner"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("digest"),
    )
    op.create_index(
        op.f("ix_account_tokens_owner"), "account_tokens", ["owner"], unique=False
    )
    op.alter_column(
        "demo_sessions",
        "owner",
        existing_type=sa.VARCHAR(length=16),
        type_=sa.String(length=36),
        existing_nullable=False,
    )
    op.add_column("tasks", sa.Column("category_id", sa.Uuid(), nullable=True))
    op.alter_column(
        "tasks",
        "owner",
        existing_type=sa.VARCHAR(length=16),
        type_=sa.String(length=36),
        existing_nullable=False,
    )
    op.create_foreign_key(
        "fk_tasks_category", "tasks", "categories", ["category_id"], ["id"]
    )


def downgrade():
    connection = op.get_bind()
    if connection.scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM accounts UNION ALL SELECT 1 FROM categories)"
        )
    ):
        raise RuntimeError(
            "E1 contains account or category data; restore a pre-E1 backup instead"
        )
    op.drop_constraint("fk_tasks_category", "tasks", type_="foreignkey")
    op.alter_column(
        "tasks",
        "owner",
        existing_type=sa.String(length=36),
        type_=sa.VARCHAR(length=16),
        existing_nullable=False,
    )
    op.drop_column("tasks", "category_id")
    op.alter_column(
        "demo_sessions",
        "owner",
        existing_type=sa.String(length=36),
        type_=sa.VARCHAR(length=16),
        existing_nullable=False,
    )
    op.drop_index(op.f("ix_account_tokens_owner"), table_name="account_tokens")
    op.drop_table("account_tokens")
    op.drop_index(op.f("ix_categories_owner"), table_name="categories")
    op.drop_table("categories")
    op.drop_table("auth_limits")
    op.drop_table("accounts")
