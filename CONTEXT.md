# VSafe — Project Context

## Project Vision
Build an integrated personal safety and evidence-preservation platform for live school hackathon demonstration. The platform must be intuitive enough for non-technical judges to understand within 10 seconds, while showcasing real engineering depth.

---

## Target Users

### Primary: Citizens (Students, Commuters, Vulnerable Populations)
- Need: Quick emergency alerting, location sharing, evidence capture
- Tech comfort: Low to moderate
- Device: Smartphone (PWA-capable browser)

### Secondary: Responders / Admins (Campus Security, Hackathon Judges)
- Need: Incident triage, CCTV coordination, audit trail review
- Tech comfort: Moderate to high
- Device: Desktop browser

### Tertiary: Hardware Integrators (ESP32-S3 Developers)
- Need: Serial protocol documentation, simulator for testing
- Device: ESP32-S3 via USB-C

---

## Core User Flows

### 1. Onboarding Flow
```
Landing → Sign Up (Email/Password) → Supabase Auth → Profile Setup (Name) → Main App
```
- Roles are assigned server-side; users cannot select or grant themselves admin access
- Profile completion required before accessing main features

### 2. SOS Emergency Flow
```
Companion Tab → Press SOS Button → Optional Browser Location → Create or Reuse Active Incident → Contact Delivery Warning
```
- **Silent Mode**: Haptic-only, discreet
- **Alarm Mode**: Audible deterrent + haptic
- **5-second hold** on active SOS → Cancel incident
- No fallback coordinates are fabricated when location is unavailable
- Contact delivery is not configured; do not rely on the app to notify contacts

### 3. Journey Check-In Flow
```
Companion Tab → Set Destination + Duration → Start Timer → Countdown → Check In / Auto-escalate
```
- **Demo Fast-Forward (10s)** button for judges
- Overdue → Visual warning → Escalation event

### 4. Evidence Capture Flow
```
Evidence Vault → Record Supported Browser Audio / Upload Audio → Get Signed URL → Upload to Supabase → Confirm → Server SHA-256 → Receipt
```
- **Direct-to-Supabase** bypasses Vercel 4.5MB limit
- **Server-side hash** = authoritative integrity proof
- **Receipt card**: Audio player + SHA-256 + scope disclaimer
- **ESP32 simulator** is development-only; simulated audio requires an existing active incident

### 5. Safety Map Flow
```
Safety Map Tab → Auto-locate → View Reports (color-coded by provenance) → Click Map → Report Condition → Community/Verified
```
- **4 Provenance tiers**: Official (Emerald), Community (Cyan), Outdated (Slate), Unverified (Amber)
- Admin verification upgrades provenance

### 6. CCTV Registry Flow
```
Responder Tab → Select Active Incident → View Nearby Cameras (200m) → Request Footage → Owner Approves → Upload → SHA-256
```
- **Strictly opt-in** — no scanning, no unauthorized access
- Camera owners register with coverage radius
- Request/approve/upload all tracked in audit log

### 7. Audit Trail Flow
```
Responder Tab → Select Incident → View Chronological Events (SSE real-time) → Filter by action/entity
```
- Immutable append-only log
- Every critical action recorded with actor, entity, details, timestamp

### 8. Hardware Bridge Flow
```
Status Bar → CPU Icon → Hardware Drawer → Connect ESP32 (Web Serial) / Simulate → SOS/Cancel/Mode/Audio → Auto-triggers API
```
- **Real Web Serial** at 115200 baud
- **Simulator buttons**: SOS Trigger, 5s Cancel, Mode Toggle, Audio Capture
- Live scrolling console shows all serial traffic

---

## Data Models (Key Entities)

### User
- `id`, `supabase_user_id`, `email`, `full_name`, `role` (user|admin), `profile_completed`

### Incident (SOS)
- `id`, `idempotency_key`, `user_id`, `status` (active|cancelled|resolved), `mode` (silent|alarm)
- `latitude`, `longitude`, `accuracy_meters`, `address`
- `triggered_at`, `cancelled_at`, `resolved_at`, `resolved_by`

### TrustedContact
- `id`, `user_id`, `name`, `relation`, `phone`, `email`, `is_primary`

### ContactNotification
- `incident_id`, `contact_id`, `status` (submitted|delivered|acknowledged)

### Evidence
- `incident_id`, `storage_path`, `original_filename`, `byte_size`
- `server_sha256`, `client_sha256`, `duration_seconds`, `verified_at`

### SafetyReport (Streetlight)
- `reporter_id`, `latitude`, `longitude`, `condition` (working|flickering|broken|dark_zone)
- `provenance` (official|community|outdated|unverified), `verified_by`, `verified_at`

