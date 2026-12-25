import { Controller, Body, UseGuards, Post } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { FinanceSimulateService } from "./finance-simulate.service.js";

const simulateSchema = z.object({
  ridesPerDay: z.number().int().positive().optional(),
  avgFarePaise: z.number().int().nonnegative().optional(),
  riderFeePaise: z.number().int().nonnegative().optional(),
  commissionPct: z.number().int().nonnegative().optional(),
  fixedCostsPerDay: z.number().int().nonnegative().optional(),
  targetProfitPaise: z.number().int().nonnegative().optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Finance simulate (LLD §9). */
@UseGuards(AuthGuard)
@Controller("admin/finance")
export class FinanceSimulateController {
  constructor(private readonly simulate: FinanceSimulateService) {}

  private assertAdmin(req: AuthedRequest): string {
    if (req.user.role !== "ADMIN") {
      throw new ApiError("FORBIDDEN", "Admin only");
    }
    return req.user.userId;
  }

  @Post("simulate")
  async simulate(@Req() req: AuthedRequest, @Body() body: unknown) {
    const d = parse(simulateSchema, body);
    return this.simulate.simulate(d);
  }
}
