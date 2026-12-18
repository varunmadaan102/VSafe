"""Enforce active incident, contact, and coordinate invariants.

Revision ID: 20261218_safety_invariants
Revises: 20261218_optional_location
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "20261218_safety_invariants"
down_revision: Union[str, None] = "20261218_optional_location"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1
                FROM incidents
                WHERE status = 'active'
                GROUP BY user_id
                HAVING COUNT(*) > 1
            ) THEN
                RAISE EXCEPTION
                    'Resolve duplicate active incidents per user before applying safety invariants';
            END IF;
        END
        $$;
        """
    )
    op.execute(
        """
        WITH ranked_primaries AS (
            SELECT id,
                   ROW_NUMBER() OVER (
                       PARTITION BY user_id
                       ORDER BY created_at DESC, id DESC
                   ) AS position
            FROM trusted_contacts
            WHERE is_primary IS TRUE
        )
        UPDATE trusted_contacts AS contact
        SET is_primary = FALSE
        FROM ranked_primaries
        WHERE contact.id = ranked_primaries.id
          AND ranked_primaries.position > 1;
        """
    )

    op.create_index(
        "uq_incidents_one_active_per_user",
        "incidents",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
    )
    op.create_index(
        "uq_trusted_contacts_one_primary_per_user",
        "trusted_contacts",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("is_primary IS TRUE"),
    )
    op.create_check_constraint(
        "ck_incidents_location_pair",
        "incidents",
        "(latitude IS NULL) = (longitude IS NULL)",
    )
    op.create_check_constraint(
        "ck_incidents_latitude_range",
        "incidents",
        "latitude IS NULL OR latitude BETWEEN -90 AND 90",
    )
    op.create_check_constraint(
        "ck_incidents_longitude_range",
        "incidents",
        "longitude IS NULL OR longitude BETWEEN -180 AND 180",
    )
    op.create_check_constraint(
        "ck_incidents_accuracy_nonnegative",
        "incidents",
        "accuracy_meters IS NULL OR accuracy_meters >= 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_incidents_accuracy_nonnegative", "incidents", type_="check")
    op.drop_constraint("ck_incidents_longitude_range", "incidents", type_="check")
    op.drop_constraint("ck_incidents_latitude_range", "incidents", type_="check")
    op.drop_constraint("ck_incidents_location_pair", "incidents", type_="check")
    op.drop_index("uq_trusted_contacts_one_primary_per_user", table_name="trusted_contacts")
    op.drop_index("uq_incidents_one_active_per_user", table_name="incidents")
