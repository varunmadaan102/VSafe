# VSafe Hardware-to-Web Integration — Complete Summary

## 📦 Deliverables Overview

| File | Purpose | Location |
|------|---------|----------|
| **ESP32-S3 Firmware** | Arduino C++ with JSON telemetry & Web Serial commands | `hardware/esp32_firmware/vsafe_web_bridge/vsafe_web_bridge.ino` |
| **Web Serial Hook** | React + TypeScript hook for browser Web Serial API | `web/src/hooks/useVSafeSerial.ts` |
| **Supabase Schema** | SQL for `sos_events` table with RLS & realtime | `supabase/schema.sql` |
| **Realtime Subscription** | TypeScript realtime client for live dashboard | `supabase/realtime-subscription.ts` |

---

## 🔧 1. ESP32-S3 Firmware (`vsafe_web_bridge.ino`)

### Key Features
- **Preserves all verified hardware logic**: 40ms debounce, release-before-cancel guard, ALARM/SILENT modes
- **New JSON telemetry** prefixed with `EVENT:` at 115200 baud
- **Two-way serial commands** from web app: `'s'` (trigger), `'c'` (disarm), `'p'` (status)

### Event Types Emitted
```json
EVENT:{"type":"SOS_TRIGGERED","state":"SOS_ACTIVE","mode":"ALARM","mic_peak":1234,"uptime_ms":56789}
EVENT:{"type":"SOS_DISARMED","state":"READY","mode":"ALARM","mic_peak":0,"uptime_ms":60000}
EVENT:{"type":"MODE_CHANGED","state":"SOS_ACTIVE","mode":"SILENT","mic_peak":567,"uptime_ms":58000}
EVENT:{"type":"AUDIO_TELEMETRY","state":"SOS_ACTIVE","mode":"ALARM","mic_peak":2345,"uptime_ms":59000}
EVENT:{"type":"HEARTBEAT","state":"READY","mode":"ALARM","mic_peak":0,"uptime_ms":120000}
```

### Serial Commands (Web App → ESP32)
| Char | Action |
|------|--------|
| `'s'` | Remote trigger SOS |
| `'c'` | Remote disarm SOS |
| `'p'` | Request immediate status JSON |
| `'t'` | Run 6-step hardware self-test |
| `'m'` | Toggle live mic VU meter streaming |

### Flash Instructions
```bash
# Arduino IDE
Board: ESP32S3 Dev Module
USB CDC On Boot: Disabled
PSRAM: OPI PSRAM
Flash Mode: QIO 80MHz
Partition: Default 4MB with spiffs (or 16MB)
```

---

## 🌐 2. Web Serial Hook (`useVSafeSerial.ts`)

### Installation
```bash
npm install @supabase/supabase-js
```

### Environment Variables (`.env.local`)
```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

### Usage in React Component
```tsx
import { useVSafeSerial } from './hooks/useVSafeSerial';

function Dashboard() {
  const [state, actions] = useVSafeSerial();
  
  const { 
    connected, 
    connecting, 
    error, 
    lastEvent, 
    eventHistory, 
    sosRecord 
  } = state;
  
  const {
    connectDevice,
    disconnectDevice,
    triggerRemoteSOS,
    disarmRemoteSOS,
    requestStatus,
    runSelfTest,
    toggleMicVUMeter,
    clearError,
    clearHistory
  } = actions;

  return (
    <div>
      <button onClick={connectDevice} disabled={connected || connecting}>
        {connecting ? 'Connecting...' : connected ? 'Connected' : 'Connect Device'}
      </button>
      
      {connected && (
        <>
          <button onClick={triggerRemoteSOS} className="btn-danger">
            🚨 TRIGGER SOS
          </button>
          <button onClick={disarmRemoteSOS} className="btn-warning">
            ✅ DISARM SOS
          </button>
          <button onClick={requestStatus}>📊 Status</button>
          <button onClick={runSelfTest}>🔧 Self-Test</button>
        </>
      )}
      
      {lastEvent && (
        <EventCard event={lastEvent} />
      )}
      
      <EventHistory events={eventHistory} />
    </div>
  );
}
```

### Returned State
```typescript
interface VSafeSerialState {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  lastEvent: VSafeEvent | null;
  eventHistory: VSafeEvent[];
  sosRecord: SOSRecord | null;  // Auto-created in Supabase on SOS_TRIGGERED
}
```

### Returned Actions
```typescript
interface VSafeSerialActions {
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
```

---

## 🗄️ 3. Supabase Schema (`schema.sql`)

### Run in Supabase SQL Editor
```sql
-- Copy-paste entire schema.sql into Supabase SQL Editor and run
-- Creates: sos_events table, indexes, RLS policies, realtime publication
```

### Table Structure
```sql
CREATE TABLE sos_events (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  device_id       TEXT NOT NULL,
  user_id         UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('active', 'disarmed')),
  mode            TEXT NOT NULL CHECK (mode IN ('ALARM', 'SILENT')),
  mic_peak        BIGINT NOT NULL DEFAULT 0,
  lat             DOUBLE PRECISION,
  lng             DOUBLE PRECISION,
  accuracy_m      DOUBLE PRECISION,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata        JSONB DEFAULT '{}'::jsonb
);
```

### Key Features
- **Row Level Security**: Authenticated users can access only SOS events linked to their own user ID
- **Indexes**: Device+time, active status, location queries
- **Auto-updated `updated_at`** via trigger
- **Realtime publication** enabled for live dashboard
- **Helper view**: `active_sos_events` with computed duration
- **Helper function**: `get_latest_active_sos(device_id)`

### Row Level Security Policies
```sql
-- The hardware client includes its authenticated Supabase user ID on writes.
CREATE POLICY "Users can read own SOS events"
  ON sos_events FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE POLICY "Users can insert own SOS events"
  ON sos_events FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
