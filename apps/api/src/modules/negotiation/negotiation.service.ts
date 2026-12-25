import { Injectable } from "@nestjs/common";
import {
  ApiError,
  evaluateAccept,
  evaluateOffer,
  paise,
  roundPaise,
  splitAgreedTotal,
  type Actor,
  type NegotiationState,
  type Paise,
} from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { RealtimeEvents, RealtimeService } from "../../shared/realtime/realtime.service.js";
import { BookingService, DEFAULT_NEGOTIATION_CONFIG } from "../trip/booking.service.js";

interface PartyUser {
  userId: string;
  role: string;
}

const CONFIG = DEFAULT_NEGOTIATION_CONFIG;

@Injectable()
export class NegotiationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingService,
    private readonly realtime: RealtimeService,
  ) {}

  async getNegotiation(id: string, user: PartyUser) {
    const negotiation = await this.loadWithBooking(id);
    this.assertCanAct(negotiation.booking, user);
    return {
      id: negotiation.id,
      bookingId: negotiation.bookingId,
      status: negotiation.status,
      roundNo: negotiation.roundNo,
      currentOfferPaise: negotiation.currentOfferPaise ? Number(negotiation.currentOfferPaise) : null,
      offeredBy: negotiation.offeredBy,
      expiresAt: negotiation.expiresAt,
      bookingStatus: negotiation.booking.status,
      agreedFarePaise: negotiation.booking.agreedFarePaise
        ? Number(negotiation.booking.agreedFarePaise)
        : null,
      messages: negotiation.messages.map((m) => ({
        ...m,
        amountPaise: m.amountPaise ? Number(m.amountPaise) : null,
      })),
    };
  }

  async offer(id: string, user: PartyUser, amountPaiseInput: number) {
    const negotiation = await this.loadWithBooking(id);
    const actor = await this.resolveActor(negotiation.booking, user);
    const amount: Paise = paise(amountPaiseInput);
    const nowMs = Date.now();

    let next: NegotiationState;
    try {
      next = evaluateOffer({
        state: await this.toState(negotiation),
        actor,
        amountPaise: amount,
        estimate: await this.bandFor(negotiation.booking),
        config: CONFIG,
        nowMs,
      });
    } catch (err) {
      await this.expireIfNeeded(negotiation, err);
      throw err;
    }

    let savedSeq = 0;
    const saved = await this.prisma.$transaction(async (tx) => {
      const seq = (await tx.negotiationMessage.count({ where: { negotiationId: id } })) + 1;
      savedSeq = seq;
      const updated = await tx.negotiation.update({
        where: { id },
        data: {
          status: "OPEN",
          roundNo: next.roundNo,
          currentOfferPaise: BigInt(next.currentOfferPaise!),
          offeredBy: next.offeredBy === "rider" ? "RIDER" : "DRIVER",
          // Remember which driver quoted, so a rider-accept can claim that driver (broadcast).
          ...(actor === "driver"
            ? { offeredByDriverId: await this.driverProfileIdFor(user) }
            : {}),
        },
      });
      await tx.negotiationMessage.create({
        data: {
          negotiationId: id,
          seq,
          actor: actor === "rider" ? "RIDER" : "DRIVER",
          kind: seq === 1 ? "QUOTE" : "COUNTER",
          amountPaise: BigInt(amount),
        },
      });
      return updated;
    });

    const payload = {
      negotiationId: saved.id,
      bookingId: negotiation.bookingId,
      seq: savedSeq,
      status: saved.status,
      roundNo: saved.roundNo,
      currentOfferPaise: Number(saved.currentOfferPaise),
      offeredBy: saved.offeredBy,
      actor,
    };
    this.realtime.emitToBooking(negotiation.bookingId, RealtimeEvents.NEGOTIATION_OFFER, payload);

    return {
      id: saved.id,
      seq: savedSeq,
      status: saved.status,
      roundNo: saved.roundNo,
      currentOfferPaise: Number(saved.currentOfferPaise),
      offeredBy: saved.offeredBy,
    };
  }

  /**
   * Accept = price-lock moment (LLD §3/§4): in one transaction the booking
   * (and driver, for broadcast) is claimed under a conditional update and
   * `agreedFarePaise` + `fareLockedAt` are written. From here the fare is
   * immutable — no later API path may change it (FARE_LOCKED).
   */
  async accept(id: string, user: PartyUser) {
    const negotiation = await this.loadWithBooking(id);
    const actor = await this.resolveActor(negotiation.booking, user);
    const nowMs = Date.now();

    let accepted;
    try {
      accepted = evaluateAccept({ state: await this.toState(negotiation), actor, nowMs });
    } catch (err) {
      await this.expireIfNeeded(negotiation, err);
      throw err;
    }
    const lockedFare: Paise = accepted.lockedFarePaise;

    // The locked total must decompose cleanly under the booking's pinned
    // payment config (fare component + rider fee) — otherwise reject the lock.
    const paymentConfig = await this.bookings.loadPinnedPaymentConfig(
      negotiation.booking.cityId,
      negotiation.booking.paymentConfigVersion!,
    );
    splitAgreedTotal({ agreedFarePaise: lockedFare, config: paymentConfig });

    // Who is being locked in? The accepting driver themself, or (rider accepting
    // the driver's quote) the driver who made the current offer.
    let driverProfileId: string | null;
    if (actor === "driver") {
      driverProfileId = await this.driverProfileIdFor(user);
    } else {
      driverProfileId = negotiation.offeredByDriverId ?? negotiation.booking.driverId ?? null;
      if (!driverProfileId) {
        throw new ApiError("VALIDATION_FAILED", "No driver offer to accept");
      }
      const offeringDriver = await this.prisma.driver.findUnique({
        where: { id: driverProfileId },
      });
      if (!offeringDriver || offeringDriver.approvalStatus !== "APPROVED") {
        throw new ApiError("FORBIDDEN", "Offering driver is not approved for trips");
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.booking.updateMany({
        where: {
          id: negotiation.bookingId,
          status: "NEGOTIATING",
          driverId: negotiation.booking.driverId,
        },
        data: {
          status: "CONFIRMED",
          driverId: driverProfileId,
          agreedFarePaise: BigInt(lockedFare),
          fareLockedAt: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new ApiError("DRIVER_TAKEN", "This trip was already accepted by another driver", true);
      }
      const seq = (await tx.negotiationMessage.count({ where: { negotiationId: id } })) + 1;
      await tx.negotiation.update({
        where: { id },
        data: { status: "ACCEPTED" },
      });
      await tx.negotiationMessage.create({
        data: {
          negotiationId: id,
          seq,
          actor: actor === "rider" ? "RIDER" : "DRIVER",
          kind: "ACCEPT",
          amountPaise: BigInt(lockedFare),
        },
      });
      return tx.booking.findUniqueOrThrow({ where: { id: negotiation.bookingId } });
    });

    this.realtime.emitToBooking(
      negotiation.bookingId,
      RealtimeEvents.NEGOTIATION_ACCEPTED,
      {
        negotiationId: id,
        bookingId: result.id,
        status: "ACCEPTED",
        bookingStatus: result.status,
        driverId: result.driverId,
        lockedFarePaise: Number(result.agreedFarePaise),
        fareLockedAt: result.fareLockedAt,
        actor,
      },
    );

    return {
      negotiationId: id,
      status: "ACCEPTED",
      bookingId: result.id,
      bookingStatus: result.status,
      driverId: result.driverId,
      lockedFarePaise: Number(result.agreedFarePaise),
      fareLockedAt: result.fareLockedAt,
    };
  }

  async reject(id: string, user: PartyUser) {
    const negotiation = await this.loadWithBooking(id);
    const actor = await this.resolveActor(negotiation.booking, user);
    const nowMs = Date.now();
    try {
      // Reuse offer-state assertions (open + unexpired) via accept's guard path:
      // a party may reject only while the negotiation is OPEN.
      const state = await this.toState(negotiation);
      if (state.status !== "OPEN") {
        throw new ApiError("NEGOTIATION_CLOSED", `Negotiation is ${state.status}`);
      }
      if (nowMs > state.expiresAtMs || (state.offerExpiresAtMs !== null && nowMs > state.offerExpiresAtMs)) {
        throw new ApiError("NEGOTIATION_EXPIRED", "Negotiation window has expired", true);
      }
    } catch (err) {
      await this.expireIfNeeded(negotiation, err);
      throw err;
    }

    await this.prisma.$transaction(async (tx) => {
      const seq = (await tx.negotiationMessage.count({ where: { negotiationId: id } })) + 1;
      await tx.negotiation.update({ where: { id }, data: { status: "REJECTED" } });
      await tx.booking.update({
        where: { id: negotiation.bookingId },
        data: { status: "EXPIRED" },
      });
      await tx.negotiationMessage.create({
        data: {
          negotiationId: id,
          seq,
          actor: actor === "rider" ? "RIDER" : "DRIVER",
          kind: "REJECT",
          amountPaise: negotiation.currentOfferPaise,
        },
      });
    });

    this.realtime.emitToBooking(negotiation.bookingId, RealtimeEvents.NEGOTIATION_REJECTED, {
      negotiationId: id,
      bookingId: negotiation.bookingId,
      status: "REJECTED",
      bookingStatus: "EXPIRED",
      actor,
    });

    return { id, status: "REJECTED", bookingId: negotiation.bookingId, bookingStatus: "EXPIRED" };
  }

  // --- helpers ---

  private async loadWithBooking(id: string) {
    const negotiation = await this.prisma.negotiation.findUnique({
      where: { id },
      include: {
        booking: { include: { rider: true, driver: true } },
        messages: { orderBy: { seq: "asc" } },
      },
    });
    if (!negotiation) throw new ApiError("NOT_FOUND", "Negotiation not found");
    return negotiation;
  }

  private assertCanAct(
    booking: { rider: { userId: string }; driver: { userId: string } | null },
    user: PartyUser,
  ): void {
    // Broadcast bookings (no driver yet) may be viewed/acted on by any driver user;
    // party strictness applies to chat/trip actions after confirmation.
    if (user.role === "RIDER" && booking.rider.userId === user.userId) return;
    if (user.role === "DRIVER") return;
    throw new ApiError("FORBIDDEN", "Only the booking parties can negotiate");
  }

  private async resolveActor(
    booking: { rider: { userId: string }; driver: { userId: string } | null; driverId: string | null },
    user: PartyUser,
  ): Promise<Actor> {
    if (user.role === "RIDER" && booking.rider.userId === user.userId) return "rider";
    if (user.role === "DRIVER") {
      // Direct bookings are only negotiable by the assigned driver; broadcast
      // bookings (driverId null) may be quoted by any approved driver.
      if (booking.driverId) {
        const driver = await this.prisma.driver.findUnique({ where: { userId: user.userId } });
        if (!driver || driver.id !== booking.driverId) {
          throw new ApiError("FORBIDDEN", "This direct trip is for another driver");
        }
      }
      return "driver";
    }
    throw new ApiError("FORBIDDEN", "Only the booking parties can negotiate");
  }

  private async driverProfileIdFor(user: PartyUser): Promise<string> {
    const driver = await this.prisma.driver.findUnique({ where: { userId: user.userId } });
    if (!driver) throw new ApiError("FORBIDDEN", "Driver profile not found — complete onboarding first");
    if (driver.approvalStatus !== "APPROVED") {
      throw new ApiError("FORBIDDEN", "Driver is not approved for trips yet");
    }
    return driver.id;
  }

  private async toState(negotiation: {
    status: string;
    roundNo: number;
    currentOfferPaise: bigint | null;
    offeredBy: string | null;
    expiresAt: Date;
    messages: Array<{ createdAt: Date }>;
  }): Promise<NegotiationState> {
    const last = negotiation.messages[negotiation.messages.length - 1];
    return {
      status: negotiation.status as NegotiationState["status"],
      roundNo: negotiation.roundNo,
      currentOfferPaise: negotiation.currentOfferPaise ? paise(Number(negotiation.currentOfferPaise)) : null,
      offeredBy:
        negotiation.offeredBy === "RIDER"
          ? "rider"
          : negotiation.offeredBy === "DRIVER"
            ? "driver"
            : null,
      expiresAtMs: negotiation.expiresAt.getTime(),
      offerExpiresAtMs: last ? last.createdAt.getTime() + CONFIG.offerValiditySeconds * 1000 : null,
    };
  }

  private async bandFor(booking: {
    cityId: string;
    vehicleType: "E_RICKSHAW" | "AUTO" | "BIKE";
    rateCardVersion: number | null;
    sfpPaise: bigint | null;
  }): Promise<{ bandLowPaise: Paise; bandHighPaise: Paise }> {
    if (!booking.sfpPaise || booking.rateCardVersion === null) {
      throw new ApiError("VALIDATION_FAILED", "Booking has no pinned estimate to negotiate against");
    }
    const card = await this.prisma.rateCard.findUnique({
      where: {
        cityId_vehicleType_version: {
          cityId: booking.cityId,
          vehicleType: booking.vehicleType,
          version: booking.rateCardVersion,
        },
      },
    });
    if (!card) throw new ApiError("CONFIG_MISSING", "Pinned rate card version no longer exists", true);
    const sfp = Number(booking.sfpPaise);
    return {
      bandLowPaise: roundPaise(sfp * Number(card.bandLowPct.toString())),
      bandHighPaise: roundPaise(sfp * Number(card.bandHighPct.toString())),
    };
  }

  private async expireIfNeeded(
    negotiation: { id: string; bookingId: string },
    err: unknown,
  ): Promise<void> {
    if (err instanceof ApiError && err.code === "NEGOTIATION_EXPIRED") {
      await this.prisma.negotiation.update({
        where: { id: negotiation.id },
        data: { status: "EXPIRED" },
      }).catch(() => undefined);
      this.realtime.emitToBooking(negotiation.bookingId, RealtimeEvents.NEGOTIATION_EXPIRED, {
        negotiationId: negotiation.id,
        bookingId: negotiation.bookingId,
        status: "EXPIRED",
      });
    }
  }
}
