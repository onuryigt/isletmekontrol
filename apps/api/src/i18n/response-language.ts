/**
 * Hata yanıtlarının dili (tek nokta).
 *
 * Bütün hata yanıtları (Nest'in istisna süzgeci, veritabanı hata süzgeci,
 * kimlik kapısı, doğrulama) sonunda `res.json` ile yazılır. Bu ara katman
 * durum kodu 400 ve üstü olan JSON yanıtın yalnız `message` alanını (metin ya
 * da metin dizisi) ve onay isteyen yanıtın kişiye gösterilen gerekçelerini
 * (`details`) istek diline çevirir. Hata kodu (`code`), durum kodu ve
 * diğer alanlar değişmez. Türkçe istekte gövdeye dokunulmaz; tek istisna,
 * adresteki kimlik bozukken Nest'in kendi yazdığı İngilizce cümledir.
 */
import type { NextFunction, Request, Response } from 'express';

import type { PrismaService } from '../db/prisma.service';
import { translateText } from './dictionary';
import { requestLanguageSync, resolveRequestLanguage, runWithRequestLanguage, type Lang } from './language';

const NEST_UUID = 'Validation failed (uuid is expected)';

/** Kimliği bozuk adres: kişi için sonuç, kaydın bulunamamasıdır. */
function plainMessage<T>(body: T): T {
  return body && typeof body === 'object' && (body as { message?: unknown }).message === NEST_UUID ? { ...body, message: 'Kayıt bulunamadı.' } : body;
}

export function translateErrorBody<T>(raw: T, lang: Lang): T {
  const body = plainMessage(raw);
  if (lang === 'tr' || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  let b = body as Record<string, unknown>;
  if (b.approvalRequired === true && Array.isArray(b.details) && b.details.every((d) => typeof d === 'string')) {
    const details = b.details as string[];
    const next = details.map((d) => translateText(lang, d));
    if (next.some((d, i) => d !== details[i])) b = { ...b, details: next };
  }
  const message = b.message;
  if (typeof message === 'string') {
    const next = translateText(lang, message);
    return next === message ? (b as T) : ({ ...b, message: next } as T);
  }
  if (Array.isArray(message) && message.every((m) => typeof m === 'string')) {
    const next = (message as string[]).map((m) => translateText(lang, m));
    return next.every((m, i) => m === message[i]) ? (b as T) : ({ ...b, message: next } as T);
  }
  return b as T;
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
