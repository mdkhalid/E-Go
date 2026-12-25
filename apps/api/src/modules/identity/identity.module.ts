import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { DriverOnboardingController } from "./driver-onboarding.controller.js";
import { DriverOnboardingService } from "./driver-onboarding.service.js";
import { IdentityController } from "./identity.controller.js";
import { IdentityService } from "./identity.service.js";
import { RiderProfileController } from "./rider-profile.controller.js";
import { RiderProfileService } from "./rider-profile.service.js";

@Module({
  controllers: [IdentityController, RiderProfileController, DriverOnboardingController],
  providers: [
    IdentityService,
    RiderProfileService,
    DriverOnboardingService,
    TokenService,
    AuthGuard,
  ],
  exports: [TokenService],
})
export class IdentityModule {}
