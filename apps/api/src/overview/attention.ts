import type { RecipeUnitIssue } from '../stock/stock-recipe-data';
import { MISSING_CLOCK_OUT_HOURS } from '../workforce/open-record';

export { MISSING_CLOCK_OUT_HOURS };

/**
 * "Dikkat isteyenler" akışı (saf mantık): genel bakışta yöneticinin bugün
 * bakması gereken işler. Her satır ne olduğunu, hangi şubede olduğunu ve tek
 * dokunuşla nereye gidileceğini taşır; cümleyi arayüz kurar (para ve saat
 * cihazın biçiminde yazılsın diye).
 *
 * Önem sırası: kritik (para: kasa açığı) > dikkat (bugün bakılmalı) >
 * bilgi (onay bekleyen talepler). Aynı önemde yeni olan üstte.
 */
export type AttentionSeverity = 'critical' | 'warning' | 'info';

export type AttentionKind =
  /** Kör sayımda fark (nakit açık ya da kalem farkı). */
  | 'COUNT_DIFF'
  /** Gün içi ciro, bu saate kadar beklenenin gerisinde (gün içi uyarı). */
  | 'SALES_BEHIND'
  /** Açık saatte uzun süredir kasadan satış gelmiyor. */
  | 'NO_SALES'
  /** Yakında başlayacak, henüz kimseye verilmemiş açık vardiya. */
  | 'OPEN_SHIFT'
  /** Uzun süredir açık giriş kaydı: çıkış yapılmamış olabilir. */
  | 'MISSING_CLOCK_OUT'
  /** Mola süresini aşmış, hâlâ molada. */
  | 'BREAK_OVER'
  /** Kararınızı bekleyen vardiya değişikliği/takas talepleri. */
  | 'SHIFT_REQUESTS'
  /** Onay bekleyen izin talepleri. */
  | 'LEAVE_REQUESTS'
  /** Kritik seviyenin altına inen stok kartları (51. aşama). */
  | 'STOCK_CRITICAL'
  /** Vadesi geçmiş, ödenmemiş ya da tahsil edilmemiş faturalar (51. aşama). */
  | 'INVOICE_OVERDUE'
  /** Onayınızı bekleyen faturalar (51. aşama). */
  | 'INVOICE_AWAITING'
  /** Kasa bağlantısından veri gelmiyor ya da çekme hata veriyor (51. aşama). */
  | 'POS_LONG_OPEN'
  | 'POS_NO_SALE'
  | 'POS_TREAT_RATE'
  | 'POS_CASH_DIFF'
  /** İş günü bittiği ya da süre sınırı dolduğu halde kapatılmayan kasa. */
  | 'POS_TILL_OPEN'
  /** Kasada biriken nakit, belirlenen sınırı aştı. */
  | 'POS_TILL_CASH'
  /** İncelenmemiş iptal fişi (yalnız ayrıntı istenince). */
  | 'SALE_CANCELLED'
  /** Satırının birimi ürün kartıyla bağdaşmayan reçete (yalnız ayrıntı istenince). */
  | 'RECIPE_UNIT'
  /** Son bir haftada malzemeye zam geldi, ürünlerin kârı düştü (yalnız ayrıntı istenince). */
  | 'COST_RISE'
  | 'POS_STALE'
  /** Bir günden uzun süredir bitmeyen devir notu işleri. */
  | 'HANDOVER_OPEN';

export interface AttentionItem {
  /** Aynı satırın tekrar çizilmesinde anahtar. */
  id: string;
  kind: AttentionKind;
  severity: AttentionSeverity;
  branchId: string | null;
  branchName: string | null;
  /** Tek satırda birkaç şubeyi anlatan uyarının şubeleri; yalnız şube sayısı içindir, yanıtta dönmez. */
  branchIds?: string[];
  /** Olayın anı (sıralama için). */
  at: string;
  /** Panelde gidilecek sayfa. */
  link: string;
  /** Cümle için sayılar ve adlar; alanlar türe göre değişir. */
  data: Record<string, string | number | null>;
  /** Uyarıyı doğuran fişler; en çok `DETAIL_LIMIT` satır, `total` hepsinin sayısıdır. */
  receipts?: { total: number; items: AttentionReceipt[] };
  recipes?: { total: number; items: RecipeUnitIssue[] };
}

