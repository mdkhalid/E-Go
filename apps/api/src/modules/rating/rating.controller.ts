import { Body, Controller, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { RatingService } from "./rating.service.js";

const rateSchema = z.object({
  stars: z.number().int().min(1).max(5),
  tags: z.array(z.string()).max(10).default([]),
  comment: z.string().max(500).optional(),
});

/** Two-way post-trip ratings (LLD §8). */
@UseGuards(AuthGuard)
@Controller("bookings")
export class RatingController {
  constructor(private readonly ratings: RatingService) {}

  @Post(":id/ratings")
  async rate(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = rateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return this.ratings.rate(id, req.user, {
      stars: parsed.data.stars,
      tags: parsed.data.tags,
      comment: parsed.data.comment,
    });
  }
}
