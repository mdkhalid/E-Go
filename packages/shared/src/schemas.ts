import { z } from "zod";
import { ApiError } from "./errors.js";

/** Normalize an Indian mobile to 10 digits (strips +91 / 91 / 0 prefixes). */
export function normalizePhoneIN(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const national = digits.length > 10 && digits.startsWith("91") ? digits.slice(2) : digits;
  const ten = national.length === 11 && national.startsWith("0") ? national.slice(1) : national;
  if (!/^[6-9]\d{9}$/.test(ten)) {
    throw new ApiError("VALIDATION_FAILED", `Invalid Indian mobile number: ${raw}`);
  }
  return ten;
}

export const phoneINSchema = z
  .string()
  .transform((v) => normalizePhoneIN(v));

export const latLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const vehicleTypeSchema = z.enum(["E_RICKSHAW", "AUTO", "BIKE"]);
