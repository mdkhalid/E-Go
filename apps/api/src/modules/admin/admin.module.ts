import { Module } from "@nestjs/common";
import { AuthGuard } from "../../shared/auth/auth.guard.js";
import { FinanceDashboardController } from "./finance-dashboard.controller.js";
import { FinanceAssumptionsController } from "./finance-assumptions.controller.js";
import { CityPaymentsConfigController } from "./city-payments-config.controller.js";
import { FinanceSimulateController } from "./finance-simulate.controller.js";

@Module({
  controllers: [
    FinanceDashboardController,
    FinanceAssumptionsController,
    CityPaymentsConfigController,
    FinanceSimulateController,
  ],
  providers: [],
})
export class AdminModule {}
