import { Inject, type OnModuleDestroy } from "@nestjs/common";
import {
  type OnGatewayConnection,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import type { Server, Socket } from "socket.io";
import { loadEnv } from "../config/env.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { TokenService } from "../auth/token.service.js";
import {
  RealtimeService,
  bookingRoomId,
  geoCellFor,
  geoRoomId,
  isValidGeohash5,
} from "./realtime.service.js";

export interface SocketUser {
  userId: string;
  role: string;
}

type AuthedSocket = Socket & { data: Socket & { user?: SocketUser } };

interface HandshakeLike {
  auth?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
}

/** Access JWT from Socket.IO `auth.token`, falling back to the Authorization header. */
export function extractAccessToken(handshake: HandshakeLike): string | null {
  const fromAuth = handshake.auth?.token;
  if (typeof fromAuth === "string" && fromAuth.length > 0) return fromAuth;
  const header = handshake.headers?.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    return header.slice("Bearer ".length) || null;
  }
  return null;
}

const REDIS_PROBE_TIMEOUT_MS = 1_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("redis probe timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Socket.IO gateway (STACK §5/§13, HLD §7): rooms `booking:{id}` (negotiation,
 * trip status, fare-change, chat) and `geo:{geohash5}` (nearby driver fan-out).
 * Auth is the same access JWT as REST, verified on handshake. Clients only
 * subscribe/unsubscribe — all writes go through REST so persistence, window
 * and rate-limit rules stay in one place.
 *
 * Redis adapter: attached when Redis answers a probe (multi-node fan-out);
 * otherwise the in-memory adapter serves this node alone. Booting/tests must
 * never require Redis (same lazy principle as RedisService).
 */
@WebSocketGateway({ cors: { origin: "*" } })
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayInit, OnModuleDestroy
{
  @WebSocketServer()
  private readonly server!: Server;

  private redisClients: Redis[] = [];

  // Explicit @Inject tokens: decorator metadata isn't emitted under esbuild/vitest,
  // and gateways are constructed through that path in tests.
  constructor(
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Server): void {
    this.realtime.attach(server);
    void this.tryAttachRedisAdapter(server);
  }

  async onModuleDestroy(): Promise<void> {
    for (const client of this.redisClients) client.disconnect();
    this.redisClients = [];
    this.realtime.detach();
  }

  private async tryAttachRedisAdapter(server: Server): Promise<void> {
    const url = loadEnv().redisUrl;
    const options = {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: REDIS_PROBE_TIMEOUT_MS,
      retryStrategy: () => null,
    } as const;
    const pub = new Redis(url, options);
    pub.on("error", () => undefined);
    const sub = pub.duplicate();
    sub.on("error", () => undefined);
    try {
      await withTimeout(pub.ping(), REDIS_PROBE_TIMEOUT_MS);
      await withTimeout(sub.ping(), REDIS_PROBE_TIMEOUT_MS);
      server.adapter(createAdapter(pub, sub));
      this.redisClients = [pub, sub];
    } catch {
      pub.disconnect();
      sub.disconnect();
    }
  }

  handleConnection(client: AuthedSocket): void {
    const token = extractAccessToken(client.handshake);
    if (!token) {
      client.disconnect(true);
      return;
    }
    try {
      const claims = this.tokens.verifyAccessToken(token);
      client.data.user = { userId: claims.sub, role: claims.role };
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage("subscribe:booking")
  async subscribeBooking(
    client: AuthedSocket,
    payload: { bookingId?: string; booking_id?: string },
  ) {
    const user = client.data.user;
    if (!user) return { ok: false, code: "UNAUTHORIZED", message: "Not authenticated" };
    const bookingId = payload?.bookingId ?? payload?.booking_id;
    if (typeof bookingId !== "string" || bookingId.length === 0) {
      return { ok: false, code: "VALIDATION_FAILED", message: "bookingId is required" };
    }
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { rider: true, driver: { include: { user: true } } },
    });
    if (!booking) return { ok: false, code: "NOT_FOUND", message: "Booking not found" };
    // Same party rule as REST: the booking's rider; its driver once assigned,
    // any driver while the broadcast is still unassigned (LLD §4).
    const allowed =
      user.role === "RIDER"
        ? booking.rider.userId === user.userId
        : user.role === "DRIVER"
          ? booking.driverId === null || booking.driver?.userId === user.userId
          : false;
    if (!allowed) return { ok: false, code: "FORBIDDEN", message: "Only the booking's parties can follow it live" };
    const room = bookingRoomId(bookingId);
    await client.join(room);
    return { ok: true, room };
  }

  @SubscribeMessage("unsubscribe:booking")
  async unsubscribeBooking(
    client: AuthedSocket,
    payload: { bookingId?: string; booking_id?: string },
  ) {
    const bookingId = payload?.bookingId ?? payload?.booking_id;
    if (typeof bookingId === "string") await client.leave(bookingRoomId(bookingId));
    return { ok: true };
  }

  @SubscribeMessage("subscribe:geo")
  async subscribeGeo(
    client: AuthedSocket,
    payload:
      | { geohash5?: string; lat?: number; lng?: number }
      | undefined,
  ) {
    if (!client.data.user) {
      return { ok: false, code: "UNAUTHORIZED", message: "Not authenticated" };
    }
    let cell: string | null = null;
    if (isValidGeohash5(payload?.geohash5)) {
      cell = payload.geohash5.toLowerCase();
    } else if (
      typeof payload?.lat === "number" &&
      typeof payload?.lng === "number" &&
      Number.isFinite(payload.lat) &&
      Number.isFinite(payload.lng)
    ) {
      try {
        cell = geoCellFor(payload.lat, payload.lng);
      } catch {
        cell = null;
      }
    }
    if (!cell) {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: "Provide a valid geohash5 or lat/lng to subscribe",
      };
    }
    const room = geoRoomId(cell);
    await client.join(room);
    return { ok: true, room };
  }

  @SubscribeMessage("unsubscribe:geo")
  async unsubscribeGeo(
    client: AuthedSocket,
    payload: { geohash5?: string } | undefined,
  ) {
    if (isValidGeohash5(payload?.geohash5)) {
      await client.leave(geoRoomId(payload.geohash5.toLowerCase()));
    }
    return { ok: true };
  }
}
