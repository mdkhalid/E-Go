import { Injectable } from "@nestjs/common";
import { ApiError, validatePaymentConfig, type CityPaymentConfig, type Paise, type VehicleType } from "@e-go/shared";
import { PricingService } from "../pricing/pricing.service.js";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

/** Bargain limits (LLD §4 product bounds). Per-city config replaces these defaults in a later slice. */
export const DEFAULT_NEGOTIATION_CONFIG = {
  maxRounds: 3,
  windowSeconds: 60,
  offerValiditySeconds: 20,
} as const;

export interface BookingPointInput {
  lat: number;
  lng: number;
  label: string;
  landmark?: string | undefined;
  note?: string | undefined;
  accuracyM?: number | undefined;
}

export interface CreateBookingInput {
  riderUserId: string;
  cityId: string;
  vehicleType: VehicleType;
  pickup: BookingPointInput;
  dropoff: BookingPointInput;
  distanceM?: number | undefined;
  driverId?: string | undefined;
  idempotencyKey?: string | undefined;
}

@Injectable()
export class BookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
  ) {}

  async createBooking(input: CreateBookingInput) {
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId: input.riderUserId },
    });
    if (!rider) {
      throw new ApiError("FORBIDDEN", "Rider profile not found — complete OTP login first");
    }

    if (input.idempotencyKey) {
      const existing = await this.prisma.booking.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        if (existing.riderId !== rider.id) {
          throw new ApiError("FORBIDDEN", "Idempotency key belongs to another rider");
        }
        return this.withNegotiation(existing.id);
      }
    }

    if (input.driverId) {
      const driver = await this.prisma.driver.findUnique({ where: { id: input.driverId } });
      if (!driver) throw new ApiError("NOT_FOUND", "Driver not found");
      if (driver.cityId !== input.cityId) {
        throw new ApiError("VALIDATION_FAILED", "Driver does not operate in this city");
      }
      if (driver.approvalStatus !== "APPROVED") {
        throw new ApiError("VALIDATION_FAILED", "Driver is not approved for trips");
      }
    }

    // Estimate pins rate-card + payment-config versions; missing active config fails loudly (ADR-9).
    const estimate = await this.pricing.estimate({
      cityId: input.cityId,
      vehicleType: input.vehicleType,
      pickup: input.pickup,
      dropoff: input.dropoff,
      distanceM: input.distanceM,
    });
    const paymentConfig = await this.loadActivePaymentConfig(input.cityId);
    validatePaymentConfig(paymentConfig);

    const negotiationExpiresAt = new Date(
      Date.now() + DEFAULT_NEGOTIATION_CONFIG.windowSeconds * 1000,
    );

    const booking = await this.prisma.$transaction(async (tx) => {
      const created = await tx.booking.create({
        data: {
          cityId: input.cityId,
          riderId: rider.id,
          driverId: input.driverId ?? null,
          vehicleType: input.vehicleType,
          pickupLat: input.pickup.lat,
          pickupLng: input.pickup.lng,
          pickupLabel: input.pickup.label,
          pickupLandmark: input.pickup.landmark ?? null,
          pickupNote: input.pickup.note ?? null,
          pickupAccuracyM: input.pickup.accuracyM ?? null,
          dropoffLat: input.dropoff.lat,
          dropoffLng: input.dropoff.lng,
          dropoffLabel: input.dropoff.label,
          dropoffLandmark: input.dropoff.landmark ?? null,
          dropoffNote: input.dropoff.note ?? null,
          bookedDistanceM: estimate.distanceM,
          status: "NEGOTIATING",
          sfpPaise: BigInt(estimate.sfpPaise),
          rateCardVersion: estimate.rateCardVersion,
          paymentConfigVersion: paymentConfig.version,
          source: input.driverId ? "DIRECT" : "BROADCAST",
          idempotencyKey: input.idempotencyKey ?? null,
          negotiation: { create: { status: "OPEN", roundNo: 0, expiresAt: negotiationExpiresAt } },
        },
        include: { negotiation: true },
      });
      return created;
    });

    return {
      ...this.toPublic(booking),
      estimate: {
        sfpPaise: estimate.sfpPaise,
        bandLowPaise: estimate.bandLowPaise,
        bandHighPaise: estimate.bandHighPaise,
        distanceSource: estimate.distanceSource,
        rateCardVersion: estimate.rateCardVersion,
        paymentConfigVersion: paymentConfig.version,
      },
    };
  }

  async getBookingForParty(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: { include: { user: true } }, negotiation: true },
    });
    if (!booking) throw new ApiError("NOT_FOUND", "Booking not found");
    this.assertParty(booking, user);
    return {
      ...this.toPublic(booking),
      negotiationId: booking.negotiation?.id ?? null,
      negotiationStatus: booking.negotiation?.status ?? null,
    };
  }

  async loadActivePaymentConfig(cityId: string): Promise<CityPaymentConfig> {
    const now = new Date();
    const row = await this.prisma.cityPaymentConfig.findFirst({
      where: {
        cityId,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { version: "desc" },
    });
    if (!row) {
      throw new ApiError("CONFIG_MISSING", `No active city_payment_configs for city ${cityId}`, true);
    }
    return paymentConfigFromRow(row);
  }

  async loadPinnedPaymentConfig(cityId: string, version: number): Promise<CityPaymentConfig> {
    const row = await this.prisma.cityPaymentConfig.findUnique({
      where: { cityId_version: { cityId, version } },
    });
    if (!row) {
      throw new ApiError("CONFIG_MISSING", `Payment config v${version} not found for city ${cityId}`, true);
    }
    return paymentConfigFromRow(row);
  }

  assertParty(
    booking: { rider: { userId: string }; driver: { userId: string } | null },
    user: { userId: string; role: string },
  ): void {
    if (user.role === "RIDER" && booking.rider.userId === user.userId) return;
    if (user.role === "DRIVER" && booking.driver?.userId === user.userId) return;
    throw new ApiError("FORBIDDEN", "Only the booking's rider/driver can access this booking");
  }

  private async withNegotiation(bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { negotiation: true },
    });
    return this.toPublic(booking!);
  }

  private toPublic<T extends Record<string, unknown>>(booking: T) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- idempotency key is internal, not exposed
    const { idempotencyKey: _key, ...rest } = booking as T & { idempotencyKey?: string };
    // BigInts don't JSON-serialize; convert money fields (recursively) to numbers.
    const convert = (v: unknown): unknown => {
      if (typeof v === "bigint") return Number(v);
      if (Array.isArray(v)) return v.map(convert);
      if (v !== null && typeof v === "object" && !(v instanceof Date)) {
        return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, convert(val)]));
      }
      return v;
    };
    return convert(rest) as Record<string, unknown>;
  }
}

interface PaymentConfigRow {
  cityId: string;
  version: number;
  commissionPct: { toString(): string };
  riderFeeSlabs: unknown;
  loyaltyTiers: unknown;
}

export function paymentConfigFromRow(row: PaymentConfigRow): CityPaymentConfig {
  const slabs = row.riderFeeSlabs as Array<{ upToPaise: number | null; feePaise: number }>;
  const tiers = (row.loyaltyTiers ?? []) as Array<{ minTripsPerMonth: number; commissionPct: number }>;
  return {
    cityId: row.cityId,
    version: row.version,
    commissionPct: Number(row.commissionPct.toString()),
    riderFeeSlabs: slabs.map((s) => ({
      upToPaise: s.upToPaise === null ? null : (s.upToPaise as Paise),
      feePaise: s.feePaise as Paise,
    })),
    loyaltyTiers: tiers,
  };
}
