import { describe, expect, it } from "vitest";
import { PricingService } from "../src/modules/pricing/pricing.service.js";
import type { PrismaService } from "../src/shared/prisma/prisma.service.js";

/** Minimal rate-card row as Prisma returns it (BigInt money, Decimal pcts from DB config). */
function fakePrisma(card: unknown): PrismaService {
  return {
    rateCard: { findFirst: async () => card },
  } as unknown as PrismaService;
}

const baseCard = {
  cityId: "city-1",
  vehicleType: "E_RICKSHAW",
  version: 2,
  baseFarePaise: 1500n,
  perKmPaise: 800n,
  minFarePaise: 3000n,
  bandLowPct: { toString: () => "0.85" },
  bandHighPct: { toString: () => "1.2" },
};

describe("PricingService.estimate", () => {
  it("prices a provided distance from the DB rate card (LLD worked example)", async () => {
    const svc = new PricingService(fakePrisma(baseCard));
    const res = await svc.estimate({
      cityId: "city-1",
      vehicleType: "E_RICKSHAW",
      pickup: { lat: 28.61, lng: 77.21 },
      dropoff: { lat: 28.62, lng: 77.22 },
      distanceM: 3000,
    });
    expect(res.sfpPaise).toBe(3900);
    expect(res.bandLowPaise).toBe(3315);
    expect(res.bandHighPaise).toBe(4680);
    expect(res.distanceSource).toBe("PROVIDED");
    expect(res.rateCardVersion).toBe(2);
  });

  it("falls back to great-circle × 1.3 when no resolved distance is given", async () => {
    const svc = new PricingService(fakePrisma(baseCard));
    const res = await svc.estimate({
      cityId: "city-1",
      vehicleType: "E_RICKSHAW",
      pickup: { lat: 28.61, lng: 77.21 },
      dropoff: { lat: 28.61, lng: 77.21 },
      distanceM: undefined,
    });
    expect(res.distanceSource).toBe("GREAT_CIRCLE_X1_3");
    expect(res.distanceM).toBe(0);
    expect(res.sfpPaise).toBe(3000); // min fare
  });

  it("fails with CONFIG_MISSING when no active rate card exists", async () => {
    const svc = new PricingService(fakePrisma(null));
    await expect(
      svc.estimate({
        cityId: "city-1",
        vehicleType: "E_RICKSHAW",
        pickup: { lat: 0, lng: 0 },
        dropoff: { lat: 0, lng: 0 },
      }),
    ).rejects.toMatchObject({ code: "CONFIG_MISSING" });
  });
});
