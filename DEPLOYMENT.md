# VSafe Production Deployment Guide

## Overview
This guide covers deploying VSafe as a Vercel Services project (Next.js frontend and FastAPI API on one origin) with Supabase for PostgreSQL, Auth, and Storage. Vercel Services are currently in Beta; verify availability and limits for your account before launch.

---

## Prerequisites

1. **GitHub Repository** with the VSafe codebase
2. **Supabase Project** with PostgreSQL, Auth, and private storage configured
3. **Vercel Account** with Vercel Services enabled for your project
4. **Domain** (optional, Vercel provides `.vercel.app` subdomain)

---

## 1. Supabase Setup

### 1.1 Create Supabase Project
1. Go to [supabase.com](https://supabase.com) → New Project
2. Choose organization, name project `vsafe`, set database password
3. Wait for provisioning (~2 minutes)

### 1.2 Run Database Migrations
Apply the Alembic migrations from the repository root against a dedicated staging Supabase project first:

```powershell
.\.venv\Scripts\python.exe -m alembic upgrade head
```

Apply the relevant SQL migration under `supabase/migrations/` in the Supabase SQL Editor as well. Verify the resulting schema, RLS, and storage policies in staging before applying changes to production. Do not run integration tests against production.

If API requests fail with an invalid PostgreSQL enum value (for example `userrole: "user"` or `incidentstatus: "active"`), run `supabase/migrations/20261219_normalize_userrole_enum.sql` in the Supabase SQL Editor. It normalizes case-only label drift across the API's PostgreSQL enums, adds the required incident/journey audit actions, preserves existing semantic values, and sets the user-role default to `user`.

For an existing project created with the earlier schema, apply
`supabase/migrations/20261218_secure_sos_events.sql` before deploying the client
that writes SOS records. Existing rows without an owner remain inaccessible to
authenticated clients until they are explicitly assigned.

### 1.3 Configure Authentication
1. **Authentication → Providers** → Enable **Email/Password**
2. **Authentication → Settings** → Set **Site URL** to your Vercel URL
3. **Authentication → Email Templates** → Customize if needed

### 1.4 Create Storage Buckets
| Bucket Name | Public | File Size Limit | Purpose |
|-------------|--------|-----------------|---------|
| `sos-evidence` | No | 50 MB | Supported browser audio evidence |
| `cctv-footage` | No | 100 MB | CCTV footage |
| `safety-photos` | Yes | 5 MB | Streetlight photos |

**Storage Policies for `sos-evidence`:**
```sql
-- Users can upload to their own folder
CREATE POLICY "Users can upload own evidence" ON storage.objects
FOR INSERT WITH CHECK (auth.uid()::text = (storage.foldername(name))[1]);

-- Users can read their own evidence
CREATE POLICY "Users can read own evidence" ON storage.objects
FOR SELECT USING (auth.uid()::text = (storage.foldername(name))[1]);
```

### 1.5 Get API Keys
**Settings → API** → Copy:
- `Project URL` → `SUPABASE_URL`
- `anon` public key → `SUPABASE_ANON_KEY`
- `service_role` secret key → `SUPABASE_SERVICE_ROLE_KEY`
- For legacy HS256 signing only, **JWT Secret** (Settings → API → JWT Settings) → `SUPABASE_JWT_SECRET`.
  With asymmetric signing keys, leave this unset; the API verifies against Supabase's public JWKS endpoint.

---

## 2. Vercel Deployment

### 2.1 Connect the repository
1. In Vercel, import the GitHub repository and select the repository root as the project root.
2. Select the **Services** framework preset. The root `vercel.json` defines a Next.js service rooted at `web/` and a FastAPI service rooted at `.`.
3. Keep the build, install, and routing settings defined by `vercel.json`; do not override them with a single Next.js build command.
4. The `/api/(.*)` rewrite routes requests to FastAPI before the catch-all rewrite routes the rest to Next.js. The browser uses same-origin `/api` requests.

Vercel Services do not support Edge Functions. This app does not require Next.js middleware for route protection: Supabase session refresh is handled by the browser client, and the FastAPI endpoints enforce authentication and authorization.

### 2.2 Configure environment variables
Set the variables in **Project Settings → Environment Variables**. Do not put secret values in `vercel.json`, source files, or `NEXT_PUBLIC_*` variables.

With Vercel system environment variables enabled, the API enforces production behavior even if `APP_ENV` is accidentally set to `development` or `test`; it also defaults `APP_ENV` to `production` and derives the frontend/CORS origin from Vercel's deployment URL variables when those settings are omitted. This prevents development-time schema creation against Supabase. Explicitly set the values below for each environment, especially if using a custom domain or Preview deployments.

Backend variables (Production):

| Variable | Value |
|----------|-------|
| `DATABASE_URL` | Supabase shared pooler connection string in **Session mode** (IPv4-compatible), copied from Supabase **Connect → Session pooler** |
| `SUPABASE_URL` | `https://your-project.supabase.co` |
| `SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role key; backend only |
| `SUPABASE_JWT_SECRET` | Legacy HS256 only; omit when using asymmetric signing keys |
| `SECRET_KEY` | Unique random value with at least 32 characters |
| `ALLOWED_ORIGINS` | Exact HTTPS origin for the deployed app |
| `FRONTEND_URL` | Exact HTTPS origin for the deployed app |
| `APP_ENV` | `production` |
| `MAX_AUDIO_SIZE_MB` | `50` |
| `EVIDENCE_BUCKET` | `sos-evidence` |
| `CCTV_BUCKET` | `cctv-footage` |

Frontend variables (Production and Preview as appropriate):

| Variable | Value |
|----------|-------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `NEXT_PUBLIC_API_URL` | Leave unset for the shared Vercel Services origin; local development may use `http://localhost:8000`. Never set a loopback URL in Vercel because it points to the visitor's device. |

Set `FRONTEND_URL` and `ALLOWED_ORIGINS` to the exact HTTPS origin used by each environment; do not use `*`. Configure Supabase Auth's site URL and redirect allowlist for the deployed domain. Avoid enabling Preview deployments until their environment variables and Supabase redirect URLs are configured.

For Vercel, do not use Supabase's direct database hostname (`db.<project-ref>.supabase.co`) unless IPv4 access is enabled for the project. Direct connections may resolve to IPv6, which is not available from every Vercel runtime. Use the shared pooler's Session mode connection string instead; copy the host, username, port, and database name from Supabase rather than guessing the pooler region.

### 2.3 Deploy
Deploy to Preview first, inspect build and function logs, then promote a verified deployment to Production. Database migrations must be applied explicitly; the API does not create production tables at startup.

---

## 3. Post-Deployment Verification

### 3.1 Health Checks
```bash
# Frontend
curl https://your-app.vercel.app

# API Health
curl https://your-app.vercel.app/api/health

# API Ready
curl https://your-app.vercel.app/api/health/ready
```

### 3.2 Test Authentication
1. Visit `https://your-app.vercel.app`
2. Sign up with email/password
3. Complete the profile; authorization roles are assigned server-side
4. Verify redirect to main dashboard

### 3.3 Test Hardware Serial (Chrome/Edge only)
1. Connect ESP32-S3 via USB
2. Click **CPU icon** in status bar → **Connect ESP32-S3**
3. Grant browser permission for USB device
4. Verify "Connected" status and event log

### 3.4 Test SOS Flow
1. Go to **Companion & SOS** tab
2. Press **SOS Button** → Verify an incident is created or the active incident is reused
3. Confirm location is optional and no fallback coordinates are fabricated
4. Verify contact delivery is reported as unavailable; do not rely on notifications
5. Hold button 5s → Verify the incident is cancelled

### 3.5 Test Realtime Dashboard (Admin)
1. Sign in as Admin user
2. Go to **Responder, CCTV & Audit** tab
3. Trigger SOS from another browser/device
3. Verify real-time update in Active Incidents list

---

## 4. Hardware Configuration for Production

### ESP32-S3 Firmware
1. Flash `vsafe_web_bridge.ino` with **USB CDC On Boot: Disabled**
2. Verify Serial Monitor shows `VSafe ESP32-S3 Ready` at 115200 baud
3. Test self-test: Send `t` → Verify all 6 steps pass

### USB Permissions (Linux)
```bash
# Add udev rule for USB access
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="303a", MODE="0666", GROUP="plugdev"' | sudo tee /etc/udev/rules.d/99-esp32.rules
sudo udevadm control --reload-rules && sudo udevadm trigger
```

---

## 5. Monitoring & Maintenance

### 5.1 Vercel Analytics
- **Vercel Dashboard → Analytics** → Enable Web Analytics
- Monitor: Page views, Web Vitals, Function invocations

### 5.2 Supabase Monitoring
- **Supabase Dashboard → Logs** → API, Database, Auth logs
- **Database → Advisors** → Check for missing indexes, bloat

### 5.3 Alerting (Optional)
- **Vercel → Settings → Notifications** → Email/Slack for deploy failures
- **Supabase → Settings → Alerts** → Database CPU, storage, connections

---

## 6. Rollback Procedure

```bash
# Vercel CLI rollback
vercel rollback [deployment-url] --token=$VERCEL_TOKEN

# Or via Dashboard: Deployments → Three dots → Promote to Production
```

---

## 7. Plans and usage

Vercel Services are in Beta and provider quotas/pricing can change. Review the current Vercel and Supabase plans, function-duration limits, database connection limits, storage limits, and expected traffic before enabling production use. Do not rely on older free-tier estimates in this repository.

---

## 8. Troubleshooting

| Issue | Solution |
|-------|----------|
| `navigator.serial` undefined | Use Chrome/Edge; ensure HTTPS |
| Port permission denied | Browser needs user gesture; check udev rules |
| No `EVENT:` output | Check baud rate (115200), USB CDC On Boot: Disabled |
| GPS always null | Browser permission denied; handle gracefully |
| Supabase insert fails | Check RLS policies; verify service_role key |
| Realtime not firing | Check `ALTER PUBLICATION` ran; verify device_id matches |
| Web Serial not working in production | Ensure HTTPS; check Permissions-Policy header |

---

## 9. Security Checklist

- [ ] `SECRET_KEY` is 32+ random characters
- [ ] JWT verification is configured for the active Supabase signing method (legacy HS256 secret or asymmetric JWKS)
- [ ] `ALLOWED_ORIGINS` only includes your domain
- [ ] RLS policies enabled on all tables
- [ ] Storage buckets are private (except safety-photos)
- [ ] Service role key only in Vercel env (not frontend)
- [ ] HTTPS enforced (Vercel default)
- [ ] Security headers configured in `vercel.json`

---

## 10. Quick Commands Reference

```bash
# Local development
cd vsafe/api && uvicorn index:app --reload --port 8000
cd vsafe/web && npm run dev

# Run migrations locally
cd vsafe/api && alembic upgrade head

# Build for production
cd vsafe/web && npm run build

# Deploy via CLI
vercel --prod --token=$VERCEL_TOKEN

# View logs
vercel logs [deployment-url] --token=$VERCEL_TOKEN
```

---

## Support

- **Vercel Docs**: https://vercel.com/docs
- **Supabase Docs**: https://supabase.com/docs
- **Web Serial API**: https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API
- **ESP32-S3 Arduino**: https://docs.espressif.com/projects/arduino-esp32/en/latest/