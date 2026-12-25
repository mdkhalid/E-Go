/** Env config (STACK §9, 12-factor). Secrets come from the real `.env`/secret store only. */
export interface EnvConfig {
  port: number;
  nodeEnv: string;
  redisUrl: string;
  kafkaBrokers: string[];
  databaseUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  maskedNumberPool: string[];
}

const DEV_ONLY_SECRET = "dev-only-secret-change-in-real-env";

export function loadEnv(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  const nodeEnv = env.NODE_ENV ?? "development";
  const jwtAccessSecret = env.JWT_ACCESS_SECRET ?? "";
  const jwtRefreshSecret = env.JWT_REFRESH_SECRET ?? "";
  if (nodeEnv === "production" && (!jwtAccessSecret || !jwtRefreshSecret)) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production");
  }
  return {
    port,
    nodeEnv,
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    kafkaBrokers: (env.KAFKA_BROKERS ?? "localhost:9092").split(",").map((s) => s.trim()),
    databaseUrl: env.DATABASE_URL ?? "postgresql://ego@localhost:15432/ego",
    jwtAccessSecret: jwtAccessSecret || DEV_ONLY_SECRET,
    jwtRefreshSecret: jwtRefreshSecret || DEV_ONLY_SECRET,
    jwtAccessTtlSeconds: Number(env.JWT_ACCESS_TTL_SECONDS ?? 900),
    jwtRefreshTtlSeconds: Number(env.JWT_REFRESH_TTL_SECONDS ?? 2592000),
    maskedNumberPool: (env.MASKED_NUMBER_POOL ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}
