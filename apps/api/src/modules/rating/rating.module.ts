import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { TripModule } from "../trip/trip.module.js";
import { RatingController } from "./rating.controller.js";
import { RatingService } from "./rating.service.js";

@Module({
  imports: [TripModule],
  controllers: [RatingController],
  providers: [RatingService, TokenService, AuthGuard],
})
export class RatingModule {}
