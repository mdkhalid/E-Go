import type { ExecutionContext } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { AuthGuard } from "../src/shared/auth/auth.guard.js";
import { TokenService } from "../src/shared/auth/token.service.js";

function fakeContext(authorization?: string): { ctx: ExecutionContext; req: Record<string, unknown> } {
  const req: Record<string, unknown> = { headers: authorization ? { authorization } : {} };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, req };
}

describe("TokenService + AuthGuard", () => {
  const tokens = new TokenService();

  it("access token round-trips and the guard accepts it", () => {
    const token = tokens.signAccessToken("user-1", "RIDER");
    const claims = tokens.verifyAccessToken(token);
    expect(claims).toMatchObject({ sub: "user-1", role: "RIDER", type: "access" });

    const guard = new AuthGuard(tokens);
    const { ctx, req } = fakeContext(`Bearer ${token}`);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(req.user).toEqual({ userId: "user-1", role: "RIDER" });
  });

  it("refresh token is not accepted as an access token", () => {
    const { token } = tokens.signRefreshToken("user-1");
    const guard = new AuthGuard(tokens);
    const { ctx } = fakeContext(`Bearer ${token}`);
    expect(() => guard.canActivate(ctx)).toThrowError(expect.objectContaining({ code: "UNAUTHORIZED" }));
  });

  it("missing header is rejected", () => {
    const guard = new AuthGuard(tokens);
    const { ctx } = fakeContext();
    expect(() => guard.canActivate(ctx)).toThrowError(expect.objectContaining({ code: "UNAUTHORIZED" }));
  });
});
