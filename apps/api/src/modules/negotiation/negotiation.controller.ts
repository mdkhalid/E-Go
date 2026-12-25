import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { NegotiationService } from "./negotiation.service.js";

const offerSchema = z.object({ amount_paise: z.number().int().positive() });

/** Bounded pre-trip bargaining (LLD §4). Offers only inside the fair band (shared rules). */
@UseGuards(AuthGuard)
@Controller("negotiations")
export class NegotiationController {
  constructor(private readonly negotiations: NegotiationService) {}

  @Get(":id")
  async get(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.negotiations.getNegotiation(id, req.user);
  }

  @Post(":id/offer")
  async offer(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = offerSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return this.negotiations.offer(id, req.user, parsed.data.amount_paise);
  }

  @Post(":id/accept")
  async accept(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.negotiations.accept(id, req.user);
  }

  @Post(":id/reject")
  async reject(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.negotiations.reject(id, req.user);
  }
}
