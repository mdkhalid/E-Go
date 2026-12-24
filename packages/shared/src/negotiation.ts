import { ApiError } from "./errors.js";
import { paise, type Paise } from "./money.js";
import type { PriceEstimate } from "./pricing.js";

export type Actor = "rider" | "driver";
export type NegotiationStatus = "OPEN" | "ACCEPTED" | "REJECTED" | "EXPIRED";

/**
 * Bargain limits come from per-city config (`config:city`, STACK §6.3).
 * Product rule bounds in code (LLD §4): at most 3 offer rounds and a ~60 s
 * window — a city may tighten these, never loosen past the bound.
 */
export interface NegotiationConfig {
  maxRounds: number;
  windowSeconds: number;
  offerValiditySeconds: number;
}

const BOUNDS = { maxRounds: 3, windowSeconds: 60, offerValiditySeconds: 60 } as const;

export function validateNegotiationConfig(config: NegotiationConfig): void {
  if (
    !Number.isSafeInteger(config.maxRounds) ||
    config.maxRounds < 1 ||
    config.maxRounds > BOUNDS.maxRounds
  ) {
    throw new ApiError(
      "VALIDATION_FAILED",
      `maxRounds must be 1-${BOUNDS.maxRounds}: ${config.maxRounds}`,
    );
  }
  if (!(config.windowSeconds > 0 && config.windowSeconds <= BOUNDS.windowSeconds)) {
    throw new ApiError(
      "VALIDATION_FAILED",
      `windowSeconds must be 1-${BOUNDS.windowSeconds}: ${config.windowSeconds}`,
    );
  }
  if (!(
    config.offerValiditySeconds > 0 && config.offerValiditySeconds <= BOUNDS.offerValiditySeconds
  )) {
    throw new ApiError(
      "VALIDATION_FAILED",
      `offerValiditySeconds must be 1-${BOUNDS.offerValiditySeconds}: ${config.offerValiditySeconds}`,
    );
  }
}

export interface NegotiationState {
  status: NegotiationStatus;
  roundNo: number;
  currentOfferPaise: Paise | null;
  offeredBy: Actor | null;
  /** Wall-clock expiry of the whole negotiation (ms epoch). */
  expiresAtMs: number;
  /** Rolling validity of the current offer (ms epoch), null before any offer. */
  offerExpiresAtMs: number | null;
}

export function openNegotiation(config: NegotiationConfig, nowMs: number): NegotiationState {
  validateNegotiationConfig(config);
  return {
    status: "OPEN",
    roundNo: 0,
    currentOfferPaise: null,
    offeredBy: null,
    expiresAtMs: nowMs + config.windowSeconds * 1000,
    offerExpiresAtMs: null,
  };
}

function assertOpen(state: NegotiationState, nowMs: number): void {
  if (state.status === "EXPIRED" || nowMs > state.expiresAtMs) {
    throw new ApiError("NEGOTIATION_EXPIRED", "Negotiation window has expired", true);
  }
  if (state.offerExpiresAtMs !== null && nowMs > state.offerExpiresAtMs) {
    throw new ApiError("NEGOTIATION_EXPIRED", "Current offer has expired", true);
  }
  if (state.status !== "OPEN") {
    throw new ApiError("NEGOTIATION_CLOSED", `Negotiation is ${state.status}`);
  }
}

/**
 * Validate an offer/counter (LLD §4) and return the next state.
 * Rules: inside the fair-price band, ≤ maxRounds total, actors alternate,
 * counters move toward the other side (rider counters go up toward the
 * driver's quote, driver counters come down toward the rider's offer).
 */
export function evaluateOffer(input: {
  state: NegotiationState;
  actor: Actor;
  amountPaise: Paise;
  estimate: Pick<PriceEstimate, "bandLowPaise" | "bandHighPaise">;
  config: NegotiationConfig;
  nowMs: number;
}): NegotiationState {
  const { state, actor, config, nowMs } = input;
  validateNegotiationConfig(config);
  const amount = paise(input.amountPaise);
  assertOpen(state, nowMs);

  if (amount > input.estimate.bandHighPaise) {
    throw new ApiError(
      "QUOTE_ABOVE_CAP",
      `Quote ${amount} exceeds the fair-price cap ${input.estimate.bandHighPaise}`,
    );
  }
  if (amount < input.estimate.bandLowPaise) {
    throw new ApiError(
      "QUOTE_BELOW_BAND",
      `Quote ${amount} is below the fair-price floor ${input.estimate.bandLowPaise}`,
    );
  }
  if (state.offeredBy === actor) {
    throw new ApiError("OFFER_OUT_OF_TURN", "Wait for the other side to respond to your offer");
  }
  if (state.currentOfferPaise !== null) {
    const last = state.currentOfferPaise;
    const monotonic = actor === "rider" ? amount < last : amount > last;
    if (!monotonic) {
      throw new ApiError(
        "OFFER_NOT_MONOTONIC",
        "Counter-offer must move toward the other side's price",
      );
    }
  }
  const roundNo = state.roundNo + 1;
  if (roundNo > config.maxRounds) {
    throw new ApiError(
      "ROUND_LIMIT_EXCEEDED",
      `At most ${config.maxRounds} offer rounds are allowed`,
    );
  }
  return {
    status: "OPEN",
    roundNo,
    currentOfferPaise: amount,
    offeredBy: actor,
    expiresAtMs: state.expiresAtMs,
    offerExpiresAtMs: nowMs + config.offerValiditySeconds * 1000,
  };
}

/**
 * Accept the current offer: this is the price-lock moment (LLD §3/§4).
 * The accepting actor must not be the one who made the offer.
 */
export function evaluateAccept(input: {
  state: NegotiationState;
  actor: Actor;
  nowMs: number;
}): NegotiationState & { lockedFarePaise: Paise } {
  assertOpen(input.state, input.nowMs);
  if (input.state.currentOfferPaise === null) {
    throw new ApiError("VALIDATION_FAILED", "Nothing to accept: no offer has been made");
  }
  if (input.state.offeredBy === input.actor) {
    throw new ApiError("OFFER_OUT_OF_TURN", "You cannot accept your own offer");
  }
  return { ...input.state, status: "ACCEPTED", lockedFarePaise: input.state.currentOfferPaise };
}
