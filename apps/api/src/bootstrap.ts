import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { requestMetaStorage } from './db/request-context';

/** Uygulama ve testler aynı ayarlarla ayağa kalkar. */
export function configureApp(app: INestApplication) {
  // Satış dosyaları (binlerce satır) JSON olarak gelir; varsayılan 100 KB yetmez.
  (app as NestExpressApplication).useBodyParser('json', { limit: process.env.JSON_BODY_LIMIT ?? '15mb' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  // Ters vekil arkasında gerçek istemci adresi için (ör. TRUST_PROXY=1).
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    const n = Number(trustProxy);
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set(
      'trust proxy',
      Number.isFinite(n) ? n : trustProxy === 'true' ? true : trustProxy,
    );
  }
  // İşlem kaydı (audit) için istek bilgisi: IP ve tarayıcı.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const ua = req.headers['user-agent'];
    requestMetaStorage.run({ ip: req.ip, userAgent: typeof ua === 'string' ? ua : undefined }, next);
  });
  // Web arayüzü başka bir adresten sunuluyorsa izin verilen adresler
  // virgülle verilir. Aynı alan adı altında (ters vekil) gerekmez.
  const origins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (origins.length) {
    app.enableCors({ origin: origins, allowedHeaders: ['Authorization', 'Content-Type', 'X-Account-Id'] });
  }
  return app;
}
