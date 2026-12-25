import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { PricingController } from "./pricing.controller.js";
import { PricingService } from "./pricing.service.js";

@Module({
  controllers: [PricingController],
  providers: [PricingService, TokenService, AuthGuard],
  exports: [PricingService],
})
export class PricingModule {}