export interface AttentionReceipt {
  kind: 'TREAT' | 'OPEN' | 'CANCELLED' | 'CANCELLED_AFTER_CLOSE';
  saleId: string | null;
  /** Bizim kasanın adisyonu; dış kasada null. */
  ticketId: string | null;
  receiptNo: string | null;
  tableName: string | null;
  /** İkramı ya da iptali yapan, açık adisyonda garson; bilinmiyorsa null. */
  personName: string | null;
  /** Adisyonu açan ya da fişi kesen. */
  staffName: string | null;
  at: string;
  /** Açık adisyonun kaç dakikadır açık olduğu. */
  minutes: number | null;
  /** Kuruş: ikram değeri, açık adisyonun ya da iptal edilen fişin tutarı. */
  amount: number;
  currency: string;
  reason: string | null;
  /** Fiş ayrıntısı; satışları görme yetkisi yoksa ya da fiş henüz yoksa null. */
  link: string | null;
}

export const DETAIL_LIMIT = 10;

/** Akışta en fazla bu kadar satır döner; geri kalanı sayı olarak. */
export const ATTENTION_LIMIT = 8;
/** Ayrıntı isteyen panel kalanı da açabilir: kendisi katlar. */
export const ATTENTION_DETAIL_LIMIT = 50;
/** Bu kadar saat içinde başlayacak açık vardiyalar gösterilir. */
export const OPEN_SHIFT_HORIZON_HOURS = 48;
/** Bir haftadan eski açık kayıtlar akışı doldurmasın; Giriş-çıkış ekranında zaten görünür. */
export const MISSING_CLOCK_OUT_MAX_DAYS = 7;

const RANK: Record<AttentionSeverity, number> = { critical: 0, warning: 1, info: 2 };

export function sortAttention(items: AttentionItem[]): AttentionItem[] {
  return [...items].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** Sıralar ve keser. `byBranch` kesilmeden önceki sayıdır: birkaç şubeye bakan kişi önce hangisine gideceğini görür. */
export function limitAttention(items: AttentionItem[], limit = ATTENTION_LIMIT): { items: AttentionItem[]; total: number; byBranch: { branchId: string; count: number; critical: number }[] } {
  const sorted = sortAttention(items);
  // Bir şubenin sayısı, o şube seçilince görünen uyarı sayısıdır; işletme geneli uyarılar (reçete birimi, izin talebi) sayılmaz.
  const byBranch = new Map<string, { branchId: string; count: number; critical: number }>();
  for (const i of sorted) {
    for (const branchId of i.branchIds ?? (i.branchId ? [i.branchId] : [])) {
      const b = byBranch.get(branchId) ?? { branchId, count: 0, critical: 0 };
      b.count += 1;
      if (i.severity === 'critical') b.critical += 1;
      byBranch.set(branchId, b);
    }
  }
  return { items: sorted.slice(0, limit).map(({ branchIds: _branchIds, ...i }) => i), total: sorted.length, byBranch: [...byBranch.values()] };
}

/** Sayım farkının önemi: nakit açığı kritik, diğer farklar dikkat. */
export function countSeverity(cashDifference: number | null): AttentionSeverity {
  return cashDifference !== null && cashDifference < 0 ? 'critical' : 'warning';
}

/** Açık giriş kaydı çıkışı unutulmuş sayılır mı. */
export function isMissingClockOut(clockInAt: Date, now: Date): boolean {
  const h = (now.getTime() - clockInAt.getTime()) / 3_600_000;
  return h >= MISSING_CLOCK_OUT_HOURS && h <= MISSING_CLOCK_OUT_MAX_DAYS * 24;
}

/** Mola, sınırını aştı mı (sınır 0 ise sınırsız). Aşılan dakika ya da null. */
export function breakOverMinutes(startedAt: Date, limitMinutes: number, now: Date): number | null {
  if (limitMinutes <= 0) return null;
  const over = Math.floor((now.getTime() - startedAt.getTime()) / 60_000) - limitMinutes;
  return over > 0 ? over : null;
}
