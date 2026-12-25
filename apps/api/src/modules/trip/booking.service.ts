import { Injectable } from "@nestjs/common";
import { createHash, randomInt } from "node:crypto";
import {
  ApiError,
  haversineM,
  splitAgreedTotal,
  validatePaymentConfig,
  type CityPaymentConfig,
  type Paise,
  type VehicleType,
} from "@e-go/shared";
import { PricingService } from "../pricing/pricing.service.js";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { RealtimeEvents, RealtimeService } from "../../shared/realtime/realtime.service.js";
import { RealtimeEvents as RE } from "../../shared/realtime/realtime.service.js";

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
    private readonly realtime: RealtimeService,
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

  /** Expose pricing.estimate for use by other services (e.g. rebook). */
  async estimate(input: {
    cityId: string;
    vehicleType: VehicleType;
    pickup: { lat: number; lng: number; label: string; landmark?: string | undefined; note?: string | undefined; accuracy_m?: number | undefined };
    dropoff: { lat: number; lng: number; label: string; landmark?: string | undefined; note?: string | undefined; accuracy_m?: number | undefined };
    distanceM?: number | undefined;
  }): Promise<{ sfpPaise: number; bandLowPaise: number; bandHighPaise: number; distanceM: number }> {
    return this.pricing.estimate({
      cityId: input.cityId,
      vehicleType: input.vehicleType,
      pickup: input.pickup,
      dropoff: input.dropoff,
      distanceM: input.distanceM,
    });
  }

  private assertTransition(actual: string, allowed: readonly string[], action: string): void {
    if (!allowed.includes(actual)) {
      throw new ApiError("VALIDATION_FAILED", `Cannot ${action} a booking in status ${actual}`);
    }
  }

  private emitTripStatus(
    bookingId: string,
    status: string,
    extra?: Record<string, unknown>,
  ): void {
    this.realtime.emitToBooking(bookingId, RealtimeEvents.TRIP_STATUS, {
      bookingId,
      status,
      ...extra,
    });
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
    this.emitTripStatus(updated.id, updated.status);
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
    this.emitTripStatus(updated.id, updated.status);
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
        completedAt: new Date(),
        actualDistanceM: actual.distanceM ?? null,
        actualDurationS: actual.durationS ?? null,
      },
    });
    // Fare stays exactly the locked amount whatever the actual distance was (price lock).
    this.emitTripStatus(updated.id, updated.status, {
      agreedFarePaise: Number(updated.agreedFarePaise),
    });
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
    this.emitTripStatus(updated.id, updated.status);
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
      this.realtime.emitToBooking(bookingId, RealtimeEvents.TRIP_PICKUP_UPDATED, {
        bookingId,
        fare_action: "UNCHANGED",
        move_m: Math.round(moveM),
        pickup: { lat: pickup.lat, lng: pickup.lng, label: pickup.label },
      });
      return { fare_action: "UNCHANGED" as const, move_m: Math.round(moveM), booking: this.toPublic(updated) };
    }

    if (booking.status === "CONFIRMED") {
      // Locked fare: do not mutate anything — park a pending change and surface
      // RELOCK_REQUIRED. The fare only moves when the driver accepts it.
      const pending = await this.initPendingFareChange(booking, user, "PICKUP", pickup, {
        basisPickup: { lat: pickup.lat, lng: pickup.lng },
        basisDropoff: { lat: booking.dropoffLat, lng: booking.dropoffLng },
        distanceM: pickup.distanceM,
      });
      return { ...pending, move_m: Math.round(moveM) };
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
    this.realtime.emitToBooking(bookingId, RealtimeEvents.TRIP_PICKUP_UPDATED, {
      bookingId,
      fare_action: "RE_ESTIMATED",
      move_m: Math.round(moveM),
      pickup: { lat: pickup.lat, lng: pickup.lng, label: pickup.label },
      sfpPaise: estimate.sfpPaise,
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

  /**
   * Mid-trip destination change (LLD §3 Price-Lock exception a): propose a new
   * dropoff + new standard fare. Nothing changes until the OTHER party accepts
   * via acceptFareChange; on reject the original destination and fare stand.
   */
  async changeDestination(
    bookingId: string,
    user: { userId: string; role: string },
    dropoff: BookingPointInput & { distanceM?: number | undefined },
  ) {
    const booking = await this.loadBookingForAction(bookingId, user);
    this.assertTransition(booking.status, ["IN_PROGRESS"], "change destination for");
    return this.initPendingFareChange(booking, user, "DESTINATION", dropoff, {
      basisPickup: { lat: booking.pickupLat, lng: booking.pickupLng },
      basisDropoff: { lat: dropoff.lat, lng: dropoff.lng },
      distanceM: dropoff.distanceM,
    });
  }

  /** Accept a pending fare change — the ONLY post-lock path that may move the fare. */
  async acceptFareChange(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.loadBookingForAction(bookingId, user);
    await this.assertPendingLive(booking);
    if (booking.pendingInitiatedByUserId === user.userId) {
      throw new ApiError("FORBIDDEN", "Waiting for the other party to accept this change");
    }
    // assertPendingLive guarantees the pending fields are set.
    const pointData =
      booking.pendingChangeType === "DESTINATION"
        ? {
            dropoffLat: booking.pendingLat!,
            dropoffLng: booking.pendingLng!,
            dropoffLabel: booking.pendingLabel!,
            dropoffLandmark: booking.pendingLandmark,
            dropoffNote: booking.pendingNote,
          }
        : {
            pickupLat: booking.pendingLat!,
            pickupLng: booking.pendingLng!,
            pickupLabel: booking.pendingLabel!,
            pickupLandmark: booking.pendingLandmark,
            pickupNote: booking.pendingNote,
          };
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: {
        ...pointData,
        agreedFarePaise: booking.pendingFarePaise,
        bookedDistanceM: booking.pendingDistanceM,
        ...this.clearPendingData(),
      },
    });
    this.realtime.emitToBooking(updated.id, RealtimeEvents.TRIP_FARE_CHANGE, {
      bookingId: updated.id,
      fare_action: "RELOCKED",
      agreedFarePaise: Number(updated.agreedFarePaise),
      status: updated.status,
    });
    return {
      fare_action: "RELOCKED" as const,
      bookingId: updated.id,
      agreedFarePaise: Number(updated.agreedFarePaise),
      status: updated.status,
    };
  }

  /** Reject a pending fare change: original destination/pickup and fare stand. */
  async rejectFareChange(bookingId: string, user: { userId: string; role: string }) {
    const booking = await this.loadBookingForAction(bookingId, user);
    await this.assertPendingLive(booking);
    if (booking.pendingInitiatedByUserId === user.userId) {
      throw new ApiError("FORBIDDEN", "The initiator cannot reject their own proposal");
    }
    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: { ...this.clearPendingData() },
    });
    this.realtime.emitToBooking(updated.id, RealtimeEvents.TRIP_FARE_CHANGE, {
      bookingId: updated.id,
      fare_action: "REJECTED",
      agreedFarePaise: updated.agreedFarePaise ? Number(updated.agreedFarePaise) : null,
      status: updated.status,
    });
    return {
      fare_action: "REJECTED" as const,
      bookingId: updated.id,
      agreedFarePaise: updated.agreedFarePaise ? Number(updated.agreedFarePaise) : null,
      status: updated.status,
    };
  }

  private clearPendingData() {
    return {
      pendingChangeType: null,
      pendingLat: null,
      pendingLng: null,
      pendingLabel: null,
      pendingLandmark: null,
      pendingNote: null,
      pendingFarePaise: null,
      pendingDistanceM: null,
      pendingInitiatedByUserId: null,
      pendingExpiresAt: null,
    };
  }

  private async assertPendingLive(booking: {
    id: string;
    pendingChangeType: string | null;
    pendingExpiresAt: Date | null;
  }): Promise<void> {
    if (!booking.pendingChangeType) {
      throw new ApiError("VALIDATION_FAILED", "No fare change is awaiting acceptance");
    }
    if (booking.pendingExpiresAt && booking.pendingExpiresAt.getTime() < Date.now()) {
      await this.prisma.booking.update({ where: { id: booking.id }, data: { ...this.clearPendingData() } });
      throw new ApiError("VALIDATION_FAILED", "Fare change proposal expired — original trip stands", true);
    }
  }

  private async initPendingFareChange(
    booking: {
      id: string;
      cityId: string;
      vehicleType: VehicleType;
      paymentConfigVersion: number | null;
      pendingChangeType: string | null;
      pendingExpiresAt: Date | null;
    },
    user: { userId: string; role: string },
    type: "DESTINATION" | "PICKUP",
    point: BookingPointInput,
    basis: {
      basisPickup: { lat: number; lng: number };
      basisDropoff: { lat: number; lng: number };
      distanceM?: number | undefined;
    },
  ) {
    if (booking.pendingChangeType && booking.pendingExpiresAt && booking.pendingExpiresAt.getTime() >= Date.now()) {
      throw new ApiError("VALIDATION_FAILED", "A fare change is already awaiting the other party");
    }
    const estimate = await this.pricing.estimate({
      cityId: booking.cityId,
      vehicleType: booking.vehicleType,
      pickup: basis.basisPickup,
      dropoff: basis.basisDropoff,
      distanceM: basis.distanceM,
    });
    // The proposed new total must decompose under the pinned config (LLD §7).
    const paymentConfig = await this.loadPinnedPaymentConfig(booking.cityId, booking.paymentConfigVersion!);
    splitAgreedTotal({ agreedFarePaise: estimate.sfpPaise, config: paymentConfig });

    const expiresAt = new Date(Date.now() + 120_000);
    const claimed = await this.prisma.booking.updateMany({
      where: { id: booking.id, pendingChangeType: null },
      data: {
        pendingChangeType: type,
        pendingLat: point.lat,
        pendingLng: point.lng,
        pendingLabel: point.label,
        pendingLandmark: point.landmark ?? null,
        pendingNote: point.note ?? null,
        pendingFarePaise: BigInt(estimate.sfpPaise),
        pendingDistanceM: estimate.distanceM,
        pendingInitiatedByUserId: user.userId,
        pendingExpiresAt: expiresAt,
      },
    });
    // An expired pending row blocks the null-guard; clear it and retry once.
    if (claimed.count === 0 && booking.pendingChangeType) {
      await this.prisma.booking.update({ where: { id: booking.id }, data: { ...this.clearPendingData() } });
      const retry = await this.prisma.booking.update({
        where: { id: booking.id },
        data: {
          pendingChangeType: type,
          pendingLat: point.lat,
          pendingLng: point.lng,
          pendingLabel: point.label,
          pendingLandmark: point.landmark ?? null,
          pendingNote: point.note ?? null,
          pendingFarePaise: BigInt(estimate.sfpPaise),
          pendingDistanceM: estimate.distanceM,
          pendingInitiatedByUserId: user.userId,
          pendingExpiresAt: expiresAt,
        },
      });
      void retry;
    } else if (claimed.count === 0) {
      throw new ApiError("VALIDATION_FAILED", "A fare change is already awaiting the other party");
    }

    this.realtime.emitToBooking(booking.id, RealtimeEvents.TRIP_FARE_CHANGE, {
      bookingId: booking.id,
      fare_action: type === "DESTINATION" ? "DESTINATION_CHANGE_PROPOSED" : "RELOCK_REQUIRED",
      changeType: type,
      pendingFarePaise: estimate.sfpPaise,
      pendingExpiresAt: expiresAt,
    });
    return {
      fare_action: (type === "DESTINATION" ? "DESTINATION_CHANGE_PROPOSED" : "RELOCK_REQUIRED") as
        | "DESTINATION_CHANGE_PROPOSED"
        | "RELOCK_REQUIRED",
      estimate: {
        sfpPaise: estimate.sfpPaise,
        bandLowPaise: estimate.bandLowPaise,
        bandHighPaise: estimate.bandHighPaise,
        distanceM: estimate.distanceM,
      },
      pendingFarePaise: estimate.sfpPaise,
      pendingExpiresAt: expiresAt,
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
