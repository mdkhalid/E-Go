import { Global, Module } from "@nestjs/common";
import { TokenService } from "../auth/token.service.js";
import { RealtimeGateway } from "./realtime.gateway.js";
import { RealtimeService } from "./realtime.service.js";

/** Global like Prisma/Redis: feature services inject RealtimeService to push after REST commits. */
@Global()
@Module({
  providers: [RealtimeService, RealtimeGateway, TokenService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
