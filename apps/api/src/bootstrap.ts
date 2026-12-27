import { portalForHost } from './platform/portal';
import { Diagnostics } from './observability/diagnostics';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { keepConnections } from './common/keep-alive';
import { rememberValidationRules } from './common/validation-rules';
import { PrismaService } from './db/prisma.service';
import { requestMetaStorage } from './db/request-context';
import { responseLanguageMiddleware } from './i18n/response-language';
import { staffAppUrl } from './mail/mail';
import { loggedPath } from './observability/adres-maskesi';
import { accessLogEnabled, accessLogMiddleware, resolveRequestId } from './observability/request-log';

/** Uygulamanın bildirdiği sürüm: kısa ve düz metin değilse yok sayılır. */
export const appVersionOf = (v: unknown) => (typeof v === 'string' && /^[\w.+() -]{1,40}$/.test(v) ? v : undefined);

/** Uygulama ve testler aynı ayarlarla ayağa kalkar. */
export function configureApp(app: INestApplication) {
  // Satış dosyaları (binlerce satır) JSON olarak gelir; varsayılan 100 KB yetmez.
  (app as NestExpressApplication).useBodyParser('json', { limit: process.env.JSON_BODY_LIMIT ?? '15mb' });
  rememberValidationRules();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  keepConnections(app.getHttpServer());
  // Ters vekil arkasında gerçek istemci adresi için (ör. TRUST_PROXY=1).
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    const n = Number(trustProxy);
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set(
      'trust proxy',
      Number.isFinite(n) ? n : trustProxy === 'true' ? true : trustProxy,
    );
  }
  // İstek bilgisi: işlem kaydı (audit) için IP ve tarayıcı; günlük ve hata
  // takibi için istek no, yöntem ve yol. İstek no yanıtta da döner.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const ua = req.headers['user-agent'];
    const requestId = resolveRequestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', requestId);
    requestMetaStorage.run(
      {
        portal: portalForHost(req.headers.host),
        roofHost: /(^|\.)roofpos\.com\.?(?::\d+)?$/i.test(req.headers.host ?? ''),
        ip: req.ip,
        userAgent: typeof ua === 'string' ? ua : undefined,
        appVersion: appVersionOf(req.headers['x-app-version']),
        requestId,
        method: req.method,
        path: loggedPath(req.originalUrl ?? req.url),
      },
      next,
    );
  });
  // Hata iletileri istek dilinde (Accept-Language; yoksa hesabın varsayılan dili).
  app.use(responseLanguageMiddleware(app.get(PrismaService, { strict: false })));
  const diagnostics = app.get(Diagnostics);
  app.use(diagnostics.middleware.bind(diagnostics));
  if (accessLogEnabled()) app.use(accessLogMiddleware());
  const origins = corsOrigins();
  if (origins.length) {
    app.enableCors({ origin: origins, exposedHeaders: ['X-Diagnostic-Id'], allowedHeaders: ['Authorization', 'Content-Type', 'X-Account-Id', 'X-Platform-Session', 'X-Pos-Session', 'X-Pos-Account-Id', 'X-Menu-Token', 'X-App-Version', 'Accept-Language'] });
  }
  return app;
}

/**
 * Tarayıcıdan izin verilen kökenler. Web arayüzü başka bir adresten
 * sunuluyorsa izin verilen adresler `CORS_ORIGINS` ile virgülle verilir; aynı
 * alan adı altında (ters vekil, müşteri ve personel adresinin ikisi de kendi
 * `/api` yolunu kullanır) gerekmez ve boş kalır: CORS hiç açılmaz.
 *
 * Liste doluysa personel adresi (`STAFF_SITE_ADDRESS`) de eklenir: platform
 * ekibinin adresi müşteri adresiyle aynı düzeyde kabul edilir. Başka köken
 * eklenmez.
 */
export function corsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (!list.length) return [];
  const staff = staffAppUrl(env);
  const staffOrigin = staff ? new URL(staff).origin : null;
  return staffOrigin && !list.includes(staffOrigin) ? [...list, staffOrigin] : list;
}
