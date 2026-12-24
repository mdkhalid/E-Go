import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { loadEnv } from "./shared/config/env.js";
import { ErrorEnvelopeFilter } from "./shared/errors/error-envelope.filter.js";

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api/v1");
  app.useGlobalFilters(new ErrorEnvelopeFilter());
  await app.listen(env.port);
  console.log(
    JSON.stringify({
      level: "info",
      msg: "e-go-api listening",
      port: env.port,
      env: env.nodeEnv,
      redisUrl: env.redisUrl,
      kafkaBrokers: env.kafkaBrokers,
    }),
  );
}

void bootstrap();
