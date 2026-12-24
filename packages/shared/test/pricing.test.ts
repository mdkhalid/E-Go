import { describe, expect, it } from "vitest";
import { computeEstimate, type RateCard } from "../src/pricing.js";
import { paise } from "../src/money.js";

// LLD §3 worked-example fixture (rates would come from DB in production).
const card: RateCard = {
  cityId: "test-city",
  vehicleType: "E_RICKSHAW",
  version: 1,
  baseFarePaise: paise(1500),
  perKmPaise: paise(800),
  minFarePaise: paise(3000),
  bandLowPct: 0.85,
  bandHighPct: 1.2,
};

describe("computeEstimate", () => {
  it("matches the LLD worked example: 3 km -> SFP 3900, band 3315-4680", () => {
    const est = computeEstimate({ distanceM: 3000, rateCard: card });
    expect(est.sfpPaise).toBe(3900);
    expect(est.bandLowPaise).toBe(3315);
    expect(est.bandHighPaise).toBe(4680);
    expect(est.breakdown.appliedMinFare).toBe(false);
  });

  it("applies the min fare on short trips", () => {
    const est = computeEstimate({ distanceM: 500, rateCard: card });
    expect(est.sfpPaise).toBe(3000);
    expect(est.breakdown.appliedMinFare).toBe(true);
  });

  it("rejects negative distances", () => {
    expect(() => computeEstimate({ distanceM: -1, rateCard: card })).toThrow();
  });
});
