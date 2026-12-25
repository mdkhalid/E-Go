import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class FinanceAssumptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async getCurrent(cityId: string) {
    const row = await this.prisma.financeAssumption.findFirst({
      where: { cityId },
      orderBy: { createdAt: "desc" },
    });
    if (!row) {
      // Return a zero-filled default so the UI has something to display.
      return {
        id: "",
        cityId,
        avgFarePaise: null,
        riderFeePaise: null,
        commissionPct: null,
        routingPerTripPaise: null,
        callPerTripPaise: null,
        paymentPerTripPaise: null,
        infraPerTripPaise: null,
        fixedCosts: {},
        targetProfitPaise: null,
        createdAt: null,
        updatedAt: null,
        updatedBy: null,
      };
    }
    return {
      id: row.id,
      cityId: row.cityId,
      avgFarePaise: Number(row.avgFarePaise),
      riderFeePaise: Number(row.riderFeePaise),
      commissionPct: row.commissionPct ? Number(row.commissionPct.toString()) : null,
      routingPerTripPaise: Number(row.routingPerTripPaise),
      callPerTripPaise: Number(row.callPerTripPaise),
      paymentPerTripPaise: Number(row.paymentPerTripPaise),
      infraPerTripPaise: Number(row.infraPerTripPaise),
      fixedCosts: row.fixedCosts,
      targetProfitPaise: Number(row.targetProfitPaise),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy,
    };
  }

  async upsert(input: {
    cityId: string;
    avgFarePaise?: number;
    riderFeePaise?: number;
    commissionPct?: number;
    routingPerTripPaise?: number;
    callPerTripPaise?: number;
    paymentPerTripPaise?: number;
    infraPerTripPaise?: number;
    fixedCosts?: Record<string, unknown>;
    targetProfitPaise?: number;
    updatedBy?: string;
  }) {
    const { cityId, ...rest } = input;
    const row = await this.prisma.financeAssumption.upsert({
      where: { cityId },
      create: {
        cityId,
        ...rest,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      update: {
        ...rest,
        updatedAt: new Date(),
        ...(input.updatedBy !== undefined && { updatedBy: input.updatedBy }),
      },
    });
    return {
      id: row.id,
      cityId: row.cityId,
      avgFarePaise: Number(row.avgFarePaise),
      riderFeePaise: Number(row.riderFeePaise),
      commissionPct: row.commissionPct ? Number(row.commissionPct.toString()) : null,
      routingPerTripPaise: Number(row.routingPerTripPaise),
      callPerTripPaise: Number(row.callPerTripPaise),
      paymentPerTripPaise: Number(row.paymentPerTripPaise),
      infraPerTripPaise: Number(row.infraPerTripPaise),
      fixedCosts: row.fixedCosts,
      targetProfitPaise: Number(row.targetProfitPaise),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy,
    };
  }
}
