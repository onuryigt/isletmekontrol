/**
 * Adisyon → satış kaydı (POS-1). Satış ekranı satışı kendi yazmaz: adisyonu
 * kasadan gelen her fiş gibi `NormalizedSale` biçimine çevirir ve var olan
 * yazma yolundan (`sales-writer.upsert`) geçirir. Böylece raporlar, şüpheli
 * işlem, stok düşümü, sadakat ve prim hiç değişmeden POS satışını görür.
 *
 * POS-2: seçimli kalem. Ek fiyatlı ya da stok reçetesine bağlı seçenek
 * ayrı satış satırıdır (ürün anahtarı seçeneğin satış anahtarı: stok
 * düşümü reçetedeki opsiyonla eşleşir); fiyatsız ve bağsız seçenekler üst
 * satırın notuna yazılır. Set menünün başlığı satış satırı değildir: fiyatı
 * bileşenlere paylaştırılmıştır ve her bileşen "menü içinde" (`inBundle`)
 * kendi KDV'si ve reçetesiyle yazılır.
 *
 * Saf mantık: veritabanına dokunmaz.
 */
import type { SalePaymentMethod } from '@prisma/client';

import type { NormalizedPayment, NormalizedRemovedItem, NormalizedSale } from '../sales/normalized';
import { allocate, totalsOf, vatOf } from './money';
import type { Pricing } from './pricing';

/** Ücretsiz ürün kuponunun satış ve kasa raporundaki nedeni. İkram raporu bu metinle tanır. */
export const FREE_ITEM_REASON = 'Ücretsiz ürün kuponu';

export interface MirrorTicket {
  id: string;
  number: number;
  branchId: string;
  status: 'OPEN' | 'PAID' | 'CANCELLED';
  // POS-4
  promoNotes?: unknown;
  discountName?: string | null;
  discountReason?: string | null;
  cancelReason?: string | null;
  cancelNote?: string | null;
  cancelledByName?: string | null;
  orderType: string;
  openedAt: Date;
  closedAt: Date | null;
  openedByMembershipId: string | null;
  openedByName: string;
  closedByName: string | null;
  customerRef: string | null;
  // POS-3: masa
  tableId?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  guestCount?: number | null;
  waiterMembershipId?: string | null;
  waiterName?: string | null;
  // POS-5: bahşiş toplamı (fiş toplamına dahil değil).
  tipTotal?: number;
}

export interface MirrorLine {
  id?: string;
  parentLineId?: string | null;
  /** ITEM, SET, OPTION, PORTION, COMPONENT (POS-1 satırları ITEM). */
  kind?: string;
  asSaleLine?: boolean;
  note?: string | null;
  name: string;
  code: string | null;
  productKey: string;
  categoryName: string | null;
  taxRateBp: number;
  unitPrice: number;
  quantity: number;
  /** Bir adedin porsiyonu, binde (boşsa 1). */
  portionMilli?: number | null;
  addedByMembershipId: string | null;
  addedByName: string;
  removedAt: Date | null;
  /** D1b: ciro dışı kategoriden satıldı (seçenek satırı belirtilmezse üst satırınkini alır). */
  nonRevenue?: boolean;
  // POS-4
  treat?: boolean;
  discountName?: string | null;
  discountReason?: string | null;
  promoId?: string | null;
  promoName?: string | null;
  removeKind?: string | null;
  removeReason?: string | null;
  removeNote?: string | null;
  removedByMembershipId?: string | null;
  removedByName?: string | null;
  sentAt?: Date | null;
}

export interface MirrorPayment {
  kind: SalePaymentMethod;
  name: string;
  amount: number;
  takenByMembershipId: string | null;
  takenByName: string;
  createdAt: Date;
  // ---- POS-5 (verilmezse başarılı, elle alınmış) ----
  /** PENDING, SUCCESS, FAILED, VOIDED, PENDING_DEVICE_VOID, RETURNED. */
  status?: string;
  source?: string | null;
  bankName?: string | null;
  authCode?: string | null;
  referenceNo?: string | null;
  cardLast4?: string | null;
  settledAt?: Date | null;
  voidedByName?: string | null;
  /** Ödenmez / personel puanı / sadakat ödemesinin kalemlere payı (`SERVICE`: servis ücreti). */
  allocation?: { lineId: string; amount: number }[] | null;
}

