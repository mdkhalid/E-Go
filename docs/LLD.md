# E-Go — Low-Level Design (LLD)

Companion to [`HLD.md`](./HLD.md). Defines entities, APIs, state machines, pricing math, bargaining protocol and matching algorithm.

## 1. Domain Model

```mermaid
erDiagram
  USER ||--o{ RIDER_PROFILE : has
  DRIVER ||--o{ VEHICLE : owns
  DRIVER ||--o{ DRIVER_LOCATION_PING : emits
  CITY ||--o{ RATE_CARD : has
  RIDER_PROFILE ||--o{ BOOKING : makes
  DRIVER ||--o{ BOOKING : serves
  BOOKING ||--|| NEGOTIATION : negotiated_by
  NEGOTIATION ||--o{ NEGOTIATION_MESSAGE : has
  BOOKING ||--o{ TRIP_EVENT : records
  BOOKING ||--|| PAYMENT : settles_via
  DRIVER ||--o{ LEDGER_ENTRY : earns
  BOOKING ||--o{ RATING : rated_in
  RATE_CARD {
    uuid id
    uuid city_id
    enum vehicle_type
    int base_fare_paise
    int per_km_paise
    int min_fare_paise
    int version
  }
```

### Key tables (PostgreSQL; money in paise as `bigint`, never float)

| Table | Important columns |
|---|---|
| `users` | id, phone (unique), role, status, created_at |
| `rider_profiles` | user_id, name (nullable — onboarding must not require it), trust_score, trips_count, cancel_count |
| `rider_places` | id, rider_id, label (`HOME`/`WORK`/`STAND`/`CUSTOM`), lat, lng, address_label, is_default |
| `drivers` | user_id, city_id, vehicle_type, kyc_status, approval_status, is_online, rating_avg, trust_score, payout_account_ref |
| `vehicles` | driver_id, reg_no (unique), type (`E_RICKSHAW`/`AUTO`/`BIKE`), model, permit_no, is_active |
| `rate_cards` | city_id, vehicle_type, base/per-km/min-fare, band_low_pct, band_high_pct, effective_from, version |
| `bookings` | id, rider_id, driver_id (nullable until assigned), vehicle_type requested, `pickup_lat/lng`, `pickup_label`, `pickup_landmark`, `pickup_note`, `dropoff_lat/lng`, `dropoff_label`, `dropoff_landmark`, `dropoff_note` (display snapshots both parties see identically), booked_distance_m, status, agreed_fare_paise (immutable once locked), fare_locked_at, rate_card_version, payment_config_version (pinned at creation), sfp_paise, source (`DIRECT`/`BROADCAST`), idempotency_key (unique) |
| `negotiations` | id, booking_id, status, round_no, expires_at, current_offer_paise, offered_by |
| `negotiation_messages` | negotiation_id, seq, actor, kind (`QUOTE`/`COUNTER`/`ACCEPT`/`REJECT`/`EXPIRE`), amount_paise, created_at |
| `chat_messages` | id, booking_id, sender_id, kind (`TEXT`/`PRESET`/`SYSTEM`), body, seq, client_msg_id (unique per booking — idempotent send), created_at |
| `call_sessions` | id, booking_id, caller_id, masked_number (leased from pool), provider_call_ref, status, started_at, ended_at — metadata only, **never stores either party's real number** |
| `driver_pings` | driver_id, lat, lng, heading, speed, recorded_at (TTL-partitioned; hot copy in Redis) |
| `payments` | booking_id, method (`UPI`/`CASH`/`WALLET`), gross_paise (= locked total), fare_component_paise, rider_fee_paise, commission_paise, driver_net_paise, payment_config_version (snapshot), status, gateway_ref |
| `ledger_entries` | account (`DRIVER:<id>`/`PLATFORM`/`RIDER:<id>`), booking_id, debit/credit paise, balance_after, type |
| `ratings` | booking_id, rater_id, ratee_id, role, stars (1–5), tags[], comment |
| `finance_assumptions` | city_id (unique), simulator inputs: avg_fare_paise, rider_fee_paise, commission_pct, routing/call/payment/infra per-trip paise, `fixed_costs` jsonb {team, infra, tools, office_travel, legal, telecom, insurance, growth, contingency_pct}, target_profit_paise, updated_by, updated_at (admin-only, audit-logged; values live in DB, never in code/repo). Simulator only — never the charging source |
| `city_payment_configs` | id, city_id, version, `rider_fee_slabs` jsonb [{up_to_paise, fee_paise}… ascending, last `up_to_paise=null`], `commission_pct` numeric, `loyalty_tiers` jsonb [{min_trips_per_month, commission_pct}], effective_from, effective_to, updated_by/at — **the only source for fees/commission; no rate constants in code** (validation bounds only: pct 0–30, fees ≥0, slabs ascending) |
| `route_snapshots` | booking_id, provider, booked_polyline, booked_distance_m, booked_duration_s, captured_at (retention per provider terms — see §10) |
| `trip_trace_points` | booking_id, driver_id, seq, lat, lng, recorded_at, speed_mps, accuracy_m, heading — partitioned by day (our own driven-route asset) |
| `canonical_routes` | origin_geohash6, dest_geohash6, vehicle_type, sample_count, median_distance_m, median_duration_s, distance_stddev_pct, canonical_polyline, confidence, first_seen_at, last_seen_at |
| `route_edges` | from_cell, to_cell (small geo-cells), traversal_count, median_travel_s, median_speed_mps, last_seen_at |
| `place_clusters` | center point, radius_m, kind (`STAND`/`POI`), pickup_count, drop_count, idle_driver_count, label (auto-detected stands/POIs) |

