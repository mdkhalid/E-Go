import { describe, expect, it } from "vitest";
import {
  decodeGeohash,
  encodeGeohash,
  haversineM,
  isUsableAccuracy,
  normalizePhoneIN,
} from "../src/index.js";

describe("geo", () => {
  it("haversine: identical points are 0 m apart", () => {
    const p = { lat: 28.6139, lng: 77.209 };
    expect(haversineM(p, p)).toBe(0);
  });

  it("haversine: 0.01 deg latitude is roughly 1.11 km", () => {
    const d = haversineM({ lat: 28.61, lng: 77.21 }, { lat: 28.62, lng: 77.21 });
    expect(d).toBeGreaterThan(1050);
    expect(d).toBeLessThan(1170);
  });

  it("geohash round-trips back near the original point", () => {
    const p = { lat: 28.6139, lng: 77.209 };
    const decoded = decodeGeohash(encodeGeohash(p, 6));
    expect(haversineM(p, decoded)).toBeLessThan(1200);
  });

  it("rejects invalid geohash characters", () => {
    expect(() => decodeGeohash("a!b")).toThrow();
  });

  it("accuracy gate uses the 65 m bound (LLD §3/§10)", () => {
    expect(isUsableAccuracy(65)).toBe(true);
    expect(isUsableAccuracy(66)).toBe(false);
  });
});

describe("normalizePhoneIN", () => {
  it("strips +91 / 91 / 0 prefixes", () => {
    expect(normalizePhoneIN("+91 98765 43210")).toBe("9876543210");
    expect(normalizePhoneIN("919876543210")).toBe("9876543210");
    expect(normalizePhoneIN("09876543210")).toBe("9876543210");
  });

  it("rejects invalid numbers", () => {
    expect(() => normalizePhoneIN("12345")).toThrow();
    expect(() => normalizePhoneIN("5876543210")).toThrow();
  });
});
