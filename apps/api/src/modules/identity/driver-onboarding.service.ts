import { Injectable } from "@nestjs/common";
import { ApiError, type VehicleType } from "@e-go/shared";
import type {
  ApprovalStatus,
  KycDocumentStatus,
  KycDocumentType,
  KycStatus,
} from "@prisma/client";
import { PrismaService } from "../../shared/prisma/prisma.service.js";

export interface KycDocumentInput {
  docType: KycDocumentType;
  objectKey: string;
}

export interface SubmitKycInput {
  cityId: string;
  vehicleType: VehicleType;
  payoutAccountRef?: string | undefined;
  documents?: KycDocumentInput[] | undefined;
}

export interface AddVehicleInput {
  regNo: string;
  type: VehicleType;
  model?: string | undefined;
  permitNo?: string | undefined;
}

export type OnboardingStepStatus = "PENDING" | "COMPLETED" | "UNDER_REVIEW" | "REJECTED";

export interface OnboardingStep {
  key: "profile" | "documents" | "vehicle" | "payout" | "approval";
  status: OnboardingStepStatus;
}

/** Documents every driver owes; PERMIT only where applicable (not for bikes). */
export function requiredKycDocTypes(vehicleType: VehicleType): KycDocumentType[] {
  return vehicleType === "BIKE"
    ? ["LICENSE", "VEHICLE_RC"]
    : ["LICENSE", "VEHICLE_RC", "PERMIT"];
}

export interface OnboardingDriverState {
  vehicleType: VehicleType;
  kycStatus: KycStatus;
  approvalStatus: ApprovalStatus;
  payoutAccountRef: string | null;
}

export interface OnboardingDocumentState {
  docType: KycDocumentType;
  status: KycDocumentStatus;
  rejectionReason: string | null;
}

export interface OnboardingChecklist {
  status: "NOT_STARTED" | "IN_PROGRESS" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "SUSPENDED";
  kycStatus: KycStatus;
  approvalStatus: ApprovalStatus | null;
  steps: OnboardingStep[];
  missingDocuments: KycDocumentType[];
  rejectedDocuments: Array<{ docType: KycDocumentType; reason: string | null }>;
  nextStep: OnboardingStep["key"] | null;
}

/**
 * Guided, resumable onboarding state (LLD §2): derived purely from what is
 * already persisted, so an interrupted signup resumes at `nextStep`.
 */
export function buildOnboardingChecklist(input: {
  driver: OnboardingDriverState | null;
  vehicleCount: number;
  documents: OnboardingDocumentState[];
}): OnboardingChecklist {
  const { driver, vehicleCount, documents } = input;
  const required = driver ? requiredKycDocTypes(driver.vehicleType) : [];
  const byType = new Map(documents.map((d) => [d.docType, d] as const));
  const missingDocuments = required.filter((t) => !byType.has(t));
  const rejectedDocuments = required
    .map((t) => byType.get(t))
    .filter((d): d is NonNullable<typeof d> => d !== undefined && d.status === "REJECTED")
    .map((d) => ({ docType: d.docType, reason: d.rejectionReason }));

  let documentsStep: OnboardingStepStatus;
  if (!driver || missingDocuments.length > 0) documentsStep = "PENDING";
  else if (rejectedDocuments.length > 0) documentsStep = "REJECTED";
  else if (required.every((t) => byType.get(t)?.status === "APPROVED")) documentsStep = "COMPLETED";
  else documentsStep = "UNDER_REVIEW";

  let approvalStep: OnboardingStepStatus = "PENDING";
  if (driver?.approvalStatus === "APPROVED") approvalStep = "COMPLETED";
  else if (driver?.approvalStatus === "REJECTED" || driver?.approvalStatus === "SUSPENDED") {
    approvalStep = "REJECTED";
  } else if (driver && documentsStep !== "PENDING") approvalStep = "UNDER_REVIEW";

  const steps: OnboardingStep[] = [
    { key: "profile", status: driver ? "COMPLETED" : "PENDING" },
    { key: "documents", status: documentsStep },
    { key: "vehicle", status: vehicleCount > 0 ? "COMPLETED" : "PENDING" },
    { key: "payout", status: driver?.payoutAccountRef ? "COMPLETED" : "PENDING" },
    { key: "approval", status: approvalStep },
  ];

  let status: OnboardingChecklist["status"];
  if (!driver) status = "NOT_STARTED";
  else if (driver.approvalStatus === "APPROVED") status = "APPROVED";
  else if (driver.approvalStatus === "SUSPENDED") status = "SUSPENDED";
  else if (driver.approvalStatus === "REJECTED" || documentsStep === "REJECTED") status = "REJECTED";
  else if (documentsStep === "UNDER_REVIEW" || documentsStep === "COMPLETED") status = "UNDER_REVIEW";
  else status = "IN_PROGRESS";

  return {
    status,
    kycStatus: driver?.kycStatus ?? "NOT_SUBMITTED",
    approvalStatus: driver?.approvalStatus ?? null,
    steps,
    missingDocuments,
    rejectedDocuments,
    nextStep: steps.find((s) => s.status !== "COMPLETED")?.key ?? null,
  };
}

