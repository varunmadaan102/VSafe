"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { cn, getProvenanceColor, getProvenanceLabel, getConditionColor } from "@/lib/utils";
import { MapPin, Layers, RefreshCw, Crosshair, Plus, Filter, X } from "lucide-react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toaster";
import type { SafetyReport, StreetlightCondition, ReportProvenance } from "@/types";

const htmlEscapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;",
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => htmlEscapes[character]);

// Dynamic import Leaflet to avoid SSR issues
const LeafletMap = () => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markersRef = useRef<Map<string, any>>(new Map());
  const loadReportsRef = useRef<() => Promise<void>>(async () => {});
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [selectedLocation, setSelectedLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [showReportForm, setShowReportForm] = useState(false);
  const [filters, setFilters] = useState({
    provenance: "" as string,
    condition: "" as string,
  });
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();

  // Initialize map
  useEffect(() => {
    if (mapInstanceRef.current || !mapRef.current) return;

    const initMap = async () => {
      const L = (await import("leaflet")).default;
      
      // Fix default marker icons
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
        iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
        shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
      });

      const map = L.map(mapRef.current!, {
        center: [12.9716, 77.5946], // Default Bangalore
        zoom: 14,
        zoomControl: false,
        attributionControl: false,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      // Add zoom control top-right
      L.control.zoom({ position: "topright" }).addTo(map);

      // Add attribution bottom-right
      L.control.attribution({ position: "bottomright", prefix: false }).addTo(map);

      // Locate user on load
      map.locate({ setView: true, maxZoom: 16, watch: false });

      mapInstanceRef.current = map;

      // Click to add report
      map.on("click", (e: any) => {
        setSelectedLocation({ lat: e.latlng.lat, lng: e.latlng.lng });
        setShowReportForm(true);
      });

      void loadReportsRef.current();
    };

    initMap();

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  const loadReports = async () => {
    setIsLoading(true);
    try {
      const params: any = {};
      if (filters.provenance) params.provenance = filters.provenance;
      if (filters.condition) params.condition = filters.condition;
      const response = await api.listSafetyReports(params);
      setReports(response.items);
      await updateMarkers(response.items);
    } catch (error) {
      toast({ title: "Failed to load reports", variant: "error" });
    } finally {
      setIsLoading(false);
    }
  };
  loadReportsRef.current = loadReports;

  useEffect(() => {
    if (mapInstanceRef.current) {
      void loadReportsRef.current();
    }
  }, [filters.provenance, filters.condition]);

  const updateMarkers = async (newReports: SafetyReport[]) => {
    if (!mapInstanceRef.current) return;
    const L = (await import("leaflet")).default;

    // Remove old markers not in new reports
    const newIds = new Set(newReports.map((r) => r.id));
    markersRef.current.forEach((marker, id) => {
      if (!newIds.has(id)) {
        mapInstanceRef.current.removeLayer(marker);
        markersRef.current.delete(id);
      }
    });

    // Add/update markers
    newReports.forEach((report) => {
      const existing = markersRef.current.get(report.id);
      const color = getConditionColor(report.condition);
      const provenanceColor = getProvenanceColor(report.provenance).split(" ")[0].replace("text-", "bg-");

      const icon = L.divIcon({
        className: "custom-marker",
        html: `
          <div class="w-3 h-3 rounded-full border-2 border-white shadow-lg transform transition-all hover:scale-125" 
               style="background: ${getMarkerColor(report.condition)}; border-color: ${getProvenanceBorderColor(report.provenance)}"
               title="${report.condition} (${getProvenanceLabel(report.provenance)})">
          </div>
        `,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });

      if (existing) {
        existing.setLatLng([report.latitude, report.longitude]);
        existing.setIcon(icon);
      } else {
        const marker = L.marker([report.latitude, report.longitude], { icon }).addTo(mapInstanceRef.current);
        marker.bindPopup(createPopupContent(report));
        markersRef.current.set(report.id, marker);
      }
    });
  };

  const getMarkerColor = (condition: StreetlightCondition): string => {
    switch (condition) {
      case "working": return "#10B981";
      case "flickering": return "#F59E0B";
      case "broken": return "#EF4444";
      case "dark_zone": return "#64748B";
      default: return "#64748B";
    }
  };

  const getProvenanceBorderColor = (provenance: ReportProvenance): string => {
    switch (provenance) {
      case "officially_verified": return "#10B981";
      case "community_submitted": return "#06B6D4";
      case "outdated": return "#64748B";
      case "unverified": return "#F59E0B";
      default: return "#64748B";
    }
  };

  const createPopupContent = (report: SafetyReport) => {
    const description = report.description ? escapeHtml(report.description) : "";
    return `
      <div class="p-2 min-w-[200px]">
        <div class="flex items-center gap-2 mb-2">
          <span class="px-2 py-0.5 rounded text-xs font-medium ${getProvenanceColor(report.provenance)}">
            ${getProvenanceLabel(report.provenance)}
          </span>
          <span class="px-2 py-0.5 rounded text-xs font-medium text-white" style="background: ${getMarkerColor(report.condition)}">
            ${report.condition.replace("_", " ")}
          </span>
        </div>
        ${description ? `<p class="text-sm text-slate-300 mb-2">${description}</p>` : ""}
        <p class="text-xs text-slate-500 font-mono">${report.latitude.toFixed(6)}, ${report.longitude.toFixed(6)}</p>
        <p class="text-xs text-slate-500">Reported: ${new Date(report.created_at).toLocaleString()}</p>
        ${report.verified_at ? `<p class="text-xs text-emerald-400">Verified: ${new Date(report.verified_at).toLocaleString()}</p>` : ""}
      </div>
    `;
  };

  const handleSubmitReport = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedLocation) return;

    const formData = new FormData(e.currentTarget);
    const condition = formData.get("condition") as StreetlightCondition;
    const description = formData.get("description") as string;

    try {
      await api.createSafetyReport({
        latitude: selectedLocation.lat,
        longitude: selectedLocation.lng,
        condition,
        description,
      });
      toast({ title: "Report Submitted", variant: "success" });
      setShowReportForm(false);
      setSelectedLocation(null);
      loadReports();
    } catch (error) {
      toast({ title: "Failed to submit", description: (error as Error).message, variant: "error" });
    }
  };

  const handleLocate = () => {
    if (!mapInstanceRef.current) return;
    mapInstanceRef.current.locate({ setView: true, maxZoom: 16 });
  };

  return (
    <div className="h-full flex flex-col">
      {/* Map Container */}
      <div className="relative flex-1">
        <div ref={mapRef} className="isolate h-full w-full" />
        
        {/* Map Controls */}
        <div className="absolute top-4 left-4 z-10 flex flex-col gap-2">
          <button onClick={handleLocate} className="btn p-2 rounded-lg" title="Locate Me">
            <Crosshair className="w-5 h-5" />
          </button>
          <button onClick={loadReports} className="btn p-2 rounded-lg" title="Refresh Reports" disabled={isLoading}>
            <RefreshCw className={cn("w-5 h-5", isLoading && "animate-spin")} />
          </button>
        </div>

        {/* Legend */}
        <div className="absolute bottom-4 left-4 z-10 card p-3 max-w-xs">
          <h4 className="font-medium text-slate-200 mb-2 flex items-center gap-2">
            <Layers className="w-4 h-4" />
            Legend
          </h4>
          <div className="space-y-1.5 text-xs">
            {[
              { label: "Working", color: "#10B981" },
              { label: "Flickering", color: "#F59E0B" },
              { label: "Broken", color: "#EF4444" },
              { label: "Dark Zone", color: "#64748B" },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full border-2 border-white/20" style={{ background: item.color }} />
                <span className="text-slate-300">{item.label}</span>
              </div>
            ))}
            <div className="border-t border-slate-700 pt-2 mt-2 space-y-1.5">
              <p className="font-medium text-slate-300">Provenance</p>
              {[
                { label: "Officially Verified", color: "#10B981" },
                { label: "Community Report", color: "#06B6D4" },
                { label: "Outdated", color: "#64748B" },
                { label: "Unverified", color: "#F59E0B" },
              ].map((item) => (
                <div key={item.label} className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full border-2" style={{ background: "transparent", borderColor: item.color }} />
                  <span className="text-slate-400">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="absolute top-4 right-4 z-10 card p-2">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400" />
            <select
              aria-label="Filter by report provenance"
              value={filters.provenance}
              onChange={(e) => setFilters({ ...filters, provenance: e.target.value })}
              className="input py-1.5 text-sm bg-slate-900/80"
            >
              <option value="">All Provenance</option>
              <option value="officially_verified">Officially Verified</option>
              <option value="community_submitted">Community Report</option>
              <option value="outdated">Outdated</option>
              <option value="unverified">Unverified</option>
            </select>
            <select
              aria-label="Filter by streetlight condition"
              value={filters.condition}
              onChange={(e) => setFilters({ ...filters, condition: e.target.value })}
              className="input py-1.5 text-sm bg-slate-900/80"
            >
              <option value="">All Conditions</option>
              <option value="working">Working</option>
              <option value="flickering">Flickering</option>
              <option value="broken">Broken</option>
              <option value="dark_zone">Dark Zone</option>
            </select>
          </div>
        </div>
      </div>

      {/* Report Form Modal */}
      {showReportForm && selectedLocation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setShowReportForm(false)}>
          <div className="card w-full max-w-md p-4 animate-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-slate-100">Report Streetlight</h3>
              <button onClick={() => setShowReportForm(false)} className="btn-ghost p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-400 mb-4 font-mono">
              {selectedLocation.lat.toFixed(6)}, {selectedLocation.lng.toFixed(6)}
            </p>
            <form onSubmit={handleSubmitReport} className="space-y-3">
              <div>
                <label className="label">Condition *</label>
                <select
                  name="condition"
                  required
                  className="input"
                  defaultValue="broken"
                >
                  <option value="working">Working</option>
                  <option value="flickering">Flickering</option>
                  <option value="broken">Broken</option>
                  <option value="dark_zone">Dark Zone</option>
                </select>
              </div>
              <div>
                <label className="label">Description</label>
                <textarea
                  name="description"
                  rows={3}
                  className="input resize-none"
                  placeholder="Optional details..."
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowReportForm(false)} className="btn-outline flex-1">
                  <X className="w-4 h-4" />
                  Cancel
                </button>
                <button type="submit" className="btn-primary flex-1">
                  <MapPin className="w-4 h-4" />
                  Submit Report
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reports List */}
      <div className="card overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-slate-100">Reports ({reports.length})</h3>
          {isLoading && <RefreshCw className="w-5 h-5 animate-spin text-slate-400" />}
        </div>
        <div className="max-h-64 overflow-y-auto scrollbar-thin">
          {reports.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              <MapPin className="w-12 h-12 mx-auto mb-2 opacity-30" />
              <p>No reports in this area</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800">
              {reports.map((report) => (
                <div key={report.id} className="p-4 hover:bg-slate-900/50 cursor-pointer" onClick={() => {
                  if (mapInstanceRef.current) {
                    mapInstanceRef.current.setView([report.latitude, report.longitude], 17);
                    const marker = markersRef.current.get(report.id);
                    marker?.openPopup();
                  }
                }}>
                  <div className="flex items-start gap-3">
                    <div className="w-3 h-3 rounded-full border-2 mt-1 flex-shrink-0" 
                         style={{ background: getMarkerColor(report.condition), borderColor: getProvenanceBorderColor(report.provenance) }} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-100 truncate">
                          {report.condition.replace("_", " ")}
                        </span>
                        <span className={cn("badge px-1.5 py-0.5 text-xs", getProvenanceColor(report.provenance))}>
                          {getProvenanceLabel(report.provenance)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 font-mono mt-1">
                        {report.latitude.toFixed(6)}, {report.longitude.toFixed(6)}
                      </p>
                      {report.description && (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-1">{report.description}</p>
                      )}
                    </div>
                    <span className="text-xs text-slate-500 whitespace-nowrap">
                      {new Date(report.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export function SafetyMapWorkspace() {
  return (
    <div className="h-[calc(100vh-120px)] flex flex-col">
      <LeafletMap />
    </div>
  );
}