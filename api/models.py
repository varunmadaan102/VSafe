import enum
import uuid
from datetime import datetime
from typing import Optional, List

from sqlalchemy import (
    String,
    Text,
    DateTime,
    ForeignKey,
    Enum as SQLEnum,
    Index,
    UniqueConstraint,
    CheckConstraint,
    func,
    text,
    Boolean,
    Float,
    Integer,
    JSON,
)
from sqlalchemy.dialects.postgresql import UUID, INET
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.database import Base


class UserRole(str, enum.Enum):
    USER = "user"
    ADMIN = "admin"


class IncidentStatus(str, enum.Enum):
    ACTIVE = "active"
    CANCELLED = "cancelled"
    RESOLVED = "resolved"


class IncidentMode(str, enum.Enum):
    SILENT = "silent"
    ALARM = "alarm"


class ContactNotificationStatus(str, enum.Enum):
    SUBMITTED = "submitted"
    DELIVERED = "delivered"
    ACKNOWLEDGED = "acknowledged"


class StreetlightCondition(str, enum.Enum):
    WORKING = "working"
    FLICKERING = "flickering"
    BROKEN = "broken"
    DARK_ZONE = "dark_zone"


class ReportProvenance(str, enum.Enum):
    OFFICIALLY_VERIFIED = "officially_verified"
    COMMUNITY_SUBMITTED = "community_submitted"
    OUTDATED = "outdated"
    UNVERIFIED = "unverified"


class CCTVRequestStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    UPLOADED = "uploaded"


class AuditAction(str, enum.Enum):
    INCIDENT_TRIGGERED = "incident_triggered"
    INCIDENT_CANCELLED = "incident_cancelled"
    INCIDENT_RESOLVED = "incident_resolved"
    MODE_CHANGED = "mode_changed"
    EVIDENCE_HASHED = "evidence_hashed"
    STREETLIGHT_VERIFIED = "streetlight_verified"
    CCTV_REQUESTED = "cctv_requested"
    CCTV_UPLOADED = "cctv_uploaded"
    USER_CREATED = "user_created"
    USER_ROLE_CHANGED = "user_role_changed"
    DEVICE_ENROLLED = "device_enrolled"
    DEVICE_DELETED = "device_deleted"
    CONTACT_CREATED = "contact_created"
    CONTACT_UPDATED = "contact_updated"
    CONTACT_DELETED = "contact_deleted"
    STREETLIGHT_REPORTED = "streetlight_reported"
    STREETLIGHT_RESOLVED = "streetlight_resolved"
    STREETLIGHT_DELETED = "streetlight_deleted"
    CCTV_CAMERA_REGISTERED = "cctv_camera_registered"
    CCTV_CAMERA_DELETED = "cctv_camera_deleted"
    JOURNEY_CHECKIN_STARTED = "journey_checkin_started"
    JOURNEY_CHECKIN_COMPLETED = "journey_checkin_completed"
    JOURNEY_CHECKIN_CANCELLED = "journey_checkin_cancelled"


