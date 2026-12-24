import { Injectable, type NestMiddleware } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export interface RequestWithContext extends Request {
  requestId: string;
}

/** Assigns `x-request-id` (echoing the client's if sent) and logs method+path+status at finish. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    req.requestId = (req.header("x-request-id") ?? randomUUID()).toString();
    res.setHeader("x-request-id", req.requestId);
    res.on("finish", () => {
      // Structured one-liner; Pino replaces this in Phase 1 observability work.
      console.log(
        JSON.stringify({
          level: "info",
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
        }),
      );
    });
    next();
  }
}
