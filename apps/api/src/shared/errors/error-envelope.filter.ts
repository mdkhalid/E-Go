import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { ErrorCode, ErrorEnvelope } from "@e-go/shared";
import type { Response } from "express";

/**
 * Global filter: every API failure is the LLD §2 envelope `{code, message, retryable}`.
 * Duck-types shared `ApiError` (code/message/retryable) instead of importing its
 * runtime — the API is CommonJS, `@e-go/shared` ships ESM; types stay shared.
 */
@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const envelope = this.toEnvelope(exception);
    const status = this.statusFor(exception, envelope);
    res.status(status).json(envelope);
  }

  private toEnvelope(exception: unknown): ErrorEnvelope {
    if (
      exception !== null &&
      typeof exception === "object" &&
      "code" in exception &&
      "message" in exception &&
      "retryable" in exception
    ) {
      const e = exception as { code: ErrorCode; message: string; retryable: boolean };
      return { code: e.code, message: e.message, retryable: e.retryable };
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const message =
        typeof body === "string"
          ? body
          : ((body as { message?: string | string[] })?.message?.toString() ?? exception.message);
      const code: ErrorCode =
        exception.getStatus() === HttpStatus.NOT_FOUND
          ? "NOT_FOUND"
          : exception.getStatus() === HttpStatus.UNAUTHORIZED
            ? "UNAUTHORIZED"
            : "VALIDATION_FAILED";
      return { code, message, retryable: false };
    }
    return {
      code: "VALIDATION_FAILED",
      message: exception instanceof Error ? exception.message : "Unexpected error",
      retryable: false,
    };
  }

  private statusFor(exception: unknown, envelope: ErrorEnvelope): number {
    if (exception instanceof HttpException) return exception.getStatus();
    switch (envelope.code) {
      case "NOT_FOUND":
        return HttpStatus.NOT_FOUND;
      case "UNAUTHORIZED":
        return HttpStatus.UNAUTHORIZED;
      case "FORBIDDEN":
        return HttpStatus.FORBIDDEN;
      case "RATE_LIMITED":
        return HttpStatus.TOO_MANY_REQUESTS;
      case "CONFIG_MISSING":
        return HttpStatus.SERVICE_UNAVAILABLE;
      default:
        return HttpStatus.BAD_REQUEST;
    }
  }
}