Indexes: `bookings(rider_id, created_at DESC)` and `bookings(driver_id, created_at DESC)` (both history lists), `payments(booking_id)`, GIST on pickup point for archived-trip analytics; hot geo entirely in Redis. Partition `driver_pings`/`trip_events` by day, drop after 90 days. Booking history itself is retained for the account's lifetime (receipts, earnings statements); trace raw points expire per §10 while booking/OD records remain.

## 2. API Contracts (REST + WebSocket)

Base: `/api/v1`, auth: `Authorization: Bearer <jwt>` (driver/rider role claim). All creates accept `Idempotency-Key`.

| Method & path | Purpose |
|---|---|
| `POST /auth/otp/request`, `POST /auth/otp/verify` | Phone login |
| `POST /drivers/kyc`, `POST /drivers/vehicles` | Submit docs/vehicle (→ `PENDING` until admin approves) |
| `GET /drivers/me/onboarding` | Driver onboarding checklist: per-step status, missing/rejected docs with reason — resumable draft state for the guided flow |
| `PATCH /riders/me` `{name?, language?}` | Optional rider profile completion (onboarding never blocks on name) |
| `GET /riders/me/places`, `POST /riders/me/places` | Saved places for one-tap pickup/drop |
| `GET /bookings/history?cursor=&from=&to=` | Own trip history (rider: trips taken; driver: trips served + per-trip gross/commission/net) — cursor-paginated, newest first |
| `GET /bookings/{id}` | Single-trip detail/receipt: route, booked & actual distance/duration, locked fare, payment, both ratings (parties to the booking only) |
| `POST /bookings/{id}/rebook` | "Book again": creates a *new* booking prefilled with this trip's pickup/drop (fresh estimate + fresh negotiation/lock — the old locked fare is never reused) |
| `POST /drivers/presence` `{lat,lng,status}` | Go on/off duty + location ping (also WS `location`) |
| `GET /geo/nearby?lat=&lng=&vehicle_type=` | Available drivers: id, vehicle, rating, distance_m, eta_s, as_of |
| `POST /pricing/estimate` `{pickup, dropoff, vehicle_type}` | Route distance, SFP, band `[low, high]`, min fare, breakdown. Distance/duration source: own Route Intelligence if confident, else geo provider (§10) |
| `GET /internal/route-intelligence/estimate?from=&to=&vehicle_type=` | Own-dataset estimate: distance_m, duration_s, confidence, sample_count, source=`OWN`/`NONE` |
| `POST /bookings` | Create booking + open negotiation (direct: `driver_id`; broadcast: null) |
| `POST /negotiations/{id}/offer` `{amount_paise}` | Quote/counter (validated against band) |
| `POST /negotiations/{id}/accept` \| `/reject` | Accept current offer / reject & close round |
| `GET /negotiations/{id}` | Re-sync state (seq-based) |
| `POST /bookings/{id}/start` `{pin}` / `/complete` / `/cancel` | Trip lifecycle |
| `POST /bookings/{id}/change-destination` `{dropoff}` | Mid-trip destination change: returns new estimate; trip continues only after both sides accept the new locked total (else original destination & fare stand) |
| `POST /bookings/{id}/update-pickup` `{pickup}` | Rider re-pins pickup before driver arrival: returns `fare_action` `UNCHANGED` (≤tolerance, driver re-routed) or `RELOCK_REQUIRED` (new band for both to accept) — §3 Start/End rule 4 |
| `POST /bookings/{id}/pay` `{method}` | Settle (UPI intent or declare cash) |
| `POST /bookings/{id}/ratings` | Rate counterpart (rider↔driver), tags |
| `GET /bookings/{id}/messages`, `POST /bookings/{id}/messages` | In-app chat for the booking's two parties (REST for sync/history, WS `chat:message` for live delivery) |
| `POST /bookings/{id}/call` | Start a masked-number phone call via the app: returns the leased masked number to dial (real numbers never exposed) |
| `POST /bookings/{id}/report` `{target_id, reason}` | Report counterpart behaviour/abuse (chat, call, trip) → admin dispute queue |
| `GET /admin/finance/dashboard?city_id=&month=` | Finance Tracker: actuals aggregated from `payments`/ledger (rides, GMV, fees+commission revenue) + stored assumptions → monthly cost split, contribution/trip, net profit, break-even rides/day, rides-needed-for-target, §4A gate status (admin only) |
| `PUT /admin/finance/assumptions` | Update tracker assumptions for a city (admin only, audit-logged) |
| `GET`/`PUT /admin/config/cities/{city_id}/payments` | Read / publish a new `city_payment_configs` version (fee slabs, commission %, loyalty tiers; effective-dated, audit-logged, cache-busting). This is the sole control point for charging rates |
| `POST /admin/finance/simulate` | Stateless what-if: overrides (rides/day, avg fare, fee, commission, costs) → projected P&L; nothing persisted unless separately saved via assumptions |
| WS `booking:{id}`, WS `geo:{geohash5}` | Negotiation events; nearby driver positions |

