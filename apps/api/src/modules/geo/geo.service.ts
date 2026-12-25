import { Injectable } from "@nestjs/common";
import { ApiError, haversineM, type VehicleType } from "@e-go/shared";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { RealtimeEvents, RealtimeService } from "../../shared/realtime/realtime.service.js";
import { RedisService } from "../../shared/redis/redis.service.js";

const PRESENCE_TTL_SECONDS = 35; // pings refresh every 5–10s on duty; stale >30s dropped (LLD §5)
const SEARCH_RADII_M = [1000, 2000, 3000] as const;
const ASSUMED_SPEED_MPS = 8; // ~29 km/h urban average for ETA estimates

/** Ranking (LLD §5): lower is better; distance/ETA dominates. */
export function computeRankingScore(input: {
  etaMinutes: number;
  rating: number;
  recentCancelRate: number;
}): number {
  const etaNorm = Math.min(1, input.etaMinutes / 30);
  return 0.5 * etaNorm + 0.3 * (1 - input.rating / 5) + 0.2 * input.recentCancelRate;
}

export interface PresenceInput {
  userId: string;
  lat: number;
  lng: number;
  status: "ONLINE" | "OFFLINE";
  bookingId?: string | undefined;
  heading?: number | undefined;
  speedMps?: number | undefined;
  accuracyM?: number | undefined;
}

export interface NearbyDriver {
  driverId: string;
  vehicleType: VehicleType;
  rating: number;
  distanceM: number;
  etaS: number;
  score: number;
  asOf: string;
}

