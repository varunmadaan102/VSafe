"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Shield, ShieldAlert, Loader2, X, Zap } from "lucide-react";
import { api } from "@/lib/api";
import { generateIdempotencyKey } from "@/lib/utils";
import { useToast } from "@/components/ui/toaster";
import { enqueueOfflineItem, getOfflineQueueCount } from "@/lib/offlineQueue";
import { useVSafeSerial } from "@/hooks";

interface SOSButtonProps {
  mode: "silent" | "alarm";
  onIncidentCreated: (incident: any) => void;
  onIncidentCancelled: () => void;
  // Hardware integration (optional)
  hardwareConnected?: boolean;
  hardwareMode?: "silent" | "alarm";
  onRemoteSOS?: () => void;
  onRemoteDisarm?: () => void;
}

export function SOSButton({ 
  mode, 
  onIncidentCreated, 
  onIncidentCancelled,
  hardwareConnected = false,
  hardwareMode,
  onRemoteSOS,
  onRemoteDisarm,
}: SOSButtonProps) {
  const { toast } = useToast();
  const [, serialActions] = useVSafeSerial();
  const { triggerRemoteSOS, disarmRemoteSOS } = serialActions;
  const [isPressing, setIsPressing] = useState(false);
  const [pressProgress, setPressProgress] = useState(0);
  const [isActive, setIsActive] = useState(false);
  const [activeIncidentId, setActiveIncidentId] = useState<string | null>(null);
  const [activeIdempotencyKey, setActiveIdempotencyKey] = useState<string | null>(null);
  const pressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressRef = useRef(0);
  const triggerSOSRef = useRef<() => Promise<void>>(async () => {});

  // Check for existing active incident on mount
  useEffect(() => {
    const checkActive = async () => {
      try {
        const incident = await api.getActiveIncident();
        if (incident) {
          setIsActive(true);
          setActiveIncidentId(incident.id);
          setActiveIdempotencyKey(incident.idempotency_key);
        }
      } catch {
        // Ignore
      }
    };
    checkActive();
  }, []);

  const startPress = useCallback(() => {
    if (isActive) return; // Can't trigger new SOS while one is active
    setIsPressing(true);
    progressRef.current = 0;
    setPressProgress(0);

    pressTimerRef.current = setInterval(() => {
      progressRef.current += 100; // ms
      setPressProgress(Math.min(progressRef.current, 5000));
    }, 100);

    holdTimerRef.current = setTimeout(() => {
      // This would be for cancel, but we trigger immediately
    }, 5000);
  }, [isActive]);

  const endPress = useCallback(async () => {
    if (!isPressing) return;
    setIsPressing(false);
    if (pressTimerRef.current) clearInterval(pressTimerRef.current);
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    setPressProgress(0);

    // Trigger SOS immediately on press release (tap)
    if (!isActive) {
      await triggerSOSRef.current();
    }
  }, [isPressing, isActive]);

  const triggerSOS = async () => {
    // If hardware connected, use remote trigger
    if (hardwareConnected && onRemoteSOS) {
      try {
        onRemoteSOS();
        // The hardware will send SOS_TRIGGERED event which will be handled by parent
        return;
      } catch (err) {
        console.warn('Remote SOS failed, falling back to API:', err);
      }
    }

    // Continue without location rather than creating an incident at a false demo location.
    let coordinates: { latitude: number | null; longitude: number | null; accuracy_meters: number | null } = {
      latitude: null,
      longitude: null,
      accuracy_meters: null,
    };
    triggerSOSRef.current = triggerSOS;
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 5000,
          maximumAge: 0,
        });
      });
      coordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy_meters: position.coords.accuracy,
      };
    } catch {
      // Location is optional for an emergency alert.
    }

    const idempotencyKey = generateIdempotencyKey();
    try {
      const incident = await api.createIncident({
        idempotency_key: idempotencyKey,
        ...coordinates,
        mode,
      });

      setIsActive(true);
      setActiveIncidentId(incident.id);
      setActiveIdempotencyKey(idempotencyKey);
      onIncidentCreated(incident);
      toast({
        title: "SOS Triggered",
        description: coordinates.latitude === null ? "Incident recorded; location unavailable" : "SOS incident recorded",
        variant: coordinates.latitude === null ? "warning" : "success",
      });
    } catch (error) {
      if (error instanceof TypeError || !navigator.onLine) {
        await enqueueOfflineItem({
          type: "sos_trigger",
          payload: {
            idempotency_key: idempotencyKey,
            ...coordinates,
            mode,
          },
          idempotency_key: idempotencyKey,
        });
        toast({
          title: "Queued Offline",
          description: coordinates.latitude === null ? "Location unavailable" : "SOS will send when online",
          variant: "warning",
        });
      } else {
        toast({ title: "Failed to Trigger SOS", description: (error as Error).message, variant: "error" });
      }
    }
  };

  const cancelSOS = async () => {
    // If hardware connected, use remote disarm
    if (hardwareConnected && onRemoteDisarm) {
      try {
        onRemoteDisarm();
        return;
      } catch (err) {
        console.warn('Remote disarm failed, falling back to API:', err);
      }
    }

    if (!activeIncidentId || !activeIdempotencyKey) return;
    
    try {
      await api.cancelIncident(activeIncidentId, activeIdempotencyKey);
      setIsActive(false);
      setActiveIncidentId(null);
      setActiveIdempotencyKey(null);
      onIncidentCancelled();
      toast({ title: "SOS Cancelled", variant: "default" });
    } catch (error) {
      // Queue for offline
      await enqueueOfflineItem({
        type: "sos_cancel",
        payload: { incident_id: activeIncidentId, idempotency_key: activeIdempotencyKey },
        idempotency_key: activeIdempotencyKey,
      });
      toast({ title: "Cancellation Queued", description: "Will process when online", variant: "warning" });
    }
  };

  // Handle 5-second hold to cancel when active
  const handleMouseDown = () => {
    if (!isActive) {
      startPress();
    } else {
      // Start cancel progress
      setIsPressing(true);
      progressRef.current = 0;
      setPressProgress(0);
      pressTimerRef.current = setInterval(() => {
        progressRef.current += 100;
        setPressProgress(Math.min(progressRef.current, 5000));
        if (progressRef.current >= 5000) {
          if (pressTimerRef.current) clearInterval(pressTimerRef.current);
          cancelSOS();
          setIsPressing(false);
          setPressProgress(0);
        }
      }, 100);
    }
  };

  const handleMouseUp = () => {
    if (isActive && isPressing) {
      // Cancel the cancel
      if (pressTimerRef.current) clearInterval(pressTimerRef.current);
      setIsPressing(false);
      setPressProgress(0);
    } else {
      endPress();
    }
  };

  // Touch support
  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    handleMouseDown();
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    handleMouseUp();
  };

  const ringCircumference = 2 * Math.PI * 56; // r=56

  // Determine effective mode (hardware takes precedence when connected)
  const effectiveMode = mode;
  const isHardwareSynced = hardwareConnected;

  return (
    <div className="flex flex-col items-center gap-6">
      {/* Mode Banner */}
      <div className={cn(
        "w-full max-w-md px-4 py-3 rounded-xl text-center font-medium border",
        mode === "silent"
          ? "bg-amber-500/10 border-amber-500/30 text-amber-400"
          : "bg-crimson-500/10 border-crimson-500/30 text-crimson-400 animate-pulse"
      )}>
        <div className="flex items-center justify-center gap-2">
          {mode === "silent" ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
              </span>
              <span>SILENT MODE — Discreet haptic alert only</span>
            </>
          ) : (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-crimson-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-crimson-500"></span>
              </span>
              <span>ALARM MODE — Audible deterrent active</span>
            </>
          )}
          {hardwareConnected && (
            <span className="ml-2 px-2 py-0.5 text-xs rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">
              Hardware Synced
            </span>
          )}
        </div>
      </div>

      {/* SOS Button */}
      <div className="relative" role="button" aria-label={isActive ? "Hold 5s to cancel SOS" : "Press to trigger SOS"}>
        {/* Progress Ring */}
        {isPressing && (
          <svg className="absolute -inset-4" width="160" height="160">
            <circle
              cx="80"
              cy="80"
              r="56"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
              className="text-slate-700"
            />
            <circle
              cx="80"
              cy="80"
              r="56"
              fill="none"
              stroke={isActive ? "#F59E0B" : "#EF4444"}
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringCircumference - (pressProgress / 5000) * ringCircumference}
              className="transition-all duration-100 -rotate-90"
              style={{ transformOrigin: "center" }}
            />
          </svg>
        )}

        {/* Hardware Sync Indicator */}
        {hardwareConnected && !isActive && (
          <div className="absolute -top-3 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2 py-1 text-xs rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            Hardware Ready
          </div>
        )}

        {/* Main Button */}
        <button
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          disabled={isPressing && isActive} // Disable during cancel progress
          className={cn(
            "relative w-32 h-32 rounded-full flex items-center justify-center transition-all duration-200",
            "focus:outline-none focus-visible:ring-4 focus-visible:ring-offset-4 focus-visible:ring-offset-obsidian-DEFAULT",
            isActive
              ? "bg-crimson-500 text-white shadow-glow-crimson animate-pulse"
              : "bg-crimson-600 text-white hover:bg-crimson-500 shadow-glow-crimson",
            isPressing && !isActive && "scale-95"
          )}
          style={{ boxShadow: isActive ? "0 0 40px rgba(239, 68, 68, 0.6)" : "0 0 30px rgba(239, 68, 68, 0.4)" }}
        >
          {isActive ? (
            <>
              <ShieldAlert className="w-12 h-12" />
              <span className="absolute bottom-4 text-xs font-medium">Hold 5s to cancel</span>
            </>
          ) : (
            <>
              <Shield className="w-12 h-12" />
              <span className="absolute bottom-4 text-xs font-medium">Press for SOS</span>
            </>
          )}
          {hardwareConnected && !isActive && (
            <Zap className="absolute -top-2 -right-2 w-5 h-5 text-cyan-400 animate-pulse" />
          )}
        </button>

        {/* Status Text */}
        <div className="mt-4 text-center">
          {isActive ? (
            <p className="text-crimson-400 font-medium">SOS ACTIVE — Help is on the way</p>
          ) : isPressing ? (
            <p className="text-amber-400 font-medium">Hold to confirm...</p>
          ) : (
            <p className="text-slate-400">Tap the button to trigger emergency alert</p>
          )}
        </div>
      </div>

      {/* Notice */}
      <div className="w-full max-w-md px-4 py-3 rounded-lg bg-slate-900/50 border border-slate-800 text-center text-sm text-slate-400">
        <p>Notifying trusted contacts alerts your personal network; it does not automatically dispatch public emergency services.</p>
      </div>
    </div>
  );
}