Errors: `{code, message, retryable}` — e.g. `QUOTE_ABOVE_CAP`, `NEGOTIATION_EXPIRED`, `DRIVER_TAKEN`, `FARE_LOCKED`, `RATE_LIMITED`.

## 3. Pricing Engine

Configuration lives in `rate_cards` per city × vehicle type, seeded from prevailing local meter/stand rates and reviewed with drivers/unions. **Illustrative starting points (₹, must be localized):**

| Vehicle | Base | Per km | Min fare |
|---|---|---|---|
| E-rickshaw | 15 | 8 | 30 |
| Bike | 15 | 9 | 35 |
| Small auto | 25 | 13 | 40 |

**Distance-only pricing — no per-minute, waiting, traffic, or surge component.** This is deliberate: the fare depends only on the booked pickup→drop distance, so it can be honestly fixed before the trip starts.

```
distance_km = own Route Intelligence median if confidence ≥ threshold (§10),
              else geo-provider route distance,
              else great-circle × 1.3
SFP         = max(min_fare, round(base + per_km × distance_km))   # shown to both sides
band        = [round(SFP × band_low_pct), round(SFP × band_high_pct)]   # default 0.85 – 1.20
```

Rules:

- Driver initial quote must be inside `band` (v1). Above-cap quotes are rejected with `QUOTE_ABOVE_CAP` and the driver sees the cap — this is the "don't charge higher" suggestion, enforced.
- Rider counter-offers below `band.low` are rejected (protects driver dignity/income).
- Every estimate returns a **breakdown** ("₹15 base + ₹8 × 3 km = ₹39") so both sides see *why*.
- Rate-card changes are versioned and effective-dated; a booking pins the version used.