/** POS-5: satış kaydına ödeme satırı olarak yazılmayan, kalemlere yansıyan türler. */
const ALLOCATED_KINDS: Partial<Record<string, { as: 'treat' | 'discount'; label: string }>> = {
  UNPAID: { as: 'treat', label: 'Ödenmez' },
  STAFF_POINTS: { as: 'treat', label: 'Personel tüketimi' },
  LOYALTY: { as: 'discount', label: 'Sadakat' },
};
const SOURCE_LABEL: Record<string, string> = { TERMINAL: 'POS cihazı', QR: 'Banka QR', ECR: 'ÖKC', PANEL: 'Panel', DELIVERY: 'Paket' };
/** Adisyona sayılan (başarılı ya da cihazda iptali beklenen) ödeme. */
const counts = (p: MirrorPayment) => !p.status || p.status === 'SUCCESS' || p.status === 'PENDING_DEVICE_VOID';

type Cut = { amount: number; as: 'treat' | 'discount'; label: string };

/**
 * POS-5: ödenmez, personel puanı ve sadakat paylarının satırlara dağılımı.
 * Üst kalemin payı alt satırlarına net tutarlarıyla paylaştırılır.
 */
function allocationCuts(active: MirrorLine[], payments: MirrorPayment[], pricing?: Pricing) {
  const rows = new Map<string, Cut[]>();
  const service: Cut[] = [];
  if (!pricing) return { rows, service };
  const kids = new Map<string, MirrorLine[]>();
  for (const l of active) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const subtree = (l: MirrorLine): MirrorLine[] => [l, ...(l.id ? (kids.get(l.id) ?? []) : []).flatMap(subtree)];
  const byId = new Map(active.map((l) => [l.id, l]));
  for (const p of payments) {
    const rule = ALLOCATED_KINDS[p.kind];
    if (!rule || !counts(p) || !p.allocation?.length) continue;
    for (const a of p.allocation) {
      if (a.amount <= 0) continue;
      if (a.lineId === 'SERVICE') {
        service.push({ amount: a.amount, ...rule });
        continue;
      }
      const top = byId.get(a.lineId);
      if (!top) continue;
      const tree = subtree(top);
      const nets = tree.map((r) => (r.id ? (pricing.lines.get(r.id)?.net ?? 0) : 0));
      const parts = allocate(a.amount, nets);
      tree.forEach((r, i) => {
        if (parts[i] > 0 && r.id) rows.set(r.id, [...(rows.get(r.id) ?? []), { amount: parts[i], ...rule }]);
      });
    }
  }
  return { rows, service };
}

/** Satış kaydında POS masasının anahtarı: masa kimliği (ad ya da bölüm değişse de masa aynı kalır). */
export const posTableKey = (tableId: string) => `pos:${tableId}`;

const STATUS: Record<MirrorTicket['status'], NormalizedSale['status']> = { OPEN: 'OPEN', PAID: 'COMPLETED', CANCELLED: 'CANCELLED' };

