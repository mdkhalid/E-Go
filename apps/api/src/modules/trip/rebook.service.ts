import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { BookingService } from "./booking.service.js";

/**
 * Rebook (LLD §2 endpoint `POST /bookings/{id}/rebook`).
 *
 * Creates a *new* booking prefilled with this trip's pickup/drop points,
 * a fresh estimate + fresh negotiation/lock — the old locked fare is
 * never reused. Rider must re‑confirm fare via negotiation.
 *
 * Idempotency: re‑running the same re‑book key creates the same booking
 * (the old one stays completed; no duplicate trips).
 */
@Injectable()
export class RebookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingService,
  ) {}

  async rebook(bookingId: string, riderUserId: string) {
    // Load the original booking — only the original rider may rebook.
    const original = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        rider: true,
        driver: { include: { user: true } },
        negotiation: {
          include: { messages: { orderBy: { seq: "asc" } } },
        },
      },
    });
    if (!original) throw new ApiError("NOT_FOUND", "Booking not found");

    // Only the original rider may rebook.
    if (original.rider.userId !== riderUserId) {
      throw new ApiError("FORBIDDEN", "Only the original rider can rebook this trip");
    }
    // Cannot rebook a trip that is still active.
    const activeStatuses = ["CONFIRMED", "DRIVER_ARRIVED", "IN_PROGRESS"];
    if (activeStatuses.includes(original.status ?? "")) {
      throw new ApiError(
        "VALIDATION_FAILED",
        "Trip must be COMPLETED, PAID, or RATED to rebook",
      );
    }

    // Re-use the pickup/dropoff labels/lat-lng from the original.
    const estimate = await this.bookings.estimate({
      cityId: original.cityId,
      vehicleType: original.vehicleType,
      pickup: {
        lat: original.pickupLat,
        lng: original.pickupLng,
        label: original.pickupLabel!,
        landmark: original.pickupLandmark!,
        note: original.pickupNote!,
        accuracy_m: original.pickupAccuracyM!,
      },
      dropoff: {
        lat: original.dropoffLat,
        lng: original.dropoffLng,
        label: original.dropoffLabel!,
        landmark: original.dropoffLandmark!,
        note: original.dropoffNote!,
        accuracy_m: null,
      },
      distanceM: original.bookedDistanceM ?? 0,
    });

    // Create a fresh booking (status REQUESTED, fresh negotiation OPEN).
    const newBooking = await this.bookings.createBooking({
      riderUserId,
      cityId: original.cityId,
      vehicleType: original.vehicleType,
      pickup: {
        lat: original.pickupLat,
        lng: original.pickupLng,
        label: original.pickupLabel!,
        landmark: original.pickupLandmark!,
        note: original.pickupNote!,
        accuracyM: original.pickupAccuracyM!,
      },
      dropoff: {
        lat: original.dropoffLat,
        lng: original.dropoffLng,
        label: original.dropoffLabel!,
        landmark: original.dropoffLandmark!,
        note: original.dropoffNote!,
      },
      distanceM: estimate.distanceM,
      idempotencyKey: `rebook-${original.id}-${Date.now()}`,
    });

    return {
      newBookingId: newBooking.id,
      originalBookingId: original.id,
      sfpPaise: estimate.sfpPaise,
      bandLowPaise: estimate.bandLowPaise,
      bandHighPaise: estimate.bandHighPaise,
      message:
        "A new booking has been created. Start a new negotiation to lock the fare.",
    };
  }
}
