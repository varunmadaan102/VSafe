"use client";

import { Cpu, Wifi, WifiOff, Bluetooth, BluetoothOff, AlertTriangle, CheckCircle2, RefreshCw, AlertCircle, PlayCircle, PauseCircle, Terminal, Zap, Shield } from "lucide-react";
import { cn } from "@/lib/utils";
import type { VSafeEvent, SOSRecord } from "@/hooks/useVSafeSerial";

interface HardwareStatusPanelProps {
  connected: boolean;
  connecting: boolean;
  lastEvent: VSafeEvent | null;
  eventHistory: VSafeEvent[];
  error: string | null;
  sosRecord: SOSRecord | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onSelfTest: () => void;
  onRequestStatus: () => void;
  onRemoteSOS: () => void;
  onRemoteDisarm: () => void;
  onClearError: () => void;
}

export function HardwareStatusPanel({
  connected,
  connecting,
  lastEvent,
  eventHistory,
  error,
  sosRecord,
  onConnect,
  onDisconnect,
  onSelfTest,
  onRequestStatus,
  onRemoteSOS,
  onRemoteDisarm,
  onClearError,
}: HardwareStatusPanelProps) {
  const getStatusColor = (connected: boolean) => 
    connected ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/30" 
    : "bg-slate-500/20 text-slate-400 border-slate-500/30";

  const getStatusIcon = (connected: boolean) => connected ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />;
  const getStatusText = (connected: boolean, connecting: boolean) => connecting ? "Connecting..." : (connected ? "Connected" : "Disconnected");

  const getLastEventDisplay = (event: VSafeEvent | null) => {
    if (!event) return <span className="text-slate-500">No events yet</span>;
    
    const eventColors: Record<string, string> = {
      'SOS_TRIGGERED': 'text-crimson-400',
      'SOS_DISARMED': 'text-emerald-400',
      'MODE_CHANGED': 'text-amber-400',
      'AUDIO_TELEMETRY': 'text-cyan-400',
      'HEARTBEAT': 'text-slate-400',
      'SELF_TEST_COMPLETE': 'text-emerald-400',
    };

    const color = eventColors[event.type] || 'text-slate-400';
    
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className={`font-mono ${color}`}>{event.type}</span>
        <span className="text-slate-500">state={event.state} mode={event.mode} mic={event.mic_peak}</span>
        <span className="text-slate-500 font-mono">@{event.uptime_ms}ms</span>
      </div>
    );
  };

  return (
    <div className="card p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
          <Cpu className="w-5 h-5 text-cyan-500" />
          ESP32-S3 Hardware Bridge
        </h3>
        <div className="flex items-center gap-2">
          <span className={cn(
            "badge px-2 py-1",
            getStatusColor(connected)
          )}>
            {getStatusIcon(connected)}
            {getStatusText(connected, connecting)}
          </span>
        </div>
      </div>

      {/* Connection Controls */}
      {!connected && !connecting && (
        <div className="flex flex-wrap gap-2">
          <button onClick={onConnect} className="btn-primary" disabled={connecting}>
            <Cpu className="w-4 h-4 mr-2" />
            Connect ESP32-S3 (115200 baud)
          </button>
          <button onClick={onSelfTest} className="btn-outline" disabled={connecting}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Run Self-Test
          </button>
        </div>
      )}

      {connected && (
        <div className="flex flex-wrap gap-2">
          <button onClick={onDisconnect} className="btn-outline">
            <PauseCircle className="w-4 h-4 mr-2" />
            Disconnect
          </button>
          <button onClick={onRequestStatus} className="btn-outline">
            <RefreshCw className="w-4 h-4 mr-2" />
            Request Status
          </button>
          <button onClick={onSelfTest} className="btn-outline">
            <Terminal className="w-4 h-4 mr-2" />
            Self-Test
          </button>
        </div>
      )}

      {/* Error Display */}
      {error && (
        <div className="p-3 rounded-lg bg-crimson-500/10 border border-crimson-500/30">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-crimson-400" />
            <span className="text-sm text-crimson-300">{error}</span>
          </div>
          <button onClick={onClearError} className="mt-2 text-xs text-crimson-400 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Last Event Display */}
      <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-slate-400">LAST EVENT</span>
          {lastEvent && (
            <span className={cn("badge px-2 py-0.5 text-xs", 
              lastEvent.type === 'SOS_TRIGGERED' && 'bg-crimson-500/20 text-crimson-400',
              lastEvent.type === 'SOS_DISARMED' && 'bg-emerald-500/20 text-emerald-400',
              lastEvent.type === 'MODE_CHANGED' && 'bg-amber-500/20 text-amber-400',
              'bg-slate-700 text-slate-300'
            )}>
              {lastEvent.type}
            </span>
          )}
        </div>
        {getLastEventDisplay(lastEvent)}
      </div>

      {/* SOS Record from Supabase */}
      {sosRecord && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-emerald-400">ACTIVE SOS RECORD (Supabase)</span>
            <span className="badge bg-emerald-500/20 text-emerald-400 border-emerald-500/30">
              {sosRecord.status === 'active' ? 'ACTIVE' : 'DISARMED'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-slate-400">Mode:</span>
              <span className="font-medium ml-1">{sosRecord.mode}</span>
            </div>
            <div>
              <span className="text-slate-400">Mic Peak:</span>
              <span className="font-medium ml-1">{sosRecord.mic_peak}</span>
            </div>
            <div>
              <span className="text-slate-400">Location:</span>
              <span className="font-medium ml-1 font-mono">
                {sosRecord.lat?.toFixed(6) || 'N/A'}, {sosRecord.lng?.toFixed(6) || 'N/A'}
              </span>
            </div>
            <div>
              <span className="text-slate-400">Accuracy:</span>
              <span className="font-medium ml-1">{sosRecord.accuracy_m ? `${Math.round(sosRecord.accuracy_m)}m` : 'N/A'}</span>
            </div>
            <div className="col-span-2">
              <span className="text-slate-400">Triggered:</span>
              <span className="font-medium ml-1">{sosRecord.created_at ? new Date(sosRecord.created_at).toLocaleString() : 'N/A'}</span>
            </div>
            <div className="col-span-2">
              <span className="text-slate-400">Updated:</span>
              <span className="font-medium ml-1">{sosRecord.updated_at ? new Date(sosRecord.updated_at).toLocaleString() : 'N/A'}</span>
            </div>
          </div>
        </div>
      )}

      {/* Quick Actions (when connected) */}
      {connected && (
        <div className="pt-2 border-t border-slate-800">
          <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-3">Remote Commands</h4>
          <div className="flex flex-wrap gap-2">
            <button 
              onClick={onRemoteSOS} 
              className="btn-danger text-sm"
              disabled={sosRecord?.status === 'active'}
            >
              <Shield className="w-3 h-3 mr-1" />
              Trigger SOS
            </button>
            <button 
              onClick={onRemoteDisarm} 
              className="btn-warning text-sm"
              disabled={sosRecord?.status !== 'active'}
            >
              <CheckCircle2 className="w-3 h-3 mr-1" />
              Disarm SOS
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Commands sent via Web Serial API at 115200 baud
          </p>
        </div>
      )}

      {/* Event Count Summary */}
      <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
        <span>
          Events captured: <span className="font-medium text-cyan-400">{eventHistory.length}</span>
        </span>
        {connected && (
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Live
          </span>
        )}
      </div>
    </div>
  );
}