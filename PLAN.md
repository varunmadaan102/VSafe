# VSafe — Roadmap & Future Enhancements

## Current Status: Hackathon Demo Ready ✅
**Version**: 1.0.0 (Demo)
**Last Updated**: 2026-12-17
**Deploy Target**: Vercel + Supabase Free Tier

---

## Phase 1: Post-Hackathon Polish (Week 1-2)

### Critical Fixes
- [ ] **Real notifications** — Integrate Twilio (SMS) / SendGrid (Email) / Firebase (Push)
- [ ] **GPS permission UX** — Better fallback handling, manual location entry
- [ ] **Audio playback** — Fix waveform sync, add speed control, volume persistence
- [ ] **Mobile responsiveness** — Test on iOS Safari, Android Chrome
- [ ] **PWA manifest** — Add to home screen, offline shell

### UX Improvements
- [ ] **Onboarding flow** — Interactive tutorial for first-time users
- [ ] **Keyboard shortcuts** — `Space` for SOS, `Esc` for cancel
- [ ] **Haptic feedback** — Vibration API on SOS trigger/cancel
- [ ] **Sound cues** — Distinct tones for silent/alarm mode, contact ack
- [ ] **Accessibility** — ARIA labels, focus management, color contrast audit

---

## Phase 2: Core Feature Expansion (Month 1-2)

### Enhanced Safety Features
- [ ] **Geofencing** — Auto-trigger check-in when leaving/entering zones
- [ ] **Safe routes** — Integrate OpenRouteService for well-lit path suggestions
- [ ] **Group journeys** — Share check-in with multiple contacts simultaneously
- [ ] **Panic gestures** — Shake detection / power button triple-press
- [ ] **Medical profile** — Blood type, allergies, emergency contacts for responders

### Evidence & Forensics
- [ ] **Photo evidence** — Camera capture + EXIF preservation + SHA-256
- [ ] **Video evidence** — Short clips with timestamp overlay
- [ ] **Chain of custody** — Digital signature + notarization (OpenTimestamps)
- [ ] **Evidence packages** — ZIP export with manifest + hashes for legal use
- [ ] **Auto-upload** — Background upload when WiFi available

### CCTV & Community Safety
- [ ] **Camera verification** — Photo proof of camera location
- [ ] **Footage retention policies** — Auto-delete after N days
- [ ] **Public camera map** — Crowdsourced safety infrastructure
- [ ] **Integration APIs** — Campus security / municipal CCTV systems

---

## Phase 3: Platform & Scale (Month 3-6)

### Multi-tenancy & Organizations
- [ ] **Organization accounts** — Campus, workplace, building management
- [ ] **Role hierarchy** — Org admin > Responder > Member
- [ ] **Team dashboards** — Incident analytics, response times, heatmaps
- [ ] **SSO/SAML** — Enterprise authentication
- [ ] **Audit export** — CSV/PDF compliance reports

### Real-time & Collaboration
- [ ] **WebSocket migration** — Replace SSE for lower latency
- [ ] **Live incident chat** — Responder coordination channel
- [ ] **Location sharing** — Temporary link for trusted contacts
- [ ] **Push notifications** — FCM/APNs for background alerts

### Analytics & Intelligence
- [ ] **Incident heatmaps** — Temporal/spatial clustering
- [ ] **Response time metrics** — SLA tracking
- [ ] **Predictive safety** — ML on historical + streetlight data
- [ ] **Export APIs** — Research / policy integration

---

## Phase 4: Hardware & IoT (Month 6+)

### ESP32-S3 Firmware Enhancements
- [ ] **BLE beacon** — Proximity detection for indoor safety
- [ ] **LoRaWAN support** — Long-range off-grid communication
- [ ] **Battery optimization** — Deep sleep, solar charging
- [ ] **Firmware OTA** — Secure over-the-air updates
- [ ] **Sensor fusion** — Accelerometer (fall detection) + GPS + BLE

### Companion Devices
- [ ] **Wearable integration** — Smartwatch SOS (Apple Watch, Wear OS)
- [ ] **Bluetooth tags** — Keychain/button accessories
- [ ] **Vehicle integration** — Car crash detection via OBD-II

