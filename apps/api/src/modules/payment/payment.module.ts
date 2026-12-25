import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { TripModule } from "../trip/trip.module.js";
import { PaymentController } from "./payment.controller.js";
import { PaymentService } from "./payment.service.js";

@Module({
  imports: [TripModule],
  controllers: [PaymentController],
  providers: [PaymentService, TokenService, AuthGuard],
})
export class PaymentModule {}
