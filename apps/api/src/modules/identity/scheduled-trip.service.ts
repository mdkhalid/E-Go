import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class ScheduledTripService {
  constructor(private readonly prisma: PrismaService) {}

  /** List scheduled trips for a rider */
  async listScheduledTrips(userId: string) {
    const trips = await this.prisma.scheduledTrip.findMany({
      where: { riderId: userId },
      orderBy: { startAt: "desc" },
    });
    return { trips };
  }

  /** Create a scheduled/recurring trip */
  async createScheduledTrip(userId: string, input: {
    cityId: string;
    vehicleType: string;
    pickupLat: number;
    pickupLng: number;
    pickupLabel?: string;
    dropoffLat: number;
    dropoffLng: number;
    dropoffLabel?: string;
    recurring?: string; // "daily", "weekly", "monthly"
    startAt: Date;
    endAt?: Date;
    status?: string; // "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"
  }) {
    const trip = await this.prisma.scheduledTrip.create({
      data: {
        riderId: userId,
        cityId: input.cityId,
        vehicleType: input.vehicleType,
        pickupLat: input.pickupLat,
        pickupLng: input.pickupLng,
        pickupLabel: input.pickupLabel,
        dropoffLat: input.dropoffLat,
        dropoffLng: input.dropoffLng,
        dropoffLabel: input.dropoffLabel,
        recurring: input.recurring,
        startAt: input.startAt,
        endAt: input.endAt,
        status: input.status ?? "ACTIVE",
      },
    });
    return { trip };
  }

  /** Update a scheduled trip status */
  async updateScheduledTrip(userId: string, tripId: string, status: string) {
    const trip = await this.prisma.scheduledTrip.update({
      where: { id: tripId, riderId: userId },
      data: { status },
    });
    return { trip };
  }
}