@Injectable()
export class GeoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
  ) {}

  private geoKey(cityId: string, vehicleType: string): string {
    return `drivers:${cityId}:${vehicleType}`;
  }

  private presenceKey(driverId: string): string {
    return `driver:presence:${driverId}`;
  }

  /**
   * Duty toggle + location ping (LLD §2/§5). ONLINE refreshes the Redis GEO
   * set + presence TTL. While IN_PROGRESS with a `bookingId`, the ping is
   * dual-written to `driver_pings` — the Phase A shadow route capture
   * (LLD §10); Kafka `trip.trace` fan-out lands with the event pipeline.
   */
  async presence(input: PresenceInput) {
    const driver = await this.prisma.driver.findUnique({ where: { userId: input.userId } });
    if (!driver) throw new ApiError("FORBIDDEN", "Driver profile not found — complete onboarding first");
    if (driver.approvalStatus !== "APPROVED") {
      throw new ApiError("FORBIDDEN", "Driver is not approved for trips yet");
    }

    const redis = this.redis.get();
    const key = this.geoKey(driver.cityId, driver.vehicleType);

    if (input.status === "OFFLINE") {
      await redis.zrem(key, driver.id);
      await redis.del(this.presenceKey(driver.id));
      await this.prisma.driver.update({ where: { id: driver.id }, data: { isOnline: false } });
      this.realtime.emitToGeoPoint(input.lat, input.lng, RealtimeEvents.DRIVER_OFFLINE, {
        driverId: driver.id,
        at: new Date().toISOString(),
      });
      return { driverId: driver.id, status: "OFFLINE" as const };
    }

    await redis.geoadd(key, input.lng, input.lat, driver.id);
    await redis.set(
      this.presenceKey(driver.id),
      JSON.stringify({ lat: input.lat, lng: input.lng, at: new Date().toISOString() }),
      "EX",
      PRESENCE_TTL_SECONDS,
    );
    await this.prisma.driver.update({ where: { id: driver.id }, data: { isOnline: true } });

    let tracePointSaved = false;
    if (input.bookingId) {
      const booking = await this.prisma.booking.findUnique({ where: { id: input.bookingId } });
      if (
        booking &&
        booking.status === "IN_PROGRESS" &&
        booking.driverId === driver.id
      ) {
        const seq =
          (await this.prisma.tripTracePoint.count({
            where: { bookingId: input.bookingId },
          })) + 1;
        await this.prisma.tripTracePoint.create({
          data: {
            bookingId: input.bookingId,
            driverId: driver.id,
            seq,
            lat: input.lat,
            lng: input.lng,
            recordedAt: new Date(),
            speedMps: input.speedMps ?? null,
            accuracyM: input.accuracyM ?? null,
            heading: input.heading ?? null,
          },
        });
        tracePointSaved = true;
      }
    }

    const position = {
      driverId: driver.id,
      lat: input.lat,
      lng: input.lng,
      heading: input.heading ?? null,
      speedMps: input.speedMps ?? null,
      at: new Date().toISOString(),
    };
    this.realtime.emitToGeoPoint(input.lat, input.lng, RealtimeEvents.DRIVER_POSITION, position);
    if (input.bookingId && tracePointSaved) {
      this.realtime.emitToBooking(input.bookingId, RealtimeEvents.TRIP_DRIVER_POSITION, position);
    }

    return { driverId: driver.id, status: "ONLINE" as const, tracePointSaved };
  }

  /**
   * Nearby available drivers (LLD §5): search radius expands 1km → 2km → 3km
   * until someone is found. Results are ranked by the LLD score.
   */
  async nearby(input: {
    lat: number;
    lng: number;
    vehicleType?: VehicleType | undefined;
    limit?: number | undefined;
  }): Promise<{ drivers: NearbyDriver[]; searchedRadiusM: number; asOf: string }> {
    const redis = this.redis.get();
    const asOf = new Date();
    const vehicleTypes = input.vehicleType ? [input.vehicleType] : ["E_RICKSHAW", "AUTO", "BIKE"];
    const limit = Math.min(20, Math.max(1, input.limit ?? 10));

    // Discover city keys for the requested vehicle types.
    const keys: string[] = [];
    for (const vt of vehicleTypes) {
      const found = await redis.keys(`drivers:*:${vt}`);
      keys.push(...found);
    }

    for (const radiusM of SEARCH_RADII_M) {
      const candidates = new Map<string, number>();
      for (const key of keys) {
        const rows = (await redis.call(
          "GEOSEARCH",
          key,
          "FROMLONLAT",
          String(input.lng),
          String(input.lat),
          "BYRADIUS",
          String(radiusM),
          "m",
          "WITHDIST",
        )) as Array<[string, string]>;
        for (const [member, dist] of rows ?? []) {
          const d = Number(dist);
          if (!candidates.has(member) || d < (candidates.get(member) as number)) {
            candidates.set(member, d);
          }
        }
      }
      if (candidates.size === 0) continue;

      const drivers: NearbyDriver[] = [];
      for (const [driverId, distanceM] of candidates) {
        // Drop stale presences (>~30s without a ping).
        const presence = await redis.get(this.presenceKey(driverId));
        if (!presence) continue;
        const driver = await this.prisma.driver.findUnique({
          where: { id: driverId },
          include: { user: true },
        });
        if (!driver || driver.approvalStatus !== "APPROVED") continue;
        if (input.vehicleType && driver.vehicleType !== input.vehicleType) continue;

        const cancelRate = await this.recentCancelRate(driver.id);
        const etaS = Math.round(distanceM / ASSUMED_SPEED_MPS);
        drivers.push({
          driverId: driver.id,
          vehicleType: driver.vehicleType,
          rating: driver.ratingAvg,
          distanceM: Math.round(distanceM),
          etaS,
          score: computeRankingScore({
            etaMinutes: etaS / 60,
            rating: driver.ratingAvg,
            recentCancelRate: cancelRate,
          }),
          asOf: asOf.toISOString(),
        });
      }
      drivers.sort((a, b) => a.score - b.score);
      if (drivers.length > 0) {
        return { drivers: drivers.slice(0, limit), searchedRadiusM: radiusM, asOf: asOf.toISOString() };
      }
    }
    return { drivers: [], searchedRadiusM: SEARCH_RADII_M[SEARCH_RADII_M.length - 1] ?? 3000, asOf: asOf.toISOString() };
  }

  private async recentCancelRate(driverId: string): Promise<number> {
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const [total, cancelled] = await Promise.all([
      this.prisma.booking.count({ where: { driverId, createdAt: { gte: since } } }),
      this.prisma.booking.count({
        where: { driverId, status: "CANCELLED_BY_DRIVER", createdAt: { gte: since } },
      }),
    ]);
    return total === 0 ? 0 : cancelled / total;
  }

  /** Haversine helper re-exported for controllers/tests that need move distances. */
  static distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    return haversineM(a, b);
  }
}
