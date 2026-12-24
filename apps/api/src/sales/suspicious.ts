/**
 * Şüpheli işlem kuralları (37. aşama): hangi fiş yöneticinin bakması
 * gereken bir işlemdir. Saf işlevler; veritabanı sorgusundaki koşullar
 * (bkz. sale-alerts.service.ts) bunlarla aynı kuralı uygular.
 *
 * Türler:
 *  - CANCELLED: fiş iptal edilmiş.
 *  - CANCELLED_AFTER_CLOSE: fiş önce tamamlanmış olarak geldi, sonra iptal edildi.
 *  - RETURN: iade fişi.
 *  - HIGH_DISCOUNT: indirim, indirimsiz tutarın belirli bir yüzdesini aşıyor.
 *  - UNPAID: "Ödenmez" ile kapanan tutar eşiği aşıyor.
 *  - TREAT: fişin ikram değeri eşiği aşıyor. Tanım ikram raporuyla aynıdır
 *    (bkz. treat-sql.ts): tamamı ödenmezle kapanan kalem de ikramdır.
 * Son iki kural kapalı başlar; şube açana dek listeye ve bildirime girmez.
 * Tutarlar kuruştur.
 */
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { moneyUnit } from './currency';
import { formatTl } from './targets';

export const SUSPICIOUS_KINDS = ['CANCELLED_AFTER_CLOSE', 'CANCELLED', 'RETURN', 'HIGH_DISCOUNT', 'UNPAID', 'TREAT'] as const;
export type SuspiciousKind = (typeof SUSPICIOUS_KINDS)[number];

export const SUSPICIOUS_LABEL: Record<SuspiciousKind, string> = {
  CANCELLED_AFTER_CLOSE: 'Kapandıktan sonra iptal',
  CANCELLED: 'İptal',
  RETURN: 'İade',
  HIGH_DISCOUNT: 'Yüksek indirim',
  UNPAID: 'Ödenmez',
  TREAT: 'İkram',
};

export interface AlertRules {
  notifyEnabled: boolean;
  cancelEnabled: boolean;
  cancelMinTotal: number;
  returnEnabled: boolean;
  returnMinTotal: number;
  discountEnabled: boolean;
  discountMinPct: number;
  discountMinTotal: number;
  unpaidEnabled: boolean;
  unpaidMinTotal: number;
  treatEnabled: boolean;
  treatMinTotal: number;
}

/** Şube ayar girmemişse geçerli kurallar. */
export const DEFAULT_RULES: Readonly<AlertRules> = Object.freeze({
  notifyEnabled: true,
  cancelEnabled: true,
  cancelMinTotal: 0,
  returnEnabled: true,
  returnMinTotal: 0,
  discountEnabled: true,
  discountMinPct: 20,
  discountMinTotal: 0,
  unpaidEnabled: false,
  unpaidMinTotal: 0,
  treatEnabled: false,
  treatMinTotal: 0,
});

export interface FlaggableSale {
  type: 'SALE' | 'RETURN';
  status: 'COMPLETED' | 'CANCELLED' | 'OPEN';
  total: number;
  discountTotal: number;
  cancelledAfterClose?: boolean;
  /** Fişin ikram değeri ve ödenmez tutarı (bkz. treat-sql.ts); verilmediyse yok sayılır. */
  treatValue?: number;
  unpaidValue?: number;
}

/** İndirimin indirimsiz tutara oranı (yüzde, bir ondalık). İndirim yoksa 0. */
export function discountPct(total: number, discountTotal: number): number {
  const list = total + discountTotal;
  if (discountTotal <= 0 || list <= 0) return 0;
  return Math.round((discountTotal / list) * 1000) / 10;
}

/** İndirim kuralı tamsayı karşılaştırmasıyla (sorgudaki koşulla birebir aynı). */
function isHighDiscount(total: number, discountTotal: number, r: AlertRules): boolean {
  if (discountTotal <= 0 || discountTotal < r.discountMinTotal) return false;
  return discountTotal * 100 >= r.discountMinPct * (total + discountTotal);
}

/** Fişin şüpheli işlem türleri (yoksa boş). İptal edilmiş fişte yalnızca iptal türü döner. */
export function flagsOf(s: FlaggableSale, rules: AlertRules = DEFAULT_RULES): SuspiciousKind[] {
  if (s.status === 'CANCELLED') {
    if (!rules.cancelEnabled || s.total < rules.cancelMinTotal) return [];
    return [s.cancelledAfterClose ? 'CANCELLED_AFTER_CLOSE' : 'CANCELLED'];
  }
  // Açık adisyon henüz satış değildir; kapanınca değerlendirilir (38. aşama).
  if (s.status === 'OPEN') return [];
  const out: SuspiciousKind[] = [];
  if (s.type === 'RETURN' && rules.returnEnabled && s.total >= rules.returnMinTotal) out.push('RETURN');
  if (s.type === 'SALE' && rules.discountEnabled && isHighDiscount(s.total, s.discountTotal, rules)) out.push('HIGH_DISCOUNT');
  if (s.type === 'SALE') {
    const [unpaid, treat] = [s.unpaidValue ?? 0, s.treatValue ?? 0];
    if (rules.unpaidEnabled && unpaid > 0 && unpaid >= rules.unpaidMinTotal) out.push('UNPAID');
    if (rules.treatEnabled && treat > 0 && treat >= rules.treatMinTotal) out.push('TREAT');
  }
  return out;
}

