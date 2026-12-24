import { type CanActivate, type ExecutionContext, Injectable } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { TokenService } from "./token.service.js";

export interface AuthedRequest {
  user: { userId: string; role: string };
  headers: Record<string, string | string[] | undefined>;
}

/** Verifies `Authorization: Bearer <access JWT>` (LLD §2). Errors use the shared envelope. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) {
      throw new ApiError("UNAUTHORIZED", "Missing Bearer access token");
    }
    try {
      const claims = this.tokens.verifyAccessToken(header.slice("Bearer ".length));
      req.user = { userId: claims.sub, role: claims.role };
      return true;
    } catch {
      throw new ApiError("UNAUTHORIZED", "Invalid or expired access token");
    }
  }
}

