/** Env config (STACK §9, 12-factor). Secrets come from the real `.env`/secret store only. */
export interface EnvConfig {
  port: number;
  nodeEnv: string;
  redisUrl: string;
  kafkaBrokers: string[];
  databaseUrl: string;
}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  return {
    port,
    nodeEnv: env.NODE_ENV ?? "development",
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    kafkaBrokers: (env.KAFKA_BROKERS ?? "localhost:9092").split(",").map((s) => s.trim()),
    databaseUrl: env.DATABASE_URL ?? "postgresql://ego@localhost:5432/ego",
  };
}
