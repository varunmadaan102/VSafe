// Shared TypeScript interfaces matching backend schemas

export type WorkspaceId = "companion" | "safety-map" | "evidence" | "responder";

export type UserRole = "user" | "admin";

export type IncidentStatus = "active" | "cancelled" | "resolved";

export type IncidentMode = "silent" | "alarm";

export type ContactNotificationStatus = "submitted" | "delivered" | "acknowledged";

export type StreetlightCondition = "working" | "flickering" | "broken" | "dark_zone";

export type ReportProvenance =
  | "officially_verified"
  | "community_submitted"
  | "outdated"
  | "unverified";

export type CCTVRequestStatus = "pending" | "approved" | "denied" | "uploaded";

export type AuditAction =
  | "incident_triggered"
  | "incident_cancelled"
  | "incident_resolved"
  | "mode_changed"
  | "evidence_hashed"
  | "streetlight_verified"
  | "cctv_requested"
  | "cctv_uploaded"
  | "user_created"
  | "user_role_changed"
  | "device_enrolled"
  | "device_deleted"
  | "contact_created"
  | "contact_updated"
  | "contact_deleted"
  | "streetlight_reported"
  | "streetlight_resolved"
  | "streetlight_deleted"
  | "cctv_camera_registered"
  | "cctv_camera_deleted"
  | "journey_checkin_started"
  | "journey_checkin_completed"
  | "journey_checkin_cancelled";

export interface User {
  id: string;
  supabase_user_id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  profile_completed: boolean;
  created_at: string;
}

export interface Device {
  id: string;
  user_id: string;
  device_name: string;
  firmware_version: string | null;
  hardware_id: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  created_at: string;
}

export interface Incident {
  id: string;
  idempotency_key: string;
  user_id: string;
  status: IncidentStatus;
  mode: IncidentMode;
  latitude: number | null;
  longitude: number | null;
  accuracy_meters: number | null;
  address: string | null;
  triggered_at: string;
  cancelled_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface IncidentWithRelations extends Incident {
  user: User;
  contacts_notifications: ContactNotification[];
  evidence: Evidence[];
}

export interface TrustedContact {
  id: string;
  user_id: string;
  name: string;
  relation: string | null;
  phone: string | null;
  email: string | null;
  is_primary: boolean;
  created_at: string;
}

export interface ContactNotification {
  id: string;
  incident_id: string;
  contact_id: string;
  status: ContactNotificationStatus;
  sent_at: string | null;
  delivered_at: string | null;
  acknowledged_at: string | null;
  error_message: string | null;
  contact?: TrustedContact;
}

export interface Evidence {
  id: string;
  incident_id: string;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  server_sha256: string;
  client_sha256: string | null;
  duration_seconds: number | null;
  uploaded_at: string;
  verified_at: string | null;
}

export interface SafetyReport {
  id: string;
  reporter_id: string;
  latitude: number;
  longitude: number;
  condition: StreetlightCondition;
  provenance: ReportProvenance;
  description: string | null;
  photo_storage_path: string | null;
  verified_by: string | null;
  verified_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CCTVCamera {
  id: string;
  camera_code: string;
  owner_id: string;
  owner_name: string;
  latitude: number;
  longitude: number;
  coverage_radius_m: number;
  is_active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface CCTVFootageRequest {
  id: string;
  camera_id: string;
  incident_id: string;
  requested_by: string;
  status: CCTVRequestStatus;
  request_message: string | null;
  approved_at: string | null;
  approved_by: string | null;
  footage_storage_path: string | null;
  footage_sha256: string | null;
  uploaded_at: string | null;
  created_at: string;
  camera?: CCTVCamera;
}

export interface AuditLog {
  id: string;
  action: AuditAction;
  actor_id: string | null;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface JourneyCheckIn {
  id: string;
  user_id: string;
  destination_label: string;
  destination_latitude: number | null;
  destination_longitude: number | null;
  duration_seconds: number;
  started_at: string;
  expires_at: string;
  checked_in_at: string | null;
  escalated_at: string | null;
  is_active: boolean;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

// ESP32 Serial Events
export type ESP32EventType =
  | "VSAFE_FIRMWARE_VERSION"
  | "STATE"
  | "VSAFE_EVENT"
  | "FEEDBACK_COMPLETE"
  | "MODE"
  | "GPS";

export type ESP32State = "READY" | "SOS_ACTIVE";

export interface ESP32Event {
  event_type: ESP32EventType;
  raw_line: string;
  parsed_data: Record<string, unknown>;
}

// Offline Queue
export type OfflineQueueType =
  | "sos_trigger"
  | "sos_cancel"
  | "gps_update"
  | "streetlight_report"
  | "audio_evidence"
  | "journey_checkin";

export interface OfflineQueueItem {
  id: string;
  type: OfflineQueueType;
  payload: unknown;
  created_at: number;
  retries: number;
  idempotency_key?: string;
}

// API Response
export interface ApiError {
  detail: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface EvidenceUploadUrlResponse {
  upload_url: string;
  storage_path: string;
  expires_in: number;
}

export interface EvidenceConfirmRequest {
  storage_path: string;
  incident_id: string;
  original_filename: string;
  client_sha256?: string;
  duration_seconds?: number;
}

// Hardware Simulator
export interface SimulatedWavOptions {
  duration_seconds?: number;
  sample_rate?: number;
  frequency?: number;
  amplitude?: number;
}