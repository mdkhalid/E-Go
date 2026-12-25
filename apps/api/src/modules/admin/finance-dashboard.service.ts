import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class FinanceDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finance dashboard (LLD §9 endpoint `GET /admin/finance/dashboard`).
   * Aggregates payments by city and month.
   *
   * Query params:
   *   city_id — filter by city (optional)
   *   month   — YYYY-MM format (optional); if omitted, returns last 6 months
   */
  async dashboard(cityId?: string, month?: string) {
    const where: any = {};
    if (cityId) where.booking = { cityId };
    // Build month filter: payments created in that calendar month
    if (month) {
      const [year, mon] = month.split("-").map(Number);
      const start = new Date(Date.UTC(year, mon - 1, 1));
      const end = new Date(Date.UTC(year, mon, 1)); // exclusive
      where.createdAt = { gte: start, lt: end };
    } else {
      // last 6 months
      const now = new Date();
      const sixAgo = new Date();
      sixAgo.setUTCMonth(now.getUTCMonth() - 5);
      where.createdAt = { gte: sixAgo, lt: now };
    }

    const payments = await this.prisma.payment.findMany({
      where,
      include: {
        booking: {
          select: {
            cityId: true,
            riderId: true,
            driverId: true,
            status: true,
            agreedFarePaise: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Aggregate by city + month
    const byCityMonth = new Map<string, { gross: number; trips: number; commission: number }>();
    for (const p of payments) {
      const city = p.booking?.cityId ?? "unknown";
      const key = cityId ? city : `${city}-${p.createdAt?.toISOString?.slice(0, 7)}`;
      // Actually let's aggregate differently: by city + month string
      const m = p.createdAt?.toISOString?.slice(0, 7) ?? "unknown";
      const cityKey = cityId ? cityId : city;
      const existing = byCityMonth.get(`${cityKey}|${m}`) ?? { gross: 0, trips: 0, commission: 0 };
      existing.gross += Number(p.grossPaise);
      existing.trips += 1;
      existing.commission += Number(p.commissionPaise ?? 0);
      byCityMonth.set(`${cityKey}|${m}`, existing);
    }

    const series = Array.from(byCityMonth.entries()).map(([key, v]) => ({
      key,
      gross: v.gross,
      trips: v.trips,
      commission: v.commission,
    }));

    // Compute overall totals
    const totalGross = payments.reduce((sum, p) => sum + Number(p.grossPaise), 0);
    const totalCommission = payments.reduce((sum, p) => sum + Number(p.commissionPaise ?? 0), 0);

    return {
      series,
      summary: {
        totalTrips: payments.length,
        totalGross,
        totalCommission,
        net: totalGross - totalCommission,
      },
    };
  }
}
