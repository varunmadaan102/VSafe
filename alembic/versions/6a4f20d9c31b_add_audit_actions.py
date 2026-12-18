"""Add missing incident and journey audit actions.

Revision ID: 6a4f20d9c31b
Revises: 0a762df9accc
"""
from typing import Sequence, Union

from alembic import op


revision: str = "6a4f20d9c31b"
down_revision: Union[str, None] = "0a762df9accc"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    for action in (
        "incident_resolved",
        "journey_checkin_started",
        "journey_checkin_completed",
        "journey_checkin_cancelled",
    ):
        op.execute(f"ALTER TYPE auditaction ADD VALUE IF NOT EXISTS '{action}'")


def downgrade() -> None:
    # PostgreSQL enum labels cannot be removed without rebuilding the type.
    pass
