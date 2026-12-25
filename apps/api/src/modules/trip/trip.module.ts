import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { PricingModule } from "../pricing/pricing.module.js";
import { BookingService } from "./booking.service.js";
import { TripController } from "./trip.controller.js";

@Module({
  imports: [PricingModule],
  controllers: [TripController],
  providers: [BookingService, TokenService, AuthGuard],
  exports: [BookingService],
})
export class TripModule {}
