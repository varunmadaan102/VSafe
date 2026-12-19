import enum
import uuid
from datetime import datetime
from typing import Optional, List, Dict, Any, Generic, TypeVar
from pydantic import BaseModel, Field, EmailStr, HttpUrl, field_validator, model_validator
from pydantic.config import ConfigDict


# Enums (mirror models)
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


# Base schemas
class BaseSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


# Auth
class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: Optional[str] = Field(default=None, max_length=255)


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: "UserResponse"


class ProfileSetupRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    full_name: str = Field(min_length=1, max_length=255)


class UserResponse(BaseSchema):
    id: uuid.UUID
    supabase_user_id: str
    email: str
    full_name: Optional[str]
    role: UserRole
    profile_completed: bool
    created_at: datetime


# Device
class DeviceEnrollRequest(BaseModel):
    device_name: str = Field(min_length=1, max_length=100)
    hardware_id: Optional[str] = Field(default=None, max_length=100)
    firmware_version: Optional[str] = Field(default=None, max_length=50)


class DeviceHeartbeatRequest(BaseModel):
    firmware_version: Optional[str] = Field(default=None, max_length=50)


class DeviceResponse(BaseSchema):
    id: uuid.UUID
    user_id: uuid.UUID
    device_name: str
    firmware_version: Optional[str]
    hardware_id: Optional[str]
    is_active: bool
    last_seen_at: Optional[datetime]
    created_at: datetime


# Incidents
class IncidentCreate(BaseModel):
    idempotency_key: str = Field(min_length=36, max_length=64)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    accuracy_meters: Optional[float] = Field(default=None, ge=0)
    address: Optional[str] = None
    mode: IncidentMode = IncidentMode.ALARM

    @model_validator(mode="after")
    def validate_coordinate_pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be provided or omitted")
        return self


class IncidentCancelRequest(BaseModel):
    idempotency_key: str = Field(min_length=36, max_length=64)


class IncidentUpdateModeRequest(BaseModel):
    mode: IncidentMode


class IncidentResponse(BaseSchema):
    id: uuid.UUID
    idempotency_key: str
    user_id: uuid.UUID
    status: IncidentStatus
    mode: IncidentMode
    latitude: Optional[float]
    longitude: Optional[float]
    accuracy_meters: Optional[float]
    address: Optional[str]
    triggered_at: datetime
    cancelled_at: Optional[datetime]
    resolved_at: Optional[datetime]
    resolved_by: Optional[uuid.UUID]


class IncidentWithRelations(IncidentResponse):
    user: UserResponse
    contacts_notifications: List["ContactNotificationResponse"] = []
    evidence: List["EvidenceResponse"] = []


# Trusted Contacts
class TrustedContactCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    relation: Optional[str] = Field(default=None, max_length=50)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[EmailStr] = None
    is_primary: bool = False


class TrustedContactUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    relation: Optional[str] = Field(default=None, max_length=50)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[EmailStr] = None
    is_primary: Optional[bool] = None


class TrustedContactResponse(BaseSchema):
    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    relation: Optional[str]
    phone: Optional[str]
    email: Optional[str]
    is_primary: bool
    created_at: datetime


class ContactNotificationResponse(BaseSchema):
    id: uuid.UUID
    incident_id: uuid.UUID
    contact_id: uuid.UUID
    status: ContactNotificationStatus
    sent_at: Optional[datetime]
    delivered_at: Optional[datetime]
    acknowledged_at: Optional[datetime]
    error_message: Optional[str]
    contact: Optional[TrustedContactResponse] = None


# Evidence
class EvidenceUploadUrlRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(pattern=r"^audio/[a-z0-9.+-]+$")
    byte_size: int = Field(gt=0)


class EvidenceUploadUrlResponse(BaseModel):
    upload_url: HttpUrl
    storage_path: str
    expires_in: int


class EvidenceConfirmRequest(BaseModel):
    storage_path: str = Field(min_length=1, max_length=500)
    incident_id: uuid.UUID
    original_filename: str = Field(min_length=1, max_length=255)
    client_sha256: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    duration_seconds: Optional[float] = Field(default=None, ge=0)


class EvidenceResponse(BaseSchema):
    id: uuid.UUID
    incident_id: uuid.UUID
    storage_path: str
    original_filename: str
    mime_type: str
    byte_size: int
    server_sha256: str
    client_sha256: Optional[str]
    duration_seconds: Optional[float]
    uploaded_at: datetime
    verified_at: Optional[datetime]