### Start/End Point Clarity (booking rule)

1. A booking can only be created (and an offer accepted) when **both** points are fully resolved: `lat/lng` + human-readable `label` + `landmark` (nearest stand/POI/street from reverse geocode, rider-editable) + optional `note` (meeting instructions). The server stores these display snapshots on the booking — both phones render the identical summary from them, unaffected by later geocoder/provider changes.
2. Before confirmation the rider may move either pin freely; each move re-runs the estimate (new distance/SFP/band). At `CONFIRMED`, drop becomes immutable together with the fare, and pickup freezes as the meeting point — subject only to the governed UpdatePickup flow (rule 4) and the destination-change re-lock (Price-Lock rule 4).
3. Drivers receive pickup label/landmark/note on the offer card *before* accepting, and navigate to the exact pickup pin; `DRIVER_ARRIVED` is only offered when the driver's live ping is within ~100 m of the pickup point (advisory check, overridable with rider PIN start).
4. **Pickup follows the rider (`POST /bookings/{id}/update-pickup`):** pickup defaults to the rider's current location at booking time (a snapshot — it never silently tracks the rider thereafter). Before `DRIVER_ARRIVED` the rider may re-pin pickup (e.g. stepped out to the main road): the server computes the new pickup→drop distance and returns `fare_action`:
   - `UNCHANGED` — move ≤ city tolerance (default 300 m, `config:city`): driver is pushed the new pin/navigation target; locked fare stands (rider moving closer never reduces it either — agreed is agreed).
   - `RELOCK_REQUIRED` — move beyond tolerance: new SFP/band is shown to **both**; driver must accept the new total before proceeding to the new point. If the driver declines, the original pickup (and fare) stand, or either side may cancel free (driver has not arrived yet; no strike either way).
   After `DRIVER_ARRIVED` pickup is fully locked — the rider goes to the pin (app shows walking guidance + distance-to-pickup), assisted by preset status chips ("Inside — coming out", "At the gate") pushed to the driver. Weak-GPS pickups (accuracy > 65 m) must be confirmed on the snapped road/meeting point with landmark, never stored raw-indoor.
5. **Rider location sharing is scoped:** after `CONFIRMED` and until trip start, the rider app may stream its position to the *assigned driver only* (to ease the meet-up); sharing stops at `IN_PROGRESS`, and no rider trace is persisted into route data (§10 traces are driver-side).

### Price-Lock Guarantee (core product rule)

1. Bargaining happens **only before the trip starts**. The moment an offer is accepted, the server writes `agreed_fare_paise`, `fare_locked_at`, the booked distance and the rate-card version onto the booking — and that fare becomes **immutable**.
2. The payable fare = locked fare, always. Traffic delays, waiting, slower-than-expected travel, or the driver taking a longer route **never** change it. There are no end-of-trip "extra charges" — if a toll/parking is genuinely unavoidable it must be disclosed and included in the total *before* start, or the platform/driver absorbs it.
3. Enforcement is in the server, not by goodwill: (a) no API accepts a fare edit once status ≥ `CONFIRMED` (`FARE_LOCKED` error); (b) payment creation rejects any amount ≠ `agreed_fare_paise`; (c) driver app simply has no fare field after confirmation — it shows the locked fare read-only.
4. **Exceptions (both pre-agreed by both sides, recorded as fare-change events):** (a) *mid-trip destination change* — trip pauses, new estimate issued, ride continues only if both accept the new total; if either declines, original destination/fare stand. (b) *pre-arrival pickup move beyond tolerance* — Start/End rule 4 (`RELOCK_REQUIRED`); within tolerance the fare is untouched. No other path can alter a locked fare, and **once `IN_PROGRESS` begins the fare never changes except via (a)**.
5. Consumer-facing promise on both apps pre-booking: *"Fixed fare ₹X — same at drop, whatever the traffic."*