/** Indian plate normalisation for uniqueness (same vehicle, same formatting everywhere). */
export function normalizeRegNo(regNo: string): string {
  return regNo.trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Driver KYC + vehicle onboarding (LLD §2, FEATURES easy onboarding): one
 * guided checklist completable in pieces. Submissions set `PENDING` only —
 * approval is the admin slice's job, and no passenger trip is possible
 * until then (existing APPROVED guards in geo/negotiation enforce it).
 */
@Injectable()
export class DriverOnboardingService {
  constructor(private readonly prisma: PrismaService) {}

  async submitKyc(userId: string, input: SubmitKycInput) {
    const city = await this.prisma.city.findUnique({ where: { id: input.cityId } });
    if (!city) throw new ApiError("VALIDATION_FAILED", "City not found");

    const existing = await this.prisma.driver.findUnique({ where: { userId } });
    if (existing?.approvalStatus === "APPROVED") {
      throw new ApiError(
        "VALIDATION_FAILED",
        "Driver already approved — KYC changes go through admin support",
      );
    }

    // Duplicate doc types in one payload: last one wins.
    const documents = [...new Map((input.documents ?? []).map((d) => [d.docType, d])).values()];
    const kycStatus: KycStatus =
      documents.length > 0
        ? "PENDING"
        : (existing?.kycStatus ?? "NOT_SUBMITTED");

    const driver = await this.prisma.$transaction(async (tx) => {
      const upserted = await tx.driver.upsert({
        where: { userId },
        create: {
          userId,
          cityId: input.cityId,
          vehicleType: input.vehicleType,
          kycStatus,
          approvalStatus: "PENDING",
          payoutAccountRef: input.payoutAccountRef ?? null,
        },
        update: {
          cityId: input.cityId,
          vehicleType: input.vehicleType,
          kycStatus,
          ...(input.payoutAccountRef !== undefined
            ? { payoutAccountRef: input.payoutAccountRef }
            : {}),
        },
      });
      for (const doc of documents) {
        await tx.kycDocument.upsert({
          where: { driverId_docType: { driverId: upserted.id, docType: doc.docType } },
          create: {
            driverId: upserted.id,
            docType: doc.docType,
            objectKey: doc.objectKey,
            status: "PENDING",
          },
          update: { objectKey: doc.objectKey, status: "PENDING", rejectionReason: null },
        });
      }
      return upserted;
    });

    const savedDocs = await this.prisma.kycDocument.findMany({
      where: { driverId: driver.id },
      orderBy: { docType: "asc" },
    });
    return {
      driverId: driver.id,
      kycStatus: driver.kycStatus,
      approvalStatus: driver.approvalStatus,
      documents: savedDocs.map((d) => ({
        docType: d.docType,
        objectKey: d.objectKey,
        status: d.status,
        rejectionReason: d.rejectionReason,
      })),
    };
  }

  async addVehicle(userId: string, input: AddVehicleInput) {
    const driver = await this.prisma.driver.findUnique({ where: { userId } });
    if (!driver) {
      throw new ApiError(
        "VALIDATION_FAILED",
        "Complete the first onboarding step (city + vehicle type) before adding a vehicle",
      );
    }
    const regNo = normalizeRegNo(input.regNo);
    const existing = await this.prisma.vehicle.findUnique({ where: { regNo } });
    if (existing && existing.driverId !== driver.id) {
      throw new ApiError(
        "VALIDATION_FAILED",
        "This registration number is already registered to another driver",
      );
    }

    const vehicle = await this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.vehicle.update({
            where: { id: existing.id },
            data: { type: input.type, model: input.model ?? null, permitNo: input.permitNo ?? null },
          })
        : await tx.vehicle.create({
            data: {
              driverId: driver.id,
              regNo,
              type: input.type,
              model: input.model ?? null,
              permitNo: input.permitNo ?? null,
            },
          });
      await tx.driver.update({ where: { id: driver.id }, data: { vehicleType: input.type } });
      return saved;
    });
    return vehicle;
  }

  async getOnboarding(userId: string) {
    const driver = await this.prisma.driver.findUnique({
      where: { userId },
      include: {
        vehicles: { select: { id: true } },
        kycDocuments: { select: { docType: true, status: true, rejectionReason: true } },
      },
    });
    if (!driver) return buildOnboardingChecklist({ driver: null, vehicleCount: 0, documents: [] });
    return buildOnboardingChecklist({
      driver: {
        vehicleType: driver.vehicleType,
        kycStatus: driver.kycStatus,
        approvalStatus: driver.approvalStatus,
        payoutAccountRef: driver.payoutAccountRef,
      },
      vehicleCount: driver.vehicles.length,
      documents: driver.kycDocuments,
    });
  }
}
