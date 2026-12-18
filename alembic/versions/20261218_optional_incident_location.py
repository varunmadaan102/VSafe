"""Allow emergency incidents without browser location.

Revision ID: 20261218_optional_location
Revises: 6a4f20d9c31b
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "20261218_optional_location"
down_revision: Union[str, None] = "6a4f20d9c31b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column("incidents", "latitude", existing_type=sa.Float(), nullable=True)
    op.alter_column("incidents", "longitude", existing_type=sa.Float(), nullable=True)


def downgrade() -> None:
    op.alter_column("incidents", "latitude", existing_type=sa.Float(), nullable=False)
    op.alter_column("incidents", "longitude", existing_type=sa.Float(), nullable=False)
