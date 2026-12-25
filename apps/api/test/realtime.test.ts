import { encodeGeohash } from "@e-go/shared";
import { describe, expect, it } from "vitest";
import { extractAccessToken } from "../src/shared/realtime/realtime.gateway.js";
import {
  RealtimeService,
  bookingRoomId,
  geoCellFor,
  geoRoomId,
  isValidGeohash5,
} from "../src/shared/realtime/realtime.service.js";

describe("realtime rooms (LLD §2, HLD §7)", () => {
  it("names booking and geo rooms", () => {
    expect(bookingRoomId("b-1")).toBe("booking:b-1");
    expect(geoRoomId("tdr1w")).toBe("geo:tdr1w");
    expect(geoRoomId("TDR1W")).toBe("geo:tdr1w");
  });

  it("geo cell is the precision-5 geohash of the point", () => {
    const cell = geoCellFor(12.9716, 77.5946);
    expect(cell).toBe(encodeGeohash({ lat: 12.9716, lng: 77.5946 }, 5));
    expect(isValidGeohash5(cell)).toBe(true);
  });

  it("rejects malformed geohash5 cells", () => {
    expect(isValidGeohash5("tdr1")).toBe(false);
    expect(isValidGeohash5("tdr1wz")).toBe(false);
    expect(isValidGeohash5("aiouy")).toBe(false); // letters outside the geohash alphabet
    expect(isValidGeohash5(12345)).toBe(false);
    expect(isValidGeohash5(undefined)).toBe(false);
  });
});

describe("extractAccessToken", () => {
  it("prefers handshake auth.token, falls back to the Bearer header", () => {
    expect(
      extractAccessToken({ auth: { token: "auth-tok" }, headers: { authorization: "Bearer hdr-tok" } }),
    ).toBe("auth-tok");
    expect(extractAccessToken({ headers: { authorization: "Bearer hdr-tok" } })).toBe("hdr-tok");
    expect(extractAccessToken({ headers: {} })).toBeNull();
    expect(extractAccessToken({ auth: { token: "" } })).toBeNull();
  });
});

describe("RealtimeService", () => {
  it("is a no-op before a server is attached (Postgres is truth)", () => {
    const realtime = new RealtimeService();
    expect(() => realtime.emitToBooking("b-1", "chat:message", {})).not.toThrow();
    expect(() => realtime.emitToGeoPoint(12.97, 77.59, "geo:driver-position", {})).not.toThrow();
  });

  it("routes booking and geo-cell events to their rooms", () => {
    const sent: Array<{ room: string; event: string; payload: unknown }> = [];
    const realtime = new RealtimeService();
    realtime.attach({
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => sent.push({ room, event, payload }),
      }),
    });

    realtime.emitToBooking("b-1", "chat:message", { seq: 3 });
    realtime.emitToGeoPoint(12.9716, 77.5946, "geo:driver-position", { driverId: "d-1" });

    expect(sent).toEqual([
      { room: "booking:b-1", event: "chat:message", payload: { seq: 3 } },
      {
        room: `geo:${geoCellFor(12.9716, 77.5946)}`,
        event: "geo:driver-position",
        payload: { driverId: "d-1" },
      },
    ]);
  });
});
