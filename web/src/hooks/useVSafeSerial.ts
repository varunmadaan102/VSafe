import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';
import { createPcmWavBlob, uploadEvidenceBlob } from '@/lib/evidenceUpload';

interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

interface SerialApi {
  requestPort(): Promise<SerialPort>;
}

interface BluetoothCharacteristic extends EventTarget {
  value: DataView | null;
  startNotifications(): Promise<BluetoothCharacteristic>;
  writeValue(value: BufferSource): Promise<void>;
}

interface BluetoothService {
  getCharacteristic(uuid: string): Promise<BluetoothCharacteristic>;
}

interface BluetoothServer {
  connect(): Promise<BluetoothServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<BluetoothService>;
}

interface BluetoothDevice extends EventTarget {
  name?: string;
  gatt: BluetoothServer | null;
}

interface BluetoothAdapter {
  requestDevice(options: { filters: Array<{ services: string[] }> }): Promise<BluetoothDevice>;
}

interface NavigatorWithHardware extends Navigator {
  serial?: SerialApi;
  bluetooth?: BluetoothAdapter;
}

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

export type VSafeTransport = 'usb' | 'bluetooth' | null;
export type AudioTransferStatus =
  | 'idle'
  | 'recording'
  | 'ready'
  | 'transferring'
  | 'uploading'
  | 'complete'
  | 'error';

export interface AudioTransferState {
  status: AudioTransferStatus;
  progress: number;
  message: string | null;
  error: string | null;
}

export interface VSafeSerialState {
  connected: boolean;
  connecting: boolean;
  transport: VSafeTransport;
  error: string | null;
  lastEvent: VSafeEvent | null;
  eventHistory: VSafeEvent[];
  sosRecord: SOSRecord | null;
  audioTransfer: AudioTransferState;
}

export interface VSafeSerialActions {
  connectDevice: () => Promise<void>;
  connectBluetoothDevice: () => Promise<void>;
  disconnectDevice: () => Promise<void>;
  triggerRemoteSOS: () => Promise<void>;
  disarmRemoteSOS: () => Promise<void>;
  requestStatus: () => Promise<void>;
  runSelfTest: () => Promise<void>;
  triggerSafetyWarning: () => Promise<void>;
  toggleMicVUMeter: () => Promise<void>;
  retryAudioUpload: () => Promise<void>;
  clearError: () => void;
  clearHistory: () => void;
}

interface AudioMetadata {
  transferId: number;
  byteSize: number;
  durationMs: number;
}

interface IncidentReference {
  id: string;
  idempotency_key: string;
}

const DEVICE_ID = 'vsafe-esp32s3-001';
const BLE_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_TX_CHAR_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const BLE_RX_CHAR_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const AUDIO_PACKET_MAGIC = 0xa5;
const AUDIO_PACKET_HEADER_BYTES = 12;
const AUDIO_CHUNK_BYTES = 180;
const AUDIO_WINDOW_CHUNKS = 8;

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function getBrowserLocation(): Promise<{ lat: number; lng: number } | null> {
  if (!navigator.geolocation) return null;

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 },
    );
  });
}

function asIncidentReference(incident: IncidentReference): IncidentReference {
  return { id: incident.id, idempotency_key: incident.idempotency_key };
}

