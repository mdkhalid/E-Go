import { Injectable } from "@nestjs/common";
import { createHash, randomInt } from "node:crypto";
import {
  ApiError,
  haversineM,
  validatePaymentConfig,
  type CityPaymentConfig,
  type Paise,
  type VehicleType,
} from "@e-go/shared";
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
    // Trip-start PIN (LLD §6): rider reads it to the driver at pickup. Only the hash is stored.
    const tripPin = String(randomInt(0, 10_000)).padStart(4, "0");
    const tripPinHash = createHash("sha256").update(tripPin).digest("hex");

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
          tripPinHash,
          negotiation: { create: { status: "OPEN", roundNo: 0, expiresAt: negotiationExpiresAt } },
        },
        include: { negotiation: true },
      });
      return created;
    });

    return {
      ...this.toPublic(booking),
      trip_pin: tripPin,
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

  /** Price-lock enforcement (LLD §3): once a fare is agreed it can never be edited. */
  assertFareUnchanged(booking: { agreedFarePaise: bigint | null }): void {
    if (booking.agreedFarePaise !== null) {
      throw new ApiError("FARE_LOCKED", "Fare is locked — it cannot be changed after agreement");
    }
  }

  static hashTripPin(pin: string): string {
    return createHash("sha256").update(pin).digest("hex");
  }

  private async loadBookingForAction(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: true },
    });
    if (!booking) throw new ApiError("NOT_FOUND", "Booking not found");
    this.assertParty(booking, user);
    return booking;
  }

  private assertTransition(actual: string, allowed: readonly string[], action: string): void {
    if (!allowed.includes(actual)) {
      throw new ApiError("VALIDATION_FAILED", `Cannot ${action} a booking in status ${actual}`);
    }
  }

  /** Driver reached the pickup pin (proximity advisory lands with geo presence). */
  async arrive(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.loadBookingForAction(bookingId, user);
    if (user.role !== "DRIVER") throw new ApiError("FORBIDDEN", "Only the assigned driver can mark arrival");
    this.assertTransition(booking.status, ["CONFIRMED"], "mark arrival for");
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: { status: "DRIVER_ARRIVED" },
    });
    return { id: updated.id, status: updated.status };
  }

  /** Start the trip with the rider's PIN (LLD §6). */
  async start(bookingId: string, user: { userId: string; role: string }, pin: string) {
    const booking = await this.loadBookingForAction(bookingId, user);
    if (user.role !== "DRIVER") throw new ApiError("FORBIDDEN", "Only the assigned driver can start the trip");
    this.assertTransition(booking.status, ["CONFIRMED", "DRIVER_ARRIVED"], "start");
    if (!booking.tripPinHash || BookingService.hashTripPin(pin) !== booking.tripPinHash) {
      throw new ApiError("UNAUTHORIZED", "Invalid trip PIN");
    }
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: { status: "IN_PROGRESS" },
    });
    return { id: updated.id, status: updated.status };
  }

  async complete(
    bookingId: string,
    user: { userId: string; role: string },
    actual: { distanceM?: number | undefined; durationS?: number | undefined },
  ) {
    const booking = await this.loadBookingForAction(bookingId, user);
    if (user.role !== "DRIVER") throw new ApiError("FORBIDDEN", "Only the assigned driver can complete the trip");
    this.assertTransition(booking.status, ["IN_PROGRESS"], "complete");
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: "COMPLETED",
        actualDistanceM: actual.distanceM ?? null,
        actualDurationS: actual.durationS ?? null,
      },
    });
    // Fare stays exactly the locked amount whatever the actual distance was (price lock).
    return { id: updated.id, status: updated.status, agreedFarePaise: Number(updated.agreedFarePaise) };
  }

  async cancel(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.loadBookingForAction(bookingId, user);
    this.assertTransition(
      booking.status,
      ["REQUESTED", "NEGOTIATING", "CONFIRMED", "DRIVER_ARRIVED"],
      "cancel",
    );
    const cancelledStatus = user.role === "RIDER" ? "CANCELLED_BY_RIDER" : "CANCELLED_BY_DRIVER";
    const updated = await this.prisma.$transaction(async (tx) => {
      // An open negotiation dies with the booking.
      await tx.negotiation.updateMany({
        where: { bookingId, status: "OPEN" },
        data: { status: "EXPIRED" },
      });
      return tx.booking.update({ where: { id: bookingId }, data: { status: cancelledStatus } });
    });
    return { id: updated.id, status: updated.status };
  }

  /**
   * Rider re-pins pickup before driver arrival (LLD §3 rule 4):
   * ≤ tolerance → fare UNCHANGED; pre-lock big move → re-estimate;
   * post-lock big move → RELOCK_REQUIRED with a new estimate (driver-accept
   * handshake lands with destination-change re-lock; nothing mutates meanwhile).
   */
  async updatePickup(
    bookingId: string,
    user: { userId: string; role: string },
    pickup: BookingPointInput & { distanceM?: number | undefined },
  ) {
    const booking = await this.loadBookingForAction(bookingId, user);
    if (user.role !== "RIDER") throw new ApiError("FORBIDDEN", "Only the rider can update pickup");
    this.assertTransition(booking.status, ["REQUESTED", "NEGOTIATING", "CONFIRMED"], "update pickup for");

    const moveM = haversineM(
      { lat: booking.pickupLat, lng: booking.pickupLng },
      { lat: pickup.lat, lng: pickup.lng },
    );
    const TOLERANCE_M = 300; // LLD §3 default; moves to per-city config (config:city) later.
    const pointData = {
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      pickupLabel: pickup.label,
      pickupLandmark: pickup.landmark ?? null,
      pickupNote: pickup.note ?? null,
      pickupAccuracyM: pickup.accuracyM ?? null,
    };

    if (moveM <= TOLERANCE_M) {
      const updated = await this.prisma.booking.update({ where: { id: bookingId }, data: pointData });
      return { fare_action: "UNCHANGED" as const, move_m: Math.round(moveM), booking: this.toPublic(updated) };
    }

    if (booking.status === "CONFIRMED") {
      // Locked fare: do not mutate anything — surface RELOCK_REQUIRED for the
      // governed driver-accept handshake (fare only changes via that path).
      const estimate = await this.pricing.estimate({
        cityId: booking.cityId,
        vehicleType: booking.vehicleType,
        pickup: { lat: pickup.lat, lng: pickup.lng },
        dropoff: { lat: booking.dropoffLat, lng: booking.dropoffLng },
        distanceM: pickup.distanceM,
      });
      return {
        fare_action: "RELOCK_REQUIRED" as const,
        move_m: Math.round(moveM),
        estimate: {
          sfpPaise: estimate.sfpPaise,
          bandLowPaise: estimate.bandLowPaise,
          bandHighPaise: estimate.bandHighPaise,
          distanceM: estimate.distanceM,
        },
      };
    }

    // Not locked yet: moving a pin before confirmation simply re-estimates (LLD §3 rule 2).
    const estimate = await this.pricing.estimate({
      cityId: booking.cityId,
      vehicleType: booking.vehicleType,
      pickup: { lat: pickup.lat, lng: pickup.lng },
      dropoff: { lat: booking.dropoffLat, lng: booking.dropoffLng },
      distanceM: pickup.distanceM,
    });
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: {
        ...pointData,
        bookedDistanceM: estimate.distanceM,
        sfpPaise: BigInt(estimate.sfpPaise),
        rateCardVersion: estimate.rateCardVersion,
      },
    });
    return {
      fare_action: "RE_ESTIMATED" as const,
      move_m: Math.round(moveM),
      estimate: {
        sfpPaise: estimate.sfpPaise,
        bandLowPaise: estimate.bandLowPaise,
        bandHighPaise: estimate.bandHighPaise,
        distanceM: estimate.distanceM,
      },
      booking: this.toPublic(updated),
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
        return Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => k !== "tripPinHash")
            .map(([k, val]) => [k, convert(val)]),
        );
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
