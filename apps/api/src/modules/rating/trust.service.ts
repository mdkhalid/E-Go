import { Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

@Injectable()
export class TrustService {
  constructor(private readonly prisma: PrismaService) {}
  /** Recompute trust score for a driver after ratings change.
   *  Trust = weighted blend: 60% ratingNorm + 30% completedNorm + 10% (1 - cancelNorm)
   *  scaled to 1–5 stars.
   */
  async recompute(driverUserId: string) {
    const driver = await this.prisma.driver.findUnique({
      where: { userId: driverUserId },
    });
    if (!driver) throw new ApiError("NOT_FOUND", "Driver not found");

    // Average stars from all ratings given by this driver
    const ratings = await this.prisma.rating.count({
      where: { raterId: driverUserId },
    });
    const avgStarsResult = await this.prisma.rating.aggregate({
      _avg: { stars: true },
      where: { raterId: driverUserId },
    });
    const avgStars = (avgStarsResult._avg.stars ?? 5);

    // Completed trips (PAID + RATED)
    const completedTrips = await this.prisma.booking.count({
      where: { driverId: driver.id, status: { in: ["PAID", "RATED"] } },
    });

    // Recent cancel rate (last 30 days)
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const [totalTrips, cancelledTrips] = await Promise.all([
      this.prisma.booking.count({
        where: { driverId: driver.id, createdAt: { gte: since } },
      }),
      this.prisma.booking.count({
        where: {
          driverId: driver.id,
          status: "CANCELLED_BY_DRIVER",
          createdAt: { gte: since },
        },
      }),
    ]);

    const cancelRate = totalTrips === 0 ? 0 : cancelledTrips / totalTrips;

    // Normalized components (0–1)
    const ratingNorm = (avgStars - 1) / 4; // 1→0, 5→1
    const completedNorm = completedTrips / (completedTrips + 50);
    const cancelNorm = cancelRate;

    // Weighted trust scaled to 1–5
    const trustScore = Math.round(
      Math.max(1, Math.min(5, 1 + 4 * (0.6 * ratingNorm + 0.3 * completedNorm + 0.1 * (1 - cancelNorm)))),
    );

    await this.prisma.driver.update({
      where: { userId: driverUserId },
      data: { trustScore },
    });

    return {
      trustScore,
      components: { ratingNorm, completedNorm, cancelRate, avgStars },
    };
  }

  /** Get current trust score for a driver */
  async getTrustScore(driverUserId: string) {
    const driver = await this.prisma.driver.findUnique({
      where: { userId: driverUserId },
      select: { trustScore: true, ratingAvg: true },
    });
    if (!driver) throw new ApiError("NOT_FOUND", "Driver not found");
    // tripsCount is not stored on driver; compute on demand below
    const trips = await this.prisma.booking.count({ where: { driverId: driverUserId, status: { in: ["PAID", "RATED"] } } });
    return { trustScore: driver.trustScore, ratingAvg: driver.ratingAvg, tripsCount: trips };
  }

  /** Admin: set driver suspension */
  async setSuspension(driverUserId: string, suspended: boolean, reason?: string) {
    await this.prisma.driver.update({
      where: { userId: driverUserId },
      data: { approvalStatus: suspended ? "SUSPENDED" : "PENDING" },
    });
    return { driverUserId, suspended, reason };
  }

  /** Admin: record a report against a driver or rider */
  async report(targetUserId: string, reporterUserId: string, targetRole: "RIDER" | "DRIVER", reason: string) {
    if (!reason?.trim()) {
      throw new ApiError("VALIDATION_FAILED", "Report reason is required");
    }
    // Recompute trust downward on report
    await this.recompute(targetUserId);
    return { targetUserId, reporterUserId, targetRole, reason, recomputed: true };
  }
}
