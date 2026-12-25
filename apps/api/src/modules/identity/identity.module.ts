import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { DriverOnboardingController } from "./driver-onboarding.controller.js";
import { DriverOnboardingService } from "./driver-onboarding.service.js";
import { FavouriteController } from "./favourite.controller.js";
import { ScheduledTripController } from "./scheduled-trip.controller.js";
import { WalletController } from "./wallet.controller.js";
import { IdentityController } from "./identity.controller.js";
import { IdentityService } from "./identity.service.js";
import { FavouriteService } from "./favourite.service.js";
import { RiderProfileController } from "./rider-profile.controller.js";
import { RiderProfileService } from "./rider-profile.service.js";
import { ScheduledTripService } from "./scheduled-trip.service.js";
import { WalletService } from "./wallet.service.js";

@Module({
  controllers: [
    IdentityController,
    RiderProfileController,
    FavouriteController,
    ScheduledTripController,
    WalletController,
    DriverOnboardingController,
  ],
  providers: [
    IdentityService,
    RiderProfileService,
    FavouriteService,
    ScheduledTripService,
    WalletService,
    TokenService,
    AuthGuard,
  ],
  exports: [TokenService],
})
export class IdentityModule {}