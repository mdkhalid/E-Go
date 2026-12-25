import { Body, UseGuards, Get, Param, Post } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { FinanceAssumptionsService } from "./finance-assumptions.service.js";

const upsertSchema = z.object({
  cityId: z.string().uuid(),
  avgFarePaise: z.number().int().nonnegative().optional(),
  riderFeePaise: z.number().int().nonnegative().optional(),
  commissionPct: z.number().int().nonnegative().optional(),
  routingPerTripPaise: z.number().int().nonnegative().optional(),
  callPerTripPaise: z.number().int().nonnegative().optional(),
  paymentPerTripPaise: z.number().int().nonnegative().optional(),
  infraPerTripPaise: z.number().int().nonnegative().optional(),
  fixedCosts: z.record(z.unknown()).optional(),
  targetProfitPaise: z.number().int().nonnegative().optional(),
  updatedBy: z.string().optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Finance assumptions (LLD §9). */
@UseGuards(AuthGuard)
@Controller("admin/finance")
export class FinanceAssumptionsController {
  constructor(private readonly assumptions: FinanceAssumptionsService) {}

  private assertAdmin(req: AuthedRequest): string {
    if (req.user.role !== "ADMIN") {
      throw new ApiError("FORBIDDEN", "Admin only");
    }
    return req.user.userId;
  }

  @Get("assumptions/:cityId")
  async get(@Param("cityId") cityId: string) {
    return this.assumptions.getCurrent(cityId);
  }

  @Post("assumptions")
  async upsert(@Req() req: AuthedRequest, @Body() body: unknown) {
    const d = parse(upsertSchema, body);
    return this.assumptions.upsert({
      ...d,
      updatedBy: req.user.userId,
    });
  }
}
