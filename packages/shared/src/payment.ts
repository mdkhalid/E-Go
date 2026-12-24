import { ApiError } from "./errors.js";
import { paise, roundPaise, type Paise } from "./money.js";

/**
 * `city_payment_configs` row (LLD §1/§7) — the ONLY source for rider fees and
 * driver commission. No rate constants in code (STACK ADR-9): if this config
 * is missing, booking creation fails with CONFIG_MISSING; it must never fall
 * back to a hardcoded rate. Code holds only validation bounds (pct 0–30%,
 * fees ≥ 0, slabs ascending — LLD §1).
 */
export interface RiderFeeSlab {
  /** Fare-component ceiling in paise for this slab; `null` = top slab (open-ended). */
  upToPaise: Paise | null;
  feePaise: Paise;
}

export interface LoyaltyTier {
  minTripsPerMonth: number;
  commissionPct: number;
}

export interface CityPaymentConfig {
  cityId: string;
  version: number;
  riderFeeSlabs: readonly RiderFeeSlab[];
  /** e.g. 0.10 = 10% of the fare component. Supplied by config, never a constant. */
  commissionPct: number;
  loyaltyTiers?: readonly LoyaltyTier[];
}

const MAX_COMMISSION_PCT = 0.3; // validation bound only (LLD §1), not a rate

export function validatePaymentConfig(config: CityPaymentConfig): void {
  if (config.riderFeeSlabs.length === 0) {
    throw new ApiError("VALIDATION_FAILED", "riderFeeSlabs must not be empty");
  }
  if (!(config.commissionPct >= 0 && config.commissionPct <= MAX_COMMISSION_PCT)) {
    throw new ApiError(
      "VALIDATION_FAILED",
      `commissionPct out of bounds (0-${MAX_COMMISSION_PCT}): ${config.commissionPct}`,
    );
  }
  let prevUpTo: number | null = null;
  config.riderFeeSlabs.forEach((slab, i) => {
    paise(slab.feePaise);
    const isLast = i === config.riderFeeSlabs.length - 1;
    if (slab.upToPaise === null) {
      if (!isLast) {
        throw new ApiError("VALIDATION_FAILED", "Only the last rider fee slab may be open-ended");
      }
    } else {
      paise(slab.upToPaise);
      if (prevUpTo !== null && slab.upToPaise <= prevUpTo) {
        throw new ApiError("VALIDATION_FAILED", "riderFeeSlabs must be strictly ascending");
      }
      prevUpTo = slab.upToPaise;
    }
    if (isLast && slab.upToPaise !== null) {
      throw new ApiError(
        "VALIDATION_FAILED",
        "Last rider fee slab must be open-ended (upToPaise=null)",
      );
    }
  });
  for (const tier of config.loyaltyTiers ?? []) {
    if (!(tier.commissionPct >= 0 && tier.commissionPct <= MAX_COMMISSION_PCT)) {
      throw new ApiError(
        "VALIDATION_FAILED",
        `Loyalty commissionPct out of bounds: ${tier.commissionPct}`,
      );
    }
    if (!Number.isSafeInteger(tier.minTripsPerMonth) || tier.minTripsPerMonth < 0) {
      throw new ApiError(
        "VALIDATION_FAILED",
        `Invalid loyalty minTripsPerMonth: ${tier.minTripsPerMonth}`,
      );
    }
  }
}

function requireConfig(config: CityPaymentConfig | null | undefined): CityPaymentConfig {
  if (!config) {
    throw new ApiError(
      "CONFIG_MISSING",
      "No active city_payment_configs version for this city — refusing to price with a hardcoded rate",
    );
  }
  validatePaymentConfig(config);
  return config;
}

/** Rider service fee for a fare component, from the configured slabs. */
export function riderFeeForFareComponent(
  fareComponentPaise: Paise,
  config: CityPaymentConfig | null | undefined,
): Paise {
  const cfg = requireConfig(config);
  for (const slab of cfg.riderFeeSlabs) {
    if (slab.upToPaise === null || fareComponentPaise <= slab.upToPaise) {
      return slab.feePaise;
    }
  }
  // validatePaymentConfig guarantees an open-ended final slab, so this is unreachable.
  throw new ApiError("VALIDATION_FAILED", "No rider fee slab matched the fare component");
}

/** Effective commission pct: best qualifying loyalty tier wins over the base rate. */
export function effectiveCommissionPct(
  config: CityPaymentConfig | null | undefined,
  driverMonthlyTrips = 0,
): number {
  const cfg = requireConfig(config);
  let pct = cfg.commissionPct;
  for (const tier of cfg.loyaltyTiers ?? []) {
    if (driverMonthlyTrips >= tier.minTripsPerMonth && tier.commissionPct < pct) {
      pct = tier.commissionPct;
    }
  }
  return pct;
}

export interface PaymentDecomposition {
  /** Driver's fare component (excludes rider fee). */
  fareComponentPaise: Paise;
  riderFeePaise: Paise;
  commissionPaise: Paise;
  driverNetPaise: Paise;
  /** Locked total the rider pays = fareComponent + riderFee (LLD §7). */
  agreedFarePaise: Paise;
  commissionPctUsed: number;
  paymentConfigVersion: number;
}

/**
 * Split a fare component into rider fee / commission / driver net (LLD §7).
 * Pure function of the pinned config version — later config publishes never
 * rewrite history, because the result is snapshotted onto the payment.
 */
export function decomposeFareComponent(input: {
  fareComponentPaise: Paise;
  config: CityPaymentConfig | null | undefined;
  driverMonthlyTrips?: number | undefined;
}): PaymentDecomposition {
  const cfg = requireConfig(input.config);
  const fareComponentPaise = paise(input.fareComponentPaise);
  const riderFeePaise = riderFeeForFareComponent(fareComponentPaise, cfg);
  const commissionPctUsed = effectiveCommissionPct(cfg, input.driverMonthlyTrips ?? 0);
  const commissionPaise = roundPaise(fareComponentPaise * commissionPctUsed);
  return {
    fareComponentPaise,
    riderFeePaise,
    commissionPaise,
    driverNetPaise: paise(fareComponentPaise - commissionPaise),
    agreedFarePaise: paise(fareComponentPaise + riderFeePaise),
    commissionPctUsed,
    paymentConfigVersion: cfg.version,
  };
}

/**
 * Inverse for negotiation: offers are made on the locked TOTAL the rider pays,
 * so resolve which fare component + slab produces that exact total.
 */
export function splitAgreedTotal(input: {
  agreedFarePaise: Paise;
  config: CityPaymentConfig | null | undefined;
  driverMonthlyTrips?: number;
}): PaymentDecomposition {
  const cfg = requireConfig(input.config);
  const total = paise(input.agreedFarePaise);
  for (const slab of cfg.riderFeeSlabs) {
    const candidate = total - slab.feePaise;
    if (candidate < 0) continue;
    if (riderFeeForFareComponent(paise(candidate), cfg) === slab.feePaise) {
      const decomposition = decomposeFareComponent({
        fareComponentPaise: paise(candidate),
        config: cfg,
        driverMonthlyTrips: input.driverMonthlyTrips,
      });
      if (decomposition.agreedFarePaise === total) return decomposition;
    }
  }
  throw new ApiError(
    "VALIDATION_FAILED",
    `Agreed total ${total} cannot be decomposed under payment config v${cfg.version}`,
  );
}
