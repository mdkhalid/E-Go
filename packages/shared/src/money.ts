/**
 * Money is integer paise end-to-end (LLD §1) — never float rupees.
 * Fares at this scale are far below Number.MAX_SAFE_INTEGER, so a validated
 * integer number is exact; DB columns are `bigint` (see LLD §1).
 */
export type Paise = number & { readonly __paise: unique symbol };

export function paise(value: number): Paise {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid paise amount: ${value} (expected a non-negative safe integer)`);
  }
  return value as Paise;
}

export function isPaise(value: number): value is Paise {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Round a computed rupee/paise float to the nearest paise integer. */
export function roundPaise(value: number): Paise {
  return paise(Math.round(value));
}
