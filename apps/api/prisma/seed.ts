/**
 * Local/dev DB seed. **All rate values come from a local-only JSON file**
 * (`local/seed.local.json`, gitignored — or `SEED_CONFIG_PATH`), never from
 * constants in code (STACK ADR-9: rates are DB config, and the local cost
 * model that sizes them never enters the repo). Idempotent: safe to re-run.
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const slabSchema = z.object({
  upToPaise: z.number().int().nonnegative().nullable(),
  feePaise: z.number().int().nonnegative(),
});

const seedConfigSchema = z.object({
  city: z.object({ name: z.string().min(1), code: z.string().min(1) }),
  rateCards: z
    .array(
      z.object({
        vehicleType: z.enum(["E_RICKSHAW", "AUTO", "BIKE"]),
        baseFarePaise: z.number().int().nonnegative(),
        perKmPaise: z.number().int().nonnegative(),
        minFarePaise: z.number().int().nonnegative(),
        bandLowPct: z.number(),
        bandHighPct: z.number(),
        version: z.number().int().positive(),
        effectiveFrom: z.string().datetime(),
      }),
    )
    .min(1),
  paymentConfig: z.object({
    version: z.number().int().positive(),
    riderFeeSlabs: z.array(slabSchema).min(1),
    commissionPct: z.number(),
    loyaltyTiers: z
      .array(z.object({ minTripsPerMonth: z.number().int().nonnegative(), commissionPct: z.number() }))
      .optional(),
    effectiveFrom: z.string().datetime(),
  }),
  testRider: z.object({ phone: z.string().min(10), name: z.string().optional() }),
  testDriver: z.object({
    phone: z.string().min(10),
    name: z.string().optional(),
    vehicle: z.object({
      regNo: z.string().min(1),
      type: z.enum(["E_RICKSHAW", "AUTO", "BIKE"]),
      model: z.string().optional(),
      permitNo: z.string().optional(),
    }),
  }),
});

type SeedConfig = z.infer<typeof seedConfigSchema>;

function loadConfig(): SeedConfig {
  const here = dirname(fileURLToPath(import.meta.url)); // apps/api/prisma
  const path = process.env.SEED_CONFIG_PATH
    ? resolve(process.env.SEED_CONFIG_PATH)
    : join(here, "..", "..", "..", "local", "seed.local.json");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new Error(
      `Seed config not found at ${path}. Create it from the local cost model ` +
        `(see docs/DEVELOPMENT_TRACKER.md) — rates are never hardcoded in code.`,
    );
  }
  return seedConfigSchema.parse(JSON.parse(raw) as unknown);
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const prisma = new PrismaClient();
  try {
    const city = await prisma.city.upsert({
      where: { code: cfg.city.code },
      update: { name: cfg.city.name, isActive: true },
      create: { name: cfg.city.name, code: cfg.city.code },
    });

    for (const rc of cfg.rateCards) {
      await prisma.rateCard.upsert({
        where: { cityId_vehicleType_version: { cityId: city.id, vehicleType: rc.vehicleType, version: rc.version } },
        update: {},
        create: {
          cityId: city.id,
          vehicleType: rc.vehicleType,
          baseFarePaise: BigInt(rc.baseFarePaise),
          perKmPaise: BigInt(rc.perKmPaise),
          minFarePaise: BigInt(rc.minFarePaise),
          bandLowPct: rc.bandLowPct,
          bandHighPct: rc.bandHighPct,
          effectiveFrom: new Date(rc.effectiveFrom),
          version: rc.version,
        },
      });
    }

    const pc = cfg.paymentConfig;
    await prisma.cityPaymentConfig.upsert({
      where: { cityId_version: { cityId: city.id, version: pc.version } },
      update: {},
      create: {
        cityId: city.id,
        version: pc.version,
        riderFeeSlabs: pc.riderFeeSlabs,
        commissionPct: pc.commissionPct,
        loyaltyTiers: pc.loyaltyTiers ?? undefined,
        effectiveFrom: new Date(pc.effectiveFrom),
      },
    });

    const riderUser = await prisma.user.upsert({
      where: { phone: cfg.testRider.phone },
      update: {},
      create: {
        phone: cfg.testRider.phone,
        role: "RIDER",
        riderProfile: { create: { name: cfg.testRider.name } },
      },
    });

    const driverVehicleType = cfg.testDriver.vehicle.type;
    await prisma.user.upsert({
      where: { phone: cfg.testDriver.phone },
      update: {},
      create: {
        phone: cfg.testDriver.phone,
        role: "DRIVER",
        driver: {
          create: {
            cityId: city.id,
            vehicleType: driverVehicleType,
            kycStatus: "APPROVED",
            approvalStatus: "APPROVED",
            vehicles: {
              create: {
                regNo: cfg.testDriver.vehicle.regNo,
                type: driverVehicleType,
                model: cfg.testDriver.vehicle.model,
                permitNo: cfg.testDriver.vehicle.permitNo,
              },
            },
          },
        },
      },
    });

    console.log(
      JSON.stringify({
        seeded: true,
        cityCode: city.id ? cfg.city.code : null,
        cityId: city.id,
        rateCards: cfg.rateCards.length,
        paymentConfigVersion: pc.version,
        riderUserId: riderUser.id,
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
