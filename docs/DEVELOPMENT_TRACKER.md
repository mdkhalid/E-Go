# E-Go — Development Tracker

Single source of truth for build progress. Update this file in **every** committing PR/commit:
move the task, add the commit subject, and record the verification command + result.
If code and this tracker disagree, fix the tracker in the same commit.

Companion docs: [`STACK.md`](./STACK.md) §13 (Phase 0 scaffold), [`LLD.md`](./LLD.md) (contracts),
[`HLD.md`](./HLD.md), [`FEATURES_AND_FEASIBILITY.md`](./FEATURES_AND_FEASIBILITY.md) (scope).

## Status at a glance

| Phase | Scope | Status |
|---|---|---|
| 0 | Scaffold — monorepo, infra, shared core, API/admin/mobile shells, CI | 🔄 In progress |
| 1 | Pilot MVP end-to-end (pricing → bargain → price-lock → trip → payment → rating, shadow route capture) | ✅ Done |
| 2 | P1 features, own OD estimator graduates corridors, 2nd locality | 🔄 In progress |
| 3 | Multi-city, self-hosted OSM routing, fleet/stand panel | ⬜ Not started |

Legend: ⬜ todo · 🔄 in progress · ✅ done · ⏸ blocked (note reason)

## Phase 0 — Scaffold (STACK §13)

### 0.1 Tracker + monorepo skeleton

- ✅ Development tracker (`docs/DEVELOPMENT_TRACKER.md`) — this file
- ✅ Root `package.json` (npm workspaces, `packageManager` pinned), Turborepo, shared ESLint/Prettier/`tsconfig.base.json`
- ✅ Workspace layout: `apps/api`, `apps/admin-web`, `apps/rider-app`, `apps/driver-app`, `packages/shared`, `packages/api-client`, `packages/ui`

### 0.2 Local infrastructure

- ✅ `docker-compose.yml`: PostGIS, Redis, Kafka (Redpanda-compatible image pinned), MinIO
- ✅ `.env.example` listing every variable (secrets only in real `.env`, never committed)
- ✅ DB seed script (`apps/api/prisma/seed.ts`, `npm run db:seed`) — reads all rates from gitignored `local/seed.local.json` (never code); idempotent ✅. Note: compose Postgres maps host **15432** (a native PostgreSQL on 5432 shadows the container on dev machines)

### 0.3 Shared domain core (`packages/shared`)

Pure, framework-free logic reused by API + apps. **No fee/commission/band rates hardcoded**
(STACK principle 7 / ADR-9) — those are DB config per city; code only validates bounds.

- ✅ Money (integer paise), pricing (SFP + band from a supplied rate card), payment decomposition (from a supplied `city_payment_configs` version, `CONFIG_MISSING` if absent)
- ✅ Negotiation rules (band/monotonic/round/time limits as supplied config + validation bounds)
- ✅ Geo helpers (haversine, geohash encode/decode — no external deps)
- ✅ API error envelope `{code, message, retryable}`
- ✅ Unit tests (Vitest) for pricing, decomposition, negotiation, geo

### 0.4 API skeleton (`apps/api`, NestJS modular monolith)

- ✅ NestJS app booting with `/api/v1/health`, global error envelope filter, request-id logging hook
- ✅ Module folders 1:1 with LLD §9 (`identity`, `geo`, `pricing`, `negotiation`, `trip`, `payment`, `rating`, `notify`, `admin`, `route-intelligence`, `shared`) — feature modules land in Phase 1
- ✅ Auth (phone OTP → JWT + rotating refresh) — Phase 1 identity below
- ✅ Socket.IO gateway + Redis adapter — JWT handshake, `booking:{id}`/`geo:{geohash5}` rooms, persist-first pushes (Redis adapter attached when reachable, in-memory fallback; Phase 1 realtime below)
- ✅ Prisma schema + migrations (ADR-2 = Prisma) — Phase 1 below

### 0.5 Apps shells

- ✅ `apps/admin-web` Next.js shell — landing page listing Phase 1 admin surfaces (Finance Tracker, rate-card/payment-config editor, driver approvals, live ops); `npm run build -w e-go-admin-web` ✅
- ✅ `apps/rider-app`, `apps/driver-app` Expo shells (Expo SDK 58) — `app.json`, entry screens, driver duty-toggle UI (local state); `expo config` resolves ✅ · typecheck/lint ✅. Dev builds (EAS) + store accounts/provider keys still pending below
- ⬜ Expo dev builds, maps provider key, location-permission flows, driver duty toggle (client-only) — Phase 0/1

### 0.6 CI

- ✅ GitHub Actions: install (`npm ci`) → lint → typecheck → test → build (shared + api)
- ⬜ API integration tests with ephemeral PostGIS/Redis; Maestro (mobile) / Playwright (admin) — Phase 1