/** KDV oranının fişteki adı ("%10"). Eşleme ve KDV raporu bu adı ve oranı görür. */
export const taxLabelOf = (rateBp: number) => `%${(rateBp / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;

export function ticketToSale(t: MirrorTicket, lines: MirrorLine[], payments: MirrorPayment[], deviceName: string | null, pricing?: Pricing): NormalizedSale {
  const freePromos = new Set((Array.isArray(t.promoNotes) ? t.promoNotes : []).filter((n) => n?.applied && n.free).map((n) => n.promotionId));
  const active = lines.filter((l) => !l.removedAt)
    .map((l) => (l.promoId && freePromos.has(l.promoId) ? { ...l, discountReason: l.discountReason ?? FREE_ITEM_REASON } : l));
  const plain = totalsOf(active);
  // POS-4: indirim, ikram ve servis ücreti fiyatlamadan; verilmezse (eski çağrı) düz toplam.
  const totals = pricing ? { total: pricing.total, taxTotal: pricing.taxTotal } : plain;
  const cancelled = t.status === 'CANCELLED';
  // POS-5: ödenmez/personel puanı ikram gibi, sadakat indirim gibi kalemlere yansır; ödeme satırı yazılmaz.
  const cuts = allocationCuts(active, payments, pricing);
  let cutTotal = 0;
  let cutTax = 0;
  let cutDiscount = 0;
  let cutTreat = 0;
  for (const l of active) {
    const list = l.id ? cuts.rows.get(l.id) : undefined;
    const p = l.id ? pricing?.lines.get(l.id) : undefined;
    if (!list || !p || p.treat) continue;
    const cut = Math.min(p.net, list.reduce((a, c) => a + c.amount, 0));
    const treatPart = Math.min(cut, list.filter((c) => c.as === 'treat').reduce((a, c) => a + c.amount, 0));
    cutTotal += cut;
    cutTax += vatOf(p.net, l.taxRateBp) - vatOf(p.net - cut, l.taxRateBp);
    cutDiscount += cut - treatPart;
    cutTreat += cut >= p.net && treatPart > 0 ? p.gross - (cut - treatPart) : treatPart;
  }
  const serviceCut = Math.min(pricing?.serviceCharge ?? 0, cuts.service.reduce((a, c) => a + c.amount, 0));
  if (serviceCut > 0 && pricing) {
    cutTotal += serviceCut;
    cutTax += pricing.serviceCharge ? Math.round((pricing.serviceChargeTax * serviceCut) / pricing.serviceCharge) : 0;
    const treatService = Math.min(serviceCut, cuts.service.filter((c) => c.as === 'treat').reduce((a, c) => a + c.amount, 0));
    cutTreat += treatService;
    cutDiscount += serviceCut - treatService;
  }
  const ticketPromo = Array.isArray(t.promoNotes) ? t.promoNotes.filter((n) => n?.applied && n.scope === 'TICKET').map((n) => n.name).join(' + ') : '';
  const items = saleItems(active, pricing, cuts.rows);
  const discounted = items.filter(i => i.discountTotal && !i.treat);
  // Fiş indiriminin dağıtılan payında kaynağın adını koru.
  const headerName = t.discountName ?? (ticketPromo || null);
  const headerReason = t.discountReason ?? (ticketPromo ? 'Promosyon' : null);
  for (const item of discounted) {
    if (!item.discountName) {
      item.discountName = headerName;
      item.discountReason ??= headerReason;
    }
  }
  const labels = (key: 'discountName' | 'discountReason') =>
    [...new Set(discounted.map(i => i[key]).filter(Boolean))].join(' + ') || null;
  const discountName = headerName ?? labels('discountName');
  const discountReason = headerReason ?? labels('discountReason');
  return {
    externalId: t.id,
    receiptNo: String(t.number),
    branchId: t.branchId,
    // Kapanan adisyon kapandığı anda satılmış sayılır (iş günü buna göre).
    soldAt: t.closedAt ?? t.openedAt,
    type: 'SALE',
    status: STATUS[t.status],
    total: totals.total - cutTotal,
    discountTotal: (pricing?.discountTotal ?? 0) + (pricing?.promoTotal ?? 0) + cutDiscount,
    taxTotal: totals.taxTotal - cutTax,
    ...(discountName || discountReason ? { discountName, discountReason } : {}),
    ...(cancelled ? { cancelNote: [t.cancelReason, t.cancelNote].filter(Boolean).join(' · ') || null, cancelledByName: t.cancelledByName ?? null } : {}),
    // Masanın garsonu satışın personelidir (varsayılan: adisyonu açan).
    staffId: t.waiterMembershipId ?? t.openedByMembershipId,
    staffName: t.waiterName ?? t.openedByName,
    ...(t.tableId ? { tableKey: posTableKey(t.tableId), tableName: t.tableName ?? null, tableSection: t.areaName ?? null } : {}),
    guestCount: t.guestCount ?? null,
    orderType: t.orderType === 'DINE_IN' || t.orderType === 'DELIVERY' ? t.orderType : 'TAKEAWAY',
    channel: 'Satış ekranı',
    deviceName,
    openedAt: t.openedAt,
    closedAt: t.closedAt,
    customerRef: t.customerRef,
    tipTotal: t.tipTotal ?? 0,
    serviceCharge: (pricing?.serviceCharge ?? 0) - serviceCut,
    ...(pricing ? { treatTotal: pricing.treatTotal + cutTreat } : {}),
    items,
    removedItems: removedItems(lines),
    payments: payments.filter((p) => !ALLOCATED_KINDS[p.kind]).map(salePayment),
  };
}

/** POS-5: ödeme satırı durumu, banka künyesi ve kaynağıyla (başarısız/bekleyen/silinen toplamlara girmez). */
function salePayment(p: MirrorPayment): NormalizedPayment {
  const st = p.status ?? 'SUCCESS';
  return {
    method: p.kind,
    label: p.name,
    amount: p.amount,
    paidAt: p.settledAt ?? p.createdAt,
    staffId: p.takenByMembershipId,
    staffName: p.takenByName,
    origin: p.source && SOURCE_LABEL[p.source] ? `Satış ekranı · ${SOURCE_LABEL[p.source]}` : 'Satış ekranı',
    ...(p.bankName ? { bankName: p.bankName } : {}),
    ...(p.authCode ? { authCode: p.authCode } : {}),
    ...(p.referenceNo ? { referenceNo: p.referenceNo } : {}),
    ...(p.cardLast4 ? { cardLast4: p.cardLast4 } : {}),
    ...(st === 'PENDING' ? { state: 'PENDING' as const } : st === 'FAILED' ? { state: 'FAILED' as const } : {}),
    ...(st === 'VOIDED' || st === 'RETURNED' ? { removed: true, removedByName: p.voidedByName ?? null } : {}),
  };
}

export type SaleItemOut = NormalizedSale['items'][number];

/** Bir üst kalemin satış satırları; Ödenmez, personel puanı ve sadakat payları düşülmüş tutarlarıyla. */
export function saleItemsByLine(lines: MirrorLine[], payments: MirrorPayment[], pricing: Pricing): Map<string, SaleItemOut[]> {
  const active = lines.filter((l) => !l.removedAt);
  const cuts = allocationCuts(active, payments, pricing).rows;
  const byId = new Map(active.map((l) => [l.id, l]));
  const trees = new Map<string, MirrorLine[]>();
  for (const l of active) {
    let root = l;
    while (root.parentLineId && byId.has(root.parentLineId)) root = byId.get(root.parentLineId)!;
    if (root.id && !root.parentLineId) trees.set(root.id, [...(trees.get(root.id) ?? []), l]);
  }
  return new Map([...trees].map(([id, tree]) => [id, saleItems(tree, pricing, cuts)]));
}

/** Seçenek kaleminin notu. Kasa raporu seçeneği bu metinle tanır (drawer/report-lists.ts). */
export const optionNote = (parentName: string) => `${parentName} seçeneği`;

/** Adisyonun satış satırını kayıtlı satış satırıyla eşleştiren anahtar (not, seçeneğin ürününü ve menünün adını taşır). */
export const saleItemKey = (r: { productKey?: string | null; note?: string | null; inBundle?: boolean }) =>
  JSON.stringify([r.productKey, r.note?.trim().slice(0, 300) || null, !!r.inBundle]);

/** Adisyon satır ağacını satış satırlarına çevirir (sıra korunur). */
export function saleItems(active: MirrorLine[], pricing?: Pricing, cuts?: Map<string, Cut[]>): SaleItemOut[] {
  const kids = new Map<string, MirrorLine[]>();
  for (const l of active) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const out: SaleItemOut[] = [];
  // POS-4: satırın indirim/ikram sonrası tutarı; üst kalemin ikram/indirim bilgisi alt satırlarına da geçer.
  const byId = new Map(active.map((l) => [l.id, l]));
  const rootOf = (l: MirrorLine): MirrorLine => (l.parentLineId && byId.get(l.parentLineId) ? rootOf(byId.get(l.parentLineId)!) : l);
  const priced = (l: MirrorLine): Partial<SaleItemOut> => {
    const p = l.id ? pricing?.lines.get(l.id) : undefined;
    if (!p) return {};
    const root = rootOf(l);
    const disc = p.lineDiscount + p.ticketDiscount + p.promo;
    if (p.treat) return { treat: true, grossTotal: p.gross, total: 0 };
    // POS-5: ödenmez / personel puanı / sadakat payı.
    const list = l.id ? cuts?.get(l.id) : undefined;
    if (list?.length) {
      const cut = Math.min(p.net, list.reduce((a, c) => a + c.amount, 0));
      const label = list[0].label;
      if (cut >= p.net && list.some((c) => c.as === 'treat')) return { treat: true, grossTotal: p.gross, total: 0, discountName: label };
      return { total: p.net - cut, grossTotal: p.gross, discountTotal: disc + cut, discountName: label, discountReason: root.discountReason ?? label };
    }
    if (!disc) return {};
    return { total: p.net, grossTotal: p.gross, discountTotal: disc, discountName: root.discountName ?? root.promoName ?? null, discountReason: root.discountReason ?? (root.promoName ? 'Promosyon' : null) };
  };
  const item = (l: MirrorLine, extra: Partial<SaleItemOut>): SaleItemOut => ({
    name: l.name,
    category: l.categoryName,
    productCode: l.code,
    productKey: l.productKey,
    quantity: l.quantity,
    ...(l.portionMilli ? { portionMilli: l.portionMilli } : {}),
    unitPrice: l.unitPrice,
    total: totalsOf([l]).total,
    ...priced(l),
    taxLabel: taxLabelOf(l.taxRateBp),
    taxRateBp: l.taxRateBp,
    staffId: l.addedByMembershipId,
    staffName: l.addedByName,
    ...extra,
  });
  const qtyText = (c: MirrorLine, parent: MirrorLine) => {
    const per = parent.quantity ? Math.round((c.quantity / parent.quantity) * 1000) / 1000 : 1;
    return per !== 1 ? `${per.toLocaleString('tr-TR')} × ${c.name}` : c.name;
  };
  /** Ürün (ya da bileşen) ve seçenekleri. */
  const emit = (l: MirrorLine, inBundle: boolean, bundleName: string | null) => {
    const children = l.id ? (kids.get(l.id) ?? []) : [];
    const silent = children.filter((c) => !c.asSaleLine && c.kind !== 'PORTION').map((c) => qtyText(c, l));
    const note = [bundleName, ...silent, l.note].filter(Boolean).join(' · ') || null;
    const excluded = l.nonRevenue || rootOf(l).nonRevenue;
    out.push(item(l, { ...(inBundle ? { inBundle: true } : {}), ...(note ? { note } : {}), ...(excluded ? { nonRevenue: true } : {}) }));
    for (const c of children) if (c.asSaleLine !== false) out.push(item(c, { category: l.categoryName, ...(inBundle ? { inBundle: true } : {}), note: optionNote(l.name), ...((c.nonRevenue || excluded) ? { nonRevenue: true } : {}) }));
  };
  for (const l of active) {
    if (l.parentLineId) continue;
    if (l.kind === 'SET') {
      for (const comp of l.id ? (kids.get(l.id) ?? []) : []) emit(comp, true, [l.name, l.note].filter(Boolean).join(' · '));
      continue;
    }
    emit(l, false, null);
  }
  return out;
}

export function removedTrees<T extends Pick<MirrorLine, 'id' | 'parentLineId' | 'removedAt'>>(lines: T[]) {
  const kids = new Map<string, T[]>();
  for (const l of lines) {
    if (l.removedAt && l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  }
  // Seçim değişiminde eski seçenek de aynı üst satıra bağlı kalır.
  // İptal ve zayi tek işlemle bütün alt satırlara aynı zamanı yazar.
  const descendants = (parent: T): T[] => (parent.id ? kids.get(parent.id) ?? [] : [])
    .filter(c => c.removedAt?.getTime() === parent.removedAt?.getTime())
    .flatMap(c => [c, ...descendants(c)]);
  return lines.filter(l => l.removedAt && !l.parentLineId).map(line => ({ line, options: descendants(line) }));
}

/**
 * POS-4: iptal ve zayi ile çıkarılan kalemler satış kaydında "silinen kalem"
 * olur (38. aşamanın silinen ürün ve zayi raporları). Taslak (gönderilmeden
 * çıkarılan) ve taşınan kalemler yazılmaz. Üst kalem ve alt satırları tek
 * satır: tutar alt ağacın toplamıdır.
 */
export function removedItems(lines: MirrorLine[]): NormalizedRemovedItem[] {
  const out: NormalizedRemovedItem[] = [];
  for (const { line: l, options } of removedTrees(lines)) {
    if (!l.removedAt || (l.removeKind !== 'VOID' && l.removeKind !== 'WASTE')) continue;
    const total = totalsOf([l, ...options]).total;
    out.push({
      name: l.name,
      category: l.categoryName,
      productCode: l.code,
      productKey: l.productKey,
      quantity: l.quantity,
      ...(l.portionMilli ? { portionMilli: l.portionMilli } : {}),
      unitPrice: l.quantity ? Math.round(total / l.quantity) : l.unitPrice,
      total,
      waste: l.removeKind === 'WASTE',
      sentToKitchen: !!l.sentAt,
      reason: l.removeReason ?? null,
      note: l.removeNote ?? null,
      removedAt: l.removedAt,
      removedById: l.removedByMembershipId ?? null,
      removedByName: l.removedByName ?? null,
      staffId: l.addedByMembershipId,
      staffName: l.addedByName,
    });
  }
  return out;
}
