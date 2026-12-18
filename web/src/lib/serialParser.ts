import type { ESP32Event, ESP32EventType, ESP32State } from "@/types";

// Web Serial API types
interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

export type SerialEventHandler = (event: ESP32Event) => void;

export class SerialParser {
  private buffer = "";
  private handlers: Set<SerialEventHandler> = new Set();
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private isReading = false;
  private firmwareVersion: string | null = null;
  private currentState: ESP32State | null = null;
  private currentMode: "silent" | "alarm" | null = null;

  addHandler(handler: SerialEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  private emit(event: ESP32Event) {
    this.handlers.forEach((h) => h(event));
  }

  async connect(baudRate = 115200): Promise<void> {
    if (!("serial" in navigator)) {
      throw new Error("Web Serial API not supported in this browser");
    }
    if (this.port) {
      throw new Error("A serial device is already connected");
    }

    let selectedPort: SerialPort | null = null;
    try {
      selectedPort = await (navigator as any).serial.requestPort();
      if (!selectedPort) throw new Error("No port selected");

      await selectedPort.open({ baudRate });
      if (!selectedPort.readable || !selectedPort.writable) {
        await selectedPort.close();
        throw new Error("The selected serial port is not readable and writable");
      }

      this.port = selectedPort;
      this.buffer = "";
      void this.startReading(selectedPort);
    } catch (error) {
      if (selectedPort && this.port !== selectedPort) {
        try {
          await selectedPort.close();
        } catch {
          // The browser may already have closed a port that failed to open.
        }
      }
      if ((error as DOMException).name === "NotFoundError") {
        throw new Error("No port selected");
      }
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    this.isReading = false;
    this.buffer = "";
    const reader = this.reader;
    const port = this.port;
    this.reader = null;
    this.port = null;

    let cleanupError: unknown;
    if (reader) {
      try {
        await reader.cancel();
      } catch (error) {
        cleanupError = error;
      }
      try {
        reader.releaseLock();
      } catch (error) {
        cleanupError = cleanupError ?? error;
      }
    }
    if (port) {
      try {
        await port.close();
      } catch (error) {
        cleanupError = cleanupError ?? error;
      }
    }
    if (cleanupError) {
      throw new Error(`Could not cleanly disconnect serial device: ${(cleanupError as Error).message}`);
    }
  }

  private async startReading(port: SerialPort): Promise<void> {
    if (!port.readable) return;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    try {
      reader = port.readable.getReader();
      this.reader = reader;
      this.isReading = true;
      while (this.isReading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          this.buffer += new TextDecoder().decode(value);
          this.processBuffer();
        }
      }
    } catch (error) {
      if ((error as DOMException).name !== "AbortError") {
        console.error("Serial read error:", error);
      }
    } finally {
      this.isReading = false;
      this.buffer = "";
      if (reader && this.reader === reader) {
        this.reader = null;
        try {
          reader.releaseLock();
        } catch (error) {
          console.warn("Could not release serial reader:", error);
        }
      }
      if (this.port === port) {
        this.port = null;
        try {
          await port.close();
        } catch (error) {
          console.warn("Could not close serial port after read loop ended:", error);
        }
      }
    }
  }

  private processBuffer(): void {
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      this.parseLine(trimmed);
    }
  }

