# E-Go — High-Level Design (HLD)

> Local-first ride hailing for e-rickshaws, small autos and bikes.
> Hybrid pricing: a transparent **Suggested Fair Price (SFP)** + bounded driver quote + time-boxed bargaining — all **before** the trip starts. The agreed fare is then **locked**: it never increases at trip end.

## 1. Problem & Goals

Local commuters (station, market, office, school — usually 1–6 km) face haggling, no fare certainty, and no way to see nearby drivers. Drivers lose trips waiting at stands and cannot reach customers who want them.

**Goals**

1. Show nearby available drivers on a map before booking.
2. Remove unfair haggling: show both sides a fair-price band; bound quotes to that band.
3. Allow fast, polite bargaining inside the band (max 3 rounds / ~60 s) without phone calls — **only before the trip starts**.
4. **Price-lock guarantee:** the fare agreed before start is the fare paid at end. No increase for traffic, waiting, delays, or the route actually taken. No undisclosed charges (toll/parking only if shown and included before start).
5. Work for low-end phones, patchy networks, cash + UPI, and short trips — with **easy onboarding for both sides** (OTP-only riders; guided, resumable driver KYC), **one-glance live tracking** during the commute, and **complete trip/earnings history** for both rider and driver (endpoints in LLD §2).
6. Scale city-by-city to many cities without redesign.
7. **Own the route data:** capture every booked route and every driven GPS trace into our own store from day 1, so over time distance/ETA estimates (and eventually routing itself) come from our own dataset instead of a paid geo provider.

**Non-goals (v1):** inter-city rides, carpooling, parcel delivery, multi-city launch on day 1, surge/demand pricing, and any per-minute/waiting/traffic charges after confirmation.

## 2. Personas

| Persona | Needs |
|---|---|
| Rider (customer) | See drivers near pickup, know fair fare, offer/accept in seconds, pay cash/UPI, safety + receipt |
| Driver-partner | Steady trips near his stand/route, fair earnings, no forced low-price trips, fast payout |
| Stand/union or fleet admin (later) | Onboard drivers, set city rate card |
| Platform admin | Pricing config, commission, dispute/escalation, fraud, city launch |

## 3. System Context

```mermaid
flowchart LR
  RiderApp[Rider App<br/>Android first] --> GW[API Gateway]
  DriverApp[Driver App] --> GW
  Admin[Admin Panel] --> GW
  GW --> Auth[Identity Service]
  GW --> Pricing[Pricing Service]
  GW --> Geo[Geo / Presence Service]
  GW --> Neg[Negotiation Service]
  GW --> Trip[Trip / Booking Service]
  GW --> Pay[Payment & Ledger]
  GW --> Rate[Rating & Trust]
  GW --> Notify[Notification Service]
  GW --> RouteIntel[Route Intelligence<br/>own route dataset]
  Trip -->|events| Kafka[(Kafka)]
  Kafka --> RouteIntel
  Pricing --> RouteIntel
  Geo --> Redis[(Redis GEO + cache)]
  Auth --> PG[(PostgreSQL + PostGIS)]
  Pricing --> PG
  Trip --> PG
  Pay --> PG
  Rate --> PG
  Notify --> FCM[FCM / SMS]
  Geo -->|live positions| WS[WebSocket Gateway]
  RiderApp <--> WS
  DriverApp <--> WS
```

Launch shape: **modular monolith** (one deployable, separate modules) with the boundaries above. Split into microservices only when a city/module outgrows it (see §8). This avoids premature distributed-system cost while keeping the seams clean.

**Chosen implementation stack** (details, caching architecture, repo layout, ADRs): [`STACK.md`](./STACK.md) — Expo/React Native (TS) rider+driver apps for Android+iOS, NestJS modular monolith, Next.js admin, PostgreSQL/PostGIS, Redis (presence + cache + queues), Kafka, Razorpay UPI.

## 4. Services & Responsibilities