function useVSafeSerialController(): [VSafeSerialState, VSafeSerialActions] {
  const portRef = useRef<SerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const keepReadingRef = useRef(false);
  const serialBufferRef = useRef('');
  const bluetoothDeviceRef = useRef<BluetoothDevice | null>(null);
  const bluetoothTxRef = useRef<BluetoothCharacteristic | null>(null);
  const bluetoothRxRef = useRef<BluetoothCharacteristic | null>(null);
  const bluetoothDisconnectHandlerRef = useRef<(() => void) | null>(null);
  const bluetoothTextBufferRef = useRef('');
  const transportRef = useRef<VSafeTransport>(null);
  const currentIncidentRef = useRef<IncidentReference | null>(null);
  const incidentPromiseRef = useRef<Promise<IncidentReference> | null>(null);
  const hardwareSosActiveRef = useRef(false);
  const deviceRecordingRef = useRef(false);
  const audioMetadataRef = useRef<AudioMetadata | null>(null);
  const audioChunksRef = useRef<Uint8Array[]>([]);
  const expectedAudioSequenceRef = useRef(0);
  const audioBlobRef = useRef<Blob | null>(null);
  const audioOperationRef = useRef(false);
  const confirmedAudioTransferIdRef = useRef<number | null>(null);

  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [transport, setTransport] = useState<VSafeTransport>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastEvent, setLastEvent] = useState<VSafeEvent | null>(null);
  const [eventHistory, setEventHistory] = useState<VSafeEvent[]>([]);
  const [sosRecord, setSosRecord] = useState<SOSRecord | null>(null);
  const [audioTransfer, setAudioTransfer] = useState<AudioTransferState>({
    status: 'idle',
    progress: 0,
    message: null,
    error: null,
  });

  const insertSOSRecord = useCallback(async (event: VSafeEvent, lat: number | null, lng: number | null) => {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error('Cannot save a hardware SOS without an authenticated user');

    const record = {
      user_id: user.id,
      device_id: DEVICE_ID,
      status: event.type === 'SOS_DISARMED' ? 'disarmed' : 'active',
      mode: event.mode,
      mic_peak: event.mic_peak,
      lat,
      lng,
      accuracy_m: null,
    };

    const { data, error: insertError } = await supabase
      .from('sos_events')
      .insert(record)
      .select()
      .single();

    if (insertError) throw insertError;
    setSosRecord(data as SOSRecord);
  }, []);

  const updateSOSRecord = useCallback(async (event: VSafeEvent, lat: number | null, lng: number | null) => {
    if (!sosRecord?.id) return;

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

    if (updateError) throw updateError;
    setSosRecord({ ...sosRecord, status: 'disarmed', mode: event.mode, mic_peak: event.mic_peak, lat, lng });
  }, [sosRecord]);

  const sendCommand = useCallback(async (command: string) => {
    if (transportRef.current === 'bluetooth') {
      const characteristic = bluetoothRxRef.current;
      if (!characteristic) throw new Error('Bluetooth command channel is unavailable');
      await characteristic.writeValue(new TextEncoder().encode(command));
      return;
    }

    if (transportRef.current === 'usb') {
      const port = portRef.current;
      if (!port?.writable) throw new Error('USB serial command channel is unavailable');
      const writer = port.writable.getWriter();
      try {
        await writer.write(new TextEncoder().encode(`${command}\n`));
      } finally {
        writer.releaseLock();
      }
      return;
    }

    throw new Error('Connect to the ESP32 before sending a command');
  }, []);

  const ensureIncidentForEvent = useCallback(async (
    event: VSafeEvent,
    location: { lat: number; lng: number } | null,
  ): Promise<IncidentReference> => {
    if (currentIncidentRef.current) return currentIncidentRef.current;

    const activeIncident = await api.getActiveIncident();
    if (activeIncident) {
      const reference = asIncidentReference(activeIncident);
      currentIncidentRef.current = reference;
      return reference;
    }

    const idempotencyKey = `hardware-${DEVICE_ID}-${event.uptime_ms}`;
    const incident = await api.createIncident({
      idempotency_key: idempotencyKey,
      latitude: event.lat ?? location?.lat ?? null,
      longitude: event.lng ?? location?.lng ?? null,
      mode: event.mode.toLowerCase() as 'silent' | 'alarm',
    });
    const reference = asIncidentReference(incident);
    currentIncidentRef.current = reference;
    return reference;
  }, []);

  const getIncidentForUpload = useCallback(async (): Promise<IncidentReference> => {
    if (currentIncidentRef.current) return currentIncidentRef.current;
    if (incidentPromiseRef.current) {
      const incident = await incidentPromiseRef.current;
      currentIncidentRef.current = incident;
      return incident;
    }

    const activeIncident = await api.getActiveIncident();
    if (!activeIncident) {
      throw new Error('No VSafe incident is available for this audio recording');
    }
    const reference = asIncidentReference(activeIncident);
    currentIncidentRef.current = reference;
    return reference;
  }, []);

  const uploadAndAcknowledgeAudio = useCallback(async (metadata: AudioMetadata, blob: Blob) => {
    if (confirmedAudioTransferIdRef.current !== metadata.transferId) {
      setAudioTransfer({
        status: 'uploading',
        progress: 100,
        message: 'Verifying and uploading audio evidence',
        error: null,
      });
      const incident = await getIncidentForUpload();
      await uploadEvidenceBlob(blob, {
        incidentId: incident.id,
        filename: `vsafe_recording_${metadata.transferId}.wav`,
        durationSeconds: metadata.durationMs / 1000,
      });
      confirmedAudioTransferIdRef.current = metadata.transferId;
    }

    await sendCommand(`AUDIO_ACK:${metadata.transferId}`);
    audioMetadataRef.current = null;
    audioBlobRef.current = null;
    audioChunksRef.current = [];
    audioOperationRef.current = false;
    if (!hardwareSosActiveRef.current) {
      currentIncidentRef.current = null;
      incidentPromiseRef.current = null;
    }
    setAudioTransfer({
      status: 'complete',
      progress: 100,
      message: 'Audio uploaded and server hash verified',
      error: null,
    });
  }, [getIncidentForUpload, sendCommand]);

  const requestAudioTransfer = useCallback(async (metadata: AudioMetadata) => {
    if (audioOperationRef.current) return;
    if (transportRef.current !== 'bluetooth' || !bluetoothRxRef.current) {
      setAudioTransfer({
        status: 'ready',
        progress: 0,
        message: 'Connect over Bluetooth to transfer this recording',
        error: null,
      });
      return;
    }

    audioOperationRef.current = true;
    audioChunksRef.current = [];
    expectedAudioSequenceRef.current = 0;
    setAudioTransfer({
      status: 'transferring',
      progress: 0,
      message: 'Receiving audio from ESP32 over Bluetooth',
      error: null,
    });

    try {
      await sendCommand(`AUDIO_GET:${metadata.transferId}`);
    } catch (transferError) {
      audioOperationRef.current = false;
      setAudioTransfer({
        status: 'error',
        progress: 0,
        message: 'Could not start the Bluetooth transfer',
        error: transferError instanceof Error ? transferError.message : 'Bluetooth transfer failed',
      });
    }
  }, [sendCommand]);

  const parseEventLine = useCallback((line: string): VSafeEvent | null => {
    const trimmed = line.trim();
    if (trimmed.startsWith('EVENT:')) {
      try {
        const parsed = JSON.parse(trimmed.slice(6)) as Record<string, unknown>;
        const rawType = String(parsed.type ?? 'STATUS');
        const knownTypes: VSafeEventType[] = [
          'BOOT', 'SOS_TRIGGERED', 'SOS_DISARMED', 'MODE_CHANGED',
          'AUDIO_TELEMETRY', 'HEARTBEAT', 'SELF_TEST_COMPLETE', 'STATUS',
        ];
        return {
          type: knownTypes.includes(rawType as VSafeEventType) ? rawType as VSafeEventType : 'STATUS',
          state: parsed.state === 'SOS_ACTIVE' ? 'SOS_ACTIVE' : 'READY',
          mode: parsed.mode === 'SILENT' ? 'SILENT' : 'ALARM',
          mic_peak: typeof parsed.mic_peak === 'number' ? parsed.mic_peak : 0,
          uptime_ms: typeof parsed.uptime_ms === 'number' ? parsed.uptime_ms : Date.now(),
          raw_line: trimmed,
        };
      } catch {
        return null;
      }
    }

    if (trimmed.startsWith('VSAFE_EVENT=')) {
      const [rawType, ...rawFields] = trimmed.slice('VSAFE_EVENT='.length).split(',');
      const fields = Object.fromEntries(rawFields.map((field) => {
        const separator = field.indexOf('=');
        return separator < 0 ? [field, ''] : [field.slice(0, separator), field.slice(separator + 1)];
      }));
      const eventTypes: Record<string, VSafeEventType> = {
        SOS_TRIGGERED: 'SOS_TRIGGERED',
        SOS_CANCELLED: 'SOS_DISARMED',
        SOS_DISARMED: 'SOS_DISARMED',
        MODE_CHANGED: 'MODE_CHANGED',
        HEARTBEAT: 'HEARTBEAT',
        BOOT: 'BOOT',
        STATUS: 'STATUS',
      };
      const type = eventTypes[rawType] ?? 'STATUS';
      const mode: VSafeMode = fields.MODE?.toUpperCase() === 'SILENT' ? 'SILENT' : 'ALARM';
      const latitude = Number(fields.LAT);
      const longitude = Number(fields.LON);
      return {
        type,
        state: type === 'SOS_TRIGGERED' ? 'SOS_ACTIVE' : 'READY',
        mode,
        mic_peak: 0,
        uptime_ms: Date.now(),
        ...(Number.isFinite(latitude) && fields.LAT ? { lat: latitude } : {}),
        ...(Number.isFinite(longitude) && fields.LON ? { lng: longitude } : {}),
        raw_line: trimmed,
      };
    }

    if (trimmed.startsWith('VU:')) {
      const peak = Number.parseInt(trimmed.slice(3), 10);
      return {
        type: 'AUDIO_TELEMETRY',
        state: 'READY',
        mode: 'ALARM',
        mic_peak: Number.isNaN(peak) ? 0 : peak,
        uptime_ms: Date.now(),
        raw_line: trimmed,
      };
    }

    return {
      type: 'STATUS',
      state: 'READY',
      mode: 'ALARM',
      mic_peak: 0,
      uptime_ms: Date.now(),
      raw_line: trimmed,
    };
  }, []);

  const processTextLine = useCallback(async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('AUDIO_RECORDING=')) {
      deviceRecordingRef.current = true;
      setAudioTransfer({
        status: 'recording',
        progress: 0,
        message: 'Recording audio in ESP32 PSRAM',
        error: null,
      });
      return;
    }

    if (trimmed.startsWith('AUDIO_READY=')) {
      const [transferId, byteSize, durationMs] = trimmed.slice('AUDIO_READY='.length).split(',').map(Number);
      if (![transferId, byteSize, durationMs].every(Number.isFinite) || byteSize <= 0 || durationMs <= 0) {
        setAudioTransfer({
          status: 'error',
          progress: 0,
          message: 'Device reported invalid audio metadata',
          error: trimmed,
        });
        return;
      }
      const metadata = { transferId, byteSize, durationMs };
      deviceRecordingRef.current = false;
      const isSameRecording = audioMetadataRef.current?.transferId === transferId;
      audioMetadataRef.current = metadata;
      audioChunksRef.current = [];
      expectedAudioSequenceRef.current = 0;
      if (!isSameRecording) {
        audioBlobRef.current = null;
        confirmedAudioTransferIdRef.current = null;
      }
      setAudioTransfer({
        status: 'ready',
        progress: 0,
        message: 'Audio recording is ready',
        error: null,
      });
      if (audioBlobRef.current) {
        try {
          await uploadAndAcknowledgeAudio(metadata, audioBlobRef.current);
        } catch (uploadError) {
          audioOperationRef.current = false;
          setAudioTransfer({
            status: 'error',
            progress: 100,
            message: 'Audio upload failed; retry is available',
            error: uploadError instanceof Error ? uploadError.message : 'Audio upload failed',
          });
        }
      } else {
        await requestAudioTransfer(metadata);
      }
      return;
    }

    if (trimmed === 'AUDIO_EMPTY') {
      if (audioTransfer.status === 'idle' || audioTransfer.status === 'recording') {
        setAudioTransfer({ status: 'idle', progress: 0, message: null, error: null });
      }
      return;
    }

    if (trimmed.startsWith('AUDIO_ERROR:')) {
      deviceRecordingRef.current = false;
      setAudioTransfer({
        status: 'error',
        progress: 0,
        message: 'ESP32 could not record audio',
        error: trimmed.slice('AUDIO_ERROR:'.length),
      });
      return;
    }

    if (trimmed === 'AUDIO_CLEARED') return;

    const parsed = parseEventLine(trimmed);
    if (!parsed) return;
    setLastEvent(parsed);
    setEventHistory((current) => [...current.slice(-99), parsed]);

    if (parsed.type === 'SOS_TRIGGERED') {
      if (!hardwareSosActiveRef.current && !deviceRecordingRef.current && !audioMetadataRef.current) {
        currentIncidentRef.current = null;
        incidentPromiseRef.current = null;
      }
      hardwareSosActiveRef.current = true;
      const location = parsed.lat !== undefined && parsed.lng !== undefined
        ? { lat: parsed.lat, lng: parsed.lng }
        : await getBrowserLocation();
      const incidentPromise = ensureIncidentForEvent(parsed, location);
      incidentPromiseRef.current = incidentPromise;
      try {
        await Promise.all([
          incidentPromise,
          insertSOSRecord(parsed, location?.lat ?? null, location?.lng ?? null),
        ]);
      } catch (eventError) {
        setError(eventError instanceof Error ? eventError.message : 'Could not save hardware SOS');
      }
      return;
    }

    if (parsed.type === 'SOS_DISARMED') {
      hardwareSosActiveRef.current = false;
      const location = await getBrowserLocation();
      try {
        await updateSOSRecord(parsed, location?.lat ?? null, location?.lng ?? null);
        const incident = currentIncidentRef.current ?? (
          incidentPromiseRef.current ? await incidentPromiseRef.current : null
        );
        if (incident) await api.cancelIncident(incident.id, incident.idempotency_key);
        if (!audioMetadataRef.current && !deviceRecordingRef.current) {
          currentIncidentRef.current = null;
          incidentPromiseRef.current = null;
        }
      } catch (eventError) {
        setError(eventError instanceof Error ? eventError.message : 'Could not cancel hardware incident');
      }
    }
  }, [
    audioTransfer.status,
    ensureIncidentForEvent,
    insertSOSRecord,
    parseEventLine,
    requestAudioTransfer,
    uploadAndAcknowledgeAudio,
    updateSOSRecord,
  ]);

  const handleAudioPacket = useCallback(async (packet: Uint8Array) => {
    const metadata = audioMetadataRef.current;
    if (!metadata || packet.byteLength < AUDIO_PACKET_HEADER_BYTES) return;

    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    if (view.getUint8(0) !== AUDIO_PACKET_MAGIC || view.getUint8(1) !== 1) return;

    const transferId = view.getUint32(2, true);
    const sequence = view.getUint32(6, true);
    const payloadSize = view.getUint16(10, true);
    if (transferId !== metadata.transferId || payloadSize !== packet.byteLength - AUDIO_PACKET_HEADER_BYTES) return;

    if (sequence !== expectedAudioSequenceRef.current) {
      await sendCommand(`AUDIO_NEXT:${metadata.transferId}:${expectedAudioSequenceRef.current}`);
      return;
    }

    audioChunksRef.current.push(packet.slice(AUDIO_PACKET_HEADER_BYTES));
    expectedAudioSequenceRef.current += 1;
    const totalChunks = Math.ceil(metadata.byteSize / AUDIO_CHUNK_BYTES);
    const progress = Math.min(99, Math.floor((expectedAudioSequenceRef.current / totalChunks) * 100));
    setAudioTransfer({
      status: 'transferring',
      progress,
      message: `Receiving audio (${expectedAudioSequenceRef.current}/${totalChunks} chunks)`,
      error: null,
    });

    if (
      expectedAudioSequenceRef.current < totalChunks &&
      expectedAudioSequenceRef.current % AUDIO_WINDOW_CHUNKS === 0
    ) {
      await sendCommand(`AUDIO_NEXT:${metadata.transferId}:${expectedAudioSequenceRef.current}`);
    }
    if (expectedAudioSequenceRef.current < totalChunks) return;

    const receivedBytes = audioChunksRef.current.reduce((total, chunk) => total + chunk.byteLength, 0);
    if (receivedBytes !== metadata.byteSize) {
      throw new Error(`Received ${receivedBytes} of ${metadata.byteSize} audio bytes`);
    }

    const blob = createPcmWavBlob(audioChunksRef.current);
    audioBlobRef.current = blob;
    try {
      await uploadAndAcknowledgeAudio(metadata, blob);
    } catch (uploadError) {
      audioOperationRef.current = false;
      setAudioTransfer({
        status: 'error',
        progress: 100,
        message: 'Audio is safely buffered in the device; upload can be retried',
        error: uploadError instanceof Error ? uploadError.message : 'Audio upload failed',
      });
    }
  }, [sendCommand, uploadAndAcknowledgeAudio]);

  const handleBluetoothNotification = useCallback((event: Event) => {
    const characteristic = event.currentTarget as BluetoothCharacteristic;
    const value = characteristic.value;
    if (!value) return;
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (bytes[0] === AUDIO_PACKET_MAGIC) {
      void handleAudioPacket(bytes);
      return;
    }

    bluetoothTextBufferRef.current += new TextDecoder().decode(bytes);
    const lines = bluetoothTextBufferRef.current.split('\n');
    bluetoothTextBufferRef.current = lines.pop() ?? '';
    for (const line of lines) void processTextLine(line);
  }, [handleAudioPacket, processTextLine]);

  const readLoop = useCallback(async () => {
    const reader = readerRef.current;
    if (!reader) return;
    try {
      while (keepReadingRef.current && reader) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        serialBufferRef.current += new TextDecoder().decode(value);
        const lines = serialBufferRef.current.split('\n');
        serialBufferRef.current = lines.pop() ?? '';
        for (const line of lines) await processTextLine(line);
      }
    } catch (readError) {
      if (keepReadingRef.current) {
        setError(`Serial read error: ${readError instanceof Error ? readError.message : 'Unknown error'}`);
        keepReadingRef.current = false;
        transportRef.current = null;
        setTransport(null);
        setConnected(false);
      }
    }
  }, [processTextLine]);

  const connectDevice = useCallback(async () => {
    if (connected || connecting) return;
    const serial = (navigator as NavigatorWithHardware).serial;
    if (!serial) throw new Error('Web Serial is unavailable; use Chrome or Edge over HTTPS');

    setConnecting(true);
    setError(null);
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      if (!port.readable || !port.writable) {
        await port.close();
        throw new Error('The selected USB device is not readable and writable');
      }

      portRef.current = port;
      readerRef.current = port.readable.getReader();
      keepReadingRef.current = true;
      serialBufferRef.current = '';
      transportRef.current = 'usb';
      setTransport('usb');
      setConnected(true);
      setConnecting(false);
      void readLoop();
      await sendCommand('GET_STATE');
      await sendCommand('AUDIO_STATUS');
    } catch (connectionError) {
      setConnecting(false);
      setConnected(false);
      setTransport(null);
      transportRef.current = null;
      setError(connectionError instanceof Error ? connectionError.message : 'USB connection failed');
      throw connectionError;
    }
  }, [connected, connecting, readLoop, sendCommand]);

  const handleBluetoothDisconnect = useCallback(() => {
    bluetoothTxRef.current?.removeEventListener('characteristicvaluechanged', handleBluetoothNotification);
    bluetoothDeviceRef.current?.removeEventListener(
      'gattserverdisconnected',
      bluetoothDisconnectHandlerRef.current ?? (() => {}),
    );
    bluetoothDeviceRef.current = null;
    bluetoothTxRef.current = null;
    bluetoothRxRef.current = null;
    bluetoothDisconnectHandlerRef.current = null;
    transportRef.current = null;
    setConnected(false);
    setTransport(null);
    if (audioTransfer.status === 'transferring') {
      audioOperationRef.current = false;
      audioChunksRef.current = [];
      setAudioTransfer({
        status: 'error',
        progress: 0,
        message: 'Bluetooth disconnected; the recording remains on the ESP32',
        error: 'Reconnect to retry the audio transfer',
      });
    }
  }, [audioTransfer.status, handleBluetoothNotification]);

  const connectBluetoothDevice = useCallback(async () => {
    if (connected || connecting) return;
    const bluetooth = (navigator as NavigatorWithHardware).bluetooth;
    if (!bluetooth) throw new Error('Web Bluetooth is unavailable in this browser; use Chrome or Edge');

    setConnecting(true);
    setError(null);
    let device: BluetoothDevice | null = null;
    try {
      device = await bluetooth.requestDevice({ filters: [{ services: [BLE_SERVICE_UUID] }] });
      if (!device.gatt) throw new Error('The selected device does not support Bluetooth GATT');
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(BLE_SERVICE_UUID);
      const tx = await service.getCharacteristic(BLE_TX_CHAR_UUID);
      const rx = await service.getCharacteristic(BLE_RX_CHAR_UUID);
      await tx.startNotifications();
      tx.addEventListener('characteristicvaluechanged', handleBluetoothNotification);

      bluetoothDeviceRef.current = device;
      bluetoothTxRef.current = tx;
      bluetoothRxRef.current = rx;
      bluetoothTextBufferRef.current = '';
      bluetoothDisconnectHandlerRef.current = handleBluetoothDisconnect;
      device.addEventListener('gattserverdisconnected', handleBluetoothDisconnect);
      transportRef.current = 'bluetooth';
      setTransport('bluetooth');
      setConnected(true);
      setConnecting(false);

      await rx.writeValue(new TextEncoder().encode('GET_STATE'));
      await rx.writeValue(new TextEncoder().encode('AUDIO_STATUS'));
    } catch (connectionError) {
      device?.gatt?.disconnect();
      setConnecting(false);
      setConnected(false);
      setTransport(null);
      transportRef.current = null;
      setError(connectionError instanceof Error ? connectionError.message : 'Bluetooth connection failed');
      throw connectionError;
    }
  }, [connected, connecting, handleBluetoothDisconnect, handleBluetoothNotification]);

  const disconnectDevice = useCallback(async () => {
    keepReadingRef.current = false;
    const device = bluetoothDeviceRef.current;
    if (transportRef.current === 'bluetooth' && audioTransfer.status === 'transferring') {
      audioOperationRef.current = false;
      audioChunksRef.current = [];
      setAudioTransfer({
        status: 'error',
        progress: 0,
        message: 'Bluetooth disconnected; the recording remains on the ESP32',
        error: 'Reconnect to retry the audio transfer',
      });
    }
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
      if (device?.gatt) device.gatt.disconnect();
    } catch (disconnectError) {
      const message = disconnectError instanceof Error ? disconnectError.message : 'Unknown disconnect error';
      setError(`Could not cleanly disconnect: ${message}`);
      throw disconnectError;
    } finally {
      bluetoothTxRef.current?.removeEventListener('characteristicvaluechanged', handleBluetoothNotification);
      if (device && bluetoothDisconnectHandlerRef.current) {
        device.removeEventListener('gattserverdisconnected', bluetoothDisconnectHandlerRef.current);
      }
      bluetoothDeviceRef.current = null;
      bluetoothTxRef.current = null;
      bluetoothRxRef.current = null;
      bluetoothDisconnectHandlerRef.current = null;
      transportRef.current = null;
      setConnected(false);
      setTransport(null);
    }
  }, [audioTransfer.status, handleBluetoothNotification]);

  const retryAudioUpload = useCallback(async () => {
    const metadata = audioMetadataRef.current;
    if (!metadata) throw new Error('There is no audio recording to retry');
    if (confirmedAudioTransferIdRef.current === metadata.transferId) {
      await sendCommand(`AUDIO_ACK:${metadata.transferId}`);
      setAudioTransfer({
        status: 'complete',
        progress: 100,
        message: 'Audio uploaded and server hash verified',
        error: null,
      });
      return;
    }
    if (audioBlobRef.current) {
      audioOperationRef.current = true;
      try {
        await uploadAndAcknowledgeAudio(metadata, audioBlobRef.current);
      } catch (retryError) {
        audioOperationRef.current = false;
        setAudioTransfer({
          status: 'error',
          progress: 100,
          message: 'Audio upload failed; retry is available',
          error: retryError instanceof Error ? retryError.message : 'Audio upload failed',
        });
        throw retryError;
      }
      return;
    }
    await requestAudioTransfer(metadata);
  }, [requestAudioTransfer, sendCommand, uploadAndAcknowledgeAudio]);

  const triggerRemoteSOS = useCallback(() => sendCommand('SOS_TRIGGER'), [sendCommand]);
  const disarmRemoteSOS = useCallback(() => sendCommand('SOS_CANCEL'), [sendCommand]);
  const requestStatus = useCallback(() => sendCommand('GET_STATE'), [sendCommand]);
  const runSelfTest = useCallback(() => sendCommand('RUN_SELF_TEST'), [sendCommand]);
  const triggerSafetyWarning = useCallback(() => sendCommand('SAFETY_ALERT'), [sendCommand]);
  const toggleMicVUMeter = useCallback(() => sendCommand('TOGGLE_MIC'), [sendCommand]);
  const clearError = useCallback(() => setError(null), []);
  const clearHistory = useCallback(() => setEventHistory([]), []);

  useEffect(() => () => {
    keepReadingRef.current = false;
    if (readerRef.current) {
      void readerRef.current.cancel().catch(() => {});
      readerRef.current.releaseLock();
    }
    if (portRef.current) void portRef.current.close().catch(() => {});
    bluetoothTxRef.current?.removeEventListener('characteristicvaluechanged', handleBluetoothNotification);
    bluetoothDeviceRef.current?.gatt?.disconnect();
  }, [handleBluetoothNotification]);

  const state: VSafeSerialState = {
    connected,
    connecting,
    transport,
    error,
    lastEvent,
    eventHistory,
    sosRecord,
    audioTransfer,
  };
  const actions: VSafeSerialActions = {
    connectDevice,
    connectBluetoothDevice,
    disconnectDevice,
    triggerRemoteSOS,
    disarmRemoteSOS,
    requestStatus,
    runSelfTest,
    triggerSafetyWarning,
    toggleMicVUMeter,
    retryAudioUpload,
    clearError,
    clearHistory,
  };

  return [state, actions];
}

type VSafeSerialContextValue = [VSafeSerialState, VSafeSerialActions];
const VSafeSerialContext = createContext<VSafeSerialContextValue | null>(null);

export function VSafeSerialProvider({ children }: { children: ReactNode }) {
  const value = useVSafeSerialController();
  return createElement(VSafeSerialContext.Provider, { value }, children);
}

export function useVSafeSerial(): VSafeSerialContextValue {
  const context = useContext(VSafeSerialContext);
  if (!context) throw new Error('useVSafeSerial must be used within VSafeSerialProvider');
  return context;
}