### CCTVCamera
- `camera_code`, `owner_id`, `owner_name`, `latitude`, `longitude`, `coverage_radius_m`, `is_active`

### CCTVFootageRequest
- `camera_id`, `incident_id`, `requested_by`, `status` (pending|approved|denied|uploaded)
- `footage_storage_path`, `footage_sha256`, `uploaded_at`

### AuditLog
- `action`, `actor_id`, `entity_type`, `entity_id`, `details` (JSONB), `created_at`

### JourneyCheckIn
- `user_id`, `destination_label`, `duration_seconds`, `expires_at`, `is_active`

### Device (ESP32)
- `user_id`, `device_name`, `hardware_id`, `firmware_version`, `last_seen_at`

---

## Serial Protocol (ESP32-S3 ↔ Web)

| Direction | Format | Example |
|-----------|--------|---------|
| Device → Web | `VSAFE_FIRMWARE_VERSION=<ver>` | `VSAFE_FIRMWARE_VERSION=1.0.0` |
| Device → Web | `STATE=<READY|SOS_ACTIVE>` | `STATE=READY` |
| Device → Web | `VSAFE_EVENT=SOS_TRIGGERED,MODE=SILENT,LAT=12.34,LON=56.78` | Auto-triggers SOS |
| Device → Web | `VSAFE_EVENT=SOS_CANCELLED` | Auto-cancels active SOS |
| Device → Web | `MODE=SILENT\|ALARM` | Syncs hardware slide switch |
| Device → Web | `FEEDBACK_COMPLETE` | Haptic/buzzer done |
| Device → Web | `GPS=<lat>,<lon>,<accuracy>` | Periodic location updates |

---

## API Endpoints Summary

### Auth (Supabase handled)
- `POST /api/auth/signup` — Handled by Supabase client
- `POST /api/auth/signin` — Handled by Supabase client
- `POST /api/auth/profile` — Complete profile (name + role)

### Devices
- `POST /api/devices/enroll` — Register ESP32
- `GET /api/devices` — List user devices
- `PATCH /api/devices/{id}/heartbeat` — Update last_seen
- `DELETE /api/devices/{id}` — Remove device

### Incidents
- `POST /api/incidents` — Create SOS (idempotent)
- `GET /api/incidents` — List user incidents
- `GET /api/incidents/active` — Get active SOS
- `POST /api/incidents/{id}/cancel` — Cancel SOS (idempotent)
- `PATCH /api/incidents/{id}/mode` — Toggle silent/alarm
- `POST /api/incidents/{id}/resolve` — Admin resolve
- `POST /api/incidents/{id}/notify-contacts` — Returns 503 until a delivery provider is configured

### Evidence
- `POST /api/evidence/upload-url` — Get signed upload URL
- `POST /api/evidence/confirm` — Verify + hash + record
- `GET /api/evidence/incident/{id}` — List evidence
- `GET /api/evidence/{id}/download-url` — Get signed download URL

### Contacts
- `POST /api/contacts` — Add trusted contact
- `GET /api/contacts` — List contacts
- `PATCH /api/contacts/{id}` — Update contact
- `DELETE /api/contacts/{id}` — Delete contact

### Safety Map
- `POST /api/safety-map/reports` — Report streetlight
- `GET /api/safety-map/reports` — List with filters
- `POST /api/safety-map/reports/{id}/verify` — Admin verify
- `POST /api/safety-map/reports/{id}/resolve` — Admin resolve

### CCTV
- `POST /api/cctv/cameras` — Register camera
- `GET /api/cctv/cameras` — List cameras
- `GET /api/cctv/cameras/near-incident/{id}` — Find nearby
- `POST /api/cctv/requests` — Request footage (admin)
- `POST /api/cctv/requests/{id}/approve` — Owner approve/deny
- `POST /api/cctv/requests/{id}/upload` — Owner upload + hash

### Audit
- `GET /api/audit` — List all (admin, paginated, filtered)
- `GET /api/audit/incident/{id}` — Incident timeline
- `GET /api/audit/stream` — SSE real-time feed

### Journey Check-In
- `POST /api/journey-checkins` — Start journey
- `GET /api/journey-checkins` — List active
- `POST /api/journey-checkins/{id}/checkin` — Safe arrival

---

## Environment Variables Required

### Backend (.env)
```
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=xxx
SUPABASE_SERVICE_ROLE_KEY=xxx
# SUPABASE_JWT_SECRET is only needed for legacy HS256 signing; asymmetric signing uses Supabase JWKS.
DATABASE_URL=postgresql+psycopg://postgres:xxx@db.xxx.supabase.co:5432/postgres
SECRET_KEY=xxx (32+ chars)
ALLOWED_ORIGINS=["http://localhost:3000","https://app.vercel.app"]
FRONTEND_URL=http://localhost:3000
MAX_AUDIO_SIZE_MB=50
```

