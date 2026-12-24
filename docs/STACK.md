# E-Go — Tech Stack & Engineering Reference

> The implementation contract for this project. If code and this doc disagree, fix one of them in the same PR.
> Companion docs: [`HLD.md`](./HLD.md) (architecture), [`LLD.md`](./LLD.md) (contracts/schemas/pricing), [`FEATURES_AND_FEASIBILITY.md`](./FEATURES_AND_FEASIBILITY.md) (scope/feasibility).

## 1. Principles

1. **TypeScript everywhere** — apps, API, admin, workers, scripts. One language for the whole team.
2. **Modular monolith first** (NestJS modules matching the LLD), split services only on measured load.
3. **PostgreSQL is the source of truth** for bookings, money and route data. Redis/Kafka/caches are disposable accelerators — losing them must never lose money or trip state.
4. **Cache aggressively, but never cache truth for money** (§6).
5. **Capture route data from day 1** (LLD §10) — traces cannot be backfilled.
6. **Pin versions** in manifests/lockfiles; upgrade deliberately (§11), not by accident.
7. **Rates are data, never code:** commission %, rider fee slabs, fare-band percentages, and loyalty tiers live in versioned DB config (`city_payment_configs` / rate cards), editable by admins without a deploy. Code may contain only validation bounds — a missing config must fail loudly, never fall back to a hardcoded rate. CI greps out rate constants in pricing/payment modules.

## 2. Stack Summary

| Layer | Choice | Why |
|---|---|---|
| Rider app | **Expo (React Native + TypeScript)**, Android + iOS from one codebase | JS/TS skills; one codebase, two stores; OTA JS updates |
| Driver app | Same Expo codebase family (separate app/build), heavier location use | Shared components/packages with rider app; background-location handled specially (§3) |
| Admin panel | **Next.js (React + TS)** web app | Rate cards, driver approvals, live ops map, disputes, **Finance Tracker dashboard** (live P&L + cost assumptions + what-if simulator; figures stored in DB via admin APIs, never hardcoded — LLD §2) |
| API server | **Node.js LTS + NestJS (TypeScript)** modular monolith | Modules map 1:1 to LLD services; guards/validation/DI built in |
| API style | REST (OpenAPI) + WebSocket (Socket.IO) for live geo/bargain events | Simple, debuggable; WS only where real-time is needed |
| Primary DB | **PostgreSQL + PostGIS** via Prisma (or Drizzle — pick one at scaffold; see §12 ADR-2) | Relational money ledger + geospatial queries in one store |
| Cache / presence / queues | **Redis** (segmented uses, §6) via ioredis; **BullMQ** for jobs | Geo sorted sets, pub/sub, locks, idempotency, caching, queues |
| Event streaming | **Kafka** (KafkaJS) — trip/payment/trace/notification events | Decouples billing/notifications/analytics; partitions by `city_id` |
| Object storage | S3-compatible bucket | Driver KYC/vehicle documents (signed URLs only) |
| Maps (initially) | Geo provider SDK for map tiles, geocoding, route distance/duration | Don't build maps; progressively replaced by own Route Intelligence + OSM (§8) |
| Payments | **Razorpay** (UPI intent/collect, mandates later if needed) | India-first, PCI handled by provider; never store card data |
| Push/SMS | Expo Notifications (FCM/APNs) + SMS provider fallback for OTP | One API for both platforms |
| Voice calls | **Masked/virtual numbers** via telephony provider (Exotel/Twilio-class, India numbers) — Call button in-app bridges to the other party's real phone; personal numbers never exposed (LLD §7A) | Cellular call leg (works with weak data); platform-borne cost in v1 |
| Auth | Phone OTP → JWT access + rotating refresh tokens, role claims (rider/driver/admin) | NestJS guards; device binding for drivers |
| Monorepo | **npm workspaces + Turborepo** | Shared types/schemas between apps and API; cached CI builds. npm chosen over pnpm — team confidence and fewer hoisting surprises with Expo/React Native deps (ADR-7) |
| Testing | Vitest/Jest (unit), supertest-style API integration, **Maestro** (mobile E2E), Playwright (admin) | Fast TS-native test stack |
| Observability | Pino structured logs, Sentry (app+api), Prometheus-style metrics per HLD §11 | Cache/Geo/ledger alerting built in from pilot |
| Infra (local) | Docker Compose: PostGIS, Redis, Kafka, API, workers | One command to a working dev environment (§10) |
| Infra (prod) | Containerized services; managed Postgres/Redis/Kafka; CDN for admin assets | Scales per-city by `city_id` sharding (HLD §8) |

