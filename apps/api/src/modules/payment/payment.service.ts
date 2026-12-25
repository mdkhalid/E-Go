import { Injectable } from "@nestjs/common";
import { ApiError, paise, splitAgreedTotal } from "@e-go/shared";

export type PaymentMethod = "UPI" | "CASH" | "WALLET";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { BookingService } from "../trip/booking.service.js";

type PrismaTx = Parameters<Parameters<PrismaService["$transaction"]>[0]>[0];

interface PartyUser {
  userId: string;
  role: string;
}

@Injectable()
export class PaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingService,
  ) {}

  /**
   * Settle a completed trip at exactly the locked fare (LLD §7).
   * The amount is validated server-side against `agreedFarePaise` — any
   * mismatch is rejected with FARE_LOCKED. Decomposition comes only from the
   * booking's pinned `city_payment_configs` version. Double-entry invariant:
   * Σ debits = Σ credits = locked fare, per booking (nightly reconciliation
   * job lands with ops tooling).
   * UPI is settled by the rider; cash is declared collected by the driver
   * (commission accrues as platform debt against future earnings).
   * Razorpay intent creation is external setup — `gateway_ref` is recorded as passed.
   */
  async pay(
    bookingId: string,
    user: PartyUser,
    input: { method: PaymentMethod; amountPaise: number; gatewayRef?: string | undefined },
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: true, payment: true },
    });
    if (!booking) throw new ApiError("NOT_FOUND", "Booking not found");
    this.bookings.assertParty(booking, user);

    if (input.method === "UPI" && user.role !== "RIDER") {
      throw new ApiError("FORBIDDEN", "Only the rider pays by UPI");
    }
    if (input.method === "CASH" && user.role !== "DRIVER") {
      throw new ApiError("FORBIDDEN", "Only the driver declares cash collected");
    }
    if (booking.payment) {
      return this.toPublic(booking.payment); // idempotent: already settled
    }
    if (booking.status !== "COMPLETED") {
      throw new ApiError("VALIDATION_FAILED", `Cannot pay a booking in status ${booking.status}`);
    }
    if (booking.agreedFarePaise === null) {
      throw new ApiError("FARE_LOCKED", "Booking has no locked fare to pay");
    }
    const locked = Number(booking.agreedFarePaise);
    if (input.amountPaise !== locked) {
      throw new ApiError(
        "FARE_LOCKED",
        `Payment ${input.amountPaise} does not equal the locked fare ${locked} — fare cannot change at trip end`,
      );
    }
    if (!booking.driverId || !booking.driver) {
      throw new ApiError("VALIDATION_FAILED", "Booking has no assigned driver");
    }

    const paymentConfig = await this.bookings.loadPinnedPaymentConfig(
      booking.cityId,
      booking.paymentConfigVersion!,
    );
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const driverMonthlyTrips = await this.prisma.booking.count({
      where: {
        driverId: booking.driverId,
        status: { in: ["COMPLETED", "PAID", "RATED"] },
        createdAt: { gte: monthStart },
      },
    });
    const split = splitAgreedTotal({
      agreedFarePaise: paise(locked),
      config: paymentConfig,
      driverMonthlyTrips,
    });

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          bookingId,
          method: input.method,
          grossPaise: BigInt(locked),
          fareComponentPaise: BigInt(split.fareComponentPaise),
          riderFeePaise: BigInt(split.riderFeePaise),
          commissionPaise: BigInt(split.commissionPaise),
          driverNetPaise: BigInt(split.driverNetPaise),
          paymentConfigVersion: split.paymentConfigVersion,
          status: input.method === "CASH" ? "DECLARED_CASH" : "COMPLETED",
          gatewayRef: input.gatewayRef ?? null,
        },
      });

      const riderAccount = `RIDER:${booking.rider.userId}`;
      const driverAccount = `DRIVER:${booking.driverId}`;
      // Rider funds the locked total (debit), platform+driver receive it (credits).
      await this.appendLedger(tx, riderAccount, {
        bookingId,
        driverId: null,
        debitPaise: BigInt(locked),
        creditPaise: 0n,
        type: "TRIP_CREDIT",
      });
      await this.appendLedger(tx, driverAccount, {
        bookingId,
        driverId: booking.driverId,
        debitPaise: 0n,
        creditPaise: BigInt(split.driverNetPaise),
        type: "TRIP_CREDIT",
      });
      await this.appendLedger(tx, "PLATFORM", {
        bookingId,
        driverId: null,
        debitPaise: 0n,
        creditPaise: BigInt(split.commissionPaise),
        type: "COMMISSION",
      });
      await this.appendLedger(tx, "PLATFORM", {
        bookingId,
        driverId: null,
        debitPaise: 0n,
        creditPaise: BigInt(split.riderFeePaise),
        type: "FEE",
      });

      await tx.booking.update({ where: { id: bookingId }, data: { status: "PAID" } });
      return created;
    });

    return this.toPublic(payment);
  }

  private async appendLedger(
    tx: PrismaTx,
    account: string,
    entry: {
      bookingId: string;
      driverId: string | null;
      debitPaise: bigint;
      creditPaise: bigint;
      type: "TRIP_CREDIT" | "COMMISSION" | "FEE";
    },
  ): Promise<void> {
    const last = await tx.ledgerEntry.findFirst({
      where: { account },
      orderBy: { id: "desc" },
    });
    const prev = last ? Number(last.balanceAfterPaise) : 0;
    const balanceAfter = prev - Number(entry.debitPaise) + Number(entry.creditPaise);
    await tx.ledgerEntry.create({
      data: { account, ...entry, balanceAfterPaise: BigInt(balanceAfter) },
    });
  }

  private toPublic<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
    const convert = (v: unknown): unknown => {
      if (typeof v === "bigint") return Number(v);
      if (Array.isArray(v)) return v.map(convert);
      if (v !== null && typeof v === "object" && !(v instanceof Date)) {
        return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, convert(val)]));
      }
      return v;
    };
    return convert(row) as Record<string, unknown>;
  }
}
