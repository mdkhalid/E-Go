import { Injectable } from "@nestjs/common";
import { encodeGeohash } from "@e-go/shared";

/** Server→client event names (LLD §2/§7A, HLD §7). Client→server is subscribe/unsubscribe only:
 *  every mutation persists via REST first, then the service pushes (persisted first, pushed second). */
export const RealtimeEvents = {
  NEGOTIATION_OFFER: "negotiation:offer",
  NEGOTIATION_ACCEPTED: "negotiation:accepted",
  NEGOTIATION_REJECTED: "negotiation:rejected",
  NEGOTIATION_EXPIRED: "negotiation:expired",
  CHAT_MESSAGE: "chat:message",
  TRIP_STATUS: "trip:status",
  TRIP_PICKUP_UPDATED: "trip:pickup-updated",
  TRIP_FARE_CHANGE: "trip:fare-change",
  TRIP_DRIVER_POSITION: "trip:driver-position",
  DRIVER_POSITION: "geo:driver-position",
  DRIVER_OFFLINE: "geo:driver-offline",
} as const;

/** Room per booking: rider + assigned driver (broadcast drivers while unassigned, LLD §4). */
export function bookingRoomId(bookingId: string): string {
  return `booking:${bookingId}`;
}

/** Room per precision-5 geohash cell (~5 km): riders fan-out only for cells they view (HLD §7). */
export function geoRoomId(geohash5: string): string {
  return `geo:${geohash5.toLowerCase()}`;
}

export function geoCellFor(lat: number, lng: number): string {
  return encodeGeohash({ lat, lng }, 5);
}

const GEOHASH5 = /^[0-9bcdefghjkmnpqrstuvwxyz]{5}$/i;
export function isValidGeohash5(value: unknown): value is string {
  return typeof value === "string" && GEOHASH5.test(value);
}

/** Minimal structural slice of a Socket.IO server, so services stay gateway-agnostic (and testable). */
export interface RealtimeServerLike {
  to(room: string): { emit(event: string, payload: unknown): void };
}

/**
 * Broadcaster used by feature services after their REST writes commit.
 * No server attached (unit tests / early boot) → deliberate no-op: Postgres is
 * truth and clients re-sync by `seq` on reconnect (LLD §4/§7A), so a dropped
 * push never loses state.
 */
@Injectable()
export class RealtimeService {
  private server: RealtimeServerLike | null = null;

  attach(server: RealtimeServerLike): void {
    this.server = server;
  }

  detach(): void {
    this.server = null;
  }

  emitToBooking(bookingId: string, event: string, payload: unknown): void {
    this.server?.to(bookingRoomId(bookingId)).emit(event, payload);
  }

  emitToGeoCell(geohash5: string, event: string, payload: unknown): void {
    this.server?.to(geoRoomId(geohash5)).emit(event, payload);
  }

  emitToGeoPoint(
    lat: number,
    lng: number,
    event: string,
    payload: unknown,
  ): void {
    this.emitToGeoCell(geoCellFor(lat, lng), event, payload);
  }
}
