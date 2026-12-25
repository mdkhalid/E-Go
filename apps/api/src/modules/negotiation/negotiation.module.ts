import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { TripModule } from "../trip/trip.module.js";
import { NegotiationController } from "./negotiation.controller.js";
import { NegotiationService } from "./negotiation.service.js";

@Module({
  imports: [TripModule],
  controllers: [NegotiationController],
  providers: [NegotiationService, TokenService, AuthGuard],
})
export class NegotiationModule {}
