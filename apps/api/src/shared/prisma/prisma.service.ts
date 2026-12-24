import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

/**
 * Lazy-connecting Prisma client (no `$connect` on boot — Prisma connects on
 * first query), so the app/tests boot without a database, e.g. CI health checks.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
