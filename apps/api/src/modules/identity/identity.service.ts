import { Injectable } from "@nestjs/common";
import { ApiError, normalizePhoneIN } from "@e-go/shared";
import { randomInt, timingSafeEqual } from "node:crypto";
import { loadEnv } from "../../shared/config/env.js";
import { PrismaService } from "../../shared/prisma/prisma.service.js";
import { hashOtp, TokenService } from "../../shared/auth/token.service.js";

type OtpRole = "RIDER" | "DRIVER";

const OTP_TTL_SECONDS = 300;
const OTP_MAX_ATTEMPTS = 5;
const OTP_REQUESTS_PER_HOUR = 5;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; phone: string; role: string };
}

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  async requestOtp(phoneRaw: string, role: OtpRole): Promise<{ expiresIn: number; devOtp?: string }> {
    const phone = normalizePhoneIN(phoneRaw);
    const hourAgo = new Date(Date.now() - 3600_000);
    const recent = await this.prisma.otpChallenge.count({
      where: { phone, role, createdAt: { gte: hourAgo } },
    });
    if (recent >= OTP_REQUESTS_PER_HOUR) {
      throw new ApiError("RATE_LIMITED", "Too many OTP requests for this number", true);
    }
    // Invalidate any previous unconsumed codes for this phone+role.
    await this.prisma.otpChallenge.updateMany({
      where: { phone, role, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.prisma.otpChallenge.create({
      data: {
        phone,
        role,
        codeHash: hashOtp(phone, code),
        expiresAt: new Date(Date.now() + OTP_TTL_SECONDS * 1000),
      },
    });
    // SMS provider integration is external setup; outside production the code is
    // returned for local dev/testing only. In production it must never be exposed.
    const devOtp = loadEnv().nodeEnv === "production" ? undefined : code;
    return { expiresIn: OTP_TTL_SECONDS, ...(devOtp ? { devOtp } : {}) };
  }

  async verifyOtp(phoneRaw: string, code: string, role: OtpRole): Promise<TokenPair> {
    const phone = normalizePhoneIN(phoneRaw);
    const challenge = await this.prisma.otpChallenge.findFirst({
      where: { phone, role, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (!challenge) {
      throw new ApiError("OTP_EXPIRED", "No active OTP for this number — request a new code", true);
    }
    if (challenge.expiresAt.getTime() < Date.now() || challenge.attempts >= OTP_MAX_ATTEMPTS) {
      await this.prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
      throw new ApiError("OTP_EXPIRED", "OTP expired — request a new code", true);
    }
    const expected = Buffer.from(challenge.codeHash);
    const actual = Buffer.from(hashOtp(phone, code));
    const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!matches) {
      await this.prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new ApiError("OTP_INVALID", "Incorrect OTP");
    }
    await this.prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });

    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing && existing.role !== role) {
      throw new ApiError(
        "VALIDATION_FAILED",
        `Phone is registered as ${existing.role}; OTP was requested for ${role}`,
      );
    }
    const user =
      existing ??
      (await this.prisma.user.create({
        data: {
          phone,
          role,
          // Riders get a profile immediately (name optional — onboarding never blocks on it).
          // Drivers get their Driver row later via KYC onboarding (needs city + vehicle).
          ...(role === "RIDER" ? { riderProfile: { create: {} } } : {}),
        },
      }));
    return this.issueTokenPair(user.id, phone, user.role);
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    try {
      this.tokens.verifyRefreshToken(refreshToken);
    } catch {
      throw new ApiError("UNAUTHORIZED", "Invalid or expired refresh token");
    }
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: TokenService.hashRefreshToken(refreshToken) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
      throw new ApiError("UNAUTHORIZED", "Refresh session revoked or expired");
    }
    // Rotation: old refresh token is single-use.
    await this.prisma.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    return this.issueTokenPair(session.user.id, session.user.phone, session.user.role);
  }

  async logout(refreshToken: string): Promise<{ revoked: boolean }> {
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: TokenService.hashRefreshToken(refreshToken) },
    });
    if (session && !session.revokedAt) {
      await this.prisma.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      return { revoked: true };
    }
    return { revoked: false };
  }

  private async issueTokenPair(userId: string, phone: string, role: string): Promise<TokenPair> {
    const accessToken = this.tokens.signAccessToken(userId, role);
    const { token: refreshToken } = this.tokens.signRefreshToken(userId);
    await this.prisma.authSession.create({
      data: {
        userId,
        refreshTokenHash: TokenService.hashRefreshToken(refreshToken),
        expiresAt: this.tokens.refreshExpiry(),
      },
    });
    return {
      accessToken,
      refreshToken,
      expiresIn: this.tokens.accessTtlSeconds,
      user: { id: userId, phone, role },
    };
  }
}