### Frontend (.env.local)
```
NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=xxx
NEXT_PUBLIC_API_URL=http://localhost:8000
```

---

## Supabase Setup Checklist

1. **Create Project** at supabase.com
2. **Database** → Run Alembic migrations (or execute generated SQL)
3. **Authentication** → Enable Email/Password provider
4. **Storage** → Create buckets:
   - `sos-evidence` (private, 50MB, folder per user)
   - `cctv-footage` (private, 100MB)
   - `safety-photos` (public, 5MB)
5. **Storage Policies** for `sos-evidence`:
   ```sql
   CREATE POLICY "Users can upload own evidence" ON storage.objects
   FOR INSERT WITH CHECK (auth.uid()::text = (storage.foldername(name))[1]);

   CREATE POLICY "Users can read own evidence" ON storage.objects
   FOR SELECT USING (auth.uid()::text = (storage.foldername(name))[1]);
   ```
6. **Get Keys**: Settings → API → `anon`, `service_role`, `JWT Secret`

---

## Demo Script (10-minute Hackathon)

| Time | Action | Tab | Notes |
|------|--------|-----|-------|
| 0:00 | Sign up → Complete profile | Auth | Roles are assigned server-side |
| 1:00 | Open Hardware Drawer → Use development simulator or connect device | Companion | Simulator is hidden in production builds |
| 2:00 | View active incident + contact-delivery warning | Companion | Delivery provider is not configured |
| 3:00 | Start Journey Check-In → Fast-forward 10s | Companion | Overdue escalation |
| 4:00 | Safety Map → Click to report broken light | Safety Map | Provenance = Community |
| 5:00 | Switch to Admin → Verify report | Safety Map | Provenance → Official |
| 6:00 | Responder → View active incidents | Responder | Click for details |
| 7:00 | Request CCTV footage from nearby camera | Responder | Owner approval flow |
| 8:00 | Evidence Vault → Record or upload audio | Evidence | SHA-256 receipt |
| 9:00 | Audit Trail → Show immutable log | Responder | SSE real-time |
| 10:00 | Go offline → Trigger SOS → Come online → Auto-sync | All | IndexedDB queue |

---

## Known Limitations & Trade-offs

| Area | Limitation | Mitigation |
|------|------------|------------|
| **Notifications** | No SMS/email provider or secure contact acknowledgment flow is configured | UI explicitly warns users not to rely on notifications |
| **CCTV Footage** | Metadata only (no video player) | SHA-256 receipt proves integrity |
| **Web Serial** | Chrome/Edge only | Development simulator is not available in production |
| **Offline Sync** | Manual "Sync Now" + auto on reconnect | Queue visible in status bar |
| **GPS Fallback** | Hardware GPS is not implemented; absent browser location remains null | No fabricated production location |
| **Vercel Limits** | 4.5MB function payload | Direct-to-Supabase uploads |
| **Real-time** | SSE (not WebSockets) | Sufficient for audit log |

---

## Security Considerations

- **JWT Validation** — All protected routes verify Supabase JWT
- **Row-Level Security** — Implicit via user_id filtering in queries
- **Idempotency Keys** — Prevent duplicate SOS on retry
- **SHA-256 Server-Side** — Client hash verified, server hash authoritative
- **CORS** — Restricted to allowed origins
- **Storage Policies** — Users only access own evidence folders
- **Role Guards** — Admin endpoints require `admin` role
- **Audit Immutability** — Append-only, no UPDATE/DELETE on audit_logs

---

## Testing Checklist

- [ ] User signup → profile completion → role assignment
- [ ] SOS trigger → GPS capture → incident created; contact delivery is blocked pending provider integration
- [ ] 5-second hold cancel → incident cancelled
- [ ] Silent/Alarm mode toggle → persists + audit logged
- [ ] Journey check-in → timer → fast-forward → overdue → check-in
- [ ] Trusted contacts CRUD → primary contact logic
- [ ] Evidence upload → signed URL → Supabase → confirm → SHA-256
- [ ] Evidence download → signed URL → playback
- [ ] Safety map → click report → provenance colors
- [ ] Admin verify report → provenance upgrade
- [ ] CCTV register → near-incident query → request → approve → upload
- [ ] Audit log → SSE stream → filter
- [ ] Hardware drawer → Web Serial connect → simulate all events
- [ ] Offline mode → queue items → reconnect → auto-sync
- [ ] Build passes (frontend + backend imports)