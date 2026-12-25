import { Body, Controller, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { PaymentService } from "./payment.service.js";

const paySchema = z.object({
  method: z.enum(["UPI", "CASH", "WALLET"]),
  amount_paise: z.number().int().positive(),
  gateway_ref: z.string().optional(),
});

/** Settle at exactly the locked fare (LLD §7). */
@UseGuards(AuthGuard)
@Controller("bookings")
export class PaymentController {
  constructor(private readonly payments: PaymentService) {}

  @Post(":id/pay")
  async pay(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = paySchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return this.payments.pay(id, req.user, {
      method: parsed.data.method,
      amountPaise: parsed.data.amount_paise,
      gatewayRef: parsed.data.gateway_ref,
    });
  }
}
