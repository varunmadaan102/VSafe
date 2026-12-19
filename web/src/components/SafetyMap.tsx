"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { cn, getProvenanceColor, getProvenanceLabel, getConditionColor } from "@/lib/utils";
import { MapPin, Layers, RefreshCw, Crosshair, Filter, X, ShieldAlert, BellRing } from "lucide-react";
import { api } from "@/lib/api";
import { useVSafeSerial } from "@/hooks";
import { useToast } from "@/components/ui/toaster";
import type { SafetyReport, StreetlightCondition, ReportProvenance } from "@/types";

const UNSAFE_AREA_RADIUS_METERS = 250;
const HAZARD_FETCH_RADIUS_METERS = 5000;

const isUnsafeReport = (report: SafetyReport) =>
  report.condition !== "working" && report.resolved_at === null && report.provenance !== "outdated";

const distanceMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latDelta = radians(b.lat - a.lat);
  const lngDelta = radians(b.lng - a.lng);
  const value = Math.sin(latDelta / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(lngDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
};

const reportReason = (report: SafetyReport) =>
  report.description?.trim() || `${report.condition.replace("_", " ")} streetlight report`;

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
  const unsafeAreasRef = useRef<Map<string, any>>(new Map());
  const userMarkerRef = useRef<any>(null);
  const userAccuracyRef = useRef<any>(null);
  const loadReportsRef = useRef<() => Promise<void>>(async () => {});
  const loadNearbyHazardsRef = useRef<(location: { lat: number; lng: number }, force?: boolean) => Promise<void>>(async () => {});
  const updateCurrentLocationRef = useRef<(position: GeolocationPosition, center?: boolean) => Promise<void>>(async () => {});
  const unsafeReportsRef = useRef<SafetyReport[]>([]);
  const lastHazardFetchRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastHazardFetchAttemptRef = useRef(0);
  const hazardFetchInProgressRef = useRef(false);
  const pendingHazardLocationRef = useRef<{ lat: number; lng: number } | null>(null);
  const pendingHazardRefreshRef = useRef(false);
  const needsInitialHazardRefreshRef = useRef(false);
  const locationWatchRef = useRef<number | null>(null);
  const currentLocationRef = useRef<{ lat: number; lng: number; accuracy: number } | null>(null);
  const insideUnsafeAreasRef = useRef<Set<string>>(new Set());
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [insideUnsafeAreas, setInsideUnsafeAreas] = useState<SafetyReport[]>([]);
  const [isWatchingLocation, setIsWatchingLocation] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [showReportForm, setShowReportForm] = useState(false);
  const [filters, setFilters] = useState({
    provenance: "" as string,
    condition: "" as string,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [{ connected: hardwareConnected }, { triggerSafetyWarning }] = useVSafeSerial();
  const { toast } = useToast();

  const updateUnsafeAreas = useCallback(async (hazards: SafetyReport[]) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const L = (await import("leaflet")).default;
    const visible = hazards.filter(isUnsafeReport);
    const ids = new Set(visible.map((report) => report.id));

    unsafeAreasRef.current.forEach((circle, id) => {
      if (!ids.has(id)) {
        map.removeLayer(circle);
        unsafeAreasRef.current.delete(id);
      }
    });

    visible.forEach((report) => {
      const color = report.condition === "flickering" ? "#F59E0B" : "#EF4444";
      const circle = unsafeAreasRef.current.get(report.id) ?? L.circle(
        [report.latitude, report.longitude],
        { radius: UNSAFE_AREA_RADIUS_METERS, color, weight: 1.5, fillColor: color, fillOpacity: 0.14 },
      ).addTo(map);
      circle.setLatLng([report.latitude, report.longitude]);
      circle.setStyle({ color, fillColor: color });
      circle.setRadius(UNSAFE_AREA_RADIUS_METERS);
      circle.bindPopup(`
        <div class="p-2 min-w-[200px]">
          <strong class="text-red-700">Reported safety concern</strong>
          <p>${escapeHtml(reportReason(report))}</p>
          <p>${escapeHtml(getProvenanceLabel(report.provenance))} · ${UNSAFE_AREA_RADIUS_METERS} m alert area</p>
        </div>
      `);
      circle.bindTooltip(`${report.condition.replace("_", " ")} · ${UNSAFE_AREA_RADIUS_METERS} m`);
      unsafeAreasRef.current.set(report.id, circle);
    });
  }, []);

  const alertOnUnsafeEntry = useCallback((entered: SafetyReport[]) => {
    if (entered.length === 0) return;
    const summary = entered
      .slice(0, 3)
      .map((report) => `${report.condition.replace("_", " ")}: ${reportReason(report)}`)
      .join("; ");
    const description = entered.length > 3 ? `${summary}; and ${entered.length - 3} more` : summary;
    toast({ title: "Unsafe area nearby", description, variant: "warning" });
    if (typeof navigator.vibrate === "function") navigator.vibrate([220, 100, 220]);
    if ("Notification" in window && window.isSecureContext && Notification.permission === "granted") {
      try {
        new Notification("VSafe: unsafe area nearby", { body: description, tag: "vsafe-unsafe-area" });
      } catch (error) {
        toast({
          title: "Browser notification unavailable",
          description: error instanceof Error ? error.message : "The in-app and device alerts still work.",
          variant: "error",
        });
      }
    }
    if (hardwareConnected) {
      void triggerSafetyWarning().catch((error) => {
        toast({
          title: "Band vibration failed",
          description: error instanceof Error ? error.message : "Reconnect the VSafe device",
          variant: "error",
        });
      });
    }
  }, [hardwareConnected, toast, triggerSafetyWarning]);

  const checkUnsafeAreaEntry = useCallback((location: { lat: number; lng: number }) => {
    const nextInside = new Set<string>();
    const entered: SafetyReport[] = [];
    unsafeReportsRef.current.forEach((report) => {
      const wasInside = insideUnsafeAreasRef.current.has(report.id);
      const distance = distanceMeters(location, { lat: report.latitude, lng: report.longitude });
      const threshold = UNSAFE_AREA_RADIUS_METERS + (wasInside ? 75 : 0);
      if (distance <= threshold) {
        nextInside.add(report.id);
        if (!wasInside) entered.push(report);
      }
    });
    insideUnsafeAreasRef.current = nextInside;
    setInsideUnsafeAreas(unsafeReportsRef.current.filter((report) => nextInside.has(report.id)));
    alertOnUnsafeEntry(entered);
  }, [alertOnUnsafeEntry]);

  const loadNearbyHazards = useCallback(async (location: { lat: number; lng: number }, force = false) => {
    const lastFetch = lastHazardFetchRef.current;
    if (hazardFetchInProgressRef.current) {
      if (force) {
        pendingHazardLocationRef.current = location;
        pendingHazardRefreshRef.current = true;
      }
      return;
    }
    if (!force && (
      Date.now() - lastHazardFetchAttemptRef.current < 30000 ||
      (lastFetch && distanceMeters(location, lastFetch) < HAZARD_FETCH_RADIUS_METERS / 2)
    )) return;

    hazardFetchInProgressRef.current = true;
    lastHazardFetchAttemptRef.current = Date.now();
    try {
      const firstPage = await api.listSafetyReports({
        lat: location.lat,
        lon: location.lng,
        radius_m: HAZARD_FETCH_RADIUS_METERS,
        page: 1,
        page_size: 200,
      });
      const items = [...firstPage.items];
      for (let page = 2; page <= firstPage.total_pages; page += 1) {
        const nextPage = await api.listSafetyReports({
          lat: location.lat,
          lon: location.lng,
          radius_m: HAZARD_FETCH_RADIUS_METERS,
          page,
          page_size: 200,
        });
        items.push(...nextPage.items);
      }
      const hazards = items.filter((report) =>
        isUnsafeReport(report) &&
        distanceMeters(location, { lat: report.latitude, lng: report.longitude }) <= HAZARD_FETCH_RADIUS_METERS,
      );
      unsafeReportsRef.current = hazards;
      lastHazardFetchRef.current = location;
      insideUnsafeAreasRef.current = new Set(
        [...insideUnsafeAreasRef.current].filter((id) => hazards.some((report) => report.id === id)),
      );
      await updateUnsafeAreas(hazards);
      if (currentLocationRef.current) checkUnsafeAreaEntry(currentLocationRef.current);
    } catch (error) {
      toast({
        title: "Could not load nearby safety reports",
        description: error instanceof Error ? error.message : "Check your connection and try again.",
        variant: "error",
      });
    } finally {
      hazardFetchInProgressRef.current = false;
      if (pendingHazardRefreshRef.current && pendingHazardLocationRef.current) {
        const pendingLocation = pendingHazardLocationRef.current;
        pendingHazardLocationRef.current = null;
        pendingHazardRefreshRef.current = false;
        void loadNearbyHazardsRef.current(pendingLocation, true);
      }
    }
  }, [checkUnsafeAreaEntry, toast, updateUnsafeAreas]);
  loadNearbyHazardsRef.current = loadNearbyHazards;

  const updateCurrentLocation = useCallback(async (position: GeolocationPosition, center = false) => {
    const location = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
    currentLocationRef.current = location;
    setCurrentLocation(location);
    setLocationError(null);
    checkUnsafeAreaEntry(location);
    const forceHazardRefresh = needsInitialHazardRefreshRef.current;
    needsInitialHazardRefreshRef.current = false;
    void loadNearbyHazards(location, forceHazardRefresh);

    const map = mapInstanceRef.current;
    if (!map) return;
    const L = (await import("leaflet")).default;
    const icon = L.divIcon({
      className: "current-location-marker",
      html: '<span class="block h-4 w-4 rounded-full border-[3px] border-white bg-sky-500 shadow-lg"></span>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });
    if (userMarkerRef.current) {
      userMarkerRef.current.setLatLng([location.lat, location.lng]);
      userMarkerRef.current.setIcon(icon);
    } else {
      userMarkerRef.current = L.marker([location.lat, location.lng], { icon, zIndexOffset: 1000 })
        .addTo(map)
        .bindPopup("Your current location");
    }
    if (userAccuracyRef.current) {
      userAccuracyRef.current.setLatLng([location.lat, location.lng]);
      userAccuracyRef.current.setRadius(location.accuracy);
    } else {
      userAccuracyRef.current = L.circle([location.lat, location.lng], {
        radius: location.accuracy,
        color: "#38BDF8",
        weight: 1,
        fillColor: "#38BDF8",
        fillOpacity: 0.08,
      }).addTo(map);
    }
    if (center) map.setView([location.lat, location.lng], 16);
  }, [checkUnsafeAreaEntry, loadNearbyHazards]);
  updateCurrentLocationRef.current = updateCurrentLocation;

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

      mapInstanceRef.current = map;
      void updateUnsafeAreas(unsafeReportsRef.current);
      const loadMapHazards = () => {
        if (locationWatchRef.current !== null) return;
        const center = map.getCenter();
        void loadNearbyHazardsRef.current({ lat: center.lat, lng: center.lng });
      };
      map.on("moveend", loadMapHazards);
      loadMapHazards();

      // Click to add report
      map.on("click", (e: any) => {
        setSelectedLocation({ lat: e.latlng.lat, lng: e.latlng.lng });
        setShowReportForm(true);
      });

      void loadReportsRef.current();
    };

    initMap();

    return () => {
      if (locationWatchRef.current !== null) {
        navigator.geolocation.clearWatch(locationWatchRef.current);
        locationWatchRef.current = null;
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [updateUnsafeAreas]);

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

  const handleRefreshReports = () => {
    void loadReports();
    if (currentLocationRef.current) {
      lastHazardFetchRef.current = null;
      lastHazardFetchAttemptRef.current = 0;
      void loadNearbyHazards(currentLocationRef.current);
    }
  };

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
      const created = await api.createSafetyReport({
        latitude: selectedLocation.lat,
        longitude: selectedLocation.lng,
        condition,
        description,
      });
      if (isUnsafeReport(created)) {
        unsafeReportsRef.current = [
          ...unsafeReportsRef.current.filter((report) => report.id !== created.id),
          created,
        ];
        await updateUnsafeAreas(unsafeReportsRef.current);
        if (currentLocationRef.current) checkUnsafeAreaEntry(currentLocationRef.current);
      }
      toast({ title: "Report Submitted", variant: "success" });
      setShowReportForm(false);
      setSelectedLocation(null);
      loadReports();
    } catch (error) {
      toast({ title: "Failed to submit", description: (error as Error).message, variant: "error" });
    }
  };

  const handleLocate = () => {
    if (!navigator.geolocation) {
      setLocationError("Location is unavailable in this browser.");
      return;
    }
    needsInitialHazardRefreshRef.current = true;
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => void updateCurrentLocationRef.current(position, true),
        (error) => {
          setLocationError(error.message);
          toast({ title: "Could not locate you", description: error.message, variant: "error" });
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Allow location access and try again.";
      setLocationError(message);
      toast({ title: "Could not locate you", description: message, variant: "error" });
    }
  };

  const handleEnableLocationAlerts = async () => {
    if (!navigator.geolocation) {
      setLocationError("Location alerts are not supported by this browser.");
      return;
    }
    if (locationWatchRef.current !== null) return;
    if ("Notification" in window && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        toast({ title: "Notifications unavailable", description: "In-app and band alerts will still work.", variant: "default" });
      }
    }
    lastHazardFetchRef.current = null;
    lastHazardFetchAttemptRef.current = 0;
    needsInitialHazardRefreshRef.current = true;
    try {
      locationWatchRef.current = navigator.geolocation.watchPosition(
        (position) => void updateCurrentLocationRef.current(position, currentLocationRef.current === null),
        (error) => setLocationError(error.message),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
      );
      setIsWatchingLocation(true);
      setLocationError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Allow location access and try again.";
      setLocationError(message);
      toast({ title: "Could not start location alerts", description: message, variant: "error" });
    }
  };

  const handleDisableLocationAlerts = () => {
    if (locationWatchRef.current !== null) {
      navigator.geolocation.clearWatch(locationWatchRef.current);
      locationWatchRef.current = null;
    }
    setIsWatchingLocation(false);
    insideUnsafeAreasRef.current.clear();
    setInsideUnsafeAreas([]);
  };

  return (
    <div className="h-full flex flex-col">
      {/* Map Container */}
      <div className="relative flex-1">
        <div ref={mapRef} className="isolate h-full w-full" />
        
        {/* Map Controls */}
        <div className="absolute top-4 left-4 z-10 flex flex-col gap-2">
          <button onClick={handleLocate} className="btn p-2 rounded-lg" title="Locate me" aria-label="Locate me">
            <Crosshair className="w-5 h-5" />
          </button>
          <button
            onClick={isWatchingLocation ? handleDisableLocationAlerts : handleEnableLocationAlerts}
            className={cn("btn p-2 rounded-lg", isWatchingLocation && "text-sky-300")}
            title={isWatchingLocation ? "Stop location alerts" : "Enable location alerts"}
            aria-label={isWatchingLocation ? "Stop location alerts" : "Enable location alerts"}
            aria-pressed={isWatchingLocation}
          >
            <BellRing className="w-5 h-5" />
          </button>
          <button onClick={handleRefreshReports} className="btn p-2 rounded-lg" title="Refresh reports" aria-label="Refresh reports" disabled={isLoading}>
            <RefreshCw className={cn("w-5 h-5", isLoading && "animate-spin")} />
          </button>
        </div>

        {(isWatchingLocation || insideUnsafeAreas.length > 0 || locationError) && (
          <div className="absolute top-4 left-16 right-4 z-10 max-w-md rounded-lg border border-slate-700 bg-slate-950/95 p-3 shadow-lg" aria-live="polite">
            {locationError ? (
              <p className="text-sm text-amber-300">Location unavailable: {locationError}</p>
            ) : insideUnsafeAreas.length > 0 ? (
              <div>
                <p className="flex items-center gap-2 font-semibold text-red-300">
                  <ShieldAlert className="h-4 w-4" />
                  Unsafe area nearby
                </p>
                <p className="mt-1 text-xs text-slate-300">
                  {insideUnsafeAreas.slice(0, 2).map(reportReason).join("; ")}
                  {insideUnsafeAreas.length > 2 ? `; and ${insideUnsafeAreas.length - 2} more` : ""}
                </p>
              </div>
            ) : (
              <p className="text-sm text-sky-200">
                Location alerts are active{currentLocation ? ` · ±${Math.round(currentLocation.accuracy)} m accuracy` : ""}.
                Keep this map open; background tracking may pause. Band vibration works when connected.
              </p>
            )}
          </div>
        )}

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
              { label: "Approx. unsafe area (250 m)", color: "#EF4444" },
              { label: "Your location", color: "#38BDF8" },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-2">
                <span
                  className={cn("w-3 h-3 border-2 border-white/20", item.label.startsWith("Approx.") ? "rounded-sm opacity-60" : "rounded-full")}
                  style={{ background: item.color }}
                />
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