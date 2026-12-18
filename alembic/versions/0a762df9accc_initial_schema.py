"""Initial schema

Revision ID: 0a762df9accc
Revises: 
Create Date: 2026-12-17 02:08:47.437950

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = '0a762df9accc'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Enable UUID extension
    op.execute('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";')

    # Create users table
    op.create_table(
        'users',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('supabase_user_id', sa.String(255), unique=True, nullable=False, index=True),
        sa.Column('email', sa.String(255), unique=True, nullable=False),
        sa.Column('full_name', sa.String(255), nullable=True),
        sa.Column('role', sa.Enum('user', 'admin', name='userrole'), nullable=False, server_default='user'),
        sa.Column('profile_completed', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )

    # Create devices table
    op.create_table(
        'devices',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('device_name', sa.String(100), nullable=False),
        sa.Column('firmware_version', sa.String(50), nullable=True),
        sa.Column('hardware_id', sa.String(100), unique=True, nullable=True),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('last_seen_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_devices_user_id', 'devices', ['user_id'])

    # Create incidents table
    op.create_table(
        'incidents',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('idempotency_key', sa.String(64), unique=True, nullable=False, index=True),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('status', sa.Enum('active', 'cancelled', 'resolved', name='incidentstatus'), nullable=False, server_default='active'),
        sa.Column('mode', sa.Enum('silent', 'alarm', name='incidentmode'), nullable=False, server_default='alarm'),
        sa.Column('latitude', sa.Float(), nullable=False),
        sa.Column('longitude', sa.Float(), nullable=False),
        sa.Column('accuracy_meters', sa.Float(), nullable=True),
        sa.Column('address', sa.Text(), nullable=True),
        sa.Column('triggered_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('cancelled_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('resolved_by', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_incidents_user_status', 'incidents', ['user_id', 'status'])
    op.create_index('ix_incidents_triggered_at', 'incidents', ['triggered_at'])

    # Create trusted_contacts table
    op.create_table(
        'trusted_contacts',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(100), nullable=False),
        sa.Column('relation', sa.String(50), nullable=True),
        sa.Column('phone', sa.String(30), nullable=True),
        sa.Column('email', sa.String(255), nullable=True),
        sa.Column('is_primary', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_trusted_contacts_user', 'trusted_contacts', ['user_id'])

    # Create contact_notifications table
    op.create_table(
        'contact_notifications',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('incident_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('incidents.id', ondelete='CASCADE'), nullable=False),
        sa.Column('contact_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('trusted_contacts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('status', sa.Enum('submitted', 'delivered', 'acknowledged', name='contactnotificationstatus'), nullable=False, server_default='submitted'),
        sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('delivered_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('acknowledged_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('error_message', sa.Text(), nullable=True),
    )
    op.create_unique_constraint('uq_incident_contact', 'contact_notifications', ['incident_id', 'contact_id'])
    op.create_index('ix_contact_notifications_incident', 'contact_notifications', ['incident_id'])

    # Create evidence table
    op.create_table(
        'evidence',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('incident_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('incidents.id', ondelete='CASCADE'), nullable=False),
        sa.Column('storage_path', sa.String(500), nullable=False),
        sa.Column('original_filename', sa.String(255), nullable=False),
        sa.Column('mime_type', sa.String(100), nullable=False, server_default='audio/wav'),
        sa.Column('byte_size', sa.Integer(), nullable=False),
        sa.Column('server_sha256', sa.String(64), nullable=False),
        sa.Column('client_sha256', sa.String(64), nullable=True),
        sa.Column('duration_seconds', sa.Float(), nullable=True),
        sa.Column('uploaded_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('verified_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('ix_evidence_incident', 'evidence', ['incident_id'])
    op.create_index('ix_evidence_server_sha256', 'evidence', ['server_sha256'])

    # Create safety_reports table
    op.create_table(
        'safety_reports',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('reporter_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('latitude', sa.Float(), nullable=False),
        sa.Column('longitude', sa.Float(), nullable=False),
        sa.Column('condition', sa.Enum('working', 'flickering', 'broken', 'dark_zone', name='streetlightcondition'), nullable=False),
        sa.Column('provenance', sa.Enum('officially_verified', 'community_submitted', 'outdated', 'unverified', name='reportprovenance'), nullable=False, server_default='community_submitted'),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('photo_storage_path', sa.String(500), nullable=True),
        sa.Column('verified_by', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('verified_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_safety_reports_location', 'safety_reports', ['latitude', 'longitude'])
    op.create_index('ix_safety_reports_provenance', 'safety_reports', ['provenance'])
    op.create_index('ix_safety_reports_condition', 'safety_reports', ['condition'])

    # Create cctv_cameras table
    op.create_table(
        'cctv_cameras',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('camera_code', sa.String(50), unique=True, nullable=False, index=True),
        sa.Column('owner_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('owner_name', sa.String(100), nullable=False),
        sa.Column('latitude', sa.Float(), nullable=False),
        sa.Column('longitude', sa.Float(), nullable=False),
        sa.Column('coverage_radius_m', sa.Integer(), nullable=False, server_default='200'),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_cctv_cameras_location', 'cctv_cameras', ['latitude', 'longitude'])
    op.create_index('ix_cctv_cameras_active', 'cctv_cameras', ['is_active'])

    # Create cctv_footage_requests table
    op.create_table(
        'cctv_footage_requests',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('camera_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('cctv_cameras.id', ondelete='CASCADE'), nullable=False),
        sa.Column('incident_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('incidents.id', ondelete='CASCADE'), nullable=False),
        sa.Column('requested_by', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('status', sa.Enum('pending', 'approved', 'denied', 'uploaded', name='cctvrequeststatus'), nullable=False, server_default='pending'),
        sa.Column('request_message', sa.Text(), nullable=True),
        sa.Column('approved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('approved_by', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('footage_storage_path', sa.String(500), nullable=True),
        sa.Column('footage_sha256', sa.String(64), nullable=True),
        sa.Column('uploaded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_cctv_requests_camera', 'cctv_footage_requests', ['camera_id'])
    op.create_index('ix_cctv_requests_incident', 'cctv_footage_requests', ['incident_id'])
    op.create_index('ix_cctv_requests_status', 'cctv_footage_requests', ['status'])

    # Create audit_logs table
    op.create_table(
        'audit_logs',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('action', sa.Enum(
            'incident_triggered', 'incident_cancelled', 'mode_changed', 'evidence_hashed',
            'streetlight_verified', 'cctv_requested', 'cctv_uploaded', 'user_created', 'user_role_changed',
            'device_enrolled', 'device_deleted', 'contact_created', 'contact_updated', 'contact_deleted',
            'streetlight_reported', 'streetlight_resolved', 'streetlight_deleted',
            'cctv_camera_registered', 'cctv_camera_deleted',
            name='auditaction'
        ), nullable=False),
        sa.Column('actor_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('entity_type', sa.String(50), nullable=False),
        sa.Column('entity_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('details', postgresql.JSONB(), nullable=False, server_default='{}'),
        sa.Column('ip_address', postgresql.INET(), nullable=True),
        sa.Column('user_agent', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_audit_logs_action', 'audit_logs', ['action'])
    op.create_index('ix_audit_logs_entity', 'audit_logs', ['entity_type', 'entity_id'])
    op.create_index('ix_audit_logs_created_at', 'audit_logs', ['created_at'])
    op.create_index('ix_audit_logs_actor', 'audit_logs', ['actor_id'])

    # Create journey_check_ins table
    op.create_table(
        'journey_check_ins',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text('uuid_generate_v4()')),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('destination_label', sa.String(200), nullable=False),
        sa.Column('destination_latitude', sa.Float(), nullable=True),
        sa.Column('destination_longitude', sa.Float(), nullable=True),
        sa.Column('duration_seconds', sa.Integer(), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('checked_in_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('escalated_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    )
    op.create_index('ix_journey_check_ins_user_active', 'journey_check_ins', ['user_id', 'is_active'])
    op.create_index('ix_journey_check_ins_expires', 'journey_check_ins', ['expires_at'])


def downgrade() -> None:
    op.drop_table('journey_check_ins')
    op.drop_table('audit_logs')
    op.drop_table('cctv_footage_requests')
    op.drop_table('cctv_cameras')
    op.drop_table('safety_reports')
    op.drop_table('evidence')
    op.drop_table('contact_notifications')
    op.drop_table('trusted_contacts')
    op.drop_table('incidents')
    op.drop_table('devices')
    op.drop_table('users')
    
    # Drop enum types
    op.execute('DROP TYPE IF EXISTS userrole;')
    op.execute('DROP TYPE IF EXISTS incidentstatus;')
    op.execute('DROP TYPE IF EXISTS incidentmode;')
    op.execute('DROP TYPE IF EXISTS contactnotificationstatus;')
    op.execute('DROP TYPE IF EXISTS streetlightcondition;')
    op.execute('DROP TYPE IF EXISTS reportprovenance;')
    op.execute('DROP TYPE IF EXISTS cctvrequeststatus;')
    op.execute('DROP TYPE IF EXISTS auditaction;')