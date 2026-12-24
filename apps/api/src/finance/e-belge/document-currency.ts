/**
 * Belgenin para birimi işletmeninkinden farklıysa tutarlar olduğu gibi yazılmaz:
 * 100 USD'lik fatura 100 TL borç açardı. Aktaran kişi ya kur yazar (tutarlar
 * çevrilir) ya da farkı gördüğünü açıkça söyler (taslakta elle düzeltir).
 */
import { ConflictException } from '@nestjs/common';

import { tmsg } from '../../i18n/msg';
import type { InvoiceDraft } from './ubl';

const ALIASES: Record<string, string> = { TL: 'TRY', TRL: 'TRY', '₺': 'TRY', $: 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' };

/** Üç harfli kod; tanınmayan yazım null. */
export function currencyCode(v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim().toUpperCase() : '';
  const code = ALIASES[t] ?? t;
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

export const currencyWarning = (currency: string) => `Belge ${currency} cinsinden; tutarlar TL olarak aktarıldı, kontrol edin.`;

export interface CurrencyDecision {
  /** Belgenin 1 biriminin işletme para birimindeki karşılığı. */
  exchangeRate?: number;
  /** Tutarlar çevrilmeden aktarılsın. */
  acknowledgeCurrency?: boolean;
}

export const currencyDiffers = (document: string | null | undefined, business: string) => !!document && document !== business;

/** Belgede yazan kur TL karşılığıdır; işletme başka para kullanıyorsa önerilmez. */
export const rateHint = (rate: number | null | undefined, business: string) => (business === 'TRY' ? (rate ?? null) : null);

/** Uygulanacak kur. Para birimi farklıysa ve karar verilmediyse 409 CURRENCY_MISMATCH. */
export function documentRate(document: string | null | undefined, business: string, d: CurrencyDecision, suggestedRate: number | null = null): number {
  if (!currencyDiffers(document, business)) return 1;
  if (d.exchangeRate) return d.exchangeRate;
  if (d.acknowledgeCurrency) return 1;
  throw new ConflictException({
    statusCode: 409,
    code: 'CURRENCY_MISMATCH',
    message: tmsg('Belge {document} cinsinden, işletmenin para birimi {business}. Kuru yazarak aktarın ya da faturayı {business} tutarlarıyla elle girin.', { document: document as string, business }),
    documentCurrency: document,
    businessCurrency: business,
    suggestedRate: rateHint(suggestedRate, business),
  });
}

/** Birim fiyat iki ondalıkla, öteki tutarlar tam kuruşla çevrilir. */
export function convertLineAmounts<T extends { unitPrice: number; discount?: number }>(line: T, rate: number): T {
  if (rate === 1) return line;
  return { ...line, unitPrice: Math.round(line.unitPrice * rate * 100) / 100, ...(line.discount === undefined ? {} : { discount: Math.round(line.discount * rate) }) };
}

/** Taslağın bütün tutarlarını çevirir; yuvarlama önerisi yeni tutarlarda geçersizdir. */
export function convertDraft(draft: InvoiceDraft, rate: number): InvoiceDraft {
  if (rate === 1) return draft;
  return { ...draft, lines: draft.lines.map((l) => convertLineAmounts(l, rate)), discount: Math.round(draft.discount * rate), expectedTotal: draft.expectedTotal === null ? null : Math.round(draft.expectedTotal * rate), rounding: 0, warnings: draft.warnings.filter((w) => !draft.currency || w !== currencyWarning(draft.currency)) };
}
