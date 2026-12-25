import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class FavouriteService {
  constructor(private readonly prisma: PrismaService) {}

  /** List favourite places for a rider */
  async listFavourites(userId: string) {
    // Since Prisma types may not include is_favourite yet (client regen),
    // we fetch all places and filter client-side.
    const places = await this.prisma.riderPlace.findMany({
      where: { riderId: userId },
    });
    const favourites = places.filter((p) => p.is_favourite === true);
    return { favourites };
  }

  /** Toggle a place as favourite */
  async toggleFavourite(userId: string, placeId: string, isFavourite: boolean) {
    const place = await this.prisma.riderPlace.findUnique({
      where: { id: placeId },
    });
    if (!place || place.riderId !== userId) {
      throw new ApiError("NOT_FOUND", "Place not found or not owned by this rider");
    }
    await this.prisma.riderPlace.update({
      where: { id: placeId },
      data: { is_favourite: isFavourite },
    });
    return { is_favourite: isFavourite, placeId };
  }

  /** Set a place as default favourite */
  async setDefaultFavourite(userId: string, placeId: string) {
    // Remove is_favourite from all places
    await this.prisma.riderPlace.updateMany({
      where: { riderId: userId, is_favourite: true },
      data: { is_favourite: false },
    });
    // Set the selected place as favourite and default
    await this.prisma.riderPlace.update({
      where: { id: placeId },
      data: { is_favourite: true, is_default: true },
    });
    return { is_favourite: true, placeId };
  }
}