**Worked example:** 3 km e-rickshaw → SFP = 15 + 8×3 = **₹39** → band **₹33–₹47**. Driver quotes ₹47, rider counters ₹42, driver accepts → **₹42 locked before start**. The trip hits traffic, takes 25 minutes and 3.6 km instead — rider still pays ₹42 at drop. No argument, no increase.

## 4. Negotiation Protocol (Bargaining)

State machine: `OPEN → (QUOTE|COUNTER)* → ACCEPTED | REJECTED | EXPIRED`

Rules:

1. Max **3 offer rounds** total, **60 s** wall-clock (configurable per city), each offer valid for **20 s** rolling. Negotiation exists only in `REQUESTED`/`NEGOTIATING` — once the trip starts, no offers are possible.
2. Amounts must be inside the band and monotonic (counter must move toward the other side).
3. First `ACCEPT` locks **both driver and fare**: `booking.driver_id` set under a conditional update (`WHERE driver_id IS NULL`) — loser drivers get `DRIVER_TAKEN` — and `agreed_fare_paise` + `fare_locked_at` are written in the same transaction (see Price-Lock Guarantee above).
4. Phoenix rule: on expiry either side may reopen **once** at the SFP (one-tap "book at ₹39").
5. No contact details in free text during negotiation (offers + preset reasons only: "Too far", "Fixed rate please") — this kills abuse and keeps bargaining fast. Free-text chat and calls unlock after confirmation (§7A).
6. Anti-spam: rider ≤ 5 open negotiations, driver ≤ 1 active negotiation per trip window; counters rate-limited (1 per 3 s).

## 5. Geo & Matching

- Driver ON-duty ping → Redis `GEOADD drivers:{city}:{vehicle_type}` + TTL key (30 s refresh). Rider query = `GEOSEARCH` radius 1 km, expand to 2 km, then 3 km if empty.
- **Trace capture:** pings sent while a booking is `IN_PROGRESS` carry `booking_id` and are dual-written: to Redis for live tracking *and* (via Kafka `trip.trace` events) to `trip_trace_points` as the permanent driven-route record. Pings outside trips only update presence (kept in Redis, not persisted point-by-point) — except aggregated idle-time used for stand detection in §10.
- Ranking score (direct-broadcast and map order):

```
score = 0.5 × eta_minutes_norm + 0.3 × (1 − driver_rating/5) + 0.2 × recent_cancel_rate
```

(lower is better; distance dominates so the closest sensible driver wins).
- Map shows drivers with `as_of` timestamps; pings older than 30 s are dropped from results.

## 6. Booking / Trip State Machine

`REQUESTED → NEGOTIATING → CONFIRMED (fare locked here) → DRIVER_ARRIVED → IN_PROGRESS → COMPLETED → PAID → RATED`
Side exits: `CANCELLED_BY_RIDER`, `CANCELLED_BY_DRIVER`, `EXPIRED`. Cancellation fee applies only after driver arrives (free before acceptance). Auto-cancel: driver no-show after 5 min at pickup → rider can cancel free + driver strike.

**Fare immutability:** `agreed_fare_paise` can be set exactly once, at the `NEGOTIATING → CONFIRMED` transition (plus the destination-change re-lock in §3). Enforced by an application guard on every booking update and a DB check constraint; any later write attempt fails with `FARE_LOCKED` and is audit-logged.

## 7. Payments & Ledger