Exact library versions are pinned at scaffold time (Phase 0, §13) and recorded here via the ADR log (§12).

## 3. Mobile Apps (Expo / React Native)

```
apps/rider-app     → consumer app (Play Store + App Store)
apps/driver-app    → driver-partner app (separate listing, shared packages)
packages/ui        → shared screens/components (fare card, bargain, rating)
packages/api-client→ generated/typed client from the API's OpenAPI spec
packages/shared    → Zod schemas + fare-band validation used by app AND server
```

- **Navigation/state/data:** React Navigation; TanStack Query for server state (with the client caching rules in §6.1); Zustand only for small local UI state (duty toggle, pins).
- **Maps:** `react-native-maps` (Google provider initially on both platforms). Map tiles/route results cached per provider terms.
- **Location:**
  - Rider: foreground location for pickup pin; saved places reduce dependence on live GPS.
  - Driver: foreground pings every 5–10 s while on duty; **Android background/foreground-service configuration from the start** (development build, not Expo Go) so pings continue with screen locked while `IN_PROGRESS`; iOS significant-location-change + background modes with App Review justification ("driver location during active trips").
- **Live updates:** Socket.IO client for negotiation events and nearby-driver positions; TanStack Query refetch/poll as fallback when sockets drop (state re-sync by negotiation `seq`, LLD §4).
- **Payments:** Razorpay RN SDK / UPI intents; cash declaration flow in driver app.
- **Updates:** EAS Build for store binaries; EAS Update (OTA) for JS-only fixes. Native changes always go through a store release.
- **Store requirements to budget early:** Google Play developer account, Apple Developer Program, privacy declarations for precise location.

## 4. Backend (NestJS Modular Monolith)

Modules (1:1 with LLD §9): `identity`, `geo`, `pricing`, `negotiation`, `trip`, `payment`, `rating`, `notify`, `admin`, `route-intelligence`, plus `shared/` (auth guards, errors, **cache**, idempotency, outbox, audit log).

- **Validation:** Zod schemas in `packages/shared` reused on server DTOs and client forms — one definition of "inside the band", phone format, etc.
- **Money:** integer paise (`bigint`) end-to-end (LLD §1); Prisma `Decimal` forbidden for fares — use integer columns.
- **Transactions/outbox:** state changes + outbox row in one DB transaction; relay publishes to Kafka (idempotent consumers).
- **Workers:** BullMQ queues for notifications, payout batching, route aggregation scans, cache warmers (§6); Kafka for cross-module domain events.
- **Realtime gateway:** Socket.IO with Redis adapter; rooms per `booking:{id}` and `geo:{geohash5}` (HLD §7).
- **Rate limiting/idempotency:** Redis-backed — OTP attempts, negotiation counters, and `Idempotency-Key` responses (24 h, §6).

## 5. Data Stores

| Store | Role | Notes |
|---|---|---|
| PostgreSQL + PostGIS | Source of truth: users, bookings, ledger, ratings, rate cards, route snapshots/traces/canonical routes | Partition `trip_trace_points` by day; `city_id` on every operational table from day 1 |
| Redis | Presence/GEO, pub/sub, locks, sessions, **application cache**, BullMQ queues (§6) | Segmentation rules in §6.4; disposable for cache/presence, durable config for queues |
| Kafka | Domain events (`trip.*`, `payment.*`, `trip.trace`, `notify.*`) | Partition key `city_id`; retention days, replayable for workers |
| Object storage | KYC/RC/license images | Private bucket, signed URLs, admin/driver-scoped access |

## 5A. Infrastructure Scaling & Cost

System cost grows mainly in **steps** (new replica/cluster tier), not linearly per ride — stateless app nodes scale horizontally, and caching/own-route estimates keep the per-trip provider bill falling as volume rises. _(Monthly cost figures are maintained in the local-only cost model — never committed to this repo.)_

