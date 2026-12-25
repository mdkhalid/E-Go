import { describe, expect, it } from "vitest";
import {
  DriverOnboardingService,
  buildOnboardingChecklist,
  normalizeRegNo,
  requiredKycDocTypes,
} from "../src/modules/identity/driver-onboarding.service.js";
import { RiderProfileService } from "../src/modules/identity/rider-profile.service.js";
import type { PrismaService } from "../src/shared/prisma/prisma.service.js";

function asPrisma(fake: unknown): PrismaService {
  return fake as PrismaService;
}

// ---------------------------------------------------------------- rider fake

interface PlaceRow {
  id: string;
  riderId: string;
  label: string;
  lat: number;
  lng: number;
  addressLabel: string;
  landmark: string | null;
  isDefault: boolean;
  createdAt: Date;
}

function riderFake() {
  const rider = {
    id: "rider-profile-1",
    userId: "user-1",
    name: null as string | null,
    language: null as string | null,
    trustScore: 5,
    tripsCount: 0,
    cancelCount: 0,
  };
  const places: PlaceRow[] = [];
  let seq = 0;

  const placeOps = {
    findFirst: async ({ where }: { where: { riderId: string; label: string } }) =>
      places.find((p) => p.riderId === where.riderId && p.label === where.label) ?? null,
    findMany: async ({ where }: { where: { riderId: string } }) =>
      places
        .filter((p) => p.riderId === where.riderId)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.getTime() - b.createdAt.getTime()),
    create: async ({ data }: { data: Omit<PlaceRow, "id" | "createdAt"> }) => {
      const row: PlaceRow = {
        ...data,
        id: `place-${++seq}`,
        createdAt: new Date(Date.now() + seq),
      };
      places.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<PlaceRow> }) => {
      const row = places.find((p) => p.id === where.id);
      if (!row) throw new Error("place not found");
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { riderId: string; id?: { not: string } };
      data: Partial<PlaceRow>;
    }) => {
      let count = 0;
      for (const p of places) {
        if (p.riderId === where.riderId && p.id !== where.id?.not) {
          Object.assign(p, data);
          count++;
        }
      }
      return { count };
    },
  };

  return {
    rider,
    places,
    prisma: asPrisma({
      riderProfile: {
        findUnique: async ({ where }: { where: { userId: string } }) =>
          where.userId === rider.userId ? rider : null,
        update: async ({ data }: { data: Partial<typeof rider> }) => Object.assign(rider, data),
      },
      riderPlace: placeOps,
      $transaction: async (fn: (tx: { riderPlace: typeof placeOps }) => unknown) =>
        fn({ riderPlace: placeOps }),
    }),
  };
}

// ---------------------------------------------------------------- driver fake

interface DriverRow {
  id: string;
  userId: string;
  cityId: string;
  vehicleType: string;
  kycStatus: string;
  approvalStatus: string;
  payoutAccountRef: string | null;
}

function driverFake() {
  const drivers = new Map<string, DriverRow>(); // by userId
  const docs = new Map<string, { driverId: string; docType: string; objectKey: string; status: string; rejectionReason: string | null }>();
  const vehicles = new Map<string, { id: string; driverId: string; regNo: string; type: string; model: string | null; permitNo: string | null }>();
  let driverSeq = 0;
  let vehicleSeq = 0;

  const driverOps = {
    findUnique: async (args: { where: { userId: string }; include?: unknown }) => {
      const row = drivers.get(args.where.userId);
      if (!row) return null;
      if (!args.include) return row;
      return {
        ...row,
        vehicles: [...vehicles.values()].filter((v) => v.driverId === row.id),
        kycDocuments: [...docs.values()].filter((d) => d.driverId === row.id),
      };
    },
    upsert: async ({ where, create, update }: { where: { userId: string }; create: DriverRow & { id?: string }; update: Partial<DriverRow> }) => {
      const existing = drivers.get(where.userId);
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      const row: DriverRow = { ...create, id: `driver-${++driverSeq}` };
      drivers.set(where.userId, row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<DriverRow> }) => {
      const row = [...drivers.values()].find((d) => d.id === where.id);
      if (!row) throw new Error("driver not found");
      Object.assign(row, data);
      return row;
    },
  };

  const ops = {
    city: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === "city-1" ? { id: "city-1" } : null,
    },
    driver: driverOps,
    kycDocument: {
      upsert: async ({ where, create, update }: { where: { driverId_docType: { driverId: string; docType: string } }; create: { driverId: string; docType: string; objectKey: string; status: string }; update: { objectKey: string; status: string; rejectionReason: string | null } }) => {
        const key = `${where.driverId_docType.driverId}:${where.driverId_docType.docType}`;
        const existing = docs.get(key);
        if (existing) {
          Object.assign(existing, update, { objectKey: update.objectKey });
          return existing;
        }
        const row = { ...create, rejectionReason: null };
        docs.set(key, row);
        return row;
      },
      findMany: async ({ where }: { where: { driverId: string } }) =>
        [...docs.values()].filter((d) => d.driverId === where.driverId),
    },
    vehicle: {
      findUnique: async ({ where }: { where: { regNo: string } }) => vehicles.get(where.regNo) ?? null,
      create: async ({ data }: { data: { driverId: string; regNo: string; type: string; model: string | null; permitNo: string | null } }) => {
        const row = { ...data, id: `vehicle-${++vehicleSeq}` };
        vehicles.set(data.regNo, row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<{ type: string; model: string | null; permitNo: string | null }> }) => {
        const row = [...vehicles.values()].find((v) => v.id === where.id);
        if (!row) throw new Error("vehicle not found");
        Object.assign(row, data);
        return row;
      },
    },
    $transaction: async (fn: (tx: typeof ops) => unknown) => fn(ops),
  };

  return { drivers, docs, vehicles, prisma: asPrisma(ops) };
}

