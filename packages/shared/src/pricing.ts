import { ApiError } from "./errors.js";
import { paise, roundPaise, type Paise } from "./money.js";

export type VehicleType = "E_RICKSHAW" | "AUTO" | "BIKE";

export const VEHICLE_TYPES: readonly VehicleType[] = ["E_RICKSHAW", "AUTO", "BIKE"];

/**
 * A per-city × vehicle rate card (LLD §3), read from DB. All rates are data —
 * never hardcoded here (STACK principle 7). Only validation bounds live in code.
 */
export interface RateCard {
  cityId: string;
  vehicleType: VehicleType;
  version: number;
  baseFarePaise: Paise;
  perKmPaise: Paise;
  minFarePaise: Paise;
  /** e.g. 0.85 — supplied by the rate card, not a constant in code. */
  bandLowPct: number;
  /** e.g. 1.20 — supplied by the rate card. Driver quotes are capped here. */
  bandHighPct: number;
}

/** Sanity bounds only (not rates): reject nonsense config loudly. */
export function validateRateCard(card: RateCard): void {
  paise(card.baseFarePaise);
  paise(card.perKmPaise);
  paise(card.minFarePaise);
  if (!(card.bandLowPct > 0 && card.bandLowPct <= 1)) {
    throw new ApiError("VALIDATION_FAILED", `bandLowPct out of bounds: ${card.bandLowPct}`);
  }
  if (!(card.bandHighPct >= 1 && card.bandHighPct <= 2)) {
    throw new ApiError("VALIDATION_FAILED", `bandHighPct out of bounds: ${card.bandHighPct}`);
  }
  if (card.bandHighPct < card.bandLowPct) {
    throw new ApiError("VALIDATION_FAILED", "bandHighPct must be >= bandLowPct");
  }
}

export interface PriceEstimate {
  /** Standard Fair Price (LLD §3) — the anchor both sides see. */
  sfpPaise: Paise;
  bandLowPaise: Paise;
  bandHighPaise: Paise;
  minFarePaise: Paise;
  distanceM: number;
  /** Human-readable math, e.g. "₹15 base + ₹8 × 3 km = ₹39" (computed in paise, formatted by caller). */
  breakdown: {
    baseFarePaise: Paise;
    distanceKmComponentPaise: Paise;
    appliedMinFare: boolean;
  };
}

/**
 * Distance-only pricing (LLD §3): SFP = max(min_fare, base + per_km × km).
 * No per-minute/waiting/surge component — ever. This is what makes the
 * pre-trip price lock honest.
 */
export function computeEstimate(input: {
  distanceM: number;
  rateCard: RateCard;
}): PriceEstimate {
  const { distanceM, rateCard } = input;
  validateRateCard(rateCard);
  if (!Number.isFinite(distanceM) || distanceM < 0) {
    throw new ApiError("VALIDATION_FAILED", `Invalid distanceM: ${distanceM}`);
  }
  const distanceKm = distanceM / 1000;
  const distanceComponent = roundPaise(rateCard.perKmPaise * distanceKm);
  const raw = rateCard.baseFarePaise + distanceComponent;
  const appliedMinFare = raw < rateCard.minFarePaise;
  const sfpPaise = appliedMinFare ? paise(rateCard.minFarePaise) : paise(raw);
  return {
    sfpPaise,
    bandLowPaise: roundPaise(sfpPaise * rateCard.bandLowPct),
    bandHighPaise: roundPaise(sfpPaise * rateCard.bandHighPct),
    minFarePaise: rateCard.minFarePaise,
    distanceM,
    breakdown: {
      baseFarePaise: rateCard.baseFarePaise,
      distanceKmComponentPaise: distanceComponent,
      appliedMinFare,
    },
  };
}
