import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { CSRF_HEADER } from './auth/session.guard';
import type { Env } from './config/env';

/** HTTP concerns shared by the real server and the e2e tests. */
export function configureApp<T extends INestApplication>(app: T, env: Env): T {
  if (env.TRUST_PROXY > 0) {
    (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set(
      'trust proxy',
      env.TRUST_PROXY,
    );
  }
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.WEB_ORIGIN,
    credentials: true,
    allowedHeaders: ['content-type', CSRF_HEADER],
  });
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.enableShutdownHooks();
  return app;
}