- Gross = **locked agreed total, exactly** — payment creation validates `amount == agreed_fare_paise` server-side; there is no tip/extra-charge field in v1, so the amount paid at drop can never exceed the amount agreed before start. Decomposition is computed **only from the booking's pinned `city_payment_configs` version** (no fee/commission constants anywhere in code — if no active config exists, booking creation fails with `CONFIG_MISSING`, it never falls back to a hardcoded rate): `rider_fee_paise` = fee slab for the fare component from `rider_fee_slabs`, `agreed_fare_paise = fare_component + rider_fee`, `commission_paise = round(commission_pct × fare_component)` (loyalty tier rate applies when the driver's monthly trips qualify under the pinned config), `driver_net = fare_component − commission`. The values used are snapshotted onto the payment (`rider_fee_paise`, `commission_paise`, `payment_config_version`) so later config changes never rewrite history. The driver offer card shows net ("You earn ₹X") *before* acceptance using the same pinned decomposition. Config changes are admin-published new versions effective for future bookings only — never mid-trip (profitability model: FEATURES §4A). Driver net credited to ledger immediately, payout batched daily to bank/UPI.
- Cash trips: driver taps "cash collected`; platform still accrues commission debt settled against next UPI earnings / weekly payout deduction. This is the standard India-operator pattern and must be in the ledger from day 1.
- **Double-entry invariant:** Σ debits = Σ credits per booking; nightly reconciliation job alerts on any imbalance.

## 7A. In-App Communication (Chat + Masked Phone Calls)

Both parties can talk **inside the app only**, over two channels:

1. **Chat (`chat_messages`):** preset quick messages (one tap — "Reached pickup", "2 min away", "At the gate 🙋" equivalents in local language) plus free text. Sent live over Socket.IO room `booking:{id}` (`chat:message`, per-booking `seq`); persisted first, pushed second; reconnect re-syncs by `seq`. No attachments in v1.
2. **Voice call via masked number (`call_sessions`):** tapping **Call** in either app dials a short-lived **virtual/masked number leased from a telephony provider pool** (e.g. Exotel/Twilio-class, India virtual numbers); the provider bridges the call to the other party's real phone. The call therefore rings both users' actual phones on the cellular network — no VoIP app, no mobile-data needed for the call leg — while **neither side ever sees the other's personal number**, and the API never returns real numbers. One masked number is leased per booking at `CONFIRMED` (cached in both apps, so the button still works if data drops mid-wait) and released at trip end + grace.

**Access window (both channels):** opens at `CONFIRMED`, active through `IN_PROGRESS`, plus a 15-minute grace after `COMPLETED` (lost items, receipt questions), then closes — chat becomes read-only history for the two parties, masked number is recycled. During `NEGOTIATING` only the §4 preset offers exist (no free chat, no calls) to prevent number-sharing/spam before a trip is real.

**Safety & abuse:** report/block from any chat or trip screen → admin dispute queue with the booking's message/call metadata attached (call *metadata* only — calls are not recorded by default); server-side rate limits on messages/calls per booking; suspected personal-number sharing in chat text is flagged for moderation. Provider cost is platform-borne in v1 (safety feature, like OTP), monitored per booking in the HLD §11 dashboards.

## 8. Rating & Trust

- Post-trip only, both directions, 1–5 stars + tags: rider tags → `late_pickup_report`, `polite`; driver tags (when driver rates rider) → `abused`, `no_show_risk`. Free text optional, moderated.
- Trust score = weighted blend of rating avg, completed trips, cancellation/no-show rate. Low-trust drivers surface lower in ranking and may get quote-cap tightened; repeat abuse → suspension workflow for admin.

## 9. Module Layout (MVP → Scale-out)

```
server/
  modules/ identity/ geo/ pricing/ negotiation/ trip/ payment/ rating/ notify/ admin/ route-intelligence/
  shared/  auth, errors, idempotency, outbox, audit_log, cache (STACK.md §6)
apps/ rider-app/ driver-app/ admin-web/
```

Event outbox pattern: every state change writes an outbox row in the same TX; a relay publishes to Kafka → notifications, analytics, payout queue. Idempotency keys on booking/payment creation make retries safe on flaky networks.

**Deliberately not in v1:** pathfinding beyond maps API, surge/demand/time-based pricing of any kind (fare is distance-only and locked pre-trip), mid-trip fare negotiation (destination change is the only re-lock path), multi-stop trips.

