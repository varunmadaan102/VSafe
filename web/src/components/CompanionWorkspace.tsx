"use client";

import { useState, useEffect, useCallback } from "react";
import { ShieldAlert, Cpu, Wifi, WifiOff, Bluetooth, BluetoothOff, AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { SOSButton } from "./SOSButton";
import { JourneyCheckIn } from "./JourneyCheckIn";
import { TrustedContacts } from "./TrustedContacts";
import { HardwareStatusPanel } from "./HardwareStatusPanel";
import { useVSafeSerial } from "@/hooks";
import { useToast } from "@/components/ui/toaster";
import type { IncidentWithRelations } from "@/types";

export function CompanionWorkspace() {
  const { toast } = useToast();
  const [activeIncident, setActiveIncident] = useState<IncidentWithRelations | null>(null);
  const [mode, setMode] = useState<"silent" | "alarm">("alarm");
  const [notifications, setNotifications] = useState<any[]>([]);
  const [isLoadingIncident, setIsLoadingIncident] = useState(false);

  // Hardware Serial Integration
  const [serialState, serialActions] = useVSafeSerial();
  const { connected, connecting, transport, lastEvent, eventHistory, error: serialError, sosRecord, audioTransfer } = serialState;
  const {
    connectDevice,
    connectBluetoothDevice,
    disconnectDevice,
    triggerRemoteSOS,
    disarmRemoteSOS,
    requestStatus,
    runSelfTest,
    retryAudioUpload,
    clearError,
  } = serialActions;

  // Load active incident from API (fallback for non-hardware users)
  const loadActiveIncident = useCallback(async () => {
    setIsLoadingIncident(true);
    try {
      const incident = await api.getActiveIncident();
      setActiveIncident(incident);
      if (incident) {
        setMode(incident.mode);
        setNotifications(incident.contacts_notifications || []);
      }
    } catch {
      // Ignore
    } finally {
      setIsLoadingIncident(false);
    }
  }, []);

  useEffect(() => {
    loadActiveIncident();
    const interval = setInterval(loadActiveIncident, 10000);
    return () => clearInterval(interval);
  }, [loadActiveIncident]);

  // Sync hardware events to local state
  useEffect(() => {
    if (lastEvent) {
      switch (lastEvent.type) {
        case 'SOS_TRIGGERED':
          setMode(lastEvent.mode.toLowerCase() as "silent" | "alarm");
          // Incident will be created via Supabase realtime in useVSafeSerial
          break;
        case 'SOS_DISARMED':
          setActiveIncident(null);
          setNotifications([]);
          break;
        case 'MODE_CHANGED':
          setMode(lastEvent.mode.toLowerCase() as "silent" | "alarm");
          break;
      }
    }
  }, [lastEvent]);

  // Sync sosRecord from Supabase to local state
  useEffect(() => {
    if (sosRecord && !activeIncident) {
      // Convert sosRecord to Incident format for display
      setActiveIncident({
        id: sosRecord.id,
        idempotency_key: sosRecord.id,
        user_id: sosRecord.user_id,
        status: sosRecord.status === 'active' ? 'active' : 'cancelled',
        mode: sosRecord.mode.toLowerCase() as "silent" | "alarm",
        latitude: sosRecord.lat,
        longitude: sosRecord.lng,
        accuracy_meters: sosRecord.accuracy_m,
        address: null,
        triggered_at: sosRecord.created_at,
        cancelled_at: sosRecord.status === 'disarmed' ? sosRecord.updated_at : null,
        resolved_at: null,
        resolved_by: null,
      } as IncidentWithRelations);
      setMode(sosRecord.mode.toLowerCase() as "silent" | "alarm");
    } else if (!sosRecord && activeIncident?.status === 'cancelled') {
      setActiveIncident(null);
    }
  }, [sosRecord, activeIncident]);

  const handleIncidentCreated = (incident: any) => {
    setActiveIncident(incident);
    setMode(incident.mode);
    setNotifications([]);
  };

  const handleIncidentCancelled = () => {
    setActiveIncident(null);
    setNotifications([]);
  };

  // Hardware connection handlers
  const handleConnectHardware = async () => {
    try {
      await connectDevice();
      toast({ title: "Hardware Connected", description: "ESP32-S3 USB serial bridge active", variant: "success" });
    } catch (err) {
      toast({ title: "Connection Failed", description: (err as Error).message, variant: "error" });
    }
  };

  const handleConnectBluetooth = async () => {
    try {
      await connectBluetoothDevice();
      toast({ title: "Bluetooth Connected", description: "ESP32-S3 BLE bridge active", variant: "success" });
    } catch (err) {
      toast({ title: "Bluetooth Connection Failed", description: (err as Error).message, variant: "error" });
    }
  };

  const handleDisconnectHardware = async () => {
    try {
      await disconnectDevice();
      toast({ title: "Hardware Disconnected", variant: "default" });
    } catch (err) {
      toast({ title: "Disconnect Failed", description: (err as Error).message, variant: "error" });
    }
  };

  const handleRunSelfTest = async () => {
    await runSelfTest();
    toast({ title: "Self-Test Started", description: "Check hardware serial console for results", variant: "default" });
  };

  const handleRequestStatus = async () => {
    await requestStatus();
    toast({ title: "Status Requested", description: "Hardware will respond with current state", variant: "default" });
  };

  const handleRemoteSOS = async () => {
    try {
      await triggerRemoteSOS();
      toast({ title: "Remote SOS Sent", description: "ESP32 will confirm the SOS state", variant: "warning" });
    } catch (err) {
      toast({ title: "Hardware Command Failed", description: (err as Error).message, variant: "error" });
    }
  };

  const handleRemoteDisarm = async () => {
    try {
      await disarmRemoteSOS();
      toast({ title: "Remote Disarm Sent", description: "ESP32 will confirm the disarm state", variant: "default" });
    } catch (err) {
      toast({ title: "Hardware Command Failed", description: (err as Error).message, variant: "error" });
    }
  };

  return (
    <div className="space-y-6 p-4 max-w-4xl mx-auto">
      {/* Hardware Status & Connection Panel */}
      <section aria-label="Hardware Bridge">
        <HardwareStatusPanel
          connected={connected}
          connecting={connecting}
          transport={transport}
          lastEvent={lastEvent}
          eventHistory={eventHistory}
          error={serialError}
          sosRecord={sosRecord}
          audioTransfer={audioTransfer}
          onConnect={handleConnectHardware}
          onConnectBluetooth={handleConnectBluetooth}
          onDisconnect={handleDisconnectHardware}
          onSelfTest={handleRunSelfTest}
          onRequestStatus={handleRequestStatus}
          onRemoteSOS={handleRemoteSOS}
          onRemoteDisarm={handleRemoteDisarm}
          onRetryAudioUpload={() => void retryAudioUpload().catch((err) => {
            toast({ title: "Audio Upload Failed", description: (err as Error).message, variant: "error" });
          })}
          onClearError={clearError}
        />
      </section>

      {/* SOS Button Section */}
      <section aria-label="Emergency SOS">
        <SOSButton
          mode={mode}
          onIncidentCreated={handleIncidentCreated}
          onIncidentCancelled={handleIncidentCancelled}
          hardwareConnected={connected}
          hardwareMode={lastEvent?.mode.toLowerCase() as "silent" | "alarm" | undefined}
          onRemoteSOS={() => void handleRemoteSOS()}
          onRemoteDisarm={() => void handleRemoteDisarm()}
        />
      </section>

      {/* Journey Check-In */}
      <section aria-label="Journey Check-In">
        <JourneyCheckIn />
      </section>

      {/* Trusted Contacts */}
      <section aria-label="Trusted Contacts">
        <TrustedContacts
          activeIncidentId={activeIncident?.id}
          incidentNotifications={notifications}
        />
      </section>

      {/* Active Incident Details */}
      {(activeIncident || sosRecord) && (
        <section aria-label="Active Incident Details">
          <div className="card p-4 space-y-3">
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
              <ShieldAlert className="w-5 h-5 text-crimson-500" />
              Active Incident Details
            </h3>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-slate-400">Status</p>
                <p className="font-medium capitalize">
                  {sosRecord?.status === 'active' ? 'ACTIVE SOS' : activeIncident?.status || 'UNKNOWN'}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Mode</p>
                <p className={mode === "silent" ? "font-medium text-amber-400" : "font-medium text-crimson-400"}>
                  {mode.toUpperCase()}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Location</p>
                <p className="font-medium font-mono text-xs">
                  {sosRecord 
                    ? `${sosRecord.lat?.toFixed(6) || 'N/A'}, ${sosRecord.lng?.toFixed(6) || 'N/A'}`
                    : activeIncident?.latitude != null && activeIncident.longitude != null
                      ? `${activeIncident.latitude.toFixed(6)}, ${activeIncident.longitude.toFixed(6)}`
                      : "N/A"}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Accuracy</p>
                <p className="font-medium">
                  {sosRecord?.accuracy_m 
                    ? `${Math.round(sosRecord.accuracy_m)}m` 
                    : activeIncident?.accuracy_meters 
                      ? `${Math.round(activeIncident.accuracy_meters)}m` 
                      : "Unknown"}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Triggered</p>
                <p className="font-medium">
                  {sosRecord?.created_at 
                    ? new Date(sosRecord.created_at).toLocaleString() 
                    : activeIncident 
                      ? new Date(activeIncident.triggered_at).toLocaleString() 
                      : 'N/A'}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Source</p>
                <p className="font-medium text-cyan-400">
                  {sosRecord ? 'Hardware Bridge (Supabase)' : 'API Polling'}
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Hardware Event Log */}
      {eventHistory.length > 0 && (
        <section aria-label="Hardware Event Log">
          <div className="card p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
                <Cpu className="w-5 h-5 text-cyan-500" />
                Hardware Event Log
              </h3>
              <span className="badge bg-cyan-500/20 text-cyan-400 border-cyan-500/30">
                {eventHistory.length} events
              </span>
            </div>
            <div className="max-h-48 overflow-y-auto scrollbar-thin space-y-1">
              {eventHistory.slice(-20).reverse().map((event, idx) => (
                <div key={idx} className="text-xs font-mono text-slate-300 bg-slate-900/50 p-2 rounded">
                  <span className="text-slate-500">[{new Date(event.uptime_ms).toISOString().substr(11, 12)}]</span>{' '}
                  <span className="text-emerald-400">{event.type}</span>{' '}
                  <span className="text-slate-400">state={event.state} mode={event.mode} mic={event.mic_peak}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}