| Service | Responsibility | Sync/Async |
|---|---|---|
| Identity | OTP login (rider), driver KYC + vehicle docs, roles, device sessions | Sync |
| Geo/Presence | Driver location ping (every 5–10 s while ON-duty), nearby-driver search, rider pickup context, geohash index | Sync query, async ingest |
| Pricing | City rate card per vehicle type, distance-based SFP + fair band, min fare, quote-limit validation, fare-lock snapshot. Distance comes from Route Intelligence (own dataset) when confidence is high, else the geo provider | Sync (cached) |
| Negotiation | Driver quote, rider counter-offer, accept/reject/counter, expiry, round limits | Sync + WebSocket push |
| Trip/Booking | Booking lifecycle, driver assignment lock, trip start/end, route & distance record, cancellation policy | Sync + events |
| Payment & Ledger | UPI/cash/wallet, commission, driver payout ledger, refunds, receipts, reconciliation | Sync payment, async settlement |
| Rating & Trust | Two-way rating, tags (polite/behaviour/safety), trust score, strike/ban rules | Async after trip |
| Notification | Push (FCM), SMS fallback, in-app inbox | Async via Kafka |
| Communication (part of Trip/Notify) | In-app chat (Socket.IO `booking:{id}`) + masked-number voice calls via telephony provider — real phone numbers never exposed | Sync WS + provider bridge |
| Admin/Risk | Rate-card & commission config, driver approval, disputes, fraud flags, analytics | Sync |
| Route Intelligence | Ingests booked routes + driven GPS traces, builds canonical OD routes & segment graph, serves own distance/ETA estimates (provider fallback) | Async ingest, sync query |

## 5. Core Flows (HLD level)

### 5.1 See drivers & get a fare
1. Rider sets pickup **and** drop points — pickup defaults to the rider's *current* location wherever they are sitting at booking time ("I'm here"), drop defaults to saved places/search; both are confirmed on a map screen with auto-filled address + landmark + optional meeting note and the route line, making wrong pins obvious (LLD §3, Start/End Point Clarity). The confirmed pickup is a frozen meeting-point snapshot (never silently tracking the rider); a governed UpdatePickup flow handles the rider moving before driver arrival.
2. Geo returns available drivers within a radius (expands 500 m → 1 km → 2 km), with vehicle type, rating, ETA.
3. Pricing returns SFP + band per vehicle type for pickup→drop distance (own Route Intelligence if confident, else provider; cached by geohash pair + distance bucket).

### 5.2 Book — direct or broadcast
- **Direct (primary for local):** rider taps a visible driver → Negotiation opens with driver's quote (must lie inside the band; else clamped/flagged).
- **Broadcast (fallback):** if no tap in ~20 s, offer the trip to top-N nearest matching drivers; first accept wins (single-winner lock).

### 5.3 Bargain (bounded, pre-trip only)
Rider accepts, or counters inside band → driver accepts / counters / rejects. Max 3 rounds, 60 s window, no phone numbers exchanged. On timeout, booking falls to "accept last driver quote or re-search". **Acceptance (before start) locks both the driver and the fare.**

### 5.4 Trip & payment (price-locked)
Trip starts (OTP/PIN from rider app shown to driver), tracked live, ends at drop → rider pays **exactly the locked agreed fare**, regardless of traffic, waiting time, delays, or a longer route taken by the driver. The driver app has no fare-edit option after confirmation, and the payment screen shows the same fare agreed before start — so there is no end-of-trip price dispute. For cash, driver declares collection; for UPI, in-app collect. Commission deducted in ledger either way. Both rate each other.

**Only exception — rider changes destination mid-trip:** the driver stops/pauses, a *new* total fare is estimated and agreed by both **before** continuing (a fresh lock); if they cannot agree, the ride continues to the original destination (or a safe nearest stop) at the original locked fare.

### 5.5 Own route dataset — provider first, ours over time (shadow capture)
1. **Capture (from day 1, mandatory — cannot be retrofitted):** for every booking we store the provider's booked route snapshot (polyline, distance, duration, provider name), and — the real asset — the **driver's actual GPS trace during the trip** (pings every ~5 s), plus pickup/drop OD pairs.
2. **Learn:** Route Intelligence aggregates traces per OD pair (geohash buckets) into *canonical routes*: median distance/duration, typical polyline, sample count, updated nightly and near-real-time for busy corridors. Repeated trace segments also build a segment graph and reveal de-facto stands/POIs from pickup/drop/idle clusters.
3. **Serve ourselves:** when an OD pair has enough own samples (e.g. ≥20 trips, low distance variance, recent), Pricing uses **our median distance/duration** instead of calling the provider. Provider remains fallback for new/long-tail OD pairs, and we shadow-compare own vs provider estimates continuously.
4. **Graduate:** later, import OpenStreetMap road network for the city, map-match our traces onto it, and run self-hosted routing (e.g. OSRM/Valhalla) — provider cost then applies only to genuinely new areas. Metric: "% of estimates served from own data" trending to majority on repeat local corridors.

Data-quality/privacy guardrails: overly noisy traces (low GPS accuracy, teleporting points) are discarded; exact home locations are access-restricted and analytics uses truncated geohashes; retention partitioned by day. **Legal caveat:** each provider's terms restrict storing its returned routes (Google Maps Platform, for example, limits storage/caching of many API outputs) — verify before retaining provider polylines, and treat *driven GPS traces + OSM* as the ownable dataset.

