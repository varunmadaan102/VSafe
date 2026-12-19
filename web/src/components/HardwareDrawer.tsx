"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Bluetooth, X, Terminal, Square, RotateCcw, Volume2, VolumeX, Mic, Trash2, Copy, Check, ShieldAlert, Shield } from "lucide-react";
import { serialParser } from "@/lib/serialParser";
import type { ESP32Event } from "@/types";
import { api } from "@/lib/api";
import { computeSha256Async } from "@/lib/utils";
import { useToast } from "@/components/ui/toaster";
import { useVSafeSerial } from "@/hooks";

interface HardwareDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export function HardwareDrawer({ isOpen, onClose }: HardwareDrawerProps) {
  const { toast } = useToast();
  const [hardwareState, hardwareActions] = useVSafeSerial();
  const { connected: isConnected, connecting, transport, eventHistory, lastEvent } = hardwareState;
  const { connectDevice, connectBluetoothDevice, disconnectDevice } = hardwareActions;
  const [consoleLines, setConsoleLines] = useState<string[]>([]);
  const [simulatedState, setSimulatedState] = useState<"READY" | "SOS_ACTIVE" | null>(null);
  const [simulatedMode, setSimulatedMode] = useState<"silent" | "alarm" | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const consoleRef = useRef<HTMLDivElement>(null);
  const loggedEventCountRef = useRef(0);

  const currentState = lastEvent
    ? lastEvent.state
    : simulatedState;
  const currentMode = lastEvent
    ? lastEvent.mode.toLowerCase() as "silent" | "alarm"
    : simulatedMode;

  // Keep the diagnostics console connected to the single shared browser/device session.
  useEffect(() => {
    const newEvents = eventHistory.slice(loggedEventCountRef.current);
    loggedEventCountRef.current = eventHistory.length;
    if (newEvents.length === 0) return;
    const lines = newEvents.map((event) => {
      const timestamp = new Date().toLocaleTimeString();
      return `[${timestamp}] ${event.raw_line || event.type}`;
    });
    setConsoleLines((previous) => [...previous, ...lines].slice(-200));
  }, [eventHistory]);

  useEffect(() => {
    const handler = (event: ESP32Event) => {
      const timestamp = new Date().toLocaleTimeString();
      setConsoleLines((previous) => [...previous.slice(-199), `[${timestamp}] [SIM] ${event.raw_line}`]);
      const state = event.parsed_data.state;
      const eventType = String(event.parsed_data.type ?? event.raw_line.split("=")[1]?.split(",")[0] ?? "");
      const mode = String(event.parsed_data.mode ?? "").toLowerCase();
      if (state === "READY" || state === "SOS_ACTIVE") setSimulatedState(state);
      if (mode === "silent" || mode === "alarm") setSimulatedMode(mode);
      if (eventType === "SOS_TRIGGERED") setSimulatedState("SOS_ACTIVE");
      if (eventType === "SOS_CANCELLED" || eventType === "SOS_DISARMED") setSimulatedState("READY");
    };
    return serialParser.addHandler(handler);
  }, []);

  // Scroll to bottom
  useEffect(() => {
    if (consoleRef.current) {
      consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }
  }, [consoleLines]);

  const addConsoleLine = (line: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setConsoleLines((prev) => [...prev.slice(-199), `[${timestamp}] [SIM] ${line}`]);
  };

