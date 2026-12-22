/**
 * Satış raporlarının para birimi kuralı. Farklı para birimleri tek toplamda
 * birleştirilmez: kapsamda birden çok birim varsa rapor 409 ile durur.
 *
 * Birim, işletmenin bugünkü ayarından değil satışın saklanan kodundan okunur;
 * ayar sonradan değişebilir, eski satış eski birimde kalır. Dönemde satış
 * yoksa kapsamdaki şubelerin ortak ayarı kullanılır.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

export interface CurrencyInfo {
  /** Kapsamın tek para birimi; satış yok ve ayarlar farklıysa ya da birden çoksa null. */
  currency: string | null;
  currencies: string[];
}

/** Denetlenmeyen (para toplamayan) raporun alanları. */
export const NO_CURRENCY: CurrencyInfo = { currency: null, currencies: [] };

export const currencyCode = (raw: string) => raw.trim().toUpperCase();
const distinct = (codes: string[]) => [...new Set(codes.map(currencyCode).filter(Boolean))].sort();

/** Kapsamda birden çok para birimi var. İleti yanıt diline çevrilir; kod ve birimler çevrilmez. */
export class MixedCurrencyException extends ConflictException {
  constructor(currencies: string[]) {
    super({
      statusCode: 409,
      code: 'MIXED_CURRENCY',
      message: tmsg('Seçilen kapsamda birden çok para birimi var ({birimler}). Tek para birimli bir işletme, şube ya da tarih aralığı seçin.', { birimler: currencies.join(', ') }),
      currencies,
    });
  }
}

/** Her pencerede (iş günü, uçlar dahil) saklanan farklı para birimleri; fiş durumu ve türü ayrılmaz. */
export async function storedCurrencies(tx: Tx, branchIds: string[], windows: { fromDay: string; toDay: string }[]): Promise<string[][]> {
  if (!branchIds.length || !windows.length) return windows.map(() => []);
  const list = Prisma.join(windows.map((w, i) => Prisma.sql`(${i}::int, ${w.fromDay}::date, ${w.toDay}::date)`));
  const rows = await tx.$queryRaw<{ w: number; currency: string }[]>(Prisma.sql`
    SELECT DISTINCT w.i AS w, UPPER(BTRIM(s.currency)) AS currency
    FROM (VALUES ${list}) w(i, from_day, to_day)
    JOIN sales s ON s.business_date >= w.from_day AND s.business_date <= w.to_day
    WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND BTRIM(s.currency) <> ''`);
  return windows.map((_, i) => distinct(rows.filter((r) => Number(r.w) === i).map((r) => r.currency)));
}

/** Bulunan birimler; hiç yoksa kapsamdaki işletmelerin ortak ayarı. */
export function resolve(found: string[], settings: string[]): CurrencyInfo {
  const currencies = distinct(found);
  if (currencies.length) return { currency: currencies.length === 1 ? currencies[0] : null, currencies };
  const shared = distinct(settings);
  return shared.length === 1 ? { currency: shared[0], currencies: shared } : NO_CURRENCY;
}

/** `resolve` gibi; birden çok birim varsa 409 fırlatır. */
export function one(found: string[], settings: string[]): CurrencyInfo {
  const info = resolve(found, settings);
  if (info.currencies.length > 1) throw new MixedCurrencyException(info.currencies);
  return info;
}

/** Karşılaştırma dönemi bu birimle yan yana konabilir mi (satışsız dönem konabilir). */
export const comparable = (info: CurrencyInfo, previous: string[]) => previous.every((x) => x === info.currency);

/** Kapsamdaki bir işletmenin bugünkü ayarı satışların biriminden farklı mı. */
export const settingDiffers = (info: CurrencyInfo, settings: string[]) => distinct(settings).some((x) => x !== info.currency);

/** Yazılarda tutarın arkasına gelen birim: lira 'TL', diğerleri kodun kendisi. */
export const moneyUnit = (code: string | null | undefined): string => (!code || code === 'TRY' ? 'TL' : code);

/** Çevrilmiş dosya başlığındaki "(TL)" yazısını birime çevirir. */
export const moneyHead = (text: string, code: string | null | undefined): string => text.replaceAll('(TL)', `(${moneyUnit(code)})`);
