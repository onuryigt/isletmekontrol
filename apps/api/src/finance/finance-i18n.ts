/**
 * Finans iletilerinde dile bağlı küçük yardımcılar (bildirim, e-posta,
 * dışa aktarım). Türkçede çıktı eskisiyle bayt bayt aynıdır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { MAIL_LOCALE } from '../mail/templates';
import { tl } from './finance';
import type { InvoiceKind, InvoiceStatus } from './ledger';

/** `Intl` biçimleyicisi için yerel ayar. */
export const intlLocale = (lang: Lang | null | undefined): string => MAIL_LOCALE[lang ?? 'tr'] ?? 'tr-TR';

const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** "12 Ocak" (tr) / "12 January" (en)… */
export const shortDateL = (lang: Lang, day: string) =>
  new Intl.DateTimeFormat(intlLocale(lang), { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(dbDate(day));

/** "12 Ocak 2027 Salı" (tr) / "Tuesday 12 January 2027" (en)… */
export const longDateL = (lang: Lang, day: string) =>
  new Intl.DateTimeFormat(intlLocale(lang), { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' }).format(dbDate(day));

/** Fark metni: "340,00 TL açık" / "120,00 TL fazla" / "fark yok" (bkz. `diffText`). */
export function diffTextL(lang: Lang, diff: number): string {
  if (diff === 0) return t(lang, 'fark yok');
  return diff < 0 ? t(lang, '{amount} açık', { amount: tl(Math.abs(diff)) }) : t(lang, '{amount} fazla', { amount: tl(Math.abs(diff)) });
}

/** Belge türü adı (bkz. `INVOICE_KIND_LABEL`). */
export function invoiceKindL(lang: Lang, kind: InvoiceKind): string {
  switch (kind) {
    case 'SALES':
      return t(lang, 'Gelir faturası');
    case 'PURCHASE':
      return t(lang, 'Gider faturası');
    case 'PAYMENT':
      return t(lang, 'Ödeme');
    case 'DISPATCH':
      return t(lang, 'İrsaliye');
    case 'COLLECTION':
      return t(lang, 'Tahsilat');
  }
}

/** Belge durumu adı (bkz. `INVOICE_STATUS_LABEL`). */
export function invoiceStatusL(lang: Lang, status: InvoiceStatus): string {
  switch (status) {
    case 'DRAFT':
      return t(lang, 'Taslak');
    case 'PENDING':
      return t(lang, 'Onay bekliyor');
    case 'APPROVED':
      return t(lang, 'Onaylandı');
    case 'REJECTED':
      return t(lang, 'Reddedildi');
    case 'CANCELLED':
      return t(lang, 'İptal edildi');
  }
}
