import { Query, Body, Controller, Get, Param, UseGuards, z } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { FinanceDashboardService } from "./finance-dashboard.service.js";

const querySchema = z.object({
  city_id: z.string().uuid().optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Finance dashboard (LLD §9). */
@UseGuards(AuthGuard)
@Controller("admin/finance")
export class FinanceDashboardController {
  constructor(private readonly dashboard: FinanceDashboardService) {}

  private assertAdmin(req: AuthedRequest): string {
    if (req.user.role !== "ADMIN") {
      throw new ApiError("FORBIDDEN", "Admin only");
    }
    return req.user.userId;
  }

  @Get("dashboard")
  async dashboard(@Req() req: AuthedRequest, @Query() query: unknown) {
    const d = parse(querySchema, query);
    return this.dashboard.dashboard(d.city_id, d.month);
  }
}