  private parseLine(line: string): void {
    // Parse different formats
    // Format 1: KEY=VALUE
    // Format 2: KEY=VALUE,KEY2=VALUE2
    // Format 3: KEY=VALUE {"json": "data"}

    let eventType: ESP32EventType | null = null;
    const parsedData: Record<string, unknown> = {};

    // Check for known prefixes
    if (line.startsWith("VSAFE_FIRMWARE_VERSION=")) {
      eventType = "VSAFE_FIRMWARE_VERSION";
      this.firmwareVersion = line.split("=")[1];
      parsedData.version = this.firmwareVersion;
    } else if (line.startsWith("STATE=")) {
      eventType = "STATE";
      const state = line.split("=")[1] as ESP32State;
      this.currentState = state;
      parsedData.state = state;
    } else if (line.startsWith("VSAFE_EVENT=")) {
      eventType = "VSAFE_EVENT";
      const eventValue = line.split("=")[1];
      parsedData.event = eventValue;

      // Parse additional comma-separated values
      const parts = line.split(",");
      for (const part of parts.slice(1)) {
        const [key, value] = part.split("=");
        if (key && value !== undefined) {
          parsedData[key.toLowerCase()] = value;
        }
      }

      // Try to parse JSON if present
      const jsonMatch = line.match(/\{.*\}/);
      if (jsonMatch) {
        try {
          const jsonData = JSON.parse(jsonMatch[0]);
          Object.assign(parsedData, jsonData);
        } catch {
          // Ignore JSON parse errors
        }
      }
    } else if (line.startsWith("FEEDBACK_COMPLETE")) {
      eventType = "FEEDBACK_COMPLETE";
    } else if (line.startsWith("MODE=")) {
      const mode = line.slice("MODE=".length).trim().toLowerCase();
      if (mode !== "silent" && mode !== "alarm") {
        this.emit({
          event_type: "VSAFE_EVENT",
          raw_line: line,
          parsed_data: { raw: line },
        });
        return;
      }
      eventType = "MODE";
      this.currentMode = mode;
      parsedData.mode = mode;
    } else if (line.startsWith("GPS=")) {
      eventType = "GPS";
      const coords = line.split("=")[1].split(",");
      if (coords.length >= 2) {
        parsedData.latitude = parseFloat(coords[0]);
        parsedData.longitude = parseFloat(coords[1]);
        if (coords[2]) parsedData.accuracy = parseFloat(coords[2]);
      }
    } else {
      // Unknown line, emit as raw
      this.emit({
        event_type: "VSAFE_EVENT" as ESP32EventType,
        raw_line: line,
        parsed_data: { raw: line },
      });
      return;
    }

    if (eventType) {
      this.emit({
        event_type: eventType,
        raw_line: line,
        parsed_data: parsedData,
      });
    }
  }

  // Simulator methods
  simulateLine(line: string): void {
    this.parseLine(line);
  }

  simulateSosTriggered(mode: "silent" | "alarm" = "alarm", latitude = 12.9716, longitude = 77.5946): void {
    this.simulateLine(`VSAFE_EVENT=SOS_TRIGGERED,MODE=${mode.toUpperCase()},LAT=${latitude},LON=${longitude}`);
  }

  simulateSosCancelled(): void {
    this.simulateLine("VSAFE_EVENT=SOS_CANCELLED");
  }

  simulateModeChange(mode: "silent" | "alarm"): void {
    this.simulateLine(`MODE=${mode.toUpperCase()}`);
  }

  simulateStateReady(): void {
    this.simulateLine("STATE=READY");
  }

  simulateStateSosActive(): void {
    this.simulateLine("STATE=SOS_ACTIVE");
  }

  simulateFirmwareVersion(version = "1.0.0"): void {
    this.simulateLine(`VSAFE_FIRMWARE_VERSION=${version}`);
  }

  simulateFeedbackComplete(): void {
    this.simulateLine("FEEDBACK_COMPLETE");
  }

  simulateGps(latitude: number, longitude: number, accuracy = 10): void {
    this.simulateLine(`GPS=${latitude},${longitude},${accuracy}`);
  }

  getFirmwareVersion(): string | null {
    return this.firmwareVersion;
  }

  getCurrentState(): ESP32State | null {
    return this.currentState;
  }

  getCurrentMode(): "silent" | "alarm" | null {
    return this.currentMode;
  }

  isConnected(): boolean {
    return this.port !== null && this.isReading;
  }
}

// Singleton instance
export const serialParser = new SerialParser();