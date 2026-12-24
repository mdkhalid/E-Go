# E-Go

Local commute app for e-rickshaws, small autos and bikes: see nearby drivers, a fair fixed fare agreed **before** the trip starts (never increased at trip end), bounded pre-trip bargaining, two-way ratings, and route data captured into our own system from day one.

## Start here — document map

| Doc | What it covers | Read when |
|---|---|---|
| [`docs/STACK.md`](docs/STACK.md) | Tech stack, caching architecture, repo layout, local dev, environments, testing, deployment, decision log | Building anything — the implementation reference |
| [`docs/HLD.md`](docs/HLD.md) | High-level design: services, flows, scaling path, geospatial/route-data strategy | Architecture or scope questions |
| [`docs/LLD.md`](docs/LLD.md) | Low-level design: schemas, APIs, pricing math, price-lock, negotiation protocol, own route intelligence (§10) | Writing code against contracts |
| [`docs/FEATURES_AND_FEASIBILITY.md`](docs/FEATURES_AND_FEASIBILITY.md) | MVP/P1/P2 features, driver & customer feasibility, risks, pilot gates, roadmap | Product/scope decisions |
| [`docs/DEVELOPMENT_TRACKER.md`](docs/DEVELOPMENT_TRACKER.md) | Phase-wise build progress, commit log, pending decisions | Tracking execution (updated every commit) |

## Product rules (non-negotiable)

1. **Price lock:** fare is agreed before the trip starts and never changes at trip end (distance-only pricing; no per-minute/waiting/surge).
2. **Bounded bargaining:** pre-trip only, ≤3 rounds / ~60 s, inside the fair-price band; driver quotes capped by the band.
3. **Own route data:** provider routes + driven GPS traces are captured into our own PostGIS store from day 1 and progressively replace provider estimates (LLD §10).
4. **Profitable from the first trip:** small split charges (rider fee slabs + driver commission) built into the locked fare — **all rates are versioned per-city DB config, never hardcoded in code**; no below-cost launch pricing, team costs hired only from earned contribution, benefits/rebates funded later from proven profit (FEATURES §4A, LLD §7).

## Stack at a glance

Expo (React Native + TypeScript) rider & driver apps for Android + iOS · NestJS (TypeScript) modular-monolith API · Next.js admin · PostgreSQL/PostGIS · Redis (presence, geo, jobs **and caching**) · Kafka events · Razorpay (UPI). Full rationale and caching design: [`docs/STACK.md`](docs/STACK.md).

## Status

Phase 0 scaffold in progress — see [`docs/DEVELOPMENT_TRACKER.md`](docs/DEVELOPMENT_TRACKER.md) for live status. Local dev: `npm install`, `docker compose up -d`, `npm run dev`.
