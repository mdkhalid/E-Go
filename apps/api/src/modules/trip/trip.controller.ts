import { Body, Controller, Get, Post, Query, Param, Req, UseGuards, Headers } from "@nestjs/common";
import { ApiError, latLngSchema, vehicleTypeSchema } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { BookingService } from "./booking.service.js";
import { HistoryService } from "./history.service.js";
import { RebookService } from "./rebook.service.js";

const pointSchema = latLngSchema.extend({
  label: z.string().min(1),
  landmark: z.string().optional(),
  note: z.string().optional(),
  accuracy_m: z.number().nonnegative().optional(),
});

const createBookingSchema = z.object({
  city_id: z.string().uuid(),
  vehicle_type: vehicleTypeSchema,
  pickup: pointSchema,
  dropoff: pointSchema,
  distance_m: z.number().positive().optional(),
  driver_id: z.string().uuid().optional(),
});

/** Booking creation + reads (LLD §2). Trip lifecycle + history + rebook. */
@UseGuards(AuthGuard)
@Controller("bookings")
export class TripController {
  constructor(
    private readonly bookings: BookingService,
    private readonly historySvc: HistoryService,
    private readonly rebookSvc: RebookService,
  ) {}

  @Post()
  async create(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    if (req.user.role !== "RIDER") {
      throw new ApiError("FORBIDDEN", "Only riders can create bookings");
    }
    const parsed = createBookingSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    const d = parsed.data;
    return this.bookings.createBooking({
      riderUserId: req.user.userId,
      cityId: d.city_id,
      vehicleType: d.vehicle_type,
      pickup: {
        lat: d.pickup.lat,
        lng: d.pickup.lng,
        label: d.pickup.label,
        landmark: d.pickup.landmark,
        note: d.pickup.note,
        accuracyM: d.pickup.accuracy_m,
      },
      dropoff: {
        lat: d.dropoff.lat,
        lng: d.dropoff.lng,
        label: d.dropoff.label,
        landmark: d.dropoff.landmark,
        note: d.dropoff.note,
        accuracyM: d.dropoff.accuracy_m,
      },
      distanceM: d.distance_m,
      driverId: d.driver_id,
      idempotencyKey,
    });
  }

  @Get(":id")
  async get(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.bookings.getBookingForParty(id, req.user);
  }

  @Post(":id/arrive")
  async arrive(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.bookings.arrive(id, req.user);
  }

  @Post(":id/start")
  async start(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = z.object({ pin: z.string().min(4).max(8) }).safeParse(body);
    if (!parsed.success) throw new ApiError("VALIDATION_FAILED", "pin is required");
    return this.bookings.start(id, req.user, parsed.data.pin);
  }

  @Post(":id/complete")
  async complete(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = z
      .object({
        actual_distance_m: z.number().int().nonnegative().optional(),
        actual_duration_s: z.number().int().nonnegative().optional(),
      })
      .optional()
      .safeParse(body ?? {});
    if (!parsed.success) throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    return this.bookings.complete(id, req.user, {
      distanceM: parsed.data?.actual_distance_m,
      durationS: parsed.data?.actual_duration_s,
    });
  }

  @Post(":id/cancel")
  async cancel(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.bookings.cancel(id, req.user);
  }

  @Post(":id/change-destination")
  async changeDestination(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = z
      .object({ dropoff: pointSchema.extend({ distance_m: z.number().positive().optional() }) })
      .safeParse(body);
    if (!parsed.success) throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    const d = parsed.data.dropoff;
    return this.bookings.changeDestination(id, req.user, {
      lat: d.lat,
      lng: d.lng,
      label: d.label,
      landmark: d.landmark,
      note: d.note,
      accuracyM: d.accuracy_m,
      distanceM: d.distance_m,
    });
  }

  @Post(":id/fare-change/accept")
  async acceptFareChange(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.bookings.acceptFareChange(id, req.user);
  }

  @Post(":id/fare-change/reject")
  async rejectFareChange(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.bookings.rejectFareChange(id, req.user);
  }

  @Post(":id/update-pickup")
  async updatePickup(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = z
      .object({ pickup: pointSchema.extend({ distance_m: z.number().positive().optional() }) })
      .safeParse(body);
    if (!parsed.success) throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    const p = parsed.data.pickup;
    return this.bookings.updatePickup(id, req.user, {
      lat: p.lat,
      lng: p.lng,
      label: p.label,
      landmark: p.landmark,
      note: p.note,
      accuracyM: p.accuracy_m,
      distanceM: p.distance_m,
    });
  }

  @Get("history")
  async history(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    // Normalize Nest @Query types to match the HistoryService signature
    // (exactOptionalPropertyTypes makes ? ≠ undefined in TypeScript).
    const cursor = (query as any).cursor;
    const from = (query as any).from;
    const to = (query as any).to;
    const limit = (query as any).limit ? Number(query.limit) : undefined;
    return this.historySvc.listForUser(req.user.userId, req.user.role as "RIDER" | "DRIVER", {
      cursor,
      from,
      to,
      limit,
    });
  }

  @Post(":id/rebook")
  async rebook(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.rebookSvc.rebook(id, req.user.userId);
  }
}
