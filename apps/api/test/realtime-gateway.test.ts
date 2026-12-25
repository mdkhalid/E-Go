import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { io, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TokenService } from "../src/shared/auth/token.service.js";
import { PrismaService } from "../src/shared/prisma/prisma.service.js";
import { RealtimeGateway } from "../src/shared/realtime/realtime.gateway.js";
import {
  RealtimeService,
  geoCellFor,
} from "../src/shared/realtime/realtime.service.js";

const BOOKING_ID = "booking-1";
const RIDER_USER_ID = "rider-1";
const LAT = 12.9716;
const LNG = 77.5946;

// Prisma is mocked at the booking-lookup boundary: the gateway's own rules
// (JWT handshake, party check, room routing) are what's under test here.
const bookings: Record<string, unknown> = {
  [BOOKING_ID]: {
    id: BOOKING_ID,
    rider: { userId: RIDER_USER_ID },
    driverId: null,
    driver: null,
  },
};
const mockPrisma = {
  booking: {
    findUnique: async ({ where }: { where: { id: string } }) => bookings[where.id] ?? null,
  },
};

interface AckOk {
  ok: boolean;
  code?: string;
  room?: string;
}

function connect(url: string, token?: string): Socket {
  return io(url, {
    auth: token ? { token } : {},
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
}

function waitForConnect(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("connect timeout")), 5_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), 5_000);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe("RealtimeGateway (Socket.IO rooms)", () => {
  let app: INestApplication;
  let url: string;
  let tokens: TokenService;
  let realtime: RealtimeService;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        RealtimeGateway,
        RealtimeService,
        TokenService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    tokens = moduleRef.get(TokenService);
    realtime = moduleRef.get(RealtimeService);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
  }, 20_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await app.close();
  }, 20_000);

  async function authedSocket(userId: string, role: string): Promise<Socket> {
    const socket = connect(url, tokens.signAccessToken(userId, role));
    sockets.push(socket);
    await waitForConnect(socket);
    return socket;
  }

  it("disconnects clients without a valid access token", async () => {
    const socket = connect(url);
    sockets.push(socket);
    // The transport may connect before handleConnection rejects the handshake;
    // the assertion is that the server then disconnects us.
    const closed = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server never disconnected")), 5_000);
      socket.once("disconnect", (reason: string) => {
        clearTimeout(timer);
        resolve(reason);
      });
      socket.once("connect_error", () => {
        clearTimeout(timer);
        resolve("connect_error");
      });
    });
    await waitForConnect(socket).catch(() => undefined);
    await expect(closed).resolves.toBeTypeOf("string");
    expect(socket.connected).toBe(false);
  }, 15_000);

  it("lets the booking's rider subscribe and receive negotiation pushes", async () => {
    const socket = await authedSocket(RIDER_USER_ID, "RIDER");
    const ack = (await socket.emitWithAck("subscribe:booking", {
      bookingId: BOOKING_ID,
    })) as AckOk;
    expect(ack).toMatchObject({ ok: true, room: `booking:${BOOKING_ID}` });

    const received = waitForEvent<{ seq: number; currentOfferPaise: number }>(
      socket,
      "negotiation:offer",
    );
    realtime.emitToBooking(BOOKING_ID, "negotiation:offer", {
      seq: 1,
      currentOfferPaise: 4200,
    });
    await expect(received).resolves.toMatchObject({ seq: 1, currentOfferPaise: 4200 });
  }, 15_000);

  it("rejects a non-party rider subscribing to the booking room", async () => {
    const socket = await authedSocket("rider-2", "RIDER");
    const ack = (await socket.emitWithAck("subscribe:booking", {
      bookingId: BOOKING_ID,
    })) as AckOk;
    expect(ack).toMatchObject({ ok: false, code: "FORBIDDEN" });
  }, 15_000);

  it("fans driver positions out to the geo cell room", async () => {
    const socket = await authedSocket(RIDER_USER_ID, "RIDER");
    const ack = (await socket.emitWithAck("subscribe:geo", {
      lat: LAT,
      lng: LNG,
    })) as AckOk;
    expect(ack).toMatchObject({ ok: true, room: `geo:${geoCellFor(LAT, LNG)}` });

    const received = waitForEvent<{ driverId: string; lat: number }>(
      socket,
      "geo:driver-position",
    );
    realtime.emitToGeoPoint(LAT, LNG, "geo:driver-position", {
      driverId: "driver-1",
      lat: LAT,
      lng: LNG,
    });
    await expect(received).resolves.toMatchObject({ driverId: "driver-1", lat: LAT });
  }, 15_000);
});
