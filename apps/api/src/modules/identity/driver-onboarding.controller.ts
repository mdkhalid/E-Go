import { Body, Controller, Get, Post, Req, UseGuards } from "@nestjs/common";
import { ApiError, vehicleTypeSchema } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { DriverOnboardingService } from "./driver-onboarding.service.js";

const submitKycSchema = z.object({
  city_id: z.string().uuid(),
  vehicle_type: vehicleTypeSchema,
  payout_account_ref: z.string().trim().min(1).max(200).optional(),
  documents: z
    .array(
      z.object({
        doc_type: z.enum(["LICENSE", "VEHICLE_RC", "PERMIT", "ID_PROOF"]),
        // Reference to the uploaded image in object storage (MinIO signed
        // upload is external setup); the API never stores file bytes.
        object_key: z.string().trim().min(1).max(500),
      }),
    )
    .max(10)
    .optional(),
});

const addVehicleSchema = z.object({
  reg_no: z.string().trim().min(4).max(20),
  type: vehicleTypeSchema,
  model: z.string().trim().min(1).max(100).optional(),
  permit_no: z.string().trim().min(1).max(100).optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Guided driver KYC/vehicle onboarding (LLD §2): resumable checklist, admin approves later. */
@UseGuards(AuthGuard)
@Controller("drivers")
export class DriverOnboardingController {
  constructor(private readonly onboarding: DriverOnboardingService) {}

  private assertDriver(req: AuthedRequest): string {
    if (req.user.role !== "DRIVER") {
      throw new ApiError("FORBIDDEN", "Only drivers complete driver onboarding");
    }
    return req.user.userId;
  }

  @Post("kyc")
  async submitKyc(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = this.assertDriver(req);
    const d = parse(submitKycSchema, body);
    return this.onboarding.submitKyc(userId, {
      cityId: d.city_id,
      vehicleType: d.vehicle_type,
      payoutAccountRef: d.payout_account_ref,
      documents: d.documents?.map((doc) => ({ docType: doc.doc_type, objectKey: doc.object_key })),
    });
  }

  @Post("vehicles")
  async addVehicle(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userId = this.assertDriver(req);
    const d = parse(addVehicleSchema, body);
    return this.onboarding.addVehicle(userId, {
      regNo: d.reg_no,
      type: d.type,
      model: d.model,
      permitNo: d.permit_no,
    });
  }

  @Get("me/onboarding")
  async getOnboarding(@Req() req: AuthedRequest) {
    return this.onboarding.getOnboarding(this.assertDriver(req));
  }
}
