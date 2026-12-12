import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { currentRequestMeta, requestMetaStorage } from '../db/request-context';

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/** Gelen `X-Request-Id` geçerliyse onu, değilse yenisini kullanır. */
export function resolveRequestId(header: string | string[] | undefined): string {
  const v = Array.isArray(header) ? header[0] : header;
  return v && REQUEST_ID_RE.test(v) ? v : randomUUID();
}

/** Sorgu dizesi atılmış yol (parola sıfırlama anahtarı gibi değerler sorguda olabilir). */
export function pathWithoutQuery(url: string | undefined): string {
  return (url ?? '/').split('?')[0].split('#')[0] || '/';
}

const QUIET_PATHS = new Set(['/health', '/health/ready']);

/**
 * Erişim kaydı: yöntem, yol, durum kodu, süre ve istek no. IP ve gövde
 * yazılmaz (IP zaten ters vekilin kaydında). Sağlık kontrolleri yazılmaz.
 * `ACCESS_LOG=false` ile kapanır; testlerde varsayılan kapalı.
 */
export function accessLogEnabled(env: NodeJS.ProcessEnv = process.env) {
  const v = env.ACCESS_LOG?.trim().toLowerCase();
  if (v === 'false' || v === '0') return false;
  if (v === 'true' || v === '1') return true;
  return env.NODE_ENV !== 'test';
}

export function accessLogMiddleware(logger = new Logger('HTTP')) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    const path = pathWithoutQuery(req.originalUrl ?? req.url);
    // 'finish' olayı istek bağlamının dışında gelebilir: istek no elle taşınır.
    const meta = currentRequestMeta();
    res.on('finish', () => {
      if (QUIET_PATHS.has(path) && res.statusCode < 500) return;
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const line = `${req.method} ${path} ${res.statusCode} ${ms.toFixed(1)}ms`;
      // 5xx hatanın kendisi zaten error olarak yazılır (ve takibe gider); burada uyarı.
      requestMetaStorage.run(meta, () => (res.statusCode >= 500 ? logger.warn(line) : logger.log(line)));
    });
    next();
  };
}
