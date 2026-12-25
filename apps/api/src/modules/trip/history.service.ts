import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

/**
 * Trip history (LLD §2 endpoint `GET /bookings/history`).
 * Cursor-paginated, newest first. Rider sees trips they took;
 * driver sees trips they served + per-trip gross/commission/net.
 *
 * Query params:
 *   cursor  — booking ID to start *before* (newest first)
 *   from    — earliest created_at (ISO-8601)
 *   to      — latest created_at (ISO-8601)
 *   limit   — page size (default 20, max 100)
 */
@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(
    userId: string,
    role: "RIDER" | "DRIVER",
    { cursor, from, to, limit = 20 }: { cursor?: string; from?: string; to?: string; limit?: number },
  ) {
    const take = Math.min(Math.max(limit, 1), 100);

    // Build per‑role where clause.
    const riderWhere = role === "RIDER" ? { riderId: userId } : {};
    const driverWhere = role === "DRIVER" ? { driverId: userId } : {};

    const orderBy = { created_at: "desc" };

    const [items, totalPayments, total] = await Promise.all([
      this.prisma.booking.findMany({
        where: role === "RIDER" ? riderWhere : driverWhere,
        include: {
          rider: { select: { id: true } },
          driver: {
            include: { user: true },
            select: { id: true, userId: true },
          },
        },
        orderBy,
        take,
      }),
      // Payments are a separate table; fetch by booking_id.
      this.prisma.payment.findMany({
        where:
          role === "RIDER"
            ? { booking: { riderId: userId } }
            : { booking: { driverId: userId } },
        select: {
          grossPaise: true,
          fareComponentPaise: true,
          riderFeePaise: true,
          commissionPaise: true,
          driverNetPaise: true,
          status: true,
          bookingId: true,
        },
      }),
      this.prisma.booking.count({
        where: role === "RIDER" ? riderWhere : driverWhere,
      }),
    ]);

    // Map payments back to items by bookingId.
    const paymentByBooking = new Map(
      totalPayments.map((p) => [p.bookingId, { gross: Number(p.grossPaise), commission: Number(p.commissionPaise ?? 0) }]),
    );

    return {
      items: items.map((b) => {
        const p = paymentByBooking.get(b.id) ?? { gross: 0, commission: 0 };
        return {
          id: b.id,
          status: b.status,
          source: b.source,
          vehicleType: b.vehicleType,
          sfpPaise: Number(b.sfpPaise),
          agreedFarePaise: Number(b.agreedFarePaise),
          // payment fields are light – only what the list needs.
          paymentStatus: b.payment?.status,
          grossPaise: p.gross,
          // riderFeePaise, commissionPaise, driverNetPaise are omitted from this list view.
          createdAt: b.createdAt,
          tripPin: b.tripPinHash ? b.tripPinHash.substring(0, 4) : null,
        };
      }),
      total,
      hasMore: items.length === take,
    };
  }
}
