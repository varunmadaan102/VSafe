import type {
  User,
  Device,
  Incident,
  IncidentWithRelations,
  TrustedContact,
  ContactNotification,
  Evidence,
  SafetyReport,
  CCTVCamera,
  CCTVFootageRequest,
  AuditLog,
  JourneyCheckIn,
  PaginatedResponse,
  ApiError,
  EvidenceUploadUrlResponse,
  EvidenceConfirmRequest,
} from "@/types";

const configuredApiBase = process.env.NEXT_PUBLIC_API_URL?.trim() ?? "";
const API_BASE = (() => {
  if (!configuredApiBase || process.env.NODE_ENV !== "production") return configuredApiBase;

  try {
    const hostname = new URL(configuredApiBase).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const isLoopback =
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname === "::1" ||
      hostname === "0.0.0.0" ||
      /^127(?:\.\d{1,3}){3}$/.test(hostname);

    return isLoopback ? "" : configuredApiBase;
  } catch {
    return configuredApiBase;
  }
})();

class ApiClient {
  private accessToken: string | null = null;
  private refreshPromise: Promise<string> | null = null;

  setToken(token: string | null) {
    this.accessToken = token;
  }

  private async getHeaders(): Promise<HeadersInit> {
    const headers: HeadersInit = {
      "Content-Type": "application/json",
    };
    if (this.accessToken) {
      headers["Authorization"] = `Bearer ${this.accessToken}`;
    }
    return headers;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const headers = await this.getHeaders();
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers: { ...headers, ...options.headers },
    });

    if (!response.ok) {
      const error: ApiError = await response.json().catch(() => ({
        detail: `HTTP ${response.status}`,
      }));
      throw new ApiClientError(error.detail, response.status);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return response.json();
  }

  async completeProfile(fullName: string): Promise<User> {
    return this.request("/api/auth/profile", {
      method: "POST",
      body: JSON.stringify({ full_name: fullName }),
    });
  }

  async getCurrentUser(): Promise<User> {
    return this.request("/api/users/me");
  }

  // Devices
  async enrollDevice(data: {
    device_name: string;
    hardware_id?: string;
    firmware_version?: string;
  }): Promise<Device> {
    return this.request("/api/devices/enroll", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listDevices(): Promise<Device[]> {
    return this.request("/api/devices");
  }

  async deviceHeartbeat(deviceId: string, firmwareVersion?: string): Promise<Device> {
    return this.request(`/api/devices/${deviceId}/heartbeat`, {
      method: "PATCH",
      body: JSON.stringify({ firmware_version: firmwareVersion }),
    });
  }

  async deleteDevice(deviceId: string): Promise<void> {
    return this.request(`/api/devices/${deviceId}`, { method: "DELETE" });
  }

  // Incidents
  async createIncident(data: {
    idempotency_key: string;
    latitude: number | null;
    longitude: number | null;
    accuracy_meters?: number | null;
    address?: string;
    mode: "silent" | "alarm";
  }): Promise<Incident> {
    return this.request("/api/incidents", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listIncidents(status?: string): Promise<Incident[]> {
    const params = new URLSearchParams();
    if (status) params.set("status_filter", status);
    return this.request(`/api/incidents?${params}`);
  }

  async getActiveIncident(): Promise<IncidentWithRelations | null> {
    return this.request("/api/incidents/active");
  }

  async getIncident(id: string): Promise<IncidentWithRelations> {
    return this.request(`/api/incidents/${id}`);
  }

  async cancelIncident(id: string, idempotencyKey: string): Promise<Incident> {
    return this.request(`/api/incidents/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ idempotency_key: idempotencyKey }),
    });
  }

  async updateIncidentMode(id: string, mode: "silent" | "alarm"): Promise<Incident> {
    return this.request(`/api/incidents/${id}/mode`, {
      method: "PATCH",
      body: JSON.stringify({ mode }),
    });
  }

  async resolveIncident(id: string): Promise<Incident> {
    return this.request(`/api/incidents/${id}/resolve`, {
      method: "POST",
    });
  }

  async triggerContactNotifications(id: string): Promise<ContactNotification[]> {
    return this.request(`/api/incidents/${id}/notify-contacts`, {
      method: "POST",
    });
  }

  // Admin incidents
  async adminListIncidents(status?: string): Promise<IncidentWithRelations[]> {
    const params = new URLSearchParams();
    if (status) params.set("status_filter", status);
    return this.request(`/api/incidents/admin/all?${params}`);
  }

  // Evidence
  async getEvidenceUploadUrl(data: {
    filename: string;
    content_type: string;
    byte_size: number;
  }): Promise<EvidenceUploadUrlResponse> {
    return this.request("/api/evidence/upload-url", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async confirmEvidenceUpload(data: EvidenceConfirmRequest): Promise<Evidence> {
    return this.request("/api/evidence/confirm", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listEvidence(limit = 20, offset = 0): Promise<Evidence[]> {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    return this.request(`/api/evidence?${params}`);
  }

  async listIncidentEvidence(incidentId: string): Promise<Evidence[]> {
    return this.request(`/api/evidence/incident/${incidentId}`);
  }

  async getEvidenceDownloadUrl(evidenceId: string): Promise<{ download_url: string; expires_in: number }> {
    return this.request(`/api/evidence/${evidenceId}/download-url`);
  }

  // Contacts
  async createContact(data: {
    name: string;
    relation?: string;
    phone?: string;
    email?: string;
    is_primary?: boolean;
  }): Promise<TrustedContact> {
    return this.request("/api/contacts", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listContacts(): Promise<TrustedContact[]> {
    return this.request("/api/contacts");
  }

  async updateContact(id: string, data: Partial<TrustedContact>): Promise<TrustedContact> {
    return this.request(`/api/contacts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async deleteContact(id: string): Promise<void> {
    return this.request(`/api/contacts/${id}`, { method: "DELETE" });
  }

  // Safety Map
  async createSafetyReport(data: {
    latitude: number;
    longitude: number;
    condition: string;
    description?: string;
    photo_storage_path?: string;
  }): Promise<SafetyReport> {
    return this.request("/api/safety-map/reports", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listSafetyReports(params?: {
    provenance?: string;
    condition?: string;
    lat?: number;
    lon?: number;
    radius_m?: number;
    page?: number;
    page_size?: number;
  }): Promise<PaginatedResponse<SafetyReport>> {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) searchParams.set(key, String(value));
      });
    }
    return this.request(`/api/safety-map/reports?${searchParams}`);
  }

  async getSafetyReport(id: string): Promise<SafetyReport> {
    return this.request(`/api/safety-map/reports/${id}`);
  }

  async updateSafetyReport(id: string, data: Partial<SafetyReport>): Promise<SafetyReport> {
    return this.request(`/api/safety-map/reports/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async verifySafetyReport(id: string, provenance: string): Promise<SafetyReport> {
    return this.request(`/api/safety-map/reports/${id}/verify`, {
      method: "POST",
      body: JSON.stringify({ provenance }),
    });
  }

  async resolveSafetyReport(id: string): Promise<SafetyReport> {
    return this.request(`/api/safety-map/reports/${id}/resolve`, {
      method: "POST",
    });
  }

  async deleteSafetyReport(id: string): Promise<void> {
    return this.request(`/api/safety-map/reports/${id}`, { method: "DELETE" });
  }

  // CCTV
  async registerCamera(data: {
    camera_code: string;
    owner_name: string;
    latitude: number;
    longitude: number;
    coverage_radius_m?: number;
    description?: string;
  }): Promise<CCTVCamera> {
    return this.request("/api/cctv/cameras", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listCameras(activeOnly = true): Promise<CCTVCamera[]> {
    return this.request(`/api/cctv/cameras?active_only=${activeOnly}`);
  }

  async getCamera(id: string): Promise<CCTVCamera> {
    return this.request(`/api/cctv/cameras/${id}`);
  }

  async updateCamera(id: string, data: Partial<CCTVCamera>): Promise<CCTVCamera> {
    return this.request(`/api/cctv/cameras/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async deleteCamera(id: string): Promise<void> {
    return this.request(`/api/cctv/cameras/${id}`, { method: "DELETE" });
  }

  async getCamerasNearIncident(incidentId: string): Promise<CCTVCamera[]> {
    return this.request(`/api/cctv/cameras/near-incident/${incidentId}`);
  }

  async requestFootage(data: {
    camera_id: string;
    incident_id: string;
    request_message?: string;
  }): Promise<CCTVFootageRequest> {
    return this.request("/api/cctv/requests", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listFootageRequests(params?: {
    status_filter?: string;
    camera_id?: string;
    incident_id?: string;
    page?: number;
    page_size?: number;
  }): Promise<PaginatedResponse<CCTVFootageRequest>> {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) searchParams.set(key, String(value));
      });
    }
    return this.request(`/api/cctv/requests?${searchParams}`);
  }

  async approveFootageRequest(id: string, approved: boolean): Promise<CCTVFootageRequest> {
    return this.request(`/api/cctv/requests/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ approved }),
    });
  }

  async uploadFootage(
    id: string,
    data: { storage_path: string; sha256: string }
  ): Promise<CCTVFootageRequest> {
    return this.request(`/api/cctv/requests/${id}/upload`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // Audit
  async listAuditLogs(params?: {
    action?: string;
    entity_type?: string;
    entity_id?: string;
    actor_id?: string;
    start_date?: string;
    end_date?: string;
    page?: number;
    page_size?: number;
  }): Promise<PaginatedResponse<AuditLog>> {
    const searchParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) searchParams.set(key, String(value));
      });
    }
    return this.request(`/api/audit?${searchParams}`);
  }

  async getIncidentAuditTrail(incidentId: string): Promise<AuditLog[]> {
    return this.request(`/api/audit/incident/${incidentId}`);
  }

  // Journey Check-In
  async createJourneyCheckIn(data: {
    destination_label: string;
    destination_latitude?: number;
    destination_longitude?: number;
    duration_seconds: number;
  }): Promise<JourneyCheckIn> {
    return this.request("/api/journey-checkins", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async listJourneyCheckIns(): Promise<JourneyCheckIn[]> {
    return this.request("/api/journey-checkins");
  }

  async checkIn(journeyId: string): Promise<JourneyCheckIn> {
    return this.request(`/api/journey-checkins/${journeyId}/checkin`, {
      method: "POST",
    });
  }

  // Health
  async healthCheck(): Promise<{ status: string; timestamp: string; version: string; database: string; supabase: string }> {
    return this.request("/api/health");
  }
}

export class ApiClientError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "ApiClientError";
  }
}

export const api = new ApiClient();