# Safety Map & Streetlights
class SafetyReportCreate(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    condition: StreetlightCondition
    description: Optional[str] = Field(default=None, max_length=1000)
    photo_storage_path: Optional[str] = None


class SafetyReportUpdate(BaseModel):
    condition: Optional[StreetlightCondition] = None
    description: Optional[str] = Field(default=None, max_length=1000)


class SafetyReportVerifyRequest(BaseModel):
    provenance: ReportProvenance = ReportProvenance.OFFICIALLY_VERIFIED


class SafetyReportResponse(BaseSchema):
    id: uuid.UUID
    reporter_id: uuid.UUID
    latitude: float
    longitude: float
    condition: StreetlightCondition
    provenance: ReportProvenance
    description: Optional[str]
    photo_storage_path: Optional[str]
    verified_by: Optional[uuid.UUID]
    verified_at: Optional[datetime]
    resolved_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime


# CCTV
class CCTVCameraCreate(BaseModel):
    camera_code: str = Field(min_length=3, max_length=50, pattern=r"^[A-Z0-9_-]+$")
    owner_name: str = Field(min_length=1, max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    coverage_radius_m: int = Field(default=200, ge=10, le=1000)
    description: Optional[str] = Field(default=None, max_length=500)


class CCTVCameraUpdate(BaseModel):
    owner_name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    coverage_radius_m: Optional[int] = Field(default=None, ge=10, le=1000)
    is_active: Optional[bool] = None
    description: Optional[str] = Field(default=None, max_length=500)


class CCTVCameraResponse(BaseSchema):
    id: uuid.UUID
    camera_code: str
    owner_id: uuid.UUID
    owner_name: str
    latitude: float
    longitude: float
    coverage_radius_m: int
    is_active: bool
    description: Optional[str]
    created_at: datetime
    updated_at: datetime


class CCTVFootageRequestCreate(BaseModel):
    camera_id: uuid.UUID
    incident_id: uuid.UUID
    request_message: Optional[str] = Field(default=None, max_length=500)


class CCTVFootageRequestApprove(BaseModel):
    approved: bool


class CCTVFootageRequestUpload(BaseModel):
    storage_path: str
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class CCTVFootageRequestResponse(BaseSchema):
    id: uuid.UUID
    camera_id: uuid.UUID
    incident_id: uuid.UUID
    requested_by: uuid.UUID
    status: CCTVRequestStatus
    request_message: Optional[str]
    approved_at: Optional[datetime]
    approved_by: Optional[uuid.UUID]
    footage_storage_path: Optional[str]
    footage_sha256: Optional[str]
    uploaded_at: Optional[datetime]
    created_at: datetime
    camera: Optional[CCTVCameraResponse] = None


# Audit
class AuditLogResponse(BaseSchema):
    id: uuid.UUID
    action: AuditAction
    actor_id: Optional[uuid.UUID]
    entity_type: str
    entity_id: uuid.UUID
    details: Dict[str, Any]
    ip_address: Optional[str]
    user_agent: Optional[str]
    created_at: datetime


# Journey Check-In
class JourneyCheckInCreate(BaseModel):
    destination_label: str = Field(min_length=1, max_length=200)
    destination_latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    destination_longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    duration_seconds: int = Field(ge=60, le=86400)  # 1 min to 24 hours


class JourneyCheckInResponse(BaseSchema):
    id: uuid.UUID
    user_id: uuid.UUID
    destination_label: str
    destination_latitude: Optional[float]
    destination_longitude: Optional[float]
    duration_seconds: int
    started_at: datetime
    expires_at: datetime
    checked_in_at: Optional[datetime]
    escalated_at: Optional[datetime]
    is_active: bool


# Health
class HealthResponse(BaseModel):
    status: str
    timestamp: datetime
    version: str
    database: str
    supabase: str


# ESP32 Serial Events
class ESP32EventType(str, enum.Enum):
    FIRMWARE_VERSION = "VSAFE_FIRMWARE_VERSION"
    STATE = "STATE"
    EVENT = "VSAFE_EVENT"
    FEEDBACK_COMPLETE = "FEEDBACK_COMPLETE"
    MODE = "MODE"
    GPS = "GPS"


class ESP32State(str, enum.Enum):
    READY = "READY"
    SOS_ACTIVE = "SOS_ACTIVE"


class ESP32Event(BaseModel):
    event_type: ESP32EventType
    raw_line: str
    parsed_data: Dict[str, Any]


# Pagination
ResponseT = TypeVar("ResponseT")


class PaginatedResponse(BaseModel, Generic[ResponseT]):
    items: List[ResponseT]
    total: int
    page: int
    page_size: int
    total_pages: int


# Forward references
UserResponse.model_rebuild()
IncidentWithRelations.model_rebuild()
ContactNotificationResponse.model_rebuild()
EvidenceResponse.model_rebuild()
SafetyReportResponse.model_rebuild()
CCTVCameraResponse.model_rebuild()
CCTVFootageRequestResponse.model_rebuild()
AuditLogResponse.model_rebuild()
JourneyCheckInResponse.model_rebuild()