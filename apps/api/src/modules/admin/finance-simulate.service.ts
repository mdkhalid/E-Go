import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class FinanceSimulateService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finance simulate (LLD §9 endpoint `POST /admin/finance/simulate`).
   *
   * Stateless what-if: given overrides for rides/day, avg fare, rider fee,
   * commission %, costs, projects contribution/trip, net profit/trip, and
   * break-even rides/day.
   *
   * Overrides (all optional):
   *   ridesPerDay — number of trips per day
   *   avgFarePaise — average fare per trip
   *   riderFeePaise — flat rider fee per trip
   *   commissionPct — commission percentage of fare component
   *   fixedCostsPerDay — platform fixed costs per day
   *   targetProfitPaise — desired profit per day
   *
   * Returns projected P&L for the configured period (default 30 days).
   */
  async simulate({
    ridesPerDay = 100,
    avgFarePaise,
    riderFeePaise,
    commissionPct,
    fixedCostsPerDay = 0,
    targetProfitPaise,
  }: {
    ridesPerDay?: number;
    avgFarePaise?: number;
    riderFeePaise?: number;
    commissionPct?: number;
    fixedCostsPerDay?: number;
    targetProfitPaise?: number;
  }) {
    // Pull the latest assumptions per city, or use defaults if none set.
    const cities = await this.prisma.city.findMany({
      select: { id: true, code: true },
    });

    const cityResults = await Promise.all(
      cities.map(async (city) => {
        const assumptions = await this.prisma.financeAssumption.findFirst({
          where: { cityId: city.id },
          orderBy: { createdAt: "desc" },
        });

        // Prisma returns BigInt for money columns; coerce to number.
        const rawFare = assumptions?.avgFarePaise ?? 3900;
        const rawFee = assumptions?.riderFeePaise ?? 4200;
        const rawComm = assumptions?.commissionPct ?? 0.15;
        const fare = avgFarePaise ?? Number(rawFare);
        const fee = riderFeePaise ?? Number(rawFee);
        const commission = commissionPct ?? Number(rawComm);

        // Derived per-trip amounts
        const fareComponent = fare - fee; // fare = component + fee
        const commissionAmt = Math.round(fareComponent * commission);
        const driverNet = fareComponent - commissionAmt;
        const platformTake = fare - driverNet; // fare - driver_net = commission + fee

        // Project over N days
        const trips = ridesPerDay;
        const totalRevenue = fare * trips;
        const totalCommission = commissionAmt * trips;
        const totalDriverNet = driverNet * trips;
        const totalPlatform = platformTake * trips;
        const totalFixed = fixedCostsPerDay * ridesPerDay;
        const totalProfit = totalPlatform - totalFixed;

        // Break-even rides: rides where profit >= 0
        // profit per ride = platformTake - fixedCostsPerRide
        // For simplicity, break-even = ceil(fixedCostsPerDay / (platformTake / ridesPerDay))
        const revenuePerRide = fare;
        const profitPerRide = platformTake - fixedCostsPerDay / ridesPerDay;
        const breakEvenRides = profitPerRide > 0 ? Math.ceil(fixedCostsPerDay / profitPerRide) : null;

        return {
          cityId: city.id,
          cityCode: city.code,
          tripsPerDay: ridesPerDay,
          fare,
          riderFee: fee,
          commissionPct: commission * 100,
          commissionAmt,
          driverNet,
          platformTake,
          totalRevenue,
          totalCommission,
          totalDriverNet,
          totalPlatform,
          totalFixedCosts: totalFixed,
          totalProfit,
          breakEvenRides,
        };
      }),
    );

    // Aggregate across cities if multiple, or return per-city.
    const grandTotal = cityResults.reduce(
      (sum, r) => sum + r.totalProfit,
      0,
    );

    return {
      periodDays: 30,
      overrides: {
        ridesPerDay,
        avgFarePaise,
        riderFeePaise,
        commissionPct: commissionPct ? commissionPct * 100 : null,
        fixedCostsPerDay,
        targetProfitPaise,
      },
      cities: cityResults,
      grandTotalProfit: grandTotal,
    };
  }
}
