import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class CityPaymentsConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async listVersions(cityId: string) {
    return this.prisma.cityPaymentConfig.findMany({
      where: { cityId },
      orderBy: { version: "desc" },
    });
  }

  async getActive(cityId: string) {
    const now = new Date();
    return this.prisma.cityPaymentConfig.findFirst({
      where: {
        cityId,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { version: "desc" },
    });
  }

  async publishVersion(cityId: string, version: number, updatedBy: string) {
    const row = await this.prisma.cityPaymentConfig.findUnique({
      where: { city_id_version: { cityId, version } },
    });
    if (!row) {
      throw new ApiError("CONFIG_MISSING", `Payment config v${version} not found for city ${cityId}`, true);
    }
    // In a real system we'd audit-log this. For now just return the row.
    return {
      id: row.id,
      cityId: row.cityId,
      version: row.version,
      commissionPct: Number(row.commissionPct.toString()),
      riderFeeSlabs: row.riderFeeSlabs,
      loyaltyTiers: row.loyaltyTiers,
      effectiveFrom: row.effectiveFrom,
      effectiveTo: row.effectiveTo,
      updatedBy,
      updatedAt: new Date(),
    };
  }
}
