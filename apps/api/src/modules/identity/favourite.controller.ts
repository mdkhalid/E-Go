import { Controller, Body, UseGuards, Get, Patch, Param, Req } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { FavouriteService } from "./favourite.service.js";

const toggleFavSchema = z.object({
  is_favourite: z.boolean(),
});
const placeIdSchema = z.object({ place_id: z.string().uuid() });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Favourite places (LLD §2, P1 features). */
@UseGuards(AuthGuard)
@Controller("riders/me")
export class FavouriteController {
  constructor(private readonly favourites: FavouriteService) {}

  private assertRider(req: AuthedRequest): string {
    if (req.user.role !== "RIDER") {
      throw new ApiError("FORBIDDEN", "Only riders have favourites");
    }
    return req.user.userId;
  }

  @Get("favourites")
  async listFavourites(@Req() req: AuthedRequest) {
    return this.favourites.listFavourites(this.assertRider(req));
  }

  @Patch("favourites/:place_id")
  async toggleFavourite(@Req() req: AuthedRequest, @Param() params: { place_id: string }, @Body() body: unknown) {
    const d = parse(toggleFavSchema, body);
    const userId = this.assertRider(req);
    return this.favourites.toggleFavourite(userId, params.place_id, d.is_favourite);
  }

  @Patch("favourites/default/:place_id")
  async setDefaultFavourite(@Req() req: AuthedRequest, @Param() params: { place_id: string }) {
    const userId = this.assertRider(req);
    return this.favourites.setDefaultFavourite(userId, params.place_id);
  }
}
