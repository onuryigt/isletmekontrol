/**
 * Hata yanıtlarının dili (tek nokta).
 *
 * Bütün hata yanıtları (Nest'in istisna süzgeci, veritabanı hata süzgeci,
 * kimlik kapısı, doğrulama) sonunda `res.json` ile yazılır. Bu ara katman
 * durum kodu 400 ve üstü olan JSON yanıtın yalnız `message` alanını (metin ya
 * da metin dizisi) istek diline çevirir. Hata kodu (`code`), durum kodu ve
 * diğer alanlar değişmez. Türkçe istekte gövdeye hiç dokunulmaz: yanıt bayt
 * bayt aynıdır.
 */
import type { NextFunction, Request, Response } from 'express';

import type { PrismaService } from '../db/prisma.service';
import { translateText } from './dictionary';
import { requestLanguageSync, resolveRequestLanguage, runWithRequestLanguage, type Lang } from './language';

export function translateErrorBody<T>(body: T, lang: Lang): T {
  if (lang === 'tr' || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  const message = b.message;
  if (typeof message === 'string') {
    const next = translateText(lang, message);
    return next === message ? body : ({ ...b, message: next } as T);
  }
  if (Array.isArray(message) && message.every((m) => typeof m === 'string')) {
    const next = (message as string[]).map((m) => translateText(lang, m));
    return next.every((m, i) => m === message[i]) ? body : ({ ...b, message: next } as T);
  }
  return body;
}

export function responseLanguageMiddleware(db?: PrismaService) {
  return (req: Request, res: Response, next: NextFunction) => {
    const original = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode < 400 || !body || typeof body !== 'object') return original(body);
      const r = req as unknown as Parameters<typeof requestLanguageSync>[0];
      const sync = requestLanguageSync(r);
      if (sync) return original(translateErrorBody(body, sync));
      // Hesabın varsayılan dili önbellekte yok: okunup sonra yazılır.
      void resolveRequestLanguage(r, db).then(
        (lang) => original(translateErrorBody(body, lang)),
        () => original(body),
      );
      return res;
    }) as Response['json'];
    runWithRequestLanguage(req as unknown as Parameters<typeof requestLanguageSync>[0], db, next);
  };
}