// ------------------------------------------------------------------- tests

describe("requiredKycDocTypes", () => {
  it("requires LICENSE + RC for bikes, plus PERMIT for permit vehicles", () => {
    expect(requiredKycDocTypes("BIKE")).toEqual(["LICENSE", "VEHICLE_RC"]);
    expect(requiredKycDocTypes("AUTO")).toEqual(["LICENSE", "VEHICLE_RC", "PERMIT"]);
    expect(requiredKycDocTypes("E_RICKSHAW")).toEqual(["LICENSE", "VEHICLE_RC", "PERMIT"]);
  });
});

describe("buildOnboardingChecklist (guided, resumable)", () => {
  it("no driver row yet → NOT_STARTED at the profile step", () => {
    const c = buildOnboardingChecklist({ driver: null, vehicleCount: 0, documents: [] });
    expect(c.status).toBe("NOT_STARTED");
    expect(c.kycStatus).toBe("NOT_SUBMITTED");
    expect(c.approvalStatus).toBeNull();
    expect(c.nextStep).toBe("profile");
  });

  it("started but nothing submitted → missing lists every required doc", () => {
    const c = buildOnboardingChecklist({
      driver: { vehicleType: "AUTO", kycStatus: "NOT_SUBMITTED", approvalStatus: "PENDING", payoutAccountRef: null },
      vehicleCount: 0,
      documents: [],
    });
    expect(c.status).toBe("IN_PROGRESS");
    expect(c.missingDocuments).toEqual(["LICENSE", "VEHICLE_RC", "PERMIT"]);
    expect(c.steps).toMatchObject([
      { key: "profile", status: "COMPLETED" },
      { key: "documents", status: "PENDING" },
      { key: "vehicle", status: "PENDING" },
      { key: "payout", status: "PENDING" },
      { key: "approval", status: "PENDING" },
    ]);
    expect(c.nextStep).toBe("documents");
  });

  it("all docs in review + vehicle + payout → UNDER_REVIEW waiting on documents/approval", () => {
    const c = buildOnboardingChecklist({
      driver: { vehicleType: "BIKE", kycStatus: "PENDING", approvalStatus: "PENDING", payoutAccountRef: "upi://driver@ok" },
      vehicleCount: 1,
      documents: [
        { docType: "LICENSE", status: "PENDING", rejectionReason: null },
        { docType: "VEHICLE_RC", status: "PENDING", rejectionReason: null },
      ],
    });
    expect(c.status).toBe("UNDER_REVIEW");
    expect(c.missingDocuments).toEqual([]);
    expect(c.nextStep).toBe("documents");
  });

  it("rejected doc surfaces its reason and routes the driver back to documents", () => {
    const c = buildOnboardingChecklist({
      driver: { vehicleType: "BIKE", kycStatus: "REJECTED", approvalStatus: "PENDING", payoutAccountRef: null },
      vehicleCount: 0,
      documents: [
        { docType: "LICENSE", status: "REJECTED", rejectionReason: "Photo too blurry — retake in daylight" },
        { docType: "VEHICLE_RC", status: "APPROVED", rejectionReason: null },
      ],
    });
    expect(c.status).toBe("REJECTED");
    expect(c.rejectedDocuments).toEqual([
      { docType: "LICENSE", reason: "Photo too blurry — retake in daylight" },
    ]);
    expect(c.nextStep).toBe("documents");
  });

  it("approved driver → every step COMPLETED, no next step", () => {
    const c = buildOnboardingChecklist({
      driver: { vehicleType: "AUTO", kycStatus: "APPROVED", approvalStatus: "APPROVED", payoutAccountRef: "upi://d@ok" },
      vehicleCount: 1,
      documents: [
        { docType: "LICENSE", status: "APPROVED", rejectionReason: null },
        { docType: "VEHICLE_RC", status: "APPROVED", rejectionReason: null },
        { docType: "PERMIT", status: "APPROVED", rejectionReason: null },
      ],
    });
    expect(c.status).toBe("APPROVED");
    expect(c.steps.every((s) => s.status === "COMPLETED")).toBe(true);
    expect(c.nextStep).toBeNull();
  });
});

