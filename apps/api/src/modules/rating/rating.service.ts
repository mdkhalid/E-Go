import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { BookingService } from "../trip/booking.service.js";

const ALLOWED_TAGS = new Set(["late_pickup_report", "polite", "abused", "no_show_risk"]);

interface PartyUser {
  userId: string;
  role: string;
}

@Injectable()
export class RatingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingService,
  ) {}

  /** Post-trip, both directions (LLD §8). One rating per party per booking. */
  async rate(
    bookingId: string,
    user: PartyUser,
    input: { stars: number; tags: string[]; comment?: string | undefined },
  ) {
    for (const tag of input.tags) {
      if (!ALLOWED_TAGS.has(tag)) {
        throw new ApiError("VALIDATION_FAILED", `Unknown rating tag: ${tag}`);
      }
    }
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: true },
    });
    if (!booking) throw new ApiError("NOT_FOUND", "Booking not found");
    this.bookings.assertParty(booking, user);
    if (!["PAID", "RATED"].includes(booking.status)) {
      throw new ApiError("VALIDATION_FAILED", "Trip must be paid before it can be rated");
    }
    if (!booking.driver) throw new ApiError("VALIDATION_FAILED", "Booking has no driver to rate");

    const existing = await this.prisma.rating.findUnique({
      where: { bookingId_raterId: { bookingId, raterId: user.userId } },
    });
    if (existing) {
      throw new ApiError("VALIDATION_FAILED", "You have already rated this trip");
    }

    const rateeId = user.role === "RIDER" ? booking.driver.userId : booking.rider.userId;
    const role = user.role === "RIDER" ? "RIDER" : "DRIVER";

    const created = await this.prisma.$transaction(async (tx) => {
      const rating = await tx.rating.create({
        data: {
          bookingId,
          raterId: user.userId,
          rateeId,
          role,
          stars: input.stars,
          tags: input.tags,
          comment: input.comment ?? null,
        },
      });
      const count = await tx.rating.count({ where: { bookingId } });
      if (count >= 2 && booking.status === "PAID") {
        await tx.booking.update({ where: { id: bookingId }, data: { status: "RATED" } });
      }
      return rating;
    });

    return { ...created, tags: created.tags };
  }
}
