import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { loadEnv } from "../../shared/config/env.js";

/**
 * Masked/virtual number leasing (LLD §7A, STACK ADR-8). A real telephony
 * provider (Exotel/Twilio-class, India numbers) implements this interface
 * behind `TELEPHONY_PROVIDER_API_KEY` — external setup pending. Until then,
 * local dev leases from the `MASKED_NUMBER_POOL` env pool (or deterministic
 * dev numbers). Real personal numbers are never involved at any layer.
 */
export interface MaskedNumberProvider {
  lease(bookingId: string, activeLeaseCount: number): Promise<string>;
}

@Injectable()
export class DevMaskedNumberProvider implements MaskedNumberProvider {
  async lease(bookingId: string, activeLeaseCount: number): Promise<string> {
    const pool = loadEnv().maskedNumberPool;
    if (pool.length > 0) {
      return pool[activeLeaseCount % pool.length]!;
    }
    const digest = createHash("sha256").update(bookingId).digest("hex");
    const suffix = String(Number.parseInt(digest.slice(0, 8), 16) % 100_000).padStart(5, "0");
    return `+9190000${suffix}`;
  }
}
