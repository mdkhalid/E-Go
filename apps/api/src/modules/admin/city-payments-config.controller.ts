import { Body, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { CityPaymentsConfigService } from "./city-payments-config.service.js";

const publishSchema = z.object({
  cityId: z.string().uuid(),
  version: z.number().int().positive(),
  updatedBy: z.string(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** City payments config (LLD §9). */
@UseGuards(AuthGuard)
@Controller("admin/config")
export class CityPaymentsConfigController {
  constructor(private readonly config: CityPaymentsConfigService) {}

  private assertAdmin(req: AuthedRequest): string {
    if (req.user.role !== "ADMIN") {
      throw new ApiError("FORBIDDEN", "Admin only");
    }
    return req.user.userId;
  }

  @Get("cities/:city_id/payments")
  async get(@Param("city_id") cityId: string) {
    return this.config.getActive(cityId);
  }

  @Get("cities/:city_id/payments/versions")
  async listVersions(@Param("city_id") cityId: string) {
    return this.config.listVersions(cityId);
  }

  @Post("cities/:city_id/payments/publish")
  async publish(@Req() req: AuthedRequest, @Body() body: unknown) {
    const d = parse(publishSchema, body);
    return this.config.publishVersion(d.cityId, d.version, d.updatedBy);
  }
}
