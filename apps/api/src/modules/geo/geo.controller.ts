import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiError, vehicleTypeSchema } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { GeoService } from "./geo.service.js";

const presenceSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  status: z.enum(["ONLINE", "OFFLINE"]),
  booking_id: z.string().uuid().optional(),
  heading: z.number().optional(),
  speed_mps: z.number().nonnegative().optional(),
  accuracy_m: z.number().nonnegative().optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", `${what}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

/** Driver presence pings + nearby-driver search (LLD §2/§5). */
@UseGuards(AuthGuard)
@Controller()
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Post("drivers/presence")
  async presence(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.user.role !== "DRIVER") {
      throw new ApiError("FORBIDDEN", "Only drivers send presence pings");
    }
    const d = parse(presenceSchema, body, "presence");
    return this.geo.presence({
      userId: req.user.userId,
      lat: d.lat,
      lng: d.lng,
      status: d.status,
      bookingId: d.booking_id,
      heading: d.heading,
      speedMps: d.speed_mps,
      accuracyM: d.accuracy_m,
    });
  }

  @Get("geo/nearby")
  async nearby(@Query() query: Record<string, string>) {
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new ApiError("VALIDATION_FAILED", "lat/lng query params are required and must be valid");
    }
    const vehicleType = query.vehicle_type
      ? parse(vehicleTypeSchema, query.vehicle_type, "vehicle_type")
      : undefined;
    const limit = query.limit ? Number(query.limit) : undefined;
    return this.geo.nearby({ lat, lng, vehicleType, limit });
  }
}
