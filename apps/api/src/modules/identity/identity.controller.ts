import { Body, Controller, Post } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { IdentityService } from "./identity.service.js";

const roleSchema = z.enum(["RIDER", "DRIVER"]);

const otpRequestSchema = z.object({ phone: z.string().min(10), role: roleSchema });
const otpVerifySchema = z.object({
  phone: z.string().min(10),
  code: z.string().regex(/^\d{6}$/),
  role: roleSchema,
});
const refreshSchema = z.object({ refresh_token: z.string().min(1) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

/** Phone OTP login (LLD §2): request → verify → JWT pair; refresh rotates. */
@Controller("auth")
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Post("otp/request")
  async requestOtp(@Body() body: unknown) {
    const { phone, role } = parse(otpRequestSchema, body);
    return this.identity.requestOtp(phone, role);
  }

  @Post("otp/verify")
  async verifyOtp(@Body() body: unknown) {
    const { phone, code, role } = parse(otpVerifySchema, body);
    const pair = await this.identity.verifyOtp(phone, code, role);
    return {
      access_token: pair.accessToken,
      refresh_token: pair.refreshToken,
      token_type: "Bearer",
      expires_in: pair.expiresIn,
      user: pair.user,
    };
  }

  @Post("refresh")
  async refresh(@Body() body: unknown) {
    const { refresh_token } = parse(refreshSchema, body);
    const pair = await this.identity.refresh(refresh_token);
    return {
      access_token: pair.accessToken,
      refresh_token: pair.refreshToken,
      token_type: "Bearer",
      expires_in: pair.expiresIn,
      user: pair.user,
    };
  }

  @Post("logout")
  async logout(@Body() body: unknown) {
    const { refresh_token } = parse(refreshSchema, body);
    return this.identity.logout(refresh_token);
  }
}