def _enum_values(enum_class: type[enum.Enum]) -> list[str]:
    return [member.value for member in enum_class]


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    supabase_user_id: Mapped[str] = mapped_column(
        String(255), unique=True, nullable=False, index=True
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    full_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    role: Mapped[UserRole] = mapped_column(
        SQLEnum(UserRole, values_callable=_enum_values), default=UserRole.USER, nullable=False
    )
    profile_completed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    incidents: Mapped[List["Incident"]] = relationship(
        back_populates="user", foreign_keys="Incident.user_id"
    )
    contacts: Mapped[List["TrustedContact"]] = relationship(back_populates="user")
    safety_reports: Mapped[List["SafetyReport"]] = relationship(
        back_populates="reporter", foreign_keys="SafetyReport.reporter_id"
    )
    cctv_cameras: Mapped[List["CCTVCamera"]] = relationship(back_populates="owner")
    audit_logs: Mapped[List["AuditLog"]] = relationship(back_populates="actor")


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    device_name: Mapped[str] = mapped_column(String(100), nullable=False)
    firmware_version: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    hardware_id: Mapped[Optional[str]] = mapped_column(String(100), unique=True, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship()


class Incident(Base):
    __tablename__ = "incidents"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    idempotency_key: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[IncidentStatus] = mapped_column(
        SQLEnum(IncidentStatus, values_callable=_enum_values), default=IncidentStatus.ACTIVE, nullable=False
    )
    mode: Mapped[IncidentMode] = mapped_column(
        SQLEnum(IncidentMode, values_callable=_enum_values), default=IncidentMode.ALARM, nullable=False
    )
    latitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    longitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    accuracy_meters: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    address: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    triggered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship(back_populates="incidents", foreign_keys=[user_id])
    contacts_notifications: Mapped[List["ContactNotification"]] = relationship(back_populates="incident")
    evidence: Mapped[List["Evidence"]] = relationship(back_populates="incident")

    __table_args__ = (
        Index("ix_incidents_user_status", "user_id", "status"),
        Index("ix_incidents_triggered_at", "triggered_at"),
        Index(
            "uq_incidents_one_active_per_user",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
        CheckConstraint(
            "(latitude IS NULL) = (longitude IS NULL)",
            name="ck_incidents_location_pair",
        ),
        CheckConstraint(
            "latitude IS NULL OR latitude BETWEEN -90 AND 90",
            name="ck_incidents_latitude_range",
        ),
        CheckConstraint(
            "longitude IS NULL OR longitude BETWEEN -180 AND 180",
            name="ck_incidents_longitude_range",
        ),
        CheckConstraint(
            "accuracy_meters IS NULL OR accuracy_meters >= 0",
            name="ck_incidents_accuracy_nonnegative",
        ),
    )


class TrustedContact(Base):
    __tablename__ = "trusted_contacts"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    relation: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship(back_populates="contacts")
    notifications: Mapped[List["ContactNotification"]] = relationship(back_populates="contact")

    __table_args__ = (
        Index("ix_trusted_contacts_user", "user_id"),
        Index(
            "uq_trusted_contacts_one_primary_per_user",
            "user_id",
            unique=True,
            postgresql_where=text("is_primary IS TRUE"),
            sqlite_where=text("is_primary = 1"),
        ),
    )


class ContactNotification(Base):
    __tablename__ = "contact_notifications"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    incident_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    contact_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trusted_contacts.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[ContactNotificationStatus] = mapped_column(
        SQLEnum(ContactNotificationStatus, values_callable=_enum_values), default=ContactNotificationStatus.SUBMITTED, nullable=False
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    incident: Mapped["Incident"] = relationship(back_populates="contacts_notifications")
    contact: Mapped["TrustedContact"] = relationship(back_populates="notifications")

    __table_args__ = (
        UniqueConstraint("incident_id", "contact_id", name="uq_incident_contact"),
        Index("ix_contact_notifications_incident", "incident_id"),
    )


class Evidence(Base):
    __tablename__ = "evidence"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    incident_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    storage_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), default="audio/wav")
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    server_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    client_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    duration_seconds: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    incident: Mapped["Incident"] = relationship(back_populates="evidence")

    __table_args__ = (
        Index("ix_evidence_incident", "incident_id"),
        Index("ix_evidence_server_sha256", "server_sha256"),
    )


class SafetyReport(Base):
    __tablename__ = "safety_reports"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reporter_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    condition: Mapped[StreetlightCondition] = mapped_column(
        SQLEnum(StreetlightCondition, values_callable=_enum_values), nullable=False
    )
    provenance: Mapped[ReportProvenance] = mapped_column(
        SQLEnum(ReportProvenance, values_callable=_enum_values), default=ReportProvenance.COMMUNITY_SUBMITTED, nullable=False
    )
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    photo_storage_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    verified_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    reporter: Mapped["User"] = relationship(
        back_populates="safety_reports", foreign_keys=[reporter_id]
    )
    verifier: Mapped[Optional["User"]] = relationship(foreign_keys=[verified_by])

    __table_args__ = (
        Index("ix_safety_reports_location", "latitude", "longitude"),
        Index("ix_safety_reports_provenance", "provenance"),
        Index("ix_safety_reports_condition", "condition"),
    )


class CCTVCamera(Base):
    __tablename__ = "cctv_cameras"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    camera_code: Mapped[str] = mapped_column(String(50), unique=True, nullable=False, index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    owner_name: Mapped[str] = mapped_column(String(100), nullable=False)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    coverage_radius_m: Mapped[int] = mapped_column(Integer, default=200)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    owner: Mapped["User"] = relationship(back_populates="cctv_cameras")
    footage_requests: Mapped[List["CCTVFootageRequest"]] = relationship(back_populates="camera")

    __table_args__ = (
        Index("ix_cctv_cameras_location", "latitude", "longitude"),
        Index("ix_cctv_cameras_active", "is_active"),
    )


class CCTVFootageRequest(Base):
    __tablename__ = "cctv_footage_requests"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    camera_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("cctv_cameras.id", ondelete="CASCADE"), nullable=False
    )
    incident_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    requested_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[CCTVRequestStatus] = mapped_column(
        SQLEnum(CCTVRequestStatus, values_callable=_enum_values), default=CCTVRequestStatus.PENDING, nullable=False
    )
    request_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    footage_storage_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    footage_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    uploaded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    camera: Mapped["CCTVCamera"] = relationship(back_populates="footage_requests")
    incident: Mapped["Incident"] = relationship()
    requester: Mapped["User"] = relationship(foreign_keys=[requested_by])
    approver: Mapped[Optional["User"]] = relationship(foreign_keys=[approved_by])

    __table_args__ = (
        Index("ix_cctv_requests_camera", "camera_id"),
        Index("ix_cctv_requests_incident", "incident_id"),
        Index("ix_cctv_requests_status", "status"),
    )


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    action: Mapped[AuditAction] = mapped_column(
        SQLEnum(AuditAction, values_callable=_enum_values), nullable=False
    )
    actor_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    entity_type: Mapped[str] = mapped_column(String(50), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    details: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    ip_address: Mapped[Optional[str]] = mapped_column(INET, nullable=True)
    user_agent: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    # Relationships
    actor: Mapped[Optional["User"]] = relationship(back_populates="audit_logs")
    __table_args__ = (
        Index("ix_audit_logs_action", "action"),
        Index("ix_audit_logs_entity", "entity_type", "entity_id"),
        Index("ix_audit_logs_created_at", "created_at"),
        Index("ix_audit_logs_actor", "actor_id"),
    )


class JourneyCheckIn(Base):
    __tablename__ = "journey_check_ins"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    destination_label: Mapped[str] = mapped_column(String(200), nullable=False)
    destination_latitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    destination_longitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    escalated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        Index("ix_journey_check_ins_user_active", "user_id", "is_active"),
        Index("ix_journey_check_ins_expires", "expires_at"),
    )