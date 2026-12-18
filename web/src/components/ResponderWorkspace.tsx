"use client";

import { useState, useEffect, useCallback } from "react";
import { cn, getIncidentStatusColor, getCctvRequestStatusColor } from "@/lib/utils";
import { Shield, ShieldAlert, MapPin, Video, Eye, CheckCircle, XCircle, Clock, Download, Copy, Filter, RefreshCw, AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toaster";
import type { IncidentWithRelations, CCTVCamera, CCTVFootageRequest, AuditLog } from "@/types";

export function ResponderWorkspace() {
  const { toast } = useToast();
  const [activeIncidents, setActiveIncidents] = useState<IncidentWithRelations[]>([]);
  const [nearbyCameras, setNearbyCameras] = useState<CCTVCamera[]>([]);
  const [footageRequests, setFootageRequests] = useState<CCTVFootageRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [auditFilter, setAuditFilter] = useState("");

  // Load data
  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [incidents, requests] = await Promise.all([
        api.adminListIncidents("active"),
        api.listFootageRequests({ page_size: 50 }),
      ]);
      setActiveIncidents(incidents);
      setFootageRequests(requests.items);
    } catch (error) {
      toast({ title: "Failed to load data", variant: "error" });
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 15000);
    return () => clearInterval(interval);
  }, [loadData]);

  // Load cameras near selected incident
  const loadNearbyCameras = async (incidentId: string) => {
    try {
      const cameras = await api.getCamerasNearIncident(incidentId);
      setNearbyCameras(cameras);
    } catch {
      // Ignore
    }
  };

  // Load audit trail for selected incident
  const loadAuditTrail = async (incidentId: string) => {
    try {
      const logs = await api.getIncidentAuditTrail(incidentId);
      setAuditLogs(logs);
    } catch {
      // Ignore
    }
  };

  const handleIncidentSelect = (incident: IncidentWithRelations) => {
    setSelectedIncidentId(incident.id);
    loadNearbyCameras(incident.id);
    loadAuditTrail(incident.id);
  };

  const requestFootage = async (cameraId: string, incidentId: string) => {
    try {
      await api.requestFootage({ camera_id: cameraId, incident_id: incidentId });
      toast({ title: "Footage Requested", description: "Camera owner notified", variant: "success" });
      loadData();
    } catch (error) {
      toast({ title: "Request Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const approveFootage = async (requestId: string, approve: boolean) => {
    try {
      await api.approveFootageRequest(requestId, approve);
      toast({ title: approve ? "Approved" : "Denied", variant: "success" });
      loadData();
    } catch (error) {
      toast({ title: "Error", description: (error as Error).message, variant: "error" });
    }
  };

  const resolveIncident = async (incidentId: string) => {
    try {
      await api.resolveIncident(incidentId);
      toast({ title: "Incident Resolved", variant: "success" });
      loadData();
    } catch (error) {
      toast({ title: "Error", description: (error as Error).message, variant: "error" });
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied", variant: "success" });
  };

  const filteredAuditLogs = auditLogs.filter((log) =>
    log.action.toLowerCase().includes(auditFilter.toLowerCase()) ||
    log.entity_type.toLowerCase().includes(auditFilter.toLowerCase()) ||
    JSON.stringify(log.details).toLowerCase().includes(auditFilter.toLowerCase())
  );

  return (
    <div className="space-y-6 p-4 max-w-7xl mx-auto">
      {/* Active Incidents */}
      <section aria-label="Active Incidents">
        <div className="card">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
              <ShieldAlert className="w-5 h-5 text-crimson-500" />
              Active Incidents ({activeIncidents.length})
            </h3>
            <button onClick={loadData} disabled={isLoading} className="btn-ghost p-2">
              <RefreshCw className={cn("w-5 h-5", isLoading && "animate-spin")} />
            </button>
          </div>
          
          <div className="divide-y divide-slate-800">
            {activeIncidents.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                <Shield className="w-12 h-12 mx-auto mb-2 opacity-30" />
                <p>No active incidents</p>
              </div>
            ) : (
              activeIncidents.map((incident) => (
                <div
                  key={incident.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selectedIncidentId === incident.id}
                  className={cn(
                    "p-4 hover:bg-slate-900/50 cursor-pointer transition-colors",
                    selectedIncidentId === incident.id ? "bg-emerald-950/30 ring-1 ring-inset ring-emerald-500/30" : ""
                  )}
                  onClick={() => handleIncidentSelect(incident)}
                  onKeyDown={(event) => {
                    if (event.currentTarget !== event.target) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleIncidentSelect(incident);
                    }
                  }}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className={cn("w-3 h-3 rounded-full mt-1 flex-shrink-0", getIncidentStatusColor(incident.status).split(" ")[0].replace("text-", "bg-"))} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-slate-100 truncate">
                            {incident.user?.email || "Unknown User"}
                          </span>
                          <span className={cn("badge px-2 py-0.5", getIncidentStatusColor(incident.status))}>
                            {incident.status.toUpperCase()}
                          </span>
                          <span className={cn("badge px-2 py-0.5", incident.mode === "silent" ? "bg-amber-500/20 text-amber-400 border-amber-500/30" : "bg-crimson-500/20 text-crimson-400 border-crimson-500/30")}>
                            {incident.mode.toUpperCase()}
                          </span>
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-xs text-slate-400 flex-wrap">
                          <span className="flex items-center gap-1 font-mono">
                            <MapPin className="w-3 h-3" />
                            {incident.latitude !== null && incident.longitude !== null
                              ? `${incident.latitude.toFixed(6)}, ${incident.longitude.toFixed(6)}`
                              : "Location unavailable"}
                          </span>
                          <span>{new Date(incident.triggered_at).toLocaleString()}</span>
                          <span className="font-mono">{incident.id.slice(0, 8)}...</span>
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={(e) => { e.stopPropagation(); resolveIncident(incident.id); }}
                        className="btn-primary text-sm"
                      >
                        <CheckCircle className="w-4 h-4" />
                        Resolve
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Selected Incident Details: Cameras & Footage Requests */}
      {selectedIncidentId && (
        <>
          {/* Nearby CCTV Cameras */}
          <section aria-label="Nearby CCTV Cameras">
            <div className="card">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
                  <Video className="w-5 h-5 text-cyan-500" />
                  Opt-In Cameras Near Incident ({nearbyCameras.length})
                </h3>
              </div>
              
              <div className="divide-y divide-slate-800">
                {nearbyCameras.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">
                    <Video className="w-12 h-12 mx-auto mb-2 opacity-30" />
                    <p>No opt-in cameras within 200m</p>
                    <p className="text-sm">Camera owners register via CCTV Registry</p>
                  </div>
                ) : (
                  nearbyCameras.map((camera) => (
                    <div key={camera.id} className="p-4 hover:bg-slate-900/50">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-cyan-500/20 flex items-center justify-center">
                            <Video className="w-5 h-5 text-cyan-400" />
                          </div>
                          <div>
                            <p className="font-medium text-slate-100">{camera.camera_code}</p>
                            <p className="text-sm text-slate-400">{camera.owner_name} • {camera.coverage_radius_m}m radius</p>
                          </div>
                        </div>
                        <button
                          onClick={() => requestFootage(camera.id, selectedIncidentId!)}
                          className="btn-cyan text-sm"
                        >
                          <Eye className="w-4 h-4" />
                          Request Footage
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Footage Requests */}
          <section aria-label="Footage Requests">
            <div className="card">
              <div className="p-4 border-b border-slate-800">
                <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
                  <Video className="w-5 h-5 text-cyan-500" />
                  Footage Requests
                </h3>
              </div>
              
              <div className="divide-y divide-slate-800">
                {footageRequests.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">
                    <Video className="w-12 h-12 mx-auto mb-2 opacity-30" />
                    <p>No footage requests</p>
                  </div>
                ) : (
                  footageRequests.map((request) => (
                    <div key={request.id} className="p-4 hover:bg-slate-900/50">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-slate-100">{request.camera?.camera_code || "Unknown Camera"}</span>
                            <span className={cn("badge px-2 py-0.5", getCctvRequestStatusColor(request.status))}>
                              {request.status.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-sm text-slate-400 mt-1">{request.request_message || "No message"}</p>
                          <div className="flex items-center gap-4 mt-2 text-xs text-slate-400">
                            <span>Requested: {new Date(request.created_at).toLocaleString()}</span>
                            {request.approved_at && <span>Approved: {new Date(request.approved_at).toLocaleString()}</span>}
                            {request.uploaded_at && <span>Uploaded: {new Date(request.uploaded_at).toLocaleString()}</span>}
                          </div>
                        </div>
                        
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {request.status === "pending" && (
                            <>
                              <button onClick={() => approveFootage(request.id, true)} className="btn-primary text-sm">
                                <CheckCircle className="w-4 h-4" />
                                Approve
                              </button>
                              <button onClick={() => approveFootage(request.id, false)} className="btn-danger text-sm">
                                <XCircle className="w-4 h-4" />
                                Deny
                              </button>
                            </>
                          )}
                          {request.status === "uploaded" && request.footage_sha256 && (
                            <button onClick={() => copyText(request.footage_sha256!)} className="btn-ghost p-2" title="Copy SHA-256">
                              <Copy className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Audit Trail */}
          <section aria-label="Audit Trail">
            <div className="card">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
                  <AlertTriangle className="w-5 h-5 text-amber-500" />
                  Audit Trail
                </h3>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Filter actions..."
                    value={auditFilter}
                    onChange={(e) => setAuditFilter(e.target.value)}
                    className="input w-64"
                  />
                </div>
              </div>
              
              <div className="max-h-96 overflow-y-auto scrollbar-thin">
                {filteredAuditLogs.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">
                    <AlertTriangle className="w-12 h-12 mx-auto mb-2 opacity-30" />
                    <p>No audit logs for this incident</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {filteredAuditLogs.map((log) => (
                      <div key={log.id} className="p-4 hover:bg-slate-900/50">
                        <div className="flex items-start gap-3">
                          <div className="w-8 h-8 rounded-lg bg-amber-500/20 flex items-center justify-center flex-shrink-0">
                            <AlertTriangle className="w-4 h-4 text-amber-400" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-slate-100">{log.action.replace(/_/g, " ")}</span>
                              <span className="badge bg-slate-700 text-slate-300">{log.entity_type}</span>
                            </div>
                            <p className="text-sm text-slate-400 mt-1 font-mono">{log.entity_id.slice(0, 8)}...</p>
                            <div className="flex items-center gap-4 mt-1 text-xs text-slate-500">
                              <span>{new Date(log.created_at).toLocaleString()}</span>
                              {log.actor_id && <span>Actor: {log.actor_id.slice(0, 8)}...</span>}
                            </div>
                            {Object.keys(log.details).length > 0 && (
                              <details className="mt-2">
                                <summary className="text-xs text-slate-500 cursor-pointer">View Details</summary>
                                <pre className="mt-1 text-xs text-slate-400 bg-slate-900/50 p-2 rounded overflow-x-auto">
                                  {JSON.stringify(log.details, null, 2)}
                                </pre>
                              </details>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}