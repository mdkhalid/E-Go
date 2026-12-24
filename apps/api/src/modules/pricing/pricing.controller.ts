import { Body, Controller, Post, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { ApiError, latLngSchema, vehicleTypeSchema } from "@e-go/shared";
import { z } from "zod";
import { PricingService } from "./pricing.service.js";

const estimateRequestSchema = z.object({
  city_id: z.string().uuid(),
  vehicle_type: vehicleTypeSchema,
  pickup: latLngSchema,
  dropoff: latLngSchema,
  distance_m: z.number().positive().optional(),
});

/**
 * POST /api/v1/pricing/estimate (LLD §2) — requires a Bearer access token.
 * The estimate itself is read-only pricing from DB config.
 */
@UseGuards(AuthGuard)
@Controller("pricing")
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Post("estimate")
  async estimate(@Body() body: unknown) {
    const parsed = estimateRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    const { city_id, vehicle_type, pickup, dropoff, distance_m } = parsed.data;
    return this.pricing.estimate({
      cityId: city_id,
      vehicleType: vehicle_type,
      pickup,
      dropoff,
      distanceM: distance_m,
    });
  }
}