---

## Technical Debt & Refactoring

### Backend
- [ ] **Async SQLAlchemy** — Full async DB operations
- [ ] **Redis caching** — Session, rate limits, audit log buffer
- [ ] **Background workers** — Celery for heavy tasks (hashing, video)
- [ ] **API versioning** — `/api/v1/`, `/api/v2/` with deprecation policy
- [ ] **OpenAPI specs** — Auto-generated client SDKs
- [ ] **Integration tests** — PyTest + Testcontainers

### Frontend
- [ ] **React Query / SWR** — Server state management
- [ ] **Zustand / Jotai** — Client state (replaces Context)
- [ ] **Storybook** — Component documentation
- [ ] **Visual regression** — Chromatic / Percy
- [ ] **E2E tests** — Playwright (auth, SOS, evidence flows)
- [ ] **Bundle optimization** — Code splitting, lazy loading

### DevOps
- [ ] **GitHub Actions CI/CD** — Lint, test, build, deploy
- [ ] **Staging environment** — Vercel Preview + Supabase Branch
- [ ] **Monitoring** — Sentry (errors), Vercel Analytics, Supabase Logs
- [ ] **Database backups** — Point-in-time recovery testing
- [ ] **Secrets rotation** — Automated key rotation

---

## Research & Experimental

### Cryptography & Privacy
- [ ] **Zero-knowledge proofs** — Prove incident occurred without revealing location
- [ ] **Homomorphic encryption** — Process evidence without decrypting
- [ ] **Decentralized identity** — DID/VC for portable safety profiles
- [ ] **Threshold signatures** — Multi-party incident verification

### AI/ML
- [ ] **Audio classification** — Detect screams, glass break, gunshots
- [ ] **Anomaly detection** — Unusual journey patterns
- [ ] **Natural language** — Voice-activated SOS ("Hey VSafe, help")
- [ ] **Risk scoring** — Context-aware safety recommendations

### Blockchain / Web3 (Optional)
- [ ] **Immutable audit log** — Anchor to Polygon/Arweave
- [ ] **Token incentives** — Community safety reporting rewards
- [ ] **DAO governance** — Community-managed safety zones

---

## Milestone Tracker

| Milestone | Target Date | Status |
|-----------|-------------|--------|
| Hackathon Demo | 2026-12-17 | ✅ Complete |
| Real Notifications | 2026-12-31 | 📋 Planned |
| PWA + Mobile Polish | 2027-01-15 | 📋 Planned |
| Geofencing + Safe Routes | 2027-02-28 | 📋 Planned |
| Organization Accounts | 2027-04-30 | 📋 Planned |
| WebSocket + Live Chat | 2027-06-30 | 📋 Planned |
| ESP32 Firmware v2.0 | 2027-09-30 | 📋 Planned |
| Enterprise SSO + Analytics | 2027-12-31 | 📋 Planned |

---

## Contribution Guidelines

### Branching Strategy
```
main ← release/v1.x ← develop ← feature/* ← bugfix/*
```

### Commit Convention
```
<type>(<scope>): <subject>

<body>

<footer>
```
Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `perf`

### PR Requirements
- [ ] All tests pass
- [ ] TypeScript strict mode clean
- [ ] ESLint + Prettier formatted
- [ ] No console.log in production code
- [ ] Updated docs (README, STACK, CONTEXT, PLAN)
- [ ] Migration script if schema changes

---

## Budget Considerations (Post Free Tier)

| Service | Free Tier Limit | Paid Estimate (Monthly) |
|---------|-----------------|-------------------------|
| Vercel Pro | 100 GB bandwidth | $20 |
| Supabase Pro | 500 MB DB, 1 GB storage | $25 |
| Twilio SMS | 1000 msgs | $15 |
| SendGrid Email | 100/day | $15 |
| **Total** | | **~$75/mo** |

---

## License & Legal

- **Code**: MIT License
- **Data**: User-owned, GDPR/CCPA compliant
- **Export Control**: EAR99 (no encryption > 64-bit)
- **Liability**: "AS IS" — Not a certified emergency system

---

*This plan is a living document. Update after each sprint review.*