## 6. Data Stores

| Store | Use | Why |
|---|---|---|
| PostgreSQL + PostGIS | Users, drivers, vehicles, rate cards, bookings, ledger, ratings | Relational integrity for money; PostGIS for radius queries |
| Redis (GEO sorted sets + TTL, pub/sub, locks, queues, **application cache**) | Live driver positions, availability, negotiation state, rate limits, idempotency, cached fare estimates/rate cards/own-route estimates | Sub-10 ms nearby lookups; cache-aside acceleration only — Postgres remains source of truth for trips/money (full design: STACK.md §6) |
| Kafka | Trip/payment/notification events, analytics, payout queue | Decouples billing/notification from trip path |
| Object storage | KYC/RC/license images | Cheap, serve via signed URLs |
| Maps provider API | Geocoding, route distance/ETA, rider map tiles (initially) | Do not build maps; cache aggressively, and progressively replace with own Route Intelligence + self-hosted OSM routing (§5.5) |
| PostGIS route tables (partitioned) | Booked-route snapshots, driven trip traces, canonical OD routes, segment graph, place clusters | The ownable data asset; built from captured traces so estimates keep working even if the provider is down or dropped |

## 7. Real-time Design

- Driver app sends location over REST/WebSocket every 5–10 s while ON-duty (adaptive: faster when on a trip).
- WebSocket gateway fans out positions to riders viewing that pickup area. Redis pub/sub bridges gateway nodes. Rider subscribes to a geohash cell — not the whole city — so fan-out stays small.
- Negotiation messages are persisted (Postgres) *and* pushed; if socket drops, rider/driver re-syncs by `negotiation_id` + last-seen version (sequence number per negotiation).

## 8. Scaling Path

1. **>=1 city:** modular monolith + managed Postgres/Redis. Partition tables by `city_id` from day 1.
2. **Hot city:** extract Geo and Negotiation (highest write/fan-out load) as services; Redis cluster sharded by geohash prefix.
3. **Multi-city:** shard Postgres by city (or logical partition + read replicas), Kafka topics keyed by `city_id`, pricing config per city. Stateless services behind a load balancer; WebSocket nodes scale horizontally via Redis pub/sub.
4. **Load shedding:** under spike, disable broadcast mode, widen driver-location interval, serve cached SFP, queue notifications.

Key rule: **city is the scaling unit.** One large city must never fall over because of another.

## 9. Security, Safety & Compliance

- OTP auth, JWT + refresh rotation, device binding for drivers, role-based admin access.
- Driver KYC verification (license, vehicle RC, permit where applicable), vehicle/driver activation only after approval.
- In-app communication only: chat + **masked/virtual-number phone calls** (call button dials via a telephony provider to the other party's real phone — numbers never exposed to either side); channels open at confirmation and close after trip + grace (LLD §7A); trip share link + SOS button; driver/rider identity shown with ratings.
- PII minimization: precise rider location shared only with the assigned driver, expired after trip.
- Payments via PCI-compliant gateway/UPI intent; **never store card data**. Double-entry ledger for money.

## 10. Failure Modes

| Failure | Behaviour |
|---|---|
| Maps/route API down | Use own Route Intelligence estimate if available for that OD pair; else straight-line distance × 1.3 circuity factor for the pre-trip estimate. Once agreed, that fare is still locked and does not change at trip end |
| Driver location stale (>30 s) | Mark driver unavailable on rider map |
| Negotiation timeout | Booking cannot hang; auto-expire with reason; rider re-offers in one tap |
| Payment gateway fails | Trip still completable in cash; settlement retried via outbox/Kafka |
| Redis loss | Rebuild presence within ~30 s from driver pings; Postgres remains source of truth for trips/money |

## 11. Observability

Per-city dashboards: online drivers, requests, offer→accept rate, avg bargain rounds/time-to-book, locked-fare vs settled-fare gap (must be zero), cancellation rate, commission/GMV, rating distribution, payment reconciliation breaks, and **own-data coverage**: % of distance/ETA estimates served from Route Intelligence vs provider, own-vs-provider distance error, provider API calls per 100 bookings (the cost-saving trend). Alert on: accept-rate drop, negotiation timeout spike, ledger imbalance (must be zero tolerance), and any attempt to settle a fare different from the locked fare.

---
Exports: detailed contracts, schemas and algorithms in [`LLD.md`](./LLD.md). Feature scope & feasibility in [`FEATURES_AND_FEASIBILITY.md`](./FEATURES_AND_FEASIBILITY.md).
