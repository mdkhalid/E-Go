import { describe, expect, it } from "vitest";
import { isCommsWindowOpen } from "../src/modules/trip/comms.service.js";

describe("isCommsWindowOpen (LLD §7A)", () => {
  const completedAt = new Date("2026-01-01T10:00:00Z");
  const withinGrace = completedAt.getTime() + 10 * 60_000;
  const afterGrace = completedAt.getTime() + 16 * 60_000;

  it("closed before confirmation", () => {
    expect(isCommsWindowOpen("NEGOTIATING", null, completedAt.getTime())).toBe(false);
    expect(isCommsWindowOpen("REQUESTED", null, completedAt.getTime())).toBe(false);
  });

  it("open CONFIRMED → IN_PROGRESS", () => {
    expect(isCommsWindowOpen("CONFIRMED", null, completedAt.getTime())).toBe(true);
    expect(isCommsWindowOpen("DRIVER_ARRIVED", null, completedAt.getTime())).toBe(true);
    expect(isCommsWindowOpen("IN_PROGRESS", null, completedAt.getTime())).toBe(true);
  });

  it("15-minute grace after completion, then closed", () => {
    expect(isCommsWindowOpen("COMPLETED", completedAt, withinGrace)).toBe(true);
    expect(isCommsWindowOpen("PAID", completedAt, withinGrace)).toBe(true);
    expect(isCommsWindowOpen("COMPLETED", completedAt, afterGrace)).toBe(false);
    expect(isCommsWindowOpen("RATED", completedAt, afterGrace)).toBe(false);
  });
});
