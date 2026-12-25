import { Body, Controller, Get, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { RiderProfileService } from "./rider-profile.service.js";

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    language: z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, "language must be a locale tag like hi or en-IN")
      .optional(),
  })
  .refine((v) => v.name !== undefined || v.language !== undefined, {
    message: "Provide name and/or language",
  });

const savePlaceSchema = z.object({
  label: z.enum(["HOME", "WORK", "STAND", "CUSTOM"]),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address_label: z.string().trim().min(1).max(200),
  landmark: z.string().trim().min(1).max(200).optional(),
  is_default: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Rider optional profile + saved places (LLD §2). Name never blocks onboarding. */
@UseGuards(AuthGuard)
@Controller("riders/me")
export class RiderProfileController {
  constructor(private readonly riders: RiderProfileService) {}

  private assertRider(req: AuthedRequest): string {
    if (req.user.role !== "RIDER") throw new ApiError("FORBIDDEN", "Only riders have a rider profile");
    return req.user.userId;
  }

  @Patch()
  async updateProfile(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = this.assertRider(req);
    const d = parse(updateProfileSchema, body);
    return this.riders.updateProfile(userId, { name: d.name, language: d.language });
  }

  @Get("places")
  async listPlaces(@Req() req: AuthedRequest) {
    return this.riders.listPlaces(this.assertRider(req));
  }

  @Post("places")
  async savePlace(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = this.assertRider(req);
    const d = parse(savePlaceSchema, body);
    return this.riders.savePlace(userId, {
      label: d.label,
      lat: d.lat,
      lng: d.lng,
      addressLabel: d.address_label,
      landmark: d.landmark,
      isDefault: d.is_default,
    });
  }
}