| Rides/day | Shape |
|---|---|
| Pilot (hundreds) | 1–2 app nodes, single Postgres, single Redis, single Kafka/Redpanda, daily backups |
| ~1,000 | 2 app nodes behind LB, Postgres + backup/PITR, Redis split (presence/cache/queue), 3-broker Kafka |
| ~2,000 | App autoscaling, Postgres read replica (history/analytics offloaded), Redis cache split/cluster, trace partitioning + object-storage archive |
| ~5,000 | Geo service extracted, Redis cluster by geohash/city, Kafka scaled, route-intelligence workers independent |
| ~10,000 | City-sharded data tier (HLD §8), per-city caches/queues |

Scale triggers (measured, not guessed): p95 API latency, Redis evictions/memory, Postgres CPU/connections, Kafka consumer lag, WebSocket fan-out cost. The **geo provider bill is the scaling risk to manage** — uncached routing estimates at high volume would cost more than all infra combined; own OD medians + estimate caching (§6, LLD §10) are what keep the per-trip cost flat as users grow. Database/trace storage is the other grower: raw GPS points are day-partitioned and archived to object storage, aggregates retained permanently (LLD §10).

## 6. Caching Architecture

Caching exists at four layers. Rule #4 (§1) governs all of them: **caches accelerate reads; Postgres decides money and trip state.**

### 6.1 Client app cache
- TanStack Query memory cache: server state keyed by query (profile, saved places, rate cards). `staleTime`: fare estimates 5 min; profile/places 5 min; nearby drivers ~5 s (and never persisted — positions go stale instantly).
- Persisted cache (MMKV/AsyncStorage) only for: profile, saved places, last rate-card version for offline fare display. **Never** persist exact live positions of other drivers, tokens in plain storage (secure store for refresh token), or negotiation state (re-fetch by `seq` on reconnect).
- Offline rule: if the network drops mid-bargain, the app shows last known state marked stale and re-syncs; it never invents an accepted fare offline.

### 6.2 CDN / edge cache
- Admin panel static assets + Expo OTA bundles behind a CDN (long TTL, content-hashed filenames, purge on deploy). Map tiles are cached by the map SDK/OS, subject to provider terms. No authenticated API responses at the edge (only `Cache-Control: public` for versioned rate-card reads, §6.3).

### 6.3 Server (Redis) application cache — cache-aside everywhere

Pattern: check Redis → miss → load from source of truth (DB/provider) → set with TTL+jitter → return. Stampede protection: per-key single-flight lock (or `SET NX` loader lease) so 100 concurrent misses trigger one DB/provider load.

| Key namespace | Contents | TTL | Invalidation |
|---|---|---|---|
| `pricing:ratecard:{city}:{vehicle}:v{n}` | Active rate card | 15 min | **Version bump on publish** (old keys orphan-expire); event-driven delete also issued |
| `pricing:estimate:{city}:{vehicle}:{fromGH7}:{toGH7}:v{n}` | Distance, duration, SFP, band, source (`OWN`/`PROVIDER`) | 10–15 min + jitter | Rate-card version in key; OD aggregation publishes new version (§6.3 travel) |
| `route:od:{fromGH6}:{toGH6}:{vehicle}` | Own canonical-route estimate (median distance/duration, confidence) | 1 h | Aggregation job bumps `route` version per OD pair after each compute |
| `geo:nearby:{geohash5}:{vehicle}` | Ranked nearby-driver snapshot for a map cell | **3–5 s** | TTL only (freshness beats hit-rate here); positions still sourced live from GEO sets |
| `driver:profile:{id}`, `rider:profile:{id}` | Profile + trust/rating aggregates | 5 min | Delete on profile update, KYC change, or rating write |
| `config:city:{city}` | Commission %, feature flags, bargain limits | 5 min | Version bump on admin publish |
| `idem:{actor}:{key}` | Completed idempotent response (booking/payment creates) | 24 h | TTL; never delete early (retry safety) |
| `rl:{scope}:{id}` | Rate-limit counters (OTP, offers) | Window TTL | TTL inherent |
| `neg:{id}` | Hot negotiation view for WS fan-out | 10 min | Deleted on terminal state; **Postgres remains truth**, cache rebuilt from DB on miss |