export interface AlertEvent {
  kind: SuspiciousKind;
  /** Bir fişin birden çok türü olabilir; aynı kimlik tek işlem sayılır. */
  saleId?: string;
  receipt: string;
  total: number;
  discountTotal: number;
  /** UNPAID ve TREAT türünde ödenmez tutarı ya da ikram değeri. */
  amount?: number;
  staffName: string | null;
  /** Satışın saklanan para birimi; yoksa lira. */
  currency?: string | null;
}

/** Tek işlem bildiriminin başlığı ("Şube: fiş iptal edildi"). */
function singleTitle(lang: Lang, kind: SuspiciousKind, sube: string): string {
  switch (kind) {
    case 'CANCELLED_AFTER_CLOSE':
      return t(lang, '{sube}: kapanmış fiş sonradan iptal edildi', { sube });
    case 'CANCELLED':
      return t(lang, '{sube}: fiş iptal edildi', { sube });
    case 'RETURN':
      return t(lang, '{sube}: iade yapıldı', { sube });
    case 'HIGH_DISCOUNT':
      return t(lang, '{sube}: yüksek indirim yapıldı', { sube });
    case 'UNPAID':
      return t(lang, '{sube}: fiş ödenmez olarak kapatıldı', { sube });
    case 'TREAT':
      return t(lang, '{sube}: ikram yapıldı', { sube });
  }
}

/** Toplu bildirimde tür başına adet ("2 iptal"). */
function countText(lang: Lang, kind: SuspiciousKind, sayi: number): string {
  switch (kind) {
    case 'CANCELLED_AFTER_CLOSE':
      return t(lang, '{sayi} kapandıktan sonra iptal', { sayi });
    case 'CANCELLED':
      return t(lang, '{sayi} iptal', { sayi });
    case 'RETURN':
      return t(lang, '{sayi} iade', { sayi });
    case 'HIGH_DISCOUNT':
      return t(lang, '{sayi} yüksek indirim', { sayi });
    case 'UNPAID':
      return t(lang, '{sayi} ödenmez', { sayi });
    case 'TREAT':
      return t(lang, '{sayi} ikram', { sayi });
  }
}

/**
 * Bir şubenin aynı anda gelen şüpheli işlemleri için tek bildirim metni,
 * alıcının dilinde (varsayılan Türkçe; Türkçe metin eskisiyle aynı). İşlemler
 * farklı para birimindeyse toplam yazılmaz; bir fişin birden çok türü varsa da
 * yazılmaz (kuponla verilen ürün hem indirim hem ikramdır, iki kez toplanırdı).
 */
export function alertMessage(branchName: string, events: AlertEvent[], lang: Lang = 'tr'): { title: string; body: string } {
  const units = [...new Set(events.map((e) => moneyUnit(e.currency)))];
  const money = (kurus: number) => formatTl(kurus, units[0]);
  const receipts = new Set(events.map((e, i) => e.saleId ?? i)).size;
  if (receipts === 1) {
    const e = events[0];
    const parts = [t(lang, 'Fiş {no}', { no: e.receipt }), money(e.total)];
    for (const { kind, amount = 0 } of events) {
      if (kind === 'HIGH_DISCOUNT') parts.push(t(lang, 'indirim {tutar} (%{oran})', { tutar: money(e.discountTotal), oran: discountPct(e.total, e.discountTotal).toLocaleString('tr-TR') }));
      if (kind === 'UNPAID') parts.push(t(lang, 'ödenmez {tutar}', { tutar: money(amount) }));
      if (kind === 'TREAT') parts.push(t(lang, 'ikram {tutar}', { tutar: money(amount) }));
    }
    if (e.staffName) parts.push(e.staffName);
    return { title: singleTitle(lang, e.kind, branchName), body: parts.join(' · ') };
  }
  const counts = SUSPICIOUS_KINDS.map((k) => ({ k, n: events.filter((e) => e.kind === k).length })).filter((c) => c.n > 0);
  const sum = events.reduce((a, e) => a + (e.kind === 'HIGH_DISCOUNT' ? e.discountTotal : (e.amount ?? e.total)), 0);
  const list = counts.map((c) => countText(lang, c.k, c.n)).join(', ');
  return {
    title: t(lang, '{sube}: {sayi} şüpheli işlem', { sube: branchName, sayi: receipts }),
    body: units.length > 1 || receipts < events.length ? list : t(lang, '{liste} · toplam {tutar}', { liste: list, tutar: money(sum) }),
  };
}
