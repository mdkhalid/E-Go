/** API error envelope (LLD §2): `{code, message, retryable}` on every failure. */
export type ErrorCode =
  | "VALIDATION_FAILED"
  | "CONFIG_MISSING"
  | "QUOTE_ABOVE_CAP"
  | "QUOTE_BELOW_BAND"
  | "FARE_LOCKED"
  | "NEGOTIATION_EXPIRED"
  | "NEGOTIATION_CLOSED"
  | "OFFER_OUT_OF_TURN"
  | "OFFER_NOT_MONOTONIC"
  | "ROUND_LIMIT_EXCEEDED"
  | "DRIVER_TAKEN"
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "OTP_INVALID"
  | "OTP_EXPIRED";

export interface ErrorEnvelope {
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function toEnvelope(err: unknown): ErrorEnvelope {
  if (err instanceof ApiError) {
    return { code: err.code, message: err.message, retryable: err.retryable };
  }
  return {
    code: "VALIDATION_FAILED",
    message: err instanceof Error ? err.message : "Unexpected error",
    retryable: false,
  };
}
