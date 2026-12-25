import { describe, expect, it } from "vitest";
import { computeRankingScore } from "../src/modules/geo/geo.service.js";

describe("computeRankingScore (LLD §5)", () => {
  it("weights ETA 0.5 / rating 0.3 / cancel rate 0.2", () => {
    // eta 15min -> norm 0.5; rating 5 -> 0; cancel 0 -> total 0.25
    expect(computeRankingScore({ etaMinutes: 15, rating: 5, recentCancelRate: 0 })).toBeCloseTo(0.25);
    // eta capped at 30min norm 1; rating 0 -> 0.3; cancel 1 -> 0.2; total 1.0
    expect(computeRankingScore({ etaMinutes: 90, rating: 0, recentCancelRate: 1 })).toBeCloseTo(1.0);
  });

  it("a closer driver beats a farther, equally-rated driver", () => {
    const near = computeRankingScore({ etaMinutes: 2, rating: 4.5, recentCancelRate: 0 });
    const far = computeRankingScore({ etaMinutes: 20, rating: 4.5, recentCancelRate: 0 });
    expect(near).toBeLessThan(far);
  });
});