**Provider-route caching:** distance/duration results from the geo provider are cached under `pricing:estimate:*` and OD-level aggregates — retention bounded by the chosen provider's terms (LLD §10, STACK §12 ADR-5). Driven-trace aggregates (`route:od:*`) are our own data and are not subject to provider limits.

### 6.4 Redis segmentation & safety
- **Separate logical deployments as load grows:** (a) `presence` — GEO sets + pub/sub (volatile, no persistence needed); (b) `cache` — §6.3 namespaces (LRU eviction, no persistence required); (c) `queue/session` — BullMQ + idempotency/locks (AOF persistence on, `noeviction` policy so jobs/locks are never silently evicted).
- MVP may run one Redis with separate DB indexes, but the namespace/TTL rules above apply unchanged; split before pilot traffic makes eviction a risk, not after an incident.
- **Eviction/thrashing guards:** maxmemory per instance, keyspace hit/miss + evicted-key alarms, per-namespace memory dashboards.
- **Consistency rules:** (1) booking/payment/ledger mutations always go to Postgres first, cache updated/deleted after commit; (2) accepting a bargain = DB conditional update is the lock — Redis locks are advisory only; (3) cache values carry a `version`/`as_of` and clients reject stale versions; (4) **Redis outage playbook:** presence rebuilds from driver pings in ~30 s, estimates fall back to DB/provider (slower, still correct), payments unaffected.
- **Security:** namespaces prefixed by city; keys use truncated geohashes, never raw phone numbers or exact home addresses; no auth tokens in cache keys/values beyond short-lived revocation lists.
- **Observability:** hit ratio by namespace, p95 lookup latency, memory per namespace, evictions/min, estimated provider calls saved by `pricing:estimate`/`route:od` hits — reviewed weekly during pilot (ties to HLD §11 own-data coverage).

## 7. Realtime

- Socket.IO gateway (Redis adapter) for: negotiation events per booking, nearby-driver position fan-out per geohash cell, trip status changes.
- Guarantee: every WS event carries a monotonic `seq` per negotiation/booking; clients re-sync via REST (`GET /negotiations/{id}`) after reconnects. Push notifications (FCM/APNs) are the wake-up path when the app is backgrounded; SMS fallback for OTP/account-critical only.

## 8. Maps & Own Route Intelligence (summary)

Initial: provider maps/routing. From day 1: capture provider booked routes + driven traces (LLD §10). Then: own OD medians (`route:od:*` cache above) price repeat corridors with **no provider call**; finally self-hosted routing on OpenStreetMap + map-matched traces (OSRM/Valhalla-class), provider as fallback. Provider choice must pass a **storage/derived-data terms check** before adoption (ADR-5).

## 9. Environments & Configuration

| Env | Purpose | Data |
|---|---|---|
| `local` | Developer machines via Docker Compose (§10) | Seeded demo city + fake drivers |
| `dev` | Shared staging for integrations/store builds | Synthetic data only |
| `staging` | Pre-prod mirror; Maestro/Playwright against it | Synthetic, resettable |
| `prod` | Real cities, one deployment per region, `city_id` data separation | Real; backups + point-in-time recovery |

- Config via env vars (12-factor); secrets only in the platform secret store, never in git. `.env.example` lists every variable.
- Feature flags (commission %, bargain on/off per city, own-estimator promotion thresholds) are **data** (`config:city:*`), changeable without deploys.

## 10. Local Development (planned commands, finalized in Phase 0)

Prerequisites: Node LTS (with npm), Docker.

```bash
npm install
docker compose up -d        # PostGIS, Redis, Kafka, object storage (minio)
npm run db:migrate && npm run db:seed
npm run dev                 # API + workers + admin; Expo dev servers for apps
```

Daily checks: `npm run lint && npm run typecheck && npm test`. API contract changes regenerate `packages/api-client` from OpenAPI in the same PR.

## 11. Quality, CI & Dependency Policy

- CI on every PR: install (`npm ci` from committed `package-lock.json`) → lint → typecheck → unit tests → API integration tests (ephemeral PostGIS/Redis services) → build apps/admin → Maestro smoke (rider book + driver accept) on staging builds.
- No PR merges with a red typecheck; money/pricing/negotiation modules require tests for band, lock and ledger invariants (LLD §3/§6/§7).
- Dependencies: exact-pin minor versions, weekly reviewed updates, security audits in CI. **Never** upgrade Expo/NestJS majors casually mid-pilot.

