import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { loadEnv, type EnvConfig } from "../config/env.js";

export interface AccessTokenClaims {
  sub: string;
  role: string;
  type: "access";
}

export interface RefreshTokenClaims {
  sub: string;
  type: "refresh";
  jti: string;
}

/** Signs/verifies JWTs (STACK §2 auth). Refresh tokens are rotating: the
 *  service stores only a SHA-256 hash of the refresh JWT in `auth_sessions`. */
@Injectable()
export class TokenService {
  private readonly env: EnvConfig;

  constructor() {
    this.env = loadEnv();
  }

  signAccessToken(userId: string, role: string): string {
    const claims: AccessTokenClaims = { sub: userId, role, type: "access" };
    return jwt.sign(claims, this.env.jwtAccessSecret, {
      expiresIn: this.env.jwtAccessTtlSeconds,
    });
  }

  verifyAccessToken(token: string): AccessTokenClaims {
    const decoded = jwt.verify(token, this.env.jwtAccessSecret);
    const claims = decoded as Partial<AccessTokenClaims>;
    if (claims.type !== "access" || typeof claims.sub !== "string") {
      throw new Error("Not an access token");
    }
    return claims as AccessTokenClaims;
  }

  signRefreshToken(userId: string): { token: string; jti: string } {
    const jti = randomUUID();
    const claims: RefreshTokenClaims = { sub: userId, type: "refresh", jti };
    const token = jwt.sign(claims, this.env.jwtRefreshSecret, {
      expiresIn: this.env.jwtRefreshTtlSeconds,
    });
    return { token, jti };
  }

  verifyRefreshToken(token: string): RefreshTokenClaims {
    const decoded = jwt.verify(token, this.env.jwtRefreshSecret);
    const claims = decoded as Partial<RefreshTokenClaims>;
    if (claims.type !== "refresh" || typeof claims.sub !== "string" || typeof claims.jti !== "string") {
      throw new Error("Not a refresh token");
    }
    return claims as RefreshTokenClaims;
  }

  static hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  refreshExpiry(): Date {
    return new Date(Date.now() + this.env.jwtRefreshTtlSeconds * 1000);
  }

  get accessTtlSeconds(): number {
    return this.env.jwtAccessTtlSeconds;
  }

  get isProduction(): boolean {
    return this.env.nodeEnv === "production";
  }
}

/** Hash an OTP code with its phone so a leaked DB row doesn't reveal codes. */
export function hashOtp(phone: string, code: string): string {
  return createHash("sha256").update(`${phone}:${code}`).digest("hex");
}
