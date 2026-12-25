import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { loadEnv } from "../config/env.js";

/**
 * Lazy Redis client (STACK §6): connects on first use, so booting/tests don't
 * require Redis. Redis is a disposable accelerator for presence/cache —
 * losing it must never lose money or trip state (Postgres is truth).
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private client: Redis | null = null;

  get(): Redis {
    if (!this.client) {
      this.client = new Redis(loadEnv().redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 3,
      });
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client && this.client.status !== "end") {
      this.client.disconnect();
    }
    this.client = null;
  }
}