```

---

## ⚡ 4. Realtime Subscription (`realtime-subscription.ts`)

### Basic Usage
```typescript
import { subscribeToSOSEvents, fetchRecentSOSEvents } from './supabase/realtime-subscription';

// In React component
useEffect(() => {
  // Fetch initial data
  const events = await fetchRecentSOSEvents('vsafe-esp32s3-001', 50);
  setEvents(events);
  
  // Subscribe to realtime
  const unsubscribe = subscribeToSOSEvents('vsafe-esp32s3-001', (payload) => {
    console.log('Live SOS event:', payload);
    // payload = { new: SOSEvent | null, old: SOSEvent | null, eventType: 'INSERT'|'UPDATE'|'DELETE' }
    
    if (payload.eventType === 'INSERT' && payload.new) {
      setEvents(prev => [payload.new, ...prev]);
    } else if (payload.eventType === 'UPDATE' && payload.new) {
      setEvents(prev => prev.map(e => e.id === payload.new.id ? payload.new : e));
    } else if (payload.eventType === 'DELETE' && payload.old) {
      setEvents(prev => prev.filter(e => e.id !== payload.old.id));
    }
  });
  
  return () => unsubscribe();
}, []);
```

### Available Functions
| Function | Purpose |
|----------|---------|
| `subscribeToSOSEvents(deviceId, callback)` | Subscribe to device events |
| `subscribeToAllActiveSOS(callback)` | Admin: all active incidents |
| `fetchRecentSOSEvents(deviceId, limit)` | One-time fetch |
| `fetchActiveSOS(deviceId)` | Get current active SOS |
| `markSOSDisarmed(eventId, mode)` | Manual disarm |

---

## 🔗 Complete Data Flow

```
┌─────────────────┐     115200 Baud      ┌──────────────────┐     Web Serial API      ┌─────────────────┐
│  ESP32-S3       │  EVENT:{...}\n       │  Browser         │  useVSafeSerial.ts      │  Supabase       │
│  Firmware       │ ──────────────────►  │  (Chrome/Edge)   │ ─────────────────────►  │  sos_events     │
│                 │  's'/'c'/'p'/'t'/'m' │                  │  Auto GPS + Insert      │  (Realtime)     │
└─────────────────┘  ◄──────────────────  └──────────────────┘  ◄─────────────────────  └─────────────────┘
       ▲                                                                           │
       │                         Real-time Dashboard Updates                        │
       └───────────────────────────────────────────────────────────────────────────┘
                            subscribeToSOSEvents()
```

---

## 🚀 Quick Start Checklist

### Hardware
- [ ] Flash `vsafe_web_bridge.ino` to ESP32-S3
- [ ] Open Serial Monitor at 115200 baud → verify `VSafe ESP32-S3 Ready`
- [ ] Press SOS button → verify `EVENT:{"type":"SOS_TRIGGERED",...}`
- [ ] Hold 3s → verify `EVENT:{"type":"SOS_DISARMED",...}`
- [ ] Toggle mode switch → verify `EVENT:{"type":"MODE_CHANGED",...}`

### Backend
- [ ] Run `supabase/schema.sql` in Supabase SQL Editor
- [ ] Verify table `sos_events` created with RLS enabled
- [ ] Verify realtime publication: `ALTER PUBLICATION supabase_realtime ADD TABLE sos_events;`

### Frontend
- [ ] Add `.env.local` with Supabase credentials
- [ ] Import `useVSafeSerial` in React component
- [ ] Test Web Serial connection (Chrome/Edge only)
- [ ] Trigger SOS from hardware → verify Supabase insert + GPS capture
- [ ] Disarm from hardware → verify Supabase update

---

## 🐛 Troubleshooting

| Issue | Solution |
|-------|----------|
| `navigator.serial` undefined | Use Chrome/Edge; ensure HTTPS or localhost |
| Port permission denied | Browser needs user gesture to request port |
| No `EVENT:` output | Check baud rate (115200), USB CDC On Boot: Disabled |
| GPS always null | Browser permission denied; handle gracefully |
| Supabase insert fails | Check RLS policies; verify service_role key for backend |
| Realtime not firing | Check `ALTER PUBLICATION` ran; verify device_id matches |

---

## 📁 File Structure
```
vsafe/
├── hardware/
│   └── esp32_firmware/
│       └── vsafe_web_bridge/
│           └── vsafe_web_bridge.ino          # Arduino firmware
├── web/
│   └── src/
│       └── hooks/
│           └── useVSafeSerial.ts             # React Web Serial hook
└── supabase/
    ├── schema.sql                            # SQL schema + RLS + realtime
    └── realtime-subscription.ts              # TypeScript realtime client
```

---

## 📝 Next Steps (Phase 2+)
1. **Android App** — WebView wrapper or Capacitor for BLE + background location
2. **Firmware OTA** — HTTPS OTA updates via Supabase Storage
3. **Multi-device** — Device registry with per-device RLS policies
4. **Audio Evidence** — WAV upload to Supabase Storage with SHA-256 verification
5. **Admin Dashboard** — Map view, incident timeline, CCTV integration