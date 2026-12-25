import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { RealtimeEvents, RealtimeService } from "../../shared/realtime/realtime.service.js";
import { BookingService } from "./booking.service.js";
import { DevMaskedNumberProvider } from "./masked-number.provider.js";

export const PRESET_MESSAGES = [
  "Reached pickup",
  "2 min away",
  "At the gate",
  "Inside — coming out",
  "Please come to the gate",
] as const;

const GRACE_MS = 15 * 60_000;
const OPEN_STATUSES = new Set(["CONFIRMED", "DRIVER_ARRIVED", "IN_PROGRESS"]);

/**
 * Communication access window (LLD §7A): opens at CONFIRMED, active through
 * IN_PROGRESS, plus a 15-minute grace after COMPLETED, then closes (chat
 * read-only history; masked number recycled).
 */
export function isCommsWindowOpen(
  status: string,
  completedAt: Date | null,
  nowMs: number,
): boolean {
  if (OPEN_STATUSES.has(status)) return true;
  if (completedAt && ["COMPLETED", "PAID", "RATED"].includes(status)) {
    return nowMs - completedAt.getTime() <= GRACE_MS;
  }
  return false;
}

interface PartyUser {
  userId: string;
  role: string;
}

const MAX_MESSAGES_PER_MINUTE = 30;

@Injectable()
export class CommsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingService,
    private readonly maskedProvider: DevMaskedNumberProvider,
    private readonly realtime: RealtimeService,
  ) {}

  private async loadPartyBooking(bookingId: string, user: PartyUser) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: true },
    });
    if (!booking) throw new ApiError("NOT_FOUND", "Booking not found");
    this.bookings.assertParty(booking, user);
    return booking;
  }

  private async assertWindowOpen(booking: { status: string; completedAt: Date | null }) {
    if (!isCommsWindowOpen(booking.status, booking.completedAt, Date.now())) {
      throw new ApiError(
        "VALIDATION_FAILED",
        "Chat/calls open once the trip is confirmed and close 15 minutes after completion",
      );
    }
  }

  /** Recycle masked numbers whose booking grace has passed (lazy sweep on use). */
  private async releaseStaleCallSessions(bookingId: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || !booking.completedAt) return;
    if (Date.now() - booking.completedAt.getTime() > GRACE_MS) {
      await this.prisma.callSession.updateMany({
        where: { bookingId, status: { in: ["LEASED", "ACTIVE"] } },
        data: { status: "RELEASED", endedAt: new Date() },
      });
    }
  }

  async listMessages(bookingId: string, user: PartyUser, afterSeq = 0) {
    const booking = await this.loadPartyBooking(bookingId, user);
    void booking;
    const messages = await this.prisma.chatMessage.findMany({
      where: { bookingId, seq: { gt: afterSeq } },
      orderBy: { seq: "asc" },
    });
    return {
      bookingId,
      messages: messages.map((m) => ({
        id: m.id,
        senderId: m.senderId,
        kind: m.kind,
        body: m.body,
        seq: m.seq,
        clientMsgId: m.clientMsgId,
        createdAt: m.createdAt,
      })),
    };
  }

  async sendMessage(
    bookingId: string,
    user: PartyUser,
    input: { kind: "TEXT" | "PRESET"; body: string; clientMsgId: string },
  ) {
    const booking = await this.loadPartyBooking(bookingId, user);
    await this.assertWindowOpen(booking);

    // Idempotent send: replaying the same client_msg_id returns the stored row.
    const existing = await this.prisma.chatMessage.findUnique({
      where: { bookingId_clientMsgId: { bookingId, clientMsgId: input.clientMsgId } },
    });
    if (existing) return { ...existing };

    if (input.kind === "PRESET" && !(PRESET_MESSAGES as readonly string[]).includes(input.body)) {
      throw new ApiError(
        "VALIDATION_FAILED",
        `Preset must be one of: ${PRESET_MESSAGES.join(", ")}`,
      );
    }

    const since = new Date(Date.now() - 60_000);
    const recent = await this.prisma.chatMessage.count({
      where: { bookingId, senderId: user.userId, createdAt: { gte: since } },
    });
    if (recent >= MAX_MESSAGES_PER_MINUTE) {
      throw new ApiError("RATE_LIMITED", "Sending too fast — please wait a moment", true);
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const seq = (await tx.chatMessage.count({ where: { bookingId } })) + 1;
        return tx.chatMessage.create({
          data: {
            bookingId,
            senderId: user.userId,
            kind: input.kind,
            body: input.body,
            seq,
            clientMsgId: input.clientMsgId,
          },
        });
      });
      // Persisted first, pushed second (LLD §7A). Idempotent replays above
      // return the stored row without re-emitting — it was pushed on creation.
      this.realtime.emitToBooking(bookingId, RealtimeEvents.CHAT_MESSAGE, {
        id: created.id,
        senderId: created.senderId,
        kind: created.kind,
        body: created.body,
        seq: created.seq,
        clientMsgId: created.clientMsgId,
        createdAt: created.createdAt,
      });
      return created;
    } catch {
      // Concurrent duplicate client_msg_id: return the winner's row.
      const raced = await this.prisma.chatMessage.findUnique({
        where: { bookingId_clientMsgId: { bookingId, clientMsgId: input.clientMsgId } },
      });
      if (raced) return raced;
      throw new ApiError("VALIDATION_FAILED", "Could not send message");
    }
  }

  /** Lease (or reuse) the booking's masked number. Real numbers never leave the provider. */
  async startCall(bookingId: string, user: PartyUser) {
    const booking = await this.loadPartyBooking(bookingId, user);
    await this.assertWindowOpen(booking);
    await this.releaseStaleCallSessions(bookingId);

    const existing = await this.prisma.callSession.findFirst({
      where: { bookingId, status: { in: ["LEASED", "ACTIVE"] } },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return {
        callSessionId: existing.id,
        maskedNumber: existing.maskedNumber,
        status: existing.status,
      };
    }

    const activeLeases = await this.prisma.callSession.count({
      where: { status: { in: ["LEASED", "ACTIVE"] } },
    });
    const maskedNumber = await this.maskedProvider.lease(bookingId, activeLeases);
    const session = await this.prisma.callSession.create({
      data: {
        bookingId,
        callerId: user.userId,
        maskedNumber,
        status: "ACTIVE",
        startedAt: new Date(),
      },
    });
    return { callSessionId: session.id, maskedNumber: session.maskedNumber, status: session.status };
  }

  async endCall(bookingId: string, user: PartyUser, callSessionId: string) {
    await this.loadPartyBooking(bookingId, user);
    const session = await this.prisma.callSession.findFirst({
      where: { id: callSessionId, bookingId },
    });
    if (!session) throw new ApiError("NOT_FOUND", "Call session not found");
    const updated = await this.prisma.callSession.update({
      where: { id: session.id },
      data: { status: "ENDED", endedAt: new Date() },
    });
    return { callSessionId: updated.id, status: updated.status };
  }
}