## 12. Decision Log (ADRs)

| # | Decision | Status / note |
|---|---|---|
| ADR-1 | Expo React Native for both apps (Android+iOS, one TS codebase) | Accepted — matches team skills; driver background-location via dev builds (§3) |
| ADR-2 | PostgreSQL via **Prisma** (not Drizzle) | Accepted — stronger migration story and team familiarity; `bigint` money columns; PostGIS-specific queries (geography indexes, GEOSEARCH-adjacent analytics) via `$queryRaw` where the ORM has no equivalent. Decided 2026-12-24 at Phase 1 schema scaffold |
| ADR-3 | NestJS modular monolith (not microservices) for MVP | Accepted (HLD §3); extraction order: Geo → Negotiation → Route Intelligence |
| ADR-4 | Redis segmented into presence/cache/queue as it grows; cache-aside, Postgres = truth | Accepted (§6) |
| ADR-5 | Geo provider: must permit our route-result caching use; else retain only allowed facts + rely on driven traces/OSM | **Open — legal/terms check is a launch gate** |
| ADR-6 | Razorpay for UPI payments; cash trips settled via ledger (LLD §7) | Accepted pending account/KYC setup |
| ADR-7 | Package manager: **npm workspaces** (pinned via `packageManager` in root `package.json`, `package-lock.json` committed) over pnpm | Accepted — team confidence with npm; pnpm's install-speed/disk gains are marginal at pilot scale and its strict (non-hoisted) deps can friction with Expo/React Native packages. Revisit only if install time/CI cost becomes a measured problem |
| ADR-8 | Rider↔driver voice via **masked virtual numbers** (telephony provider), not direct dialer links and not in-app VoIP | Accepted — direct `tel:` would expose personal numbers; VoIP apps fail on weak data/low-end phones. Masked bridging rings both real phones on cellular, hides numbers, works offline-data-wise (number leased at confirmation) |
| ADR-9 | **Profit-from-first-trip charging, no deficit, rates fully configurable:** rider fee slabs + driver commission live **only** in versioned `city_payment_configs` (LLD §1/§7) — no rate constants in code (missing config ⇒ booking fails, never a hardcoded fallback); launch config sized for positive contribution, no below-cost intro pricing; fixed team costs hired only when trailing contribution ≥1.3× fixed base; benefits/rebates funded later from proven profit via config loyalty tiers | Accepted — below-cost intro pricing cannot carry even a lean paid team at pilot volumes; staged hiring + contribution-positive, config-driven pricing keeps every city P&L non-negative by construction. Values: local cost model / Finance Tracker, never repo. Details: FEATURES_AND_FEASIBILITY §4A |

## 13. Implementation Roadmap (next steps)

**Phase 0 — Scaffold (start here):**
1. Monorepo skeleton (apps ×4, packages ×3) with npm workspaces + Turborepo, ESLint/Prettier/tsconfig shared.
2. Docker Compose: PostGIS, Redis, Kafka, MinIO; `.env.example`; seed script (demo city, rate cards, test drivers).
3. NestJS API skeleton: health endpoint, auth (OTP stub), config cache, error/idempotency middleware, Socket.IO gateway echo.
4. Expo rider/driver shells: navigation, map placeholder with provider key, location permission flow, driver duty toggle (client-only).
5. Next.js admin shell. CI pipeline (§11). This doc updated with pinned versions + ADR-2/ADR-5 outcomes.

**Phase 1 — Pilot MVP:** LLD contracts end-to-end (pricing → bargain → price-lock → trip → payment → rating), shadow route capture live, single-locality launch per feasibility gates.
**Phase 2:** Own OD estimator graduates corridors; P1 features. **Phase 3:** self-hosted OSM routing; multi-city.

### Definition of "robust" for this doc
It stays useful only if maintained: every stack change lands as an ADR row + section edit together. Review this file at each phase gate (pilot launch, Phase 2, Phase 3) and whenever a Redis/Kafka/provider incident teaches us something new.