  const handleConnect = async () => {
    try {
      await connectDevice();
      toast({ title: "Connected", description: "ESP32-S3 USB serial connection established", variant: "success" });
    } catch (error) {
      toast({ title: "Connection Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const handleBluetoothConnect = async () => {
    try {
      await connectBluetoothDevice();
      toast({ title: "Connected", description: "ESP32-S3 BLE connection established", variant: "success" });
    } catch (error) {
      toast({ title: "Bluetooth Connection Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectDevice();
      toast({ title: "Disconnected", variant: "default" });
    } catch (error) {
      toast({ title: "Disconnect Failed", description: (error as Error).message, variant: "error" });
    }
  };

  const simulateSosTriggered = () => {
    setIsSimulating(true);
    const mode = currentMode || "alarm";
    serialParser.simulateSosTriggered(mode);
    addConsoleLine(`VSAFE_EVENT=SOS_TRIGGERED,MODE=${mode.toUpperCase()},LAT=12.9716,LON=77.5946`);
    setTimeout(() => setIsSimulating(false), 1000);
  };

  const simulateSosCancel = () => {
    setIsSimulating(true);
    serialParser.simulateSosCancelled();
    addConsoleLine("VSAFE_EVENT=SOS_CANCELLED");
    setTimeout(() => setIsSimulating(false), 1000);
  };

  const simulateModeToggle = () => {
    const newMode = currentMode === "silent" ? "alarm" : "silent";
    serialParser.simulateModeChange(newMode);
    addConsoleLine(`MODE=${newMode.toUpperCase()}`);
    setSimulatedMode(newMode);
  };

  const simulateAudioCapture = async () => {
    setIsSimulating(true);
    addConsoleLine("SIMULATING: Generating 1s 16kHz PCM WAV...");
    
    try {
      // Generate a simple WAV in browser
      const sampleRate = 16000;
      const duration = 1;
      const frequency = 440;
      const amplitude = 0.3;
      const length = sampleRate * duration;
      const buffer = new ArrayBuffer(44 + length * 2);
      const view = new DataView(buffer);
      
      // WAV header
      const writeString = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
      };
      
      writeString(0, "RIFF");
      view.setUint32(4, 36 + length * 2, true);
      writeString(8, "WAVE");
      writeString(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // Mono
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true); // Byte rate
      view.setUint16(32, 2, true); // Block align
      view.setUint16(34, 16, true); // Bits per sample
      writeString(36, "data");
      view.setUint32(40, length * 2, true);
      
      // Generate sine wave
      for (let i = 0; i < length; i++) {
        const sample = Math.sin(2 * Math.PI * frequency * i / sampleRate) * amplitude * 32767;
        view.setInt16(44 + i * 2, sample, true);
      }
      
      const blob = new Blob([buffer], { type: "audio/wav" });
      const sha256 = await computeSha256Async(blob);
      const filename = `simulated_${Date.now()}.wav`;
      
      addConsoleLine(`Generated ${filename} (${blob.size} bytes, SHA256: ${sha256.slice(0,16)}...)`);

      const activeIncident = await api.getActiveIncident();
      if (!activeIncident) {
        throw new Error("An active SOS incident is required to attach evidence");
      }
      
      // Upload through evidence pipeline
      const uploadUrlResp = await api.getEvidenceUploadUrl({
        filename,
        content_type: "audio/wav",
        byte_size: blob.size,
      });
      
      // Upload to Supabase Storage
      const uploadResponse = await fetch(uploadUrlResp.upload_url, {
        method: "PUT",
        body: blob,
        headers: { "Content-Type": "audio/wav" },
      });
      if (!uploadResponse.ok) throw new Error("Could not upload the recording");
      
      addConsoleLine("Uploaded to storage, confirming...");
      
      await api.confirmEvidenceUpload({
        storage_path: uploadUrlResp.storage_path,
        incident_id: activeIncident.id,
        original_filename: filename,
        client_sha256: sha256,
        duration_seconds: 1,
      });
      
      addConsoleLine("Evidence confirmed & hashed on server!");
      toast({ title: "Audio Evidence Uploaded", description: "Simulated WAV uploaded and verified", variant: "success" });
    } catch (error) {
      addConsoleLine(`ERROR: ${(error as Error).message}`);
      toast({ title: "Simulation Failed", description: (error as Error).message, variant: "error" });
    } finally {
      setIsSimulating(false);
    }
  };

  const clearConsole = () => setConsoleLines([]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 hardware-drawer-enter">
      <div
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="absolute right-0 top-0 h-full w-full max-w-2xl bg-slate-950 border-l border-slate-800 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <Terminal className="w-5 h-5 text-cyan-500" />
            <h2 className="font-semibold text-slate-100">ESP32-S3 Hardware Bridge</h2>
            <span className={cn(
              "badge",
              isConnected ? "bg-emerald-500/20 text-emerald-400" : "bg-slate-500/20 text-white"
            )}>
              {isConnected ? (transport === "bluetooth" ? "Bluetooth LE" : "USB Serial") : "Disconnected"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={clearConsole} className="btn-ghost p-2" title="Clear Console">
              <Trash2 className="w-4 h-4" />
            </button>
            <button onClick={onClose} className="btn-ghost p-2" aria-label="Close">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Connection Controls */}
        {!isConnected && (
          <div className="p-4 border-b border-slate-800 flex flex-col gap-2">
            <button onClick={handleConnect} className="btn-primary w-full" disabled={connecting || isSimulating}>
              <RotateCcw className="w-4 h-4" />
              Connect via USB
            </button>
            <button onClick={handleBluetoothConnect} className="btn-outline w-full" disabled={connecting || isSimulating}>
              <Bluetooth className="w-4 h-4" />
              Connect via Bluetooth LE
            </button>
          </div>
        )}

        {isConnected && (
          <div className="p-4 border-b border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-400">Transport</span>
              <span className="font-mono text-cyan-400">{transport === "bluetooth" ? "BLE NUS" : "USB CDC · 115200 baud"}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-400">State</span>
              <span className={cn(
                "badge",
                currentState === "SOS_ACTIVE" ? "bg-crimson-500/20 text-crimson-400 animate-pulse" : "bg-emerald-500/20 text-emerald-400"
              )}>
                {currentState || "Unknown"}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-400">Mode</span>
              <span className={cn(
                "badge",
                currentMode === "silent" ? "bg-amber-500/20 text-amber-400" : "bg-crimson-500/20 text-crimson-400"
              )}>
                {currentMode?.toUpperCase() || "Unknown"}
              </span>
            </div>
            <button onClick={() => void handleDisconnect()} className="btn-outline w-full text-xs">
              Disconnect
            </button>
          </div>
        )}

        {/* Simulator Controls */}
        {process.env.NODE_ENV !== "production" && (
          <div className="p-4 border-b border-slate-800">
            <h3 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-3">Demo Simulator</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={simulateSosTriggered}
                disabled={isSimulating}
                className="btn-danger"
              >
                <ShieldAlert className="w-4 h-4" />
                SOS Triggered
              </button>
              <button
                onClick={simulateSosCancel}
                disabled={isSimulating}
                className="btn-warning"
              >
                <Shield className="w-4 h-4" />
                5s Hold Cancel
              </button>
              <button
                onClick={simulateModeToggle}
                disabled={isSimulating}
                className={cn("btn", currentMode === "silent" ? "btn-warning" : "btn-danger")}
              >
                <VolumeX className="w-4 h-4" />
                Toggle {currentMode === "silent" ? "ALARM" : "SILENT"}
              </button>
              <button
                onClick={simulateAudioCapture}
                disabled={isSimulating}
                className="btn-cyan"
              >
                <Mic className="w-4 h-4" />
                Sim Audio Capture
              </button>
            </div>
          </div>
        )}

        {/* Serial Console */}
        <div className="flex-1 overflow-hidden p-4">
          <div className="h-full bg-slate-900/50 rounded-lg border border-slate-800 font-mono text-xs text-slate-300 overflow-y-auto scrollbar-thin" ref={consoleRef}>
            <pre className="p-3 whitespace-pre-wrap break-words">
              {consoleLines.length === 0 ? (
                <span className="text-slate-500">Waiting for serial data... Connect hardware or use simulator.</span>
              ) : (
                consoleLines.map((line, i) => (
                  <div key={i} className="border-t border-slate-800/50 pt-0.5 first:border-0">{line}</div>
                ))
              )}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}