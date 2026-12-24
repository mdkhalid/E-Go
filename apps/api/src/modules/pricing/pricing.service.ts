import { Injectable } from "@nestjs/common";
import {
  ApiError,
  computeEstimate,
  fallbackDistanceM,
  paise,
  type Paise,
  type RateCard,
  type VehicleType,
} from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

export interface EstimateInput {
  cityId: string;
  vehicleType: VehicleType;
  pickup: { lat: number; lng: number };
  dropoff: { lat: number; lng: number };
  /** Resolved distance (own Route Intelligence or geo provider, LLD §3/§10). Falls back to great-circle × 1.3. */
  distanceM?: number | undefined;
}

export interface EstimateResult {
  cityId: string;
  vehicleType: VehicleType;
  rateCardVersion: number;
  distanceM: number;
  distanceSource: "PROVIDED" | "GREAT_CIRCLE_X1_3";
  sfpPaise: Paise;
  bandLowPaise: Paise;
  bandHighPaise: Paise;
  minFarePaise: Paise;
  breakdown: {
    baseFarePaise: Paise;
    distanceKmComponentPaise: Paise;
    appliedMinFare: boolean;
  };
}

@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  async estimate(input: EstimateInput): Promise<EstimateResult> {
    const now = new Date();
    const card = await this.prisma.rateCard.findFirst({
      where: {
        cityId: input.cityId,
        vehicleType: input.vehicleType,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { version: "desc" },
    });
    if (!card) {
      // No active rate card ⇒ fail loudly. Never price from a hardcoded fallback (ADR-9).
      throw new ApiError(
        "CONFIG_MISSING",
        `No active rate card for city ${input.cityId} / ${input.vehicleType}`,
        true,
      );
    }

    const rateCard: RateCard = {
      cityId: card.cityId,
      vehicleType: card.vehicleType,
      version: card.version,
      baseFarePaise: paise(Number(card.baseFarePaise)),
      perKmPaise: paise(Number(card.perKmPaise)),
      minFarePaise: paise(Number(card.minFarePaise)),
      bandLowPct: Number(card.bandLowPct.toString()),
      bandHighPct: Number(card.bandHighPct.toString()),
    };

    const distanceM =
      input.distanceM !== undefined
        ? input.distanceM
        : fallbackDistanceM(input.pickup, input.dropoff);
    const distanceSource = input.distanceM !== undefined ? "PROVIDED" : "GREAT_CIRCLE_X1_3";
    const est = computeEstimate({ distanceM, rateCard });

    return {
      cityId: input.cityId,
      vehicleType: input.vehicleType,
      rateCardVersion: card.version,
      distanceM: Math.round(est.distanceM),
      distanceSource,
      sfpPaise: est.sfpPaise,
      bandLowPaise: est.bandLowPaise,
      bandHighPaise: est.bandHighPaise,
      minFarePaise: est.minFarePaise,
      breakdown: est.breakdown,
    };
  }
}