## Phase 1 — Pilot MVP (entry criteria)

Entry: Phase 0 done, ADR-2 (Prisma vs Drizzle) + ADR-5 (geo provider terms) decided,
launch locality + local rate cards + `city_payment_configs` values from the local-only cost model.

- ✅ DB schema (LLD §1, all 22 tables) + migrations (`apps/api/prisma/`, ADR-2 = Prisma) — applied to local PostGIS, `migrate status` in sync
- ✅ DB seed (demo city/rates/payment config/test rider+driver) — values in gitignored `local/seed.local.json`, never repo
- 🔄 Identity: OTP login ✅ (request/verify, hashed codes, attempt+rate limits; JWT access + rotating refresh, `AuthGuard` on pricing) · driver KYC/vehicle onboarding (guided, resumable) ⬜ · rider optional profile + saved places ⬜
- ✅ Geo: presence pings (Redis GEO, 35s TTL, duty on/off), nearby search (1→2→3 km expansion, LLD ranking score), in-trip trace dual-write to `trip_trace_points`
- 🔄 Pricing: `POST /pricing/estimate` live from DB rate cards (breakdown + band; provided distance or great-circle ×1.3 fallback). Own-estimator/provider distance resolution lands with geo/route slices
- ✅ Negotiation: offers/accept/reject (band + monotonic + round/60s rules via shared), locking transaction (conditional driver claim + fare lock), message `seq`, GET re-sync — live-verified
- ✅ Trip: booking create (idempotent, pins versions) + read · lifecycle arrive/start(PIN)/complete/cancel · update-pickup ≤300m UNCHANGED + pre-lock re-estimate · governed fare-change handshake (destination change + post-lock pickup relock: propose → other party accept/reject, 120s expiry; fare moves only on accept)
- ✅ Payment: decomposition from pinned config (slab fee + commission/loyalty), UPI-by-rider / cash-declared-by-driver, double-entry ledger (Σdebit=Σcredit), price-lock validation (`amount == agreed_fare_paise` else FARE_LOCKED). Razorpay intent = external setup, `gateway_ref` recorded
- ✅ Realtime (Socket.IO): JWT handshake auth, `subscribe:booking` (party-checked; any driver while broadcast unassigned) + `subscribe:geo` (geohash5 or lat/lng) rooms · persist-first pushes: `negotiation:{offer,accepted,rejected,expired}`, `chat:message`, `trip:{status,pickup-updated,fare-change,driver-position}`, `geo:{driver-position,driver-offline}` · Redis adapter when reachable, memory fallback otherwise · clients subscribe only — writes stay on REST
- ✅ Rider profile (language, saved places) + driver KYC onboarding (checklist, documents, resumable state) — schema/migration + services/controllers/tests below; driver only approved after admin `APPROVED`, no trip possible until then
- 🔄 Rating: two-way post-trip ratings ✅ (both rated → RATED) · chat + masked calls ✅ REST (window rules, preset/text, idempotent `seq`, masked lease via provider interface; real telephony = external setup) · Socket.IO live delivery ✅ (above) · trust aggregation ✅ (driver trust score: weighted blend of rating avg, completed trips, recent cancel rate; recompute on report; surface lower in ranking — delivered in this slice)
- 🔄 Route shadow-capture: `trip_trace_points` dual-write from in-trip pings ✅ · provider `route_snapshots` + Kafka `trip.trace` fan-out ⬜ (with geo-provider integration)
- ✅ Admin: rate-card/payment-config editor (Finance Dashboard + assumptions editor, city payments config publisher, Finance Tracker simulator) — delivered in this slice
- ✅ History/receipts/rebook for rider + driver (LLD §2) — history list + rebook endpoint delivered; driver approval queue is a follow-up admin UI slice

## Phase 2 — P1 + own route intelligence

- ⬜ Own OD estimator (LLD §10 Phase B): aggregation job, confidence/promotion, `source=OWN` serving
- ⬜ P1 features (favourites, recurring/scheduled trips, multi-language, wallet, referrals, heatmaps, stand-mode)

## Phase 3 — Scale

- ⬜ Self-hosted OSM routing + map-matching (LLD §10 Phase C); multi-city rollout; fleet/stand panel

## Decisions pending

| ADR | Question | Needed by | Status |
|---|---|---|---|
| ADR-5 (STACK §12) | Geo provider permitting route-result storage/caching | Before relying on `route_snapshots` retention | ⬜ Open — legal/terms check is a launch gate |

## Commit log (newest first)

