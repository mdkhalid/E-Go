import { Module } from "@nestjs/common";
import { TokenService } from "../../shared/auth/token.service.js";
import { IdentityController } from "./identity.controller.js";
import { IdentityService } from "./identity.service.js";

@Module({
  controllers: [IdentityController],
  providers: [IdentityService, TokenService],
  exports: [TokenService],
})
export class IdentityModule {}
