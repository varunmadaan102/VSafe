# VSafe — Technology Stack

## Overview
Full-stack personal safety and evidence-preservation platform built for hackathon demonstration.

---

## Backend Stack

### Core Framework
| Component | Version | Purpose |
|-----------|---------|---------|
| **FastAPI** | 0.115.0 | Modern, fast web framework for building APIs |
| **Uvicorn** | 0.32.0 | ASGI server for running FastAPI |
| **Starlette** | 0.38.6 | Underlying ASGI toolkit |

### Database & ORM
| Component | Version | Purpose |
|-----------|---------|---------|
| **SQLAlchemy** | 2.0.36 | Modern ORM with async support |
| **Alembic** | 1.13.2 | Database migration management |
| **psycopg2-binary** | 2.9.10 | PostgreSQL adapter |
| **PostgreSQL** | 15+ (Supabase) | Primary database |

### Authentication & Security
| Component | Version | Purpose |
|-----------|---------|---------|
| **Supabase Auth** | 2.x | Email/password authentication with JWT |
| **python-jose** | 3.4.0 | JWT encoding/decoding |
| **passlib[bcrypt]** | 1.7.4 | Password hashing |
| **pydantic-settings** | 2.6.1 | Configuration management |

### External Services
| Component | Version | Purpose |
|-----------|---------|---------|
| **Supabase Python** | 2.11.0 | Supabase client for Storage & Realtime |
| **httpx** | 0.28.1 | Async HTTP client for external API calls |
| **python-dotenv** | 1.0.1 | Environment variable loading |

### Validation & Serialization
| Component | Version | Purpose |
|-----------|---------|---------|
| **Pydantic** | 2.10.3 | Data validation & serialization |
| **email-validator** | 2.2.0 | Email validation |

---

## Frontend Stack

### Core Framework
| Component | Version | Purpose |
|-----------|---------|---------|
| **Next.js** | 14.2.15 | React framework with App Router |
| **React** | 18.3.1 | UI library |
| **React DOM** | 18.3.1 | React renderer for DOM |

### Styling & UI
| Component | Version | Purpose |
|-----------|---------|---------|
| **Tailwind CSS** | 3.4.14 | Utility-first CSS framework |
| **PostCSS** | 8.4.47 | CSS processing |
| **Autoprefixer** | 10.4.20 | Vendor prefix automation |
| **Lucide React** | 0.447.0 | Icon library |
| **clsx** | 2.1.1 | Conditional className utility |
| **tailwind-merge** | 2.5.4 | Tailwind class merging |

### Maps & Visualization
| Component | Version | Purpose |
|-----------|---------|---------|
| **Leaflet** | 1.9.4 | Interactive maps |
| **@types/leaflet** | 1.9.12 | TypeScript definitions |

### State & Storage
| Component | Version | Purpose |
|-----------|---------|---------|
| **@supabase/supabase-js** | 2.45.4 | Supabase client for Auth & Storage |
| **idb** | 8.0.0 | IndexedDB wrapper for offline queue |
| **date-fns** | 4.1.0 | Date formatting utilities |

### Development Tools
| Component | Version | Purpose |
|-----------|---------|---------|
| **TypeScript** | 5.6.3 | Static typing |
| **ESLint** | 8.57.1 | Code linting |
| **eslint-config-next** | 14.2.15 | Next.js ESLint config |

---

## Infrastructure & Deployment

### Platform
| Service | Purpose |
|---------|---------|
| **Vercel** | Frontend hosting + Serverless Functions (Python) |
| **Supabase** | PostgreSQL + Auth + Storage + Realtime |

### Configuration
| File | Purpose |
|------|---------|
| `vercel.json` | Vercel routing & function config |
| `.env.example` | Environment variable template |
| `alembic.ini` | Alembic migration config |
| `requirements.txt` | Python dependencies |
| `package.json` | Node.js dependencies |
| `tsconfig.json` | TypeScript config |
| `tailwind.config.ts` | Tailwind config |
| `next.config.js` | Next.js config |

---

## Key Architectural Decisions

1. **Monorepo Structure** — Single repository with `/api` (Python) and `/web` (Next.js)
2. **Vercel Python Functions** — FastAPI runs as serverless function at `/api/*`
3. **Supabase as Backend** — Single source of truth for DB, Auth, and Storage
4. **Direct-to-Storage Uploads** — Bypass Vercel 4.5MB limit via signed URLs
5. **Server-Side SHA-256** — Compute hashes after upload for tamper evidence
5. **IndexedDB Offline Queue** — Persist SOS/evidence when offline with idempotency keys
6. **Web Serial API** — Direct ESP32-S3 communication at 115200 baud
7. **SSE for Audit Trail** — Real-time audit log streaming to admin console
8. **Leaflet + OSM** — Zero-API-key interactive maps
9. **Dark-First Obsidian Theme** — High-contrast semantic color system

---

## Development Commands

```bash
# Backend
cd vsafe/api
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn index:app --reload --port 8000

# Frontend
cd vsafe/web
npm install
npm run dev

# Database Migrations
cd vsafe
alembic revision --autogenerate -m "description"
alembic upgrade head

# Build
cd vsafe/web
npm run build
```