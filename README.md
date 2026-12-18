# VSafe — Integrated Personal Safety Platform

A full-stack personal safety and evidence-preservation platform built for hackathon demonstration.

## Architecture

```
vsafe/
├── api/                        # Python FastAPI backend (Vercel Serverless + local Uvicorn)
│   ├── index.py                # FastAPI app mounted at /api with CORS & all routers
│   ├── config.py               # Pydantic Settings (.env)
│   ├── database.py             # SQLAlchemy 2.0 PostgreSQL engine & session
│   ├── models.py               # SQLAlchemy ORM models
│   ├── schemas.py              # Pydantic request/response schemas
│   ├── auth.py                 # Supabase JWT verification & role guards (user | admin)
│   └── routes/
│       ├── health.py           # GET /api/health
│       ├── devices.py          # Device enrollment & status
│       ├── incidents.py        # Idempotent SOS trigger, cancel, resolve, timeline
│       ├── evidence.py         # Presigned upload URL + server-side SHA-256 verification
│       ├── contacts.py         # Trusted contacts; delivery requires a provider
│       ├── safety_map.py       # Safety reports & Streetlight Audit CRUD + verification
│       ├── cctv.py             # Opt-in CCTV registry, incident matching, authorized requests
│       └── audit.py            # Read-only immutable audit log feed
├── alembic/                    # Alembic PostgreSQL migrations
├── web/                        # Next.js 15 (App Router, TypeScript, Tailwind CSS, Lucide Icons)
│   ├── src/
│   │   ├── app/                # Pages & layouts
│   │   ├── components/         # Modular UI, Hardware Drawer, Map, Evidence, Admin consoles
│   │   ├── lib/                # Supabase client, API client, IndexedDB offline queue, Web Serial parser
│   │   └── types/              # Shared TypeScript interfaces
├── requirements.txt
├── vercel.json                 # Routes /api/* -> api/index.py and /* -> web/
└── .env.example
```

## Features

- **Supabase Email/Password Authentication** with server-assigned authorization roles
- **ESP32-S3 Hardware Bridge** via Web Serial API (115200 baud); simulator is development-only
- **SOS Lifecycle** with optional browser location, Silent/Alarm modes, and 5-second hold to cancel
- **Journey Check-In Timer** with demo fast-forward
- **Trusted Contacts** management; SMS/email delivery and contact acknowledgment are not configured
- **Offline-First** IndexedDB queue with idempotency keys
- **Tamper-Evident Audio Evidence** with server-side SHA-256 verification
- **Safety Map & Streetlight Audit** (Leaflet + OpenStreetMap, zero API key)
- **Opt-In CCTV Registry** with incident matching and authorized footage requests
- **Immutable Audit Trail** with SSE real-time streaming

## Quick Start (Windows PowerShell)

```powershell
# Run commands from the project root.

# Backend setup
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Frontend setup
cd web
npm install

# Configure backend environment (from the project root)
cd ..
copy .env.example .env
# Set the Supabase and database values in .env.

# Configure frontend environment
cd web
copy .env.example .env.local
# Set the Supabase URL and anon key in .env.local.

# Apply database migrations (from the project root, after configuring .env)
cd ..
.\.venv\Scripts\python.exe -m alembic upgrade head

# Run locally in two terminals, from the project root:
# Terminal 1 - Backend:
.\.venv\Scripts\python.exe -m uvicorn api.index:app --reload --port 8000

# Terminal 2 - Frontend:
cd web
npm run dev

# 7. Open http://localhost:3000
```

## Running API tests

By default, the suite uses local SQLite and mocked storage; it does not require Supabase credentials. Run from the project root:

```powershell
.\.venv\Scripts\python.exe -m pytest tests\
```

For live integration testing, use `tests\.env.test` with a dedicated test Supabase project and test accounts only. Never point write-capable tests at production. That environment file is ignored by Git.

The frontend auth-recovery browser test uses mocked Supabase/API responses and does not require credentials:

```powershell
cd web
npx playwright install chromium
npm run test:e2e
```

This smoke test does not replace staging verification against a dedicated Supabase project.

## Supabase Setup

1. Create project at [supabase.com](https://supabase.com)
2. **Database** → Run Alembic migrations (or copy SQL from generated migration)
3. **Authentication** → Enable Email/Password provider
4. **Storage** → Create buckets:
   - `sos-evidence` (private, 50MB limit)
   - `cctv-footage` (private, 100MB limit)
   - `safety-photos` (public, 5MB limit)
5. **Storage Policies** for `sos-evidence`:
   ```sql
   -- Allow authenticated users to upload to their own folder
   CREATE POLICY "Users can upload own evidence" ON storage.objects
   FOR INSERT WITH CHECK (auth.uid()::text = (storage.foldername(name))[1]);

   -- Allow users to read their own evidence
   CREATE POLICY "Users can read own evidence" ON storage.objects
   FOR SELECT USING (auth.uid()::text = (storage.foldername(name))[1]);
   ```
6. **Get Keys**: Settings → API → `anon` key, `service_role` key, JWT Secret

## Environment Variables

| Variable | Description |
|----------|-------------|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (backend only) |
| `SUPABASE_JWT_SECRET` | Legacy HS256 signing only; omit for asymmetric Supabase signing keys |
| `DATABASE_URL` | PostgreSQL connection string (Supabase) |
| `SECRET_KEY` | 32+ char random string |
| `ALLOWED_ORIGINS` | Comma-separated allowed origins |
| `FRONTEND_URL` | Frontend URL for CORS |
| `MAX_AUDIO_SIZE_MB` | Max audio upload size (default: 50) |

## Deployment (Vercel Services + Supabase)

1. Import this GitHub repository into Vercel with the repository root as the project root.
2. Select Vercel's **Services** framework preset. `vercel.json` builds the Next.js frontend and FastAPI API as separate services and routes `/api/*` to the API.
3. Configure the backend and frontend environment variables in the Vercel dashboard. For a shared deployment origin, leave `NEXT_PUBLIC_API_URL` unset.
4. Apply migrations to a dedicated staging Supabase project and verify auth, RLS, storage, and API routes before production.

Vercel Services are currently in Beta. This project is not certified for production; see [DEPLOYMENT.md](DEPLOYMENT.md) and [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) for setup details and remaining launch checks.

## Hackathon Demo Flow

1. **Sign up** → Complete profile; authorization roles are assigned server-side
2. **Companion & SOS**: Press SOS button → create or reuse an incident; location is optional
3. **Trusted Contacts**: Manage contacts; do not rely on notifications until a provider is configured
4. **Hardware Drawer**: Connect a device or use development-only simulator controls
5. **Safety Map**: Click map → report streetlight conditions → authorized admin verifies
6. **Evidence Vault**: Record/upload supported audio → SHA-256 verified → integrity receipt
7. **Responder Console** (Admin): View active incidents → request CCTV footage → audit trail

## Production status

This project is **not certified for production**. Contact delivery is not configured,
and staging Supabase/Vercel behavior, Docker image builds, and physical ESP32
behavior remain unverified. Review [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md)
before deployment.

## Tech Stack

- **Backend**: FastAPI, SQLAlchemy 2.0, Alembic, PostgreSQL (Supabase)
- **Frontend**: Next.js 15.5, React 19, TypeScript, Tailwind CSS, Leaflet
- **Auth**: Supabase Auth (JWT)
- **Storage**: Supabase Storage (direct upload, bypasses Vercel 4.5MB limit)
- **Real-time**: Server-Sent Events (SSE) for audit trail
- **Offline**: IndexedDB with idempotency keys

## License

MIT