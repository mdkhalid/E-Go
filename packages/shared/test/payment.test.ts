import { describe, expect, it } from "vitest";
import {
  decomposeFareComponent,
  splitAgreedTotal,
  type CityPaymentConfig,
} from "../src/payment.js";
import { paise } from "../src/money.js";

// Test fixture only — production values live in DB (city_payment_configs).
const config: CityPaymentConfig = {
  cityId: "test-city",
  version: 3,
  riderFeeSlabs: [
    { upToPaise: paise(5000), feePaise: paise(200) },
    { upToPaise: null, feePaise: paise(400) },
  ],
  commissionPct: 0.1,
  loyaltyTiers: [{ minTripsPerMonth: 100, commissionPct: 0.05 }],
};

describe("decomposeFareComponent", () => {
  it("applies slab fee + commission from the supplied config", () => {
    const d = decomposeFareComponent({ fareComponentPaise: paise(4200), config });
    expect(d.riderFeePaise).toBe(200);
    expect(d.commissionPaise).toBe(420);
    expect(d.driverNetPaise).toBe(3780);
    expect(d.agreedFarePaise).toBe(4400);
    expect(d.paymentConfigVersion).toBe(3);
  });

  it("uses the top slab for large fares", () => {
    const d = decomposeFareComponent({ fareComponentPaise: paise(9000), config });
    expect(d.riderFeePaise).toBe(400);
    expect(d.agreedFarePaise).toBe(9400);
  });

  it("applies a qualifying loyalty commission rate", () => {
    const d = decomposeFareComponent({
      fareComponentPaise: paise(4200),
      config,
      driverMonthlyTrips: 120,
    });
    expect(d.commissionPctUsed).toBe(0.05);
    expect(d.commissionPaise).toBe(210);
  });

  it("fails loudly when config is missing — never a hardcoded fallback", () => {
    expect(() => decomposeFareComponent({ fareComponentPaise: paise(1000), config: null })).toThrowError(
      expect.objectContaining({ code: "CONFIG_MISSING" }),
    );
    expect(() => decomposeFareComponent({ fareComponentPaise: paise(1000), config: undefined })).toThrowError(
      expect.objectContaining({ code: "CONFIG_MISSING" }),
    );
  });

  it("rejects configs outside validation bounds", () => {
    expect(() =>
      decomposeFareComponent({
        fareComponentPaise: paise(1000),
        config: { ...config, commissionPct: 0.9 },
      }),
    ).toThrow();
  });
});

describe("splitAgreedTotal", () => {
  it("inverts decomposeFareComponent exactly", () => {
    const total = paise(4400);
    const d = splitAgreedTotal({ agreedFarePaise: total, config });
    expect(d.fareComponentPaise).toBe(4200);
    expect(d.agreedFarePaise).toBe(total);
  });
});
