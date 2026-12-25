import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiError } from "@e-go/shared";
import { z } from "zod";
import { AuthGuard, type AuthedRequest } from "../../shared/auth/auth.guard.js";
import { CommsService } from "./comms.service.js";

const sendMessageSchema = z.object({
  kind: z.enum(["TEXT", "PRESET"]).default("TEXT"),
  body: z.string().min(1).max(500),
  client_msg_id: z.string().min(1).max(100),
});

const endCallSchema = z.object({ call_session_id: z.string().uuid() });

/**
 * In-app chat + masked-number calls (LLD §7A). REST here for sync/history;
 * Socket.IO live delivery (`chat:message`, per-booking room) lands with the
 * realtime slice — messages are persisted first either way.
 */
@UseGuards(AuthGuard)
@Controller("bookings")
export class CommsController {
  constructor(private readonly comms: CommsService) {}

  @Get(":id/messages")
  async list(
    @Req() req: AuthedRequest,
    @Param("id") id: string,
    @Query("after_seq") afterSeq?: string,
  ) {
    const seq = afterSeq ? Number(afterSeq) : 0;
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new ApiError("VALIDATION_FAILED", "after_seq must be a non-negative integer");
    }
    return this.comms.listMessages(id, req.user, seq);
  }

  @Post(":id/messages")
  async send(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = sendMessageSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return this.comms.sendMessage(id, req.user, {
      kind: parsed.data.kind,
      body: parsed.data.body,
      clientMsgId: parsed.data.client_msg_id,
    });
  }

  @Post(":id/call")
  async call(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.comms.startCall(id, req.user);
  }

  @Post(":id/call/end")
  async endCall(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    const parsed = endCallSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("VALIDATION_FAILED", parsed.error.issues.map((i) => i.message).join("; "));
    }
    return this.comms.endCall(id, req.user, parsed.data.call_session_id);
  }
}
