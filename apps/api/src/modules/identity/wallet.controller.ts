import { Body, Controller, Post, Get, Param } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { WalletService } from "./wallet.service.js";

const creditWalletSchema = z.object({
  amount_paise: z.number().int().positive(),
  reason: z.string().min(1),
});
const debitWalletSchema = z.object({
  amount_paise: z.number().int().positive(),
  reason: z.string().min(1),
});

/** Rider/driver wallet (P1 features). */
@UseGuards(AuthGuard)
@Controller("wallet")
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  private assertOwner(req: AuthedRequest, allowedRoles: string[]) {
    if (!allowedRoles.includes(req.user.role)) {
      throw new ApiError("FORBIDDEN", "Not authorized for this resource");
    }
    return req.user.userId;
  }

  @Get(":owner_id/:owner_role")
  async getWallet(@Req() req: AuthedRequest, @Param() params: { owner_id: string; owner_role: string }) {
    return this.wallet.getOrCreateWallet(params.owner_id, params.owner_role as "RIDER" | "DRIVER");
  }

  @Post(":owner_id/:owner_role/credit")
  async credit(@Req() req: AuthedRequest, @Param() params: { owner_id: string; owner_role: string }, @Body() body: unknown) {
    const d = creditWalletSchema.safeParse(body);
    if (!d.success) {
      throw new ApiError("VALIDATION_FAILED", d.error.issues.map((i) => i.message).join("; "));
    }
    return this.wallet.creditWallet(params.owner_id, params.owner_role as "RIDER" | "DRIVER", d.data.amount_paise, d.data.reason);
  }

  @Post(":owner_id/:owner_role/debit")
  async debit(@Req() req: AuthedRequest, @Param() params: { owner_id: string; owner_role: string }, @Body() body: unknown) {
    const d = debitWalletSchema.safeParse(body);
    if (!d.success) {
      throw new ApiError("VALIDATION_FAILED", d.error.issues.map((i) => i.message).join("; "));
    }
    return this.wallet.debitWallet(params.owner_id, params.owner_role as "RIDER" | "DRIVER", d.data.amount_paise, d.data.reason);
  }
}