# VSafe Production Deployment Guide

## Overview
This guide covers deploying VSafe to production using **Vercel (Frontend + API)** and **Supabase (Database + Auth + Storage + Realtime)**.

---

## Prerequisites

1. **GitHub Repository** with the VSafe codebase
2. **Supabase Project** (Free tier works for hackathon)
3. **Vercel Account** (Free tier works)
4. **Domain** (optional, Vercel provides `.vercel.app` subdomain)

---

## 1. Supabase Setup

### 1.1 Create Supabase Project
1. Go to [supabase.com](https://supabase.com) → New Project
2. Choose organization, name project `vsafe`, set database password
3. Wait for provisioning (~2 minutes)

### 1.2 Run Database Migrations
1. Go to **SQL Editor** in Supabase Dashboard
2. Copy contents of `supabase/schema.sql` and run
3. Verify tables created: `sos_events`, `users`, `incidents`, etc.
4. Enable Realtime: **Database → Replication → Enable for `sos_events`**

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
| `sos-evidence` | No | 50 MB | Audio evidence (WAV) |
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
- **JWT Secret** (Settings → API → JWT Settings) → `SUPABASE_JWT_SECRET`

---

## 2. Vercel Deployment

### 2.1 Connect Repository
1. Go to [vercel.com](https://vercel.com) → **Add New Project**
2. Import your GitHub repository
3. **Root Directory**: `./` (monorepo root)
4. **Framework Preset**: Next.js (auto-detected)

### 2.2 Configure Build Settings
| Setting | Value |
|---------|-------|
| Build Command | `cd web && npm run build` |
| Output Directory | `web/.next` |
| Install Command | `cd web && npm install` |
| Development Command | `cd web && npm run dev` |

### 2.3 Environment Variables (Vercel Dashboard → Settings → Environment Variables)
Add all from `.env.example` as **Production** variables:

| Variable | Value |
|----------|-------|
| `DATABASE_URL` | Your Supabase PostgreSQL connection string |
| `SUPABASE_URL` | `https://your-project.supabase.co` |
| `SUPABASE_ANON_KEY` | Your anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Your service_role key |
| `SUPABASE_JWT_SECRET` | Your JWT secret |
| `SECRET_KEY` | `openssl rand -base64 32` |
| `ALLOWED_ORIGINS` | `https://your-vercel-app.vercel.app` |
| `FRONTEND_URL` | `https://your-vercel-app.vercel.app` |
| `APP_ENV` | `production` |
| `ENABLE_HARDWARE_SERIAL` | `true` |
| `MAX_AUDIO_SIZE_MB` | `50` |
| `EVIDENCE_BUCKET` | `sos-evidence` |
| `CCTV_BUCKET` | `cctv-footage` |

### 2.4 Deploy
Click **Deploy** → Wait for build (~3-5 minutes)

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
3. Complete profile (choose User or Admin role)
4. Verify redirect to main dashboard

### 3.3 Test Hardware Serial (Chrome/Edge only)
1. Connect ESP32-S3 via USB
2. Click **CPU icon** in status bar → **Connect ESP32-S3**
3. Grant browser permission for USB device
4. Verify "Connected" status and event log

### 3.4 Test SOS Flow
1. Go to **Companion & SOS** tab
2. Press **SOS Button** → Verify `EVENT:{"type":"SOS_TRIGGERED"...}` in event log
3. Check Supabase → `sos_events` table for new record with GPS
3. Hold button 5s → Verify `SOS_DISARMED` event and record update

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

## 7. Cost Estimation (Free Tier Limits)

| Service | Free Tier Limit | Estimated Usage |
|---------|-----------------|-----------------|
| Vercel | 100 GB bandwidth, 100 GB-hours | ~10 GB/month |
| Supabase | 500 MB DB, 1 GB storage, 2 GB bandwidth | ~50 MB DB, 100 MB storage |
| **Total** | **$0/month** | **Hackathon ready** |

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
- [ ] `SUPABASE_JWT_SECRET` matches Supabase project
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