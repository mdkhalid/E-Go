import { type MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { AdminModule } from "./modules/admin/admin.module.js";
import { GeoModule } from "./modules/geo/geo.module.js";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { NegotiationModule } from "./modules/negotiation/negotiation.module.js";
import { NotifyModule } from "./modules/notify/notify.module.js";
import { PaymentModule } from "./modules/payment/payment.module.js";
import { RatingModule } from "./modules/rating/rating.module.js";
import { PricingModule } from "./modules/pricing/pricing.module.js";
import { RouteIntelligenceModule } from "./modules/route-intelligence/route-intelligence.module.js";
import { TripModule } from "./modules/trip/trip.module.js";
import { HealthModule } from "./shared/health/health.module.js";
import { PrismaModule } from "./shared/prisma/prisma.module.js";
import { RealtimeModule } from "./shared/realtime/realtime.module.js";
import { RedisModule } from "./shared/redis/redis.module.js";
import { RequestContextMiddleware } from "./shared/middleware/request-context.middleware.js";

/** Modular monolith (STACK ADR-3): modules map 1:1 to LLD §9. Feature modules fill in Phase 1. */
@Module({
  imports: [
    PrismaModule,
    RedisModule,
    RealtimeModule,
    HealthModule,
    IdentityModule,
    GeoModule,
    PricingModule,
    NegotiationModule,
    TripModule,
    PaymentModule,
    RatingModule,
    NotifyModule,
    AdminModule,
    RouteIntelligenceModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes("*");
  }
}