## 10. Route Capture & Own Route Intelligence

Goal: start on a paid geo provider, end up owning the route knowledge for our operating localities — cutting per-request API cost and removing lock-in. Three phases; **Phase A capture is mandatory in MVP**, because traces cannot be reconstructed later.

### Phase A — Shadow capture (MVP, day 1)

For every booking, persist:

1. `route_snapshots`: provider name, booked polyline, distance, duration — the basis of the locked fare (retention bounded by that provider's terms, see *Compliance* below).
2. `trip_trace_points`: the driver's actual driven GPS trace during `IN_PROGRESS` (from §5 dual-write). **This is the primary own-data asset** — it is ours regardless of provider terms. Also persist actual driven distance (sum of haversine segments, noise-filtered) and actual duration on the completed booking for estimator training/validation.
3. OD pair geohashes (origin6 × dest6; geohash-6 ≈ 1.2 km × 0.6 km cells — the right grain for locality trips) and pickup/drop points for place-cluster detection.

Volume check: 10-minute trip × ping/5 s ≈ 120 points; 1,000 trips/day ≈ 120 k points/day — trivial for day-partitioned Postgres; drop raw points older than ~1 year, keep aggregates indefinitely in `canonical_routes`/`route_edges`.

### Phase B — Own OD estimator (post-pilot)

Aggregation job (nightly + hourly for busy corridors) per `(origin6, dest6, vehicle_type)`:

```
clean trace: drop points with accuracy_m > 65, drop teleports (implied speed > 25 m/s),
             drop stationary heads/tails at pickup/drop
actual_distance = Σ haversine(consecutive kept points)   (smoothed)
duration        = last − first kept point timestamp
canonical route = median distance/duration over samples; typical polyline =
                  the medoid trace (sample closest to median distance), direction-aware
confidence      = HIGH if sample_count ≥ 20 AND distance_stddev_pct < 15 AND last_seen < 90d
                  MEDIUM if sample_count ≥ 8 AND stddev < 25%   (shadow-only)
```

Serving rule (used by Pricing §3): `HIGH` confidence → use own median distance/duration, **no provider call**; otherwise call provider, store snapshot, and keep learning. Every estimate logs `(source, own_distance, provider_distance)` whenever both exist, to measure own-vs-provider error; an OD pair is promoted/demoted by that error, not by sample count alone.

### Phase C — Own routing (scale phase)

1. Import OpenStreetMap extracts for each operating city → build a routable road graph; self-host an engine (OSRM or Valhalla).
2. **Map-match** our captured traces onto OSM edges (snap each trace to the nearest plausible edge sequence; unmatched segments vote for new/updated edges). Traversal counts + median speeds per edge give us measured travel times per time-of-day bucket.
3. Routing requests first hit our engine; provider is fallback only outside OSM coverage/our operating areas. ETA then comes from *our measured edge speeds*, not provider traffic.

Exports beyond pricing: driver ETAs, "busy corridor" heatmaps, stand detection (`place_clusters` from pickup/drop/idle clustering — DBSCAN-style, min samples per cluster), new-locality selection (densest OD demand with no supply), and offline-capable cached routes for repeat corridors.

### Compliance & privacy

- **Provider terms first:** some providers (notably Google Maps Platform) restrict storing/caching returned geometry beyond short windows and limit use in derived datasets. Before retaining `booked_polyline` long-term, choose a provider whose terms permit our use or keep only the distance/duration facts the terms allow — the driven traces are unaffected. Legal check is a launch gate.
- Rider home/work points are sensitive: exact coordinates stay in the booking record behind role-based access; analytics/aggregation uses truncated geohashes only; traces are linked to *bookings/drivers* (consented operational data), never sold or shared raw.
- **Success metric:** own-estimate coverage (% of bookings priced without a provider routing call) per city, target >50% on repeat corridors within the pilot quarter, with own-vs-actual distance error < provider-vs-actual error before widening promotion thresholds.
