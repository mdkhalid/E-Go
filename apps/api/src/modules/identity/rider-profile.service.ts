import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

export type PlaceLabelInput = "HOME" | "WORK" | "STAND" | "CUSTOM";

export interface SavePlaceInput {
  label: PlaceLabelInput;
  lat: number;
  lng: number;
  addressLabel: string;
  landmark?: string | undefined;
  isDefault?: boolean | undefined;
}

export interface UpdateRiderProfileInput {
  name?: string | undefined;
  language?: string | undefined;
}

/** Preset places are singletons per rider (re-saving Home moves it); CUSTOM places accumulate. */
export function isPresetPlaceLabel(label: PlaceLabelInput): boolean {
  return label !== "CUSTOM";
}

/**
 * Rider optional profile + saved places (LLD §2, FEATURES easy onboarding):
 * name/language never block booking; places power one-tap pins after the
 * first booking and are owned strictly by the rider's own profile.
 */
@Injectable()
export class RiderProfileService {
  constructor(private readonly prisma: PrismaService) {}

  private async loadRiderProfile(userId: string) {
    const rider = await this.prisma.riderProfile.findUnique({ where: { userId } });
    if (!rider) {
      throw new ApiError("FORBIDDEN", "Rider profile not found — complete OTP login first");
    }
    return rider;
  }

  async updateProfile(userId: string, input: UpdateRiderProfileInput) {
    await this.loadRiderProfile(userId);
    const updated = await this.prisma.riderProfile.update({
      where: { userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
      },
    });
    return {
      id: updated.id,
      name: updated.name,
      language: updated.language,
      trustScore: updated.trustScore,
      tripsCount: updated.tripsCount,
      cancelCount: updated.cancelCount,
    };
  }

  async listPlaces(userId: string) {
    const rider = await this.loadRiderProfile(userId);
    const places = await this.prisma.riderPlace.findMany({
      where: { riderId: rider.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
    return { places };
  }

  async savePlace(userId: string, input: SavePlaceInput) {
    const rider = await this.loadRiderProfile(userId);
    const existing = isPresetPlaceLabel(input.label)
      ? await this.prisma.riderPlace.findFirst({
          where: { riderId: rider.id, label: input.label },
        })
      : null;

    const saved = await this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.riderPlace.updateMany({
          where: {
            riderId: rider.id,
            ...(existing ? { id: { not: existing.id } } : {}),
          },
          data: { isDefault: false },
        });
      }
      const data = {
        label: input.label,
        lat: input.lat,
        lng: input.lng,
        addressLabel: input.addressLabel,
        landmark: input.landmark ?? null,
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
      };
      return existing
        ? tx.riderPlace.update({ where: { id: existing.id }, data })
        : tx.riderPlace.create({ data: { riderId: rider.id, ...data } });
    });
    return saved;
  }
}
