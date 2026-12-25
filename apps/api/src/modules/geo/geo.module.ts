import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { TokenService } from "../../shared/auth/token.service.js";
import { GeoController } from "./geo.controller.js";
import { GeoService } from "./geo.service.js";

@Module({
  controllers: [GeoController],
  providers: [GeoService, TokenService, AuthGuard],
  exports: [GeoService],
})
export class GeoModule {}
