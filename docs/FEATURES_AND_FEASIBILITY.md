# E-Go — Features & Feasibility

## 1. Feature Scope

### P0 — MVP (launch in ONE locality/city)

**Easy onboarding (both sides — P0 design requirement)**
- Language selection on first launch (local language first); big tap targets, minimal typing, voice-friendly.
- **Rider:** phone OTP only to start — name/profile optional and skippable, location permission asked just-in-time (when pinning pickup, with a plain-language reason), saved places (Home/Stand/Market/Station) added in one tap *after* first booking. Goal: first fare estimate within a minute of opening the app.
- **Driver:** a single guided checklist, completable in one sitting (target <15 min): OTP → name + vehicle number/type → photo upload of license/RC/permit (with on-screen framing/lighting guidance, draft auto-saved so an interrupted signup resumes exactly where it stopped) → payout UPI/bank → short 3-screen "how pricing & bargaining works" primer. Live status shown in-app (Documents pending → Under review → Approved/Rejected-with-reason + what's missing), push/SMS on every change; assisted completion at stand camps for drivers who need help. No passenger trips until approved, but the driver can explore training/earnings screens meanwhile.

**Rider app**
- OTP login; pickup/drop pins with saved places (Home, Stand, Market, Station)
- **Clear start & end points (easy for both):** set pickup and drop by search, saved/recent place, or map pin (drag to adjust); the app auto-fills a readable address + nearest landmark/stand name from the pin and lets the rider confirm/edit the label (e.g. "Main gate, fruit-stall corner") plus an optional one-line meeting note (preset chips + free text). A confirm screen shows both pins on the map with the route line so mistakes are obvious *before* booking — changing either pin simply re-estimates.
- **Pickup follows where the rider sits now:** pickup defaults to the rider's *current* GPS location at the moment of booking (one-tap "I'm here"), not a saved Home address — booking from office/market/a friend's place just works. Weak indoor GPS is flagged and snapped to the nearest road/meeting point for confirmation. Once confirmed, that pickup is the fixed meeting point and the app guides the rider to it; if the rider moves before pickup (e.g. comes out to the main road), one-tap **Update pickup** re-pins it — small moves keep the locked fare, bigger moves re-quote with driver acceptance before the driver proceeds (LLD §3). Preset status chips ("Inside — coming out", "At the gate") keep the driver informed without typing. Drop is equally flexible before start: saved places for usual destinations, custom pin anytime (re-estimates), governed change only after start.
- Map of nearby available drivers (vehicle type, rating, ETA, "updated Xs ago")
- Fare card before booking: SFP, band, full breakdown per vehicle type, with the promise **"Fixed fare ₹X — same at drop, whatever the traffic"**
- Direct-book a visible driver or broadcast request
- Bargain (pre-trip only): accept / counter / reject with presets, timer, round indicator. On accept, the fare shown becomes the locked fare. **Both phones show the identical booking summary before acceptance — pickup label + landmark + note → drop label + landmark, distance, and fare — so there is no "I thought pickup was the other corner" confusion.**
- **Easy live tracking of the commute:** one plain-language status line always visible — *Finding driver → Driver arriving (ETA x min) → On trip → Reached* — with driver/vehicle/photo, live map movement, locked fare, one-tap share-trip and SOS. No menus to hunt through mid-trip. Pickup point freezes at confirmation as the meeting point (movable only via UpdatePickup before driver arrival, LLD §3; only the governed destination-change flow can alter the drop end).
- **Talk to the driver inside the app:** in-app chat (preset quick messages + free text) and a **Call button that places a normal phone call through the app using masked/virtual numbers** — both phones ring on the cellular network (works even with weak data), but neither side ever sees the other's personal number. Communication opens once a booking is confirmed, stays through the trip (+ short grace for lost items), then closes; report/block available throughout.
- Pay exactly the locked fare by UPI or cash — no increase at trip end for traffic, waiting, delay or route taken; receipt; rate driver
- **Trip history:** "My trips" list (date, route, vehicle, fare paid, payment method, driver rating) with month filter/search; tap any trip for its route map, receipt (share/download), and **"book again"** (same pickup→drop prefilled, fresh fare estimate); frequent routes surface as one-tap suggestions on the home screen.

**Driver app**
- KYC + vehicle onboarding (admin-approved, per the easy-onboarding flow above), go ON/OFF duty
- One-tap quote inside the allowed band (slider clamped to band, cap explained)
- Accept/counter/reject offers; incoming-request sound + vibration (hands-free safe). The offer card shows clear pickup (label + landmark + rider's meeting note) and drop points *before* the driver accepts — no surprises after arrival.
- Trip flow with start PIN, one-tap navigation straight to the pickup pin (arrival detected within ~100 m), end trip at the drop pin. Locked fare shown read-only — no fare editing after confirmation, and no extra charges can be added at drop
- **Easy commute tracking while driving:** incoming offer is a full-screen card (pickup, drop, locked-band fare, big Accept/Reject); during the trip the same plain status flow (To pickup → Rider boarded → On trip → Reached) with one-tap navigation — no texting or menu-diving while moving.
- **Talk to the rider inside the app:** same chat + masked-number **Call button** as the rider side (call rings the rider's phone; personal numbers never shown to either side). Preset replies ("Reached pickup", "2 min away", "Please come to the gate") are one tap while moving; free text/voice calls only when safely stopped.
- Earnings screen: today/week, cash commission due, payout status; rate rider
- **Trip & earnings history:** chronological trip list (date, route, gross fare, commission, net earned, payment mode) with day/week/month filter and totals; tap a trip for route, rider rating received, and payout status; weekly summary (trips, hours online, net earned); export/share statement for records or loans.

**Route data (build from day 1)**
- Capture every booked provider route *and* the driver's actual driven GPS trace into our own PostGIS store (`route_snapshots`, `trip_trace_points`) — this dataset cannot be backfilled later, so it is P0 even though we initially price/reroute via the provider
- Auto-detect stands/POIs from pickup/drop/idle clusters

**Platform/admin**
- City rate-card & commission editor (versioned), driver approval queue
- Live ops map, dispute tool (view negotiation transcript + trip track), suspend driver
- Basic analytics: requests, acceptance, bargain rounds, GMV, commission, cancellations
- **Finance Tracker (admin-only, P0):** a dashboard inside the app so owners always *see* the numbers instead of recalculating — live actuals from payments/ledger (rides, GMV, rider fees + commissions collected, net profit) next to editable cost assumptions (team salaries by role, infra tier, office/legal/telecom/insurance, growth spend, contingency %, per-trip variable costs) computing monthly all-in cost, contribution/trip, break-even rides/day, and rides needed for a target profit. Includes a what-if simulator (rides/day, avg fare, fee/commission sliders — never saved unless applied), per-city P&L vs the §4A hiring gates (fixed ≤70% trailing contribution; hire only at ≥1.3× coverage), and CSV export. **All figures are entered/stored in the app's database — no financial numbers are hardcoded in code or committed to the repo.**

### P1 — After first-city stability
Favourite drivers/stands, recurring trips (school/office), scheduled pickup, multi-language UI, in-app preset chat, driver wallet + instant payout, referral credits, demand heatmap for drivers, stand-mode (queue position at a stand).
**Route intelligence:** own OD estimator goes live for high-confidence corridors (median own distance/duration replaces provider routing calls there — the SFP fare basis), provider-cost dashboard (API calls/100 bookings, own-vs-provider error), busy-corridor heatmaps.

### P2 — Scale features
Auto-rickshaw meter-mode comparison ("app ₹X vs meter ₹Y"), carpool/shared e-rickshaw seats, fleet/stand B2B panel, zone demand heatmaps (driver guidance only — **never** used to raise a locked fare), insurance add-on, inter-city disabled until ops mature.
**Own routing:** self-hosted routing on OpenStreetMap + our map-matched traces (OSRM/Valhalla class engine); provider retained only as fallback for uncovered areas — by this phase repeat local corridors should price and route almost entirely from our own data.

## 2. The Hybrid Pricing Idea — Why It Works

Pure fixed price (Uber-style) feels rigid for local short trips where street prices vary by stand and time. Pure haggling (street) is slow and unfair. E-Go sits between — and crucially, **all price discussion finishes before the trip starts**:

- **SFP + band = transparent fairness anchor.** Both sides see the same math; the driver *cannot* silently overcharge, the rider *cannot* force a below-cost fare.
- **Bargaining is bounded, fast, and pre-trip only.** 3 rounds / 60 s, preset moves, no phone calls, ends at one-tap SFP. It preserves the local "ask the rate" habit riders already have, without the street chaos.
- **Price lock = no end-of-trip problem.** The accepted fare is frozen before start and is exactly what is paid at drop — distance-only pricing (no per-minute/waiting/surge), so traffic jams, delays, or a longer route taken can never inflate it. The #1 local-trip dispute ("bhaiya, rate pehle kuch aur tha") is designed out. The single exception is the *rider* changing destination mid-trip, which requires a fresh fare agreed by both before continuing.
- **Visible drivers change the power balance.** Seeing 6 drivers near the station makes counters credible for riders; seeing rider ratings does the same for drivers.

## 2A. Owning Route Data — Why It's Feasible (and Worth It)

- **Local trips repeat.** A pilot locality's demand concentrates on a few hundred OD pairs (stand↔market, colony↔station, school runs). A few hundred completed trips already teach us the core corridors — own medians beat provider estimates there precisely because they reflect *the routes our drivers actually take*.
- **Cost:** geo/routing APIs are priced per successful request; at pilot scale (thousands of estimates/day) this is manageable, but it grows linearly forever and is pure pass-through cost. Every corridor graduated to our estimator removes that cost permanently and creates a data moat a copycat can't shortcut.
- **Resilience:** own estimates keep pricing working if the provider has an outage or price hike; provider remains fallback for cold-start OD pairs.
- **Honest limits:** long-tail/one-off OD pairs will always need the provider (that's fine — they're rare); low-end GPS is noisy (mitigated by accuracy filtering and medians, LLD §10); and **provider terms may restrict storing returned routes** — the driven traces are ours, the provider polyline retention must be checked with the chosen provider before relying on it.

## 3. Feasibility — Customer

| Factor | Assessment |
|---|---|
| Value | Fare certainty + no haggling at 2 a.m./in rain; **the price agreed before starting is the price paid at drop — no surprise increase for traffic or delay**; choice of vehicle (bike fastest, e-rickshaw cheapest); safety (registered driver, trip share, ratings) |
| Willingness to pay | For 1–6 km trips, even ₹5–10 over street rate is acceptable if booking takes < 1 min. Bargaining must never exceed ~60 s or riders revert to street/UI abandonment |
| Friction risks | Map pin accuracy in dense bazaars, low-end Android, data cost. Mitigate: saved places, stand presets, lite mode, SMS/USSD fallback later |
| Trust | Two-way ratings + platform dispute resolution beat anonymous street hires, *if* ops actually respond fast in v1 |

**Verdict: feasible** if time-to-book stays under ~45 s median. Bargaining is a feature riders will use to *feel* control, not necessarily to save ₹5 — so default the UI to "Book at ₹X" with bargaining one tap away.

## 4. Feasibility — Driver-Partner

Illustrative day (Tier-2/3 city, e-rickshaw, assumptions to validate locally):

```
25 short trips × fare component      = gross (rider total = fare component + configured rider fee)
minus driver commission at the city's configured rate (LLD §7, city_payment_configs)
minus battery/charging + maintenance/day
= net to driver, with zero stand-waiting dead time
```
(Worked amounts live in the local cost model, not in code/repo.)

| Factor | Assessment |
|---|---|
| Value | Less idle time at stands, trips near home, no dependence on aah/dispatcher, transparent dues, better customers via ratings |
| Income risk | Band low-end (0.85×SFP) could squeeze margin, and a locked distance-only fare means heavy-traffic trips earn the same slower — the driver absorbs delay risk. Mitigation: band floor pegged to realistic local rates, driver can always reject a counter, min. fare protects 1 km trips, per-km rate calibrated with a congestion buffer, and ETA/distance shown before the driver accepts so slow trips can be declined |
| Commission sensitivity | Drivers churn at high commission levels on low fares. The configured rate (city_payment_configs, LLD §7) is set well below large-platform norms and offset by utilisation (no stand-idle time); loyalty rebates are funded later from proven profits (§4A), never by below-cost launch pricing. Cash-commission collection is the operational pain point — ledger + payout deduction (LLD §7) |
| Tech gap | Many e-rickshaw drivers: basic smartphone, battery anxiety. Mitigate: driver app < 30 MB, big buttons, voice prompts in local language, power-bank/stand-hub partnerships |
| Regulation | E-rickshaw/auto permits and stand rules are city/state-specific in India. **Don't launch before confirming permit category and whether app-dispatch aggregation needs licence/registration locally.** This is the top legal risk |

**Verdict: feasible** in a single dense locality first, *if* commission starts low and driver onboarding is assisted (stand camps, union partnership, first-week handholding).

## 4A. Charging Model — Profitable From the First Trip (No Deficit, Benefits Later)

**Decision: no below-cost launch pricing and no spending ahead of revenue.** Both sides pay a small, transparent share that is built into the locked fare from day 1; benefits (rebates/bonuses) are paid later, only out of proven profit.

### The split — fully configurable, never hardcoded

All charging rates live in **`city_payment_configs`** (LLD §1/§7), published by an admin per city as versioned, effective-dated config. **No fee or commission value appears in code** — services read the booking's pinned config version, and a missing config fails booking creation rather than falling back to a baked-in rate. Validation bounds only (non-negative fees, ascending slabs, sane percentage ceiling) live in code.

| Side | Charge (all values from config) |
|---|---|
| Rider service fee | Slabbed by fare component (`rider_fee_slabs`), own receipt line, included in the locked total |
| Driver commission | `commission_pct` of fare component (loyalty tiers in the same config), shown as "You earn ₹X" before accepting |
| Platform revenue | rider fee + commission — sized (in the local cost model) to clear variable costs plus a positive contribution on every trip |

Initial values are seeded into the database for a launch city from the **local-only cost model** (kept outside this repo) — changing them later is an admin config publish, not a code change or redeploy. The Finance Tracker (§1 admin) warns before a config publish that would take contribution per trip below zero.

### Per-trip contribution (why trip #1 is already profitable)

Revenue/trip (fee + commission at configured rates) minus variable costs (routing, masked calls, payments, infra, OTP/support handling) is **positive by construction**: the launch config is chosen so contribution > 0 even before own-route caching (§2A) brings routing costs down. Exact per-trip figures live in the local cost model and the in-app Finance Tracker, not in this repo. There is **no below-cost intro commission and no fee waiver that takes a trip below cost**; referral credits, if used, are a capped marketing line funded from contribution.

### No-deficit operating rule (team is hired from profit, not hope)

1. **Stage-0 launch (founder-led):** cash fixed costs capped at pay-as-you-go infra + accounting/misc levels (driver onboarding paid as a *per-activated-driver success fee*, i.e. variable) — break-even rides/day computed live in the Finance Tracker. A city does not launch until signed driver supply + stand demand make that run-rate realistic.
2. **Hiring gate:** a new fixed salary (support, field staff, developers) is approved only when trailing-month contribution ≥ **1.3× the new fixed-cost base** for 2 consecutive months (checked in the Finance Tracker before any hire).
3. **City P&L rule:** each city's monthly fixed budget ≤ 70% of its trailing-3-month average contribution. A city that misses its gate pauses expansion/hiring instead of accumulating deficit.

### Benefits later — only from proven profit

Once a city is profitable for 2 consecutive months with fixed-cost coverage ≥1.3×, a configured share of net profit goes to a benefits pool: driver commission rebates (loyalty tiers defined in `city_payment_configs` — trip thresholds and rates are config values, not code), rider fee cashback credits, and driver bonuses (fuel/charging days, insurance top-ups). At scale, fixed costs dilute per trip, so these rebates do not endanger profitability — they are *funded by* it. The remaining profit retains a reserve first, then funds team/product growth.

### Income milestones (founder target: ₹4 lakh/month net)

Locked target: replace a ₹4L/month income with **platform net profit** (after variable costs and fixed team/infra, before tax). At ~₹9.50/trip blended contribution:

| Completed rides/day | Est. net profit/month | What it takes |
|---|---|---|
| 300 | ~₹65k | Founder-led stage-0 costs (~₹20k fixed) |
| 800 | ~₹1.7L | Part-time support hired at the §4A gate |
| 1,200 | ~₹2.4L | ~60 active drivers/day |
| **2,000** | **~₹4.2L** | **~100 active drivers/day (pool of 200–250), fixed base ~₹1.5L** |

Rough timeline if pilot gates are met: ₹1–2L/month by month 4–8; ₹4L/month by month 9–15, likely across 2–3 connected localities (a stand/fleet partner with committed supply can pull this forward). **Personal rule:** existing income is not replaced until E-Go shows trailing net profit ≥₹4L for 2 consecutive months — the same discipline as the hiring gates above.

## 5. Biggest Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Chicken-and-egg (no drivers → no riders) | High | Launch one locality; seed drivers at 2–3 stands; time-boxed guaranteed-earnings floor funded as a capped launch budget (never by below-cost commission config — §4A) |
| Bargaining slows booking / feels like haggling app | High | One-tap accept-SFP default, 60 s cap, preset counters, analytics alert if median bargain > 2 rounds |
| Driver multi-apps / goes offline after seeing rider | Medium | Direct-book shows live ETA; no-show strikes + trust score; trip-start PIN |
| Cash leakage (driver-customer settle off-app) | Medium | Ratings, rider offers, receipts, and insurance/support only on completed in-app trips; keep commission low so honesty is cheaper |
| Regulatory (permits, aggregator rules) | High | Legal check per state before onboarding; if needed, operate as tech provider to stands/fleets in v1 |
| Provider terms forbid storing its routes / price hikes | Medium | Verify chosen provider's storage/derivative-use terms at selection; own the driven-trace dataset + OSM path (LLD §10) so lock-in decays by design |
| Noisy/sparse GPS undermines own estimates | Medium | Accuracy/teleport filtering, medians over ≥20 samples, promotion only when own-vs-actual error ≥ provider's; provider fallback always available |
| Safety incident | High | KYC, trip share, SOS, in-app-only chat + masked-number calls (no personal numbers exposed, channels close after trip), report/block, rapid suspend + police-assist SOP |

## 6. Go-to-Market (Pilot)

1. Pick ONE locality with 2–3 busy stands (station + market), ~5 km radius.
2. Onboard 75–150 drivers via stand camps (assisted KYC, app install, first-trip ride-along).
3. Rider seeding: stand banners + QR, referral credit on first 3 rides, "book at fair rate" messaging.
4. **Pilot success gates (4–6 weeks):** ≥60% offer→accept, median time-to-book < 45 s, driver net/day ≥ street-stand baseline, <3% disputes, repeat-rider rate ≥40%.

## 7. Roadmap

| Phase | Scope |
|---|---|
| 0 (now) | This design; validate local rate cards, permits, stand partners, geo-provider terms for route storage |
| 1 | P0 MVP, single locality pilot, cash+UPI, profit-from-first-trip charging (§4A); **route shadow-capture live from day 1** (provider routes + driven traces → own store) |
| 2 | P1 features; own OD estimator graduates high-confidence corridors off the provider; second locality; extract Geo service if load demands |
| 3 | Multi-city rollout playbook (rate-card + permits per city), fleet/stand panel; self-hosted OSM routing on map-matched own traces, provider as fallback only |

## 8. Decisions Needed From You

1. Launch city/locality and the realistic local fares (I'll calibrate rate cards to actual street/meter rates).
2. Vehicle permits: do local e-rickshaw/auto drivers hold permits the platform may rely on, or must we partner with stands/fleets?
3. Payments at launch: cash-first, UPI-first, or both (recommended: both, ledger from day 1)?
4. Android-only v1 acceptable? (Recommended: yes — rider + driver Android, admin web.)
5. Initial geo provider: price it, but **check its terms on storing routes** first (recommended: pick the provider, then decide how much of its polyline we may retain — captured driven traces are ours either way).
