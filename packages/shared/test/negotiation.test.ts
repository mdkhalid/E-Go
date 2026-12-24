import { describe, expect, it } from "vitest";
import {
  evaluateAccept,
  evaluateOffer,
  openNegotiation,
  type NegotiationConfig,
} from "../src/negotiation.js";
import { paise } from "../src/money.js";

const config: NegotiationConfig = { maxRounds: 3, windowSeconds: 60, offerValiditySeconds: 20 };
const band = { bandLowPaise: paise(3315), bandHighPaise: paise(4680) };
const t0 = 1_000_000;

function offer(
  state: ReturnType<typeof openNegotiation>,
  actor: "rider" | "driver",
  amount: number,
  nowMs: number,
) {
  return evaluateOffer({ state, actor, amountPaise: paise(amount), estimate: band, config, nowMs });
}

describe("negotiation", () => {
  it("driver quotes at cap, rider counters, driver accepts -> locked fare", () => {
    const s0 = openNegotiation(config, t0);
    const s1 = offer(s0, "driver", 4680, t0 + 1000);
    const s2 = offer(s1, "rider", 4200, t0 + 2000);
    const accepted = evaluateAccept({ state: s2, actor: "driver", nowMs: t0 + 3000 });
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.lockedFarePaise).toBe(4200);
  });

  it("rejects a quote above the band cap with QUOTE_ABOVE_CAP", () => {
    const s0 = openNegotiation(config, t0);
    expect(() => offer(s0, "driver", 5000, t0 + 1000)).toThrowError(
      expect.objectContaining({ code: "QUOTE_ABOVE_CAP" }),
    );
  });

  it("rejects a rider counter below the band floor", () => {
    const s0 = openNegotiation(config, t0);
    const s1 = offer(s0, "driver", 4680, t0 + 1000);
    expect(() => offer(s1, "rider", 3000, t0 + 2000)).toThrowError(
      expect.objectContaining({ code: "QUOTE_BELOW_BAND" }),
    );
  });

  it("rejects non-monotonic counters and same-actor repeats", () => {
    const s0 = openNegotiation(config, t0);
    const s1 = offer(s0, "driver", 4680, t0 + 1000);
    expect(() => offer(s1, "driver", 4600, t0 + 2000)).toThrowError(
      expect.objectContaining({ code: "OFFER_OUT_OF_TURN" }),
    );
    const s2 = offer(s1, "rider", 4200, t0 + 2000);
    // Driver counter must stay above rider's 4200 offer (moving DOWN toward it, not past it).
    expect(() => offer(s2, "driver", 4100, t0 + 3000)).toThrowError(
      expect.objectContaining({ code: "OFFER_NOT_MONOTONIC" }),
    );
  });

  it("rejects offers after the window expires", () => {
    const s0 = openNegotiation(config, t0);
    expect(() => offer(s0, "driver", 4680, t0 + 61_000)).toThrowError(
      expect.objectContaining({ code: "NEGOTIATION_EXPIRED" }),
    );
  });

  it("enforces the round limit", () => {
    let s = openNegotiation(config, t0);
    s = offer(s, "driver", 4680, t0 + 1000);
    s = offer(s, "rider", 4200, t0 + 2000);
    s = offer(s, "driver", 4400, t0 + 3000);
    expect(() => offer(s, "rider", 4300, t0 + 4000)).toThrowError(
      expect.objectContaining({ code: "ROUND_LIMIT_EXCEEDED" }),
    );
  });

  it("forbids accepting your own offer", () => {
    const s0 = openNegotiation(config, t0);
    const s1 = offer(s0, "rider", 4200, t0 + 1000);
    expect(() => evaluateAccept({ state: s1, actor: "rider", nowMs: t0 + 2000 })).toThrowError(
      expect.objectContaining({ code: "OFFER_OUT_OF_TURN" }),
    );
  });
});
