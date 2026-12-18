# VSafe Production Readiness

**Status: Not certified for production.** This report replaces earlier unsupported
claims that the application was production-ready. The repository has received
correctness and security fixes, but deployment-specific controls and end-to-end
validation still need to be verified.

## Current safeguards

- API writes commit on success and roll back on request failure.
- User roles are assigned server-side; clients cannot self-select the admin role.
- API routes are mounted under `/api`, and health/readiness endpoints report dependency failures.
- Authentication verifies Supabase issuer and audience claims, supports legacy HS256 when configured, and verifies ES256/RS256 tokens through cached Supabase JWKS keys.
- Evidence and CCTV storage reads are streamed and bounded by configured size limits; evidence upload uses signed URLs.
- SOS records include an owner ID and RLS restricts access to that owner. Apply the included migration to existing Supabase projects.
- Database constraints now prevent duplicate active incidents per user, multiple primary contacts, and invalid incident coordinates. Resolve duplicate active incidents before applying the latest Alembic migration.
- Production configuration rejects insecure or local CORS origins.
- Demo-only SOS simulation is hidden from production; simulated events no longer create fabricated incidents.
- Contact notification delivery is intentionally disabled until a real provider and secure acknowledgment flow are integrated. The UI warns users not to rely on it.

## Required before launch

1. Require the GitHub Actions checks in `.github/workflows/ci.yml`, including backend tests, Python compilation, frontend lint/build, production dependency audit, and the mocked auth-recovery browser test. Run Docker builds with the pinned dependencies as a separate release check.
2. Apply database and Supabase SQL migrations to a dedicated staging project; test RLS and private storage access using separate user accounts.
3. Configure production secrets, a real SMS/email delivery provider with secure contact acknowledgments, exact HTTPS CORS origins, private buckets with size/MIME limits, backups, rate limiting, and error monitoring. Until contact delivery is implemented and verified, limit use to a clearly labeled demo/closed beta; users must not rely on it for emergency notification.
4. Verify Vercel routing, authentication redirects for the configured Supabase signing method, evidence flows, incident/audit behavior, and ESP32 Web Serial behavior in staging.
5. Run integration tests only with `tests/.env.test` configured for a dedicated test Supabase project and separate test accounts. The backend JWT unit tests do not replace this live verification.

Live Supabase policies/migrations, Vercel deployment, Docker images, full
integration tests, and physical ESP32 behavior have not been verified from this
workspace. The Docker image build could not run because the Docker Desktop Linux
engine was unavailable. Do not treat successful local builds as a production
certification.
