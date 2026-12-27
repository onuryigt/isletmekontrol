/**
 * Hesabın PIN işlemlerinin sırası. PIN verme bir veritabanı bağlantısını
 * karşılaştırma süresince tutar ve hesabın PIN kilidini ister. Bekleyen
 * istekler kilidi bağlantı tutarak beklerse bir hesabın yoğunluğu bütün
 * hesapların ortak bağlantılarını tüketir. Bu yüzden istekler bağlantı
 * almadan önce burada sıraya girer: hesap başına aynı anda tek işlem yürür.
 *
 * Doğruluk buna dayanmaz: asıl sıra veritabanındaki kilittir (birden çok
 * sunucuda da geçerlidir). Sırası uzun süren istek 409 POS_PIN_BUSY alır,
 * hiçbir şey yazılmamıştır ve yeniden denenebilir.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { PrismaService, Tx } from '../db/prisma.service';
import type { DbContext } from '../db/request-context';
import { tmsg } from '../i18n/msg';

/** Bekleyebilecek istek sayısı ve en uzun bekleme. */
export const PIN_LINE = { max: 20, waitMs: 15_000 };
/** Karşılaştırma şubedeki kişi sayısıyla uzar. */
const PIN_TX = { timeoutMs: 15_000 };

export const pinBusy = () =>
  new ConflictException({ statusCode: 409, code: 'POS_PIN_BUSY', message: tmsg('Şu anda başka personel ve PIN işlemleri sürüyor. Biraz sonra yeniden deneyin.') });

/** İşi süren hesaplar ve sırada bekleyenler. */
const lines = new Map<string, (() => void)[]>();

export async function inPinLine<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  const key = accountId.toLowerCase();
  const line = lines.get(key);
  if (!line) lines.set(key, []);
  else {
    if (line.length >= PIN_LINE.max) throw pinBusy();
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        line.splice(line.indexOf(start), 1);
        reject(pinBusy());
      }, PIN_LINE.waitMs);
      line.push(start);
    });
  }
  try {
    return await work();
  } finally {
    const next = lines.get(key)!.shift();
    if (next) next();
    else lines.delete(key);
  }
}

/** `lockAccountPins` isteyen her işlem `db.run` yerine bununla açılır. `opts`: PIN işinden uzun süren işlem kendi süresini verir. */
export function runPinTx<T>(db: PrismaService, ctx: DbContext & { accountId: string }, fn: (tx: Tx) => Promise<T>, opts: { timeoutMs: number } = PIN_TX): Promise<T> {
  return inPinLine(ctx.accountId, () => db.run(ctx, fn, opts)).catch((e: unknown) => {
    // İşlem süresi doldu ya da boş bağlantı bulunamadı: işlem geri alınmıştır.
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2028' || e.code === 'P2024')) throw pinBusy();
    throw e;
  });
}
