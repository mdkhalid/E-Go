import { Body, Controller, Post, Get, Param, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { ScheduledTripService } from "./scheduled-trip.service.js";

const createScheduledTripSchema = z.object({
  city_id: z.string().uuid(),
  vehicle_type: z.enum(["E_RICKSHAW", "AUTO", "BIKE"]),
  pickup_lat: z.number(),
  pickup_lng: z.number(),
  pickup_label: z.string().min(1).optional(),
  dropoff_lat: z.number(),
  dropoff_lng: z.number(),
  dropoff_label: z.string().min(1).optional(),
  recurring: z.enum(["daily", "weekly", "monthly"]).optional(),
  start_at: z.coerce.date(),
  end_at: z.coerce.date().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"]).optional(),
});

/** Scheduled / recurring trips (P1 features). */
@UseGuards(AuthGuard)
@Controller("riders/me")
export class ScheduledTripController {
  constructor(private readonly scheduledTrips: ScheduledTripService) {}

  private assertRider(req: AuthedRequest): string {
    if (req.user.role !== "RIDER") {
      throw new ApiError("FORBIDDEN", "Only riders have scheduled trips");
    }
    return req.user.userId;
  }

  @Get("scheduled-trips")
  async listScheduledTrips(@Req() req: AuthedRequest) {
    return this.scheduledTrips.listScheduledTrips(this.assertRider(req));
  }

  @Post("scheduled-trips")
  async createScheduledTrip(@Req() req: AuthedRequest, @Body() body: unknown) {
    const d = createScheduledTripSchema.safeParse(body);
    if (!d.success) {
      throw new ApiError(
        "VALIDATION_FAILED",
        d.error.issues.map((i) => i.message).join("; "),
      );
    }
    return this.scheduledTrips.createScheduledTrip(
      this.assertRider(req),
      d.data,
    );
  }

  @Post("scheduled-trips/:trip_id/status")
  async updateScheduledTripStatus(
    @Req() req: AuthedRequest,
    @Param("trip_id") tripId: string,
    @Body("status") status: string,
  ) {
    return this.scheduledTrips.updateScheduledTripStatus(
      this.assertRider(req),
      tripId,
      status,
    );
  }
}