describe("RiderProfileService (profile + saved places)", () => {
  it("updates optional name/language without touching trips", async () => {
    const fake = riderFake();
    const svc = new RiderProfileService(fake.prisma);
    const updated = await svc.updateProfile("user-1", { name: "Asha", language: "hi" });
    expect(updated).toMatchObject({ name: "Asha", language: "hi", tripsCount: 0 });
  });

  it("preset place is a singleton (re-saving Home moves it); default switches in one save", async () => {
    const fake = riderFake();
    const svc = new RiderProfileService(fake.prisma);
    const base = { lat: 12.97, lng: 77.59, addressLabel: "Home street" };

    const home = await svc.savePlace("user-1", { ...base, label: "HOME", isDefault: true });
    const moved = await svc.savePlace("user-1", { ...base, label: "HOME", lat: 12.98, isDefault: true });
    expect(moved.id).toBe(home.id);
    expect(fake.places).toHaveLength(1);
    expect(moved.lat).toBe(12.98);

    await svc.savePlace("user-1", { ...base, label: "CUSTOM", addressLabel: "Market", isDefault: true });
    expect(fake.places).toHaveLength(2);
    const { places } = await svc.listPlaces("user-1");
    expect(places[0]?.label).toBe("CUSTOM"); // default first
    expect(places.find((p) => p.label === "HOME")?.isDefault).toBe(false);
  });
});

describe("DriverOnboardingService", () => {
  it("normalizes registration numbers", () => {
    expect(normalizeRegNo(" ka 01 ab 1234 ")).toBe("KA01AB1234");
  });

  it("rejects an unknown city and keeps submissions PENDING (never self-approves)", async () => {
    const fake = driverFake();
    const svc = new DriverOnboardingService(fake.prisma);
    await expect(
      svc.submitKyc("user-9", { cityId: "nowhere", vehicleType: "AUTO" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    const result = await svc.submitKyc("user-9", {
      cityId: "city-1",
      vehicleType: "AUTO",
      payoutAccountRef: "upi://driver@ok",
      documents: [
        { docType: "LICENSE", objectKey: "kyc/user-9/license-v1.jpg" },
        { docType: "LICENSE", objectKey: "kyc/user-9/license-v2.jpg" }, // duplicate: last wins
      ],
    });
    expect(result).toMatchObject({ kycStatus: "PENDING", approvalStatus: "PENDING" });
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0]?.objectKey).toBe("kyc/user-9/license-v2.jpg");

    const checklist = await svc.getOnboarding("user-9");
    expect(checklist.status).toBe("IN_PROGRESS");
    expect(checklist.missingDocuments).toEqual(["VEHICLE_RC", "PERMIT"]);
    expect(checklist.nextStep).toBe("documents");
  });

  it("adds a vehicle (normalized regNo) only after step 1, and refuses another driver's plate", async () => {
    const fake = driverFake();
    const svc = new DriverOnboardingService(fake.prisma);

    await expect(
      svc.addVehicle("user-1", { regNo: "KA01AB1234", type: "AUTO" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    await svc.submitKyc("user-1", { cityId: "city-1", vehicleType: "E_RICKSHAW" });
    const vehicle = await svc.addVehicle("user-1", { regNo: "ka 01 ab 1234", type: "AUTO", model: "Bajaj" });
    expect(vehicle.regNo).toBe("KA01AB1234");
    expect(fake.drivers.get("user-1")?.vehicleType).toBe("AUTO"); // synced from the vehicle

    await svc.submitKyc("user-2", { cityId: "city-1", vehicleType: "AUTO" });
    await expect(
      svc.addVehicle("user-2", { regNo: "KA01AB1234", type: "AUTO" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
