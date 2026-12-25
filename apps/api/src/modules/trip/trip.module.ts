import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { PricingModule } from "../pricing/pricing.module.js";
import { BookingService } from "./booking.service.js";
import { HistoryService } from "./history.service.js";
import { RebookService } from "./rebook.service.js";
import { CommsController } from "./comms.controller.js";
import { CommsService } from "./comms.service.js";
import { DevMaskedNumberProvider } from "./masked-number.provider.js";
import { TripController } from "./trip.controller.js";

@Module({
  imports: [PricingModule],
  controllers: [TripController, CommsController],
  providers: [BookingService, HistoryService, RebookService, CommsService, DevMaskedNumberProvider, TokenService, AuthGuard],
  exports: [BookingService, HistoryService, RebookService],
})
export class TripModule {}