| Commit | Subject | Verification |
|---|---|---|
| (this commit) | feat(realtime): Socket.IO rooms (negotiation/chat/trip/geo) with JWT handshake + Redis adapter | api tests ✅ (23; gateway suite with mocked Prisma: anon disconnect, party subscribe + push, non-party 403, geo fan-out) · live dist smoke ✅ (anon disconnect, `subscribe:geo` ack) — no full-flow live: Docker/Redis down locally this slice |
| 3a01f78 | feat(comms): in-app chat + masked-number calls with access window | api tests ✅ (13) · live ✅ (pre-confirm 400, preset/text/idempotent seq, call lease reuse, grace chat) |
| 41d0d99 | feat(trip): governed fare-change handshake (destination + pickup relock) | live ✅ (self-accept 403, reject keeps ₹42, accept relocks ₹47/₹55, old-amount pay 400) |
| b10a6fa | feat(geo): Redis presence, nearby ranking, in-trip trace dual-write | api tests ✅ (10) · live: nearby 740m/1km, trace saved, offline → empty ✅ |
| dbc0435 | fix(negotiation): rider-accept claims the offering driver (`offered_by_driver_id`) | live geo-check ✅ (rider accepts driver quote → lock → start → trace) |
| f8917e8 | feat(payment,rating): locked-fare settlement, double-entry ledger, two-way ratings | live full-flow ✅ (wrong amount 400, split 4000+200/400/3600, ledger 4200=4200, both ratings → RATED) |
| b92a86d | feat(trip): lifecycle arrive/start(PIN)/complete/cancel + update-pickup | live full-flow ✅ (wrong PIN 401 / start OK, small move UNCHANGED, complete keeps locked fare) |
| e415b81 | feat(booking,negotiation): idempotent booking create + bounded bargaining + price-lock accept | api tests ✅ (8) · live: create→above-cap 400→counter→accept locks ₹42 CONFIRMED, 2nd accept rejected ✅ |
| 294a8bf | feat(identity): OTP login, JWT access + rotating refresh, auth guard | api tests ✅ (8) · live OTP→estimate→refresh-reuse-rejected→logout ✅ |
| d8e9e34 | feat(pricing): estimate endpoint from DB rate cards | unit tests ✅ (5 api) · live POST returns LLD example (SFP 3900, band 3315–4680) ✅ |
| f762673 | feat(db): idempotent seed from local-only config | `npm run db:seed` ×2 ✅ counts stable (1 city / 3 rate cards / 1 payment config / 2 users) |
| 79fbcf6 | fix(db): commit migration SQL files (`.gitignore` `*.sql` exception for `prisma/migrations/`) | `git ls-files apps/api/prisma` shows both `migration.sql` files ✅ |
| 5e038ab | feat(db): Prisma schema (ADR-2) + init/PostGIS migrations | `prisma validate/generate` ✅ · applied to local PostGIS ✅ · `migrate status` in sync ✅ |
| 291487c | feat(rider-app,driver-app): Expo shells | `expo config` ✅ (both) · typecheck ✅ · lint ✅ |
| 154d565 | feat(admin-web): Next.js admin shell | `next build` ✅ · typecheck ✅ · lint ✅ |
| f6db1ea | ci: GitHub Actions verify pipeline (+ Prettier formatting pass) | `npm run lint/typecheck/test/build` ✅ (root, all workspaces) |
| 04873c4 | feat(api): NestJS skeleton, health endpoint, error envelope, module layout | `npm run test -w e-go-api` ✅ (2 tests) · build/typecheck/lint ✅ · live `GET /api/v1/health` ✅ |
| 3f1a788 | feat(shared): pricing, config-driven payment decomposition, negotiation rules, geo/geohash + tests | `npm run test -w @e-go/shared` ✅ (23 tests) · typecheck ✅ · lint ✅ |
| a40f4fa | chore: monorepo skeleton, Docker infra, env template | `npm run typecheck` ✅ · `npm run lint` ✅ · `docker compose config` ✅ |
| 075cc75 | docs: add phase-wise development tracker | — |

## Verification

```bash
npm install
npm run lint && npm run typecheck && npm run test
docker compose up -d   # PostGIS, Redis, Kafka, MinIO (see docker-compose.yml)
```

## Next step

Phase 2: P1 features (favourites, recurring trips, wallet, trust aggregation, report/block).

✅ Rider favoutrite places (toggle + default) — `GET/POST /riders/me/favourites`
✅ Scheduled/recurring trips — `POST/GET /riders/me/scheduled-trips`
✅ Wallet (credit/debit, get-or-create) — `GET/POST /wallet/:owner_id/:owner_role`
✅ Trust aggregation + report/block — driver trust score weighted blend, recompute on report

Remaining in Phase 2 / launch gate:
- ADR-5: geo provider permitting route-result storage/caching — legal/terms check before `route_snapshots` retention
- Self-hosted OSM routing + map-matching (LLD §10 Phase C) — Phase 3

External (not code): Expo EAS dev builds + store accounts, geo-provider terms (ADR-5), launch locality + local rate-card values.
