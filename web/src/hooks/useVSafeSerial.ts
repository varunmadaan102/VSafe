/**
 * VSafe Web Serial Hook
 * Browser Web Serial API integration for ESP32-S3 communication at 115200 baud
 * Parses newline-delimited EVENT:{...} JSON telemetry
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

// Web Serial API types
interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

// ============================================================================
// TYPES
// ============================================================================
export type VSafeState = 'READY' | 'SOS_ACTIVE';
export type VSafeMode = 'ALARM' | 'SILENT';
export type VSafeEventType = 
  | 'BOOT' 
  | 'SOS_TRIGGERED' 
  | 'SOS_DISARMED' 
  | 'MODE_CHANGED' 
  | 'AUDIO_TELEMETRY' 
  | 'HEARTBEAT' 
  | 'SELF_TEST_COMPLETE'
  | 'STATUS';

export interface VSafeEvent {
  type: VSafeEventType;
  state: VSafeState;
  mode: VSafeMode;
  mic_peak: number;
  uptime_ms: number;
  lat?: number;
  lng?: number;
  raw_line?: string;
}

export interface SOSRecord {
  id?: string;
  user_id: string;
  device_id: string;
  status: 'active' | 'disarmed';
  mode: VSafeMode;
  mic_peak: number;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface VSafeSerialState {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  lastEvent: VSafeEvent | null;
  eventHistory: VSafeEvent[];
  sosRecord: SOSRecord | null;
}

export interface VSafeSerialActions {
  connectDevice: () => Promise<void>;
  disconnectDevice: () => Promise<void>;
  triggerRemoteSOS: () => Promise<void>;
  disarmRemoteSOS: () => Promise<void>;
  requestStatus: () => Promise<void>;
  runSelfTest: () => Promise<void>;
  toggleMicVUMeter: () => Promise<void>;
  clearError: () => void;
  clearHistory: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================
const DEVICE_ID = 'vsafe-esp32s3-001'; // In production, derive from hardware ID

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function getBrowserLocation(): Promise<{ lat: number; lng: number } | null> {
  if (!navigator.geolocation) return null;
  
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
    );
  });
}

// ============================================================================
// MAIN HOOK
// ============================================================================
export function useVSafeSerial(): [VSafeSerialState, VSafeSerialActions] {
  // Refs for serial connection
  const portRef = useRef<SerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const bufferRef = useRef<string>('');
  const keepReadingRef = useRef<boolean>(false);
  const supabaseChannelRef = useRef<any>(null);

  // State
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastEvent, setLastEvent] = useState<VSafeEvent | null>(null);
  const [eventHistory, setEventHistory] = useState<VSafeEvent[]>([]);
  const [sosRecord, setSosRecord] = useState<SOSRecord | null>(null);

  // ========================================================================
  // SUPABASE INTEGRATION
  // ========================================================================
  const insertSOSRecord = useCallback(async (event: VSafeEvent, lat: number | null, lng: number | null) => {
    if (!supabase) return;
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      console.error('[VSafe] Cannot save SOS record without an authenticated user');
      return;
    }
    
    const record: Omit<SOSRecord, 'id' | 'created_at' | 'updated_at'> = {
      user_id: user.id,
      device_id: DEVICE_ID,
      status: event.type === 'SOS_DISARMED' ? 'disarmed' : 'active',
      mode: event.mode,
      mic_peak: event.mic_peak,
      lat,
      lng,
      accuracy_m: null, // GPS accuracy not available in browser
    };

    const { data, error: insertError } = await supabase
      .from('sos_events')
      .insert(record)
      .select()
      .single();

    if (insertError) {
      console.error('[VSafe] Failed to insert SOS record:', insertError);
      return;
    }
    
    setSosRecord(data as SOSRecord);
    console.log('[VSafe] SOS record created:', data);
  }, []);

  const updateSOSRecord = useCallback(async (event: VSafeEvent, lat: number | null, lng: number | null) => {
    if (!supabase || !sosRecord) return;

    const { error: updateError } = await supabase
      .from('sos_events')
      .update({
        status: 'disarmed',
        mode: event.mode,
        mic_peak: event.mic_peak,
        lat,
        lng,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sosRecord.id);

    if (updateError) {
      console.error('[VSafe] Failed to update SOS record:', updateError);
      return;
    }

    setSosRecord({ ...sosRecord, status: 'disarmed', mode: event.mode, mic_peak: event.mic_peak, lat, lng });
    console.log('[VSafe] SOS record updated to disarmed');
  }, [sosRecord]);

  // ========================================================================
  // EVENT PARSING
  // ========================================================================
  const parseEventLine = useCallback((line: string): VSafeEvent | null => {
    const trimmed = line.trim();
    
    // Handle EVENT:{...} format
    if (trimmed.startsWith('EVENT:')) {
      try {
        const jsonStr = trimmed.slice(6);
        const parsed = JSON.parse(jsonStr);
        return {
          type: parsed.type,
          state: parsed.state,
          mode: parsed.mode,
          mic_peak: parsed.mic_peak ?? 0,
          uptime_ms: parsed.uptime_ms ?? 0,
          raw_line: trimmed,
        };
      } catch (e) {
        console.warn('[VSafe] Failed to parse EVENT JSON:', trimmed);
        return null;
      }
    }

    // Handle legacy VU: format
    if (trimmed.startsWith('VU:')) {
      const peak = parseInt(trimmed.slice(3), 10);
      return {
        type: 'AUDIO_TELEMETRY',
        state: 'READY',
        mode: 'ALARM',
        mic_peak: isNaN(peak) ? 0 : peak,
        uptime_ms: Date.now(),
        raw_line: trimmed,
      };
    }

    // Handle other debug lines
    return {
      type: 'STATUS',
      state: 'READY',
      mode: 'ALARM',
      mic_peak: 0,
      uptime_ms: Date.now(),
      raw_line: trimmed,
    };
  }, []);

  // ========================================================================
  // SERIAL READ LOOP
  // ========================================================================
  const readLoop = useCallback(async () => {
    const reader = readerRef.current;
    if (!reader) return;

    try {
      while (keepReadingRef.current && reader) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        // Decode and buffer
        bufferRef.current += new TextDecoder().decode(value);
        
        // Split by newlines
        const lines = bufferRef.current.split('\n');
        bufferRef.current = lines.pop() || ''; // Keep incomplete line in buffer

        for (const line of lines) {
          const parsed = parseEventLine(line);
          if (!parsed) continue;

          // Update state
          setLastEvent(parsed);
          setEventHistory(prev => [...prev.slice(-99), parsed]);

          // Handle SOS_TRIGGERED - capture GPS and insert to Supabase
          if (parsed.type === 'SOS_TRIGGERED') {
            const location = await getBrowserLocation();
            await insertSOSRecord(parsed, location?.lat ?? null, location?.lng ?? null);
          }

          // Handle SOS_DISARMED - update Supabase record
          if (parsed.type === 'SOS_DISARMED') {
            const location = await getBrowserLocation();
            await updateSOSRecord(parsed, location?.lat ?? null, location?.lng ?? null);
          }
        }
      }
    } catch (err) {
      if (keepReadingRef.current) {
        console.error('[VSafe] Read loop error:', err);
        setError('Serial read error: ' + (err as Error).message);
        keepReadingRef.current = false;
        setConnected(false);
      }
    }
  }, [insertSOSRecord, updateSOSRecord, parseEventLine]);

  // ========================================================================
  // CONNECTION MANAGEMENT
  // ========================================================================
  const connectDevice = useCallback(async () => {
    if (connected || connecting) return;
    
    if (!('serial' in navigator)) {
      setError('Web Serial API not supported. Use Chrome/Edge.');
      return;
    }

    setConnecting(true);
    setError(null);

    try {
      // Request port from user
      const port = await (navigator as any).serial.requestPort();
      if (!port) throw new Error('No port selected');

      await port.open({ baudRate: 115200 });
      portRef.current = port;

      // Create reader
      const reader = port.readable!.getReader();
      readerRef.current = reader;
      keepReadingRef.current = true;
      bufferRef.current = '';

      setConnected(true);
      setConnecting(false);
      setError(null);

      // Start read loop
      readLoop();

      console.log('[VSafe] Connected to ESP32-S3');
    } catch (err) {
      const msg = (err as Error).message;
      console.error('[VSafe] Connection failed:', msg);
      setError(msg);
      setConnecting(false);
      setConnected(false);
    }
  }, [connected, connecting, readLoop]);

  const disconnectDevice = useCallback(async () => {
    keepReadingRef.current = false;

    try {
      if (readerRef.current) {
        await readerRef.current.cancel();
        readerRef.current.releaseLock();
        readerRef.current = null;
      }
      if (portRef.current) {
        await portRef.current.close();
        portRef.current = null;
      }
    } catch (err) {
      console.warn('[VSafe] Disconnect cleanup error:', err);
    }

    setConnected(false);
    setError(null);
    console.log('[VSafe] Disconnected');
  }, []);

  // ========================================================================
  // COMMAND SENDING
  // ========================================================================
  const sendCommand = useCallback(async (cmd: string) => {
    const port = portRef.current;
    if (!port || !connected) {
      setError('Not connected to device');
      return;
    }

    try {
      const writer = port.writable!.getWriter();
      await writer.write(new TextEncoder().encode(cmd + '\n'));
      writer.releaseLock();
    } catch (err) {
      console.error('[VSafe] Send command failed:', err);
      setError('Failed to send command: ' + (err as Error).message);
    }
  }, [connected]);

  // ========================================================================
  // PUBLIC ACTIONS
  // ========================================================================
  const triggerRemoteSOS = useCallback(() => sendCommand('s'), [sendCommand]);
  const disarmRemoteSOS = useCallback(() => sendCommand('c'), [sendCommand]);
  const requestStatus = useCallback(() => sendCommand('p'), [sendCommand]);
  const runSelfTest = useCallback(() => sendCommand('t'), [sendCommand]);
  const toggleMicVUMeter = useCallback(() => sendCommand('m'), [sendCommand]);
  const clearError = useCallback(() => setError(null), []);
  const clearHistory = useCallback(() => setEventHistory([]), []);

  // ========================================================================
  // CLEANUP ON UNMOUNT
  // ========================================================================
  useEffect(() => {
    return () => {
      keepReadingRef.current = false;
      if (readerRef.current) {
        readerRef.current.cancel().catch(() => {});
        readerRef.current.releaseLock();
      }
      if (portRef.current) {
        portRef.current.close().catch(() => {});
      }
      if (supabaseChannelRef.current) {
        supabaseChannelRef.current.unsubscribe();
      }
    };
  }, []);

  // ========================================================================
  // REALTIME SUBSCRIPTION (optional - for dashboard sync across tabs)
  // ========================================================================
  useEffect(() => {
    if (!supabase) return;

    const channel = supabase
      .channel('sos_events_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sos_events', filter: `device_id=eq.${DEVICE_ID}` },
        (payload) => {
          console.log('[VSafe] Realtime update:', payload);
          // Could trigger UI refresh here
        }
      )
      .subscribe();

    supabaseChannelRef.current = channel;
    return () => { channel.unsubscribe(); };
  }, []);

  // ========================================================================
  // RETURN STATE & ACTIONS
  // ========================================================================
  const state: VSafeSerialState = {
    connected,
    connecting,
    error,
    lastEvent,
    eventHistory,
    sosRecord,
  };

  const actions: VSafeSerialActions = {
    connectDevice,
    disconnectDevice,
    triggerRemoteSOS,
    disarmRemoteSOS,
    requestStatus,
    runSelfTest,
    toggleMicVUMeter,
    clearError,
    clearHistory,
  };

  return [state, actions];
}

// ============================================================================
// EXPORT TYPES FOR CONSUMERS
// ============================================================================
// All types are exported via their interface declarations above