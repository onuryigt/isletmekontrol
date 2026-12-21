import { tmsg } from '../../i18n/msg';
import { t, type Lang } from '../../i18n/dictionary';
/**
 * Muhasebe denetimleri (u-muhasebe): saf hesaplar, veritabanına dokunmaz.
 *
 * - Fiyat sapması: alış satırının KDV hariç birim fiyatının son alış fiyatına göre yüzdesi.
 * - KDV beyanname dönemi: aylık ya da üç aylık dönemin ilk ve son günü.
 * - Vade hatırlatması: hatırlatmanın gideceği gün.
 */

export type VatCadence = 'MONTHLY' | 'QUARTERLY';
export const VAT_CADENCES: VatCadence[] = ['MONTHLY', 'QUARTERLY'];

export const DEFAULT_CONTROLS = { priceDeviationPct: 10, costJumpPct: 10, vatCadence: 'MONTHLY' as VatCadence, dueReminderDays: 0, dueReminderEmail: false, dueReminderSms: false };

/** İki fiyat arasındaki yüzde değişim (bir ondalık). Önceki 0 ise null. */
export function deviationPct(current: number, previous: number): number | null {
  if (!previous || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Sapma eşiği aştı mı: mutlak yüzde eşiğe eşit ya da büyük. */
export const overThreshold = (pct: number | null, threshold: number) => pct !== null && Math.abs(pct) >= threshold;

/** Fiyat karşılaştırılacak satırın birimi: stok birimi (aile ve aile temel birimine oranı) ya da yalnız yazılı birim. */
export interface PriceUnit {
  /** Satır birim fiyatı (KDV hariç, satırın kendi biriminde). */
  unitNet: number;
  /** Faturada yazılı birim metni. */
  unit: string;
  /** Satır stok birimine bağlıysa ailesi ve aile temel birimi cinsinden oranı (kg = 1000 g). */
  stock?: { family: string; ratio: number } | null;
}

/**
 * k4-muhasebe: önceki alış fiyatını şimdiki satırın birimine çevirir. İki satır
 * da stok birimine bağlı ve aynı ailedeyse (g ile kg) oranla çevrilir; aile
 * farklıysa ya da biri bağlı değilse yazılı birim aynı olmadıkça
 * karşılaştırılamaz (null: sapma hesaplanmaz).
 */
export function comparablePrevious(current: PriceUnit, previous: PriceUnit): number | null {
  const a = current.stock;
  const b = previous.stock;
  if (a && b) {
    if (a.family !== b.family || !(a.ratio > 0) || !(b.ratio > 0)) return null;
    return Math.round((previous.unitNet / b.ratio) * a.ratio * 100) / 100;
  }
  const norm = (u: string) => u.trim().toLocaleLowerCase('tr-TR');
  return norm(current.unit) === norm(previous.unit) ? previous.unitNet : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Beyanname dönemi: `period` YYYY-MM biçiminde dönemin ilk ayı. Üç aylıkta ilk
 * ay 1, 4, 7 ya da 10 olmalı. Geçersizse hata metni döner.
 */
export function vatPeriodRange(period: string, cadence: VatCadence): { start: string; end: string; label: string } | { error: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return { error: tmsg('Dönem YYYY-AA biçiminde olmalı.') };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 2000 || y > 2100) return { error: tmsg('Dönem geçersiz.') };
  if (cadence === 'QUARTERLY') {
    if ((mo - 1) % 3 !== 0) return { error: tmsg('Üç aylık dönem ocak, nisan, temmuz ya da ekimde başlar.') };
    const endMonth = mo + 2;
    return { start: `${y}-${pad(mo)}-01`, end: `${y}-${pad(endMonth)}-${pad(lastDay(y, endMonth))}`, label: `${y} ${(mo + 2) / 3}. çeyrek` };
  }
  const names = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  return { start: `${y}-${pad(mo)}-01`, end: `${y}-${pad(mo)}-${pad(lastDay(y, mo))}`, label: `${names[mo - 1]} ${y}` };
}

/** Dönemin kapsadığı aylar (YYYY-MM). */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const stop = end.slice(0, 7);
  while (`${y}-${pad(m)}` <= stop) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Günün `days` gün sonrası (YYYY-MM-DD). */
export function plusDaysIso(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Birim maliyetin önceki hesaplamaya göre değişimi (A15). `recorded` en yeni
 * kayıttan eskiye hesaplanmış maliyetlerdir. Canlı maliyet son kayıttan
 * farklıysa taban son kayıt, aynıysa ondan önceki kayıttır.
 */
export function costJump(current: number | null, recorded: (number | null)[], thresholdPct: number) {
  const [last, before] = recorded;
  const baseline = current !== null && last !== undefined && last !== null && last !== current ? last : (before ?? null);
  const pct = current === null || baseline === null ? null : deviationPct(current, baseline);
  return { costBaseline: baseline, costChangePct: pct, costJump: pct !== null && pct >= thresholdPct, costJumpPct: thresholdPct };
}

/**
 * k4-muhasebe B13: borçlu cariye giden vade hatırlatmasının metni. Yalnız
 * alacak tarafında (cari bize borçlu) gönderilir. SMS metni Türkçe karaktersiz
 * ve kısa tutulur.
 */
export function dueReminderText(v: { businessName: string; partyName: string; amount: string; due: string; today: string; what: string }, lang: Lang = 'tr') {
  const date = `${v.due.slice(8, 10)}.${v.due.slice(5, 7)}.${v.due.slice(0, 4)}`;
  const today = v.due === v.today;
  // Almancada ad büyük harfle başlar; öbür dillerde cümle içinde küçük harf.
  const what = lang === 'de' ? v.what : v.what.toLocaleLowerCase(lang === 'tr' ? 'tr-TR' : lang);
  const vars = { business: v.businessName, what, amount: v.amount, date };
  const sentence = today
    ? t(lang, '{business} işletmesine {what} kapsamında {amount} tutarındaki ödemenizin vadesi bugün doluyor.', vars)
    : t(lang, '{business} işletmesine {what} kapsamında {amount} tutarındaki ödemenizin vadesi {date} tarihinde doluyor.', vars);
  // SMS yalnız ASCII gider: Latin alfabeli dillerde çevrilir, öbürlerinde Türkçe kalır.
  const smsLang: Lang = lang === 'en' || lang === 'de' || lang === 'fr' || lang === 'es' ? lang : 'tr';
  return {
    subject: t(lang, 'Ödeme hatırlatması: {business}', { business: v.businessName }).slice(0, 150),
    text: [t(lang, 'Sayın {name},', { name: v.partyName }), '', sentence, '', t(lang, 'Ödemeyi yaptıysanız bu iletiyi dikkate almayın.'), v.businessName].join('\n'),
    sms: today
      ? t(smsLang, '{business}: {amount} odemenizin vadesi bugun. Odediyseniz dikkate almayin.', vars)
      : t(smsLang, '{business}: {amount} odemenizin vadesi {date}. Odediyseniz dikkate almayin.', vars),
  };
}

/** k5-finans B13: PENDING satır bu kadar süre sonuç almadıysa gönderim yarıda kalmış sayılır. */
export const DUE_SEND_STALE_MS = 15 * 60_000;
/** k5-finans B13: kendiliğinden en çok bu kadar deneme (ilk gönderim dahil). */
export const DUE_SEND_MAX_ATTEMPTS = 3;

/**
 * k5-finans B13: gönderim satırı ne zaman yeniden denenebilir? SENT asla;
 * PENDING son denemeden 15 dk sonra; FAILED artan aralıkla (1. denemeden
 * sonra 15 dk, 2.'den sonra 30 dk). Kendiliğinden deneme hakkı bittiyse null
 * (yetkili kişi yine elle deneyebilir).
 */
export function dueSendRetryAt(row: { status: string; attempts: number; lastAttemptAt: Date }): Date | null {
  if (row.status === 'SENT') return null;
  if (row.attempts >= DUE_SEND_MAX_ATTEMPTS && row.status === 'FAILED') return null;
  const wait = row.status === 'PENDING' ? DUE_SEND_STALE_MS : DUE_SEND_STALE_MS * 2 ** Math.max(0, row.attempts - 1);
  return new Date(row.lastAttemptAt.getTime() + wait);
}
