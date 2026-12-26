// Kaynak apps/api/src/pos/pricing.ts. Güncellemek için node apps/web/scripts/sync-pricing.mjs
/**
 * POS-4: adisyonun fiyatlaması (saf mantık; veritabanına dokunmaz).
 *
 * Sıra: satır brüt tutarı (adet × birim fiyat, `money.lineTotal`) → ikram
 * (kalem ve alt satırları 0) → kalem indirimi (üst kalemin alt ağacına
 * oranla paylaştırılır) → adisyon indirimi (kalan net tutara oranla
 * paylaştırılır) → servis ücreti (net üzerinden; kişi başında kişi sayısı).
 * KDV her satırın net tutarından ayrıştırılır; servis ücretinin KDV'si
 * satırların KDV oranlarına net ağırlığıyla paylaştırılır. Bütün paylaştırma
 * `allocate` ile: toplamlar her zaman kuruşu kuruşuna tutar.
 */

import { allocate, lineTotal, vatOf } from './money';

export type DiscountType = 'PERCENT' | 'AMOUNT';
export type ServiceChargeType = 'FIXED' | 'PERCENT' | 'PER_GUEST';

/** Yüzde değerleri on binde (1000 = %10). */
export const BP = 10_000;

export interface PriceLine {
  id: string;
  parentLineId: string | null;
  unitPrice: number;
  quantity: number;
  taxRateBp: number;
  /** Yalnız üst kalemde anlamlı: alt ağacın tamamı ikram. */
  treat?: boolean;
  discountType?: string | null;
  discountValue?: number | null;
  discountMaxAmount?: number | null;
  /** Otomatik promosyon indirimi (üst kalem; alt ağaca paylaştırılır). */
  promoAmount?: number;
  /** `FEE` (teslimat ücreti): adisyon promosyonu, adisyon indirimi ve servis ücreti matrahına girmez. */
  kind?: string | null;
}

/** Adisyona ilk indirimden sonra eklenen indirim; her biri bir öncekinden kalan tutara uygulanır. */
export interface ExtraDiscount {
  id: string;
  type: DiscountType;
  value: number;
  maxAmount: number | null;
  name: string | null;
  reason: string | null;
  discountId: string | null;
  byName: string | null;
}
/** Veritabanındaki listenin tipli hâli. */
/** Ek indirimler ilk indirime bağlıdır: ilki yoksa (eski sürüm kaldırdıysa) ekler de yoktur. */
export const ticketExtras = (t: { discountType?: string | null; extraDiscounts?: unknown }): ExtraDiscount[] => (t.discountType ? extraDiscountsOf(t.extraDiscounts) : []);
export const extraDiscountsOf = (v: unknown): ExtraDiscount[] => (Array.isArray(v) ? (v as ExtraDiscount[]) : []);

export interface PriceTicket {
  discountType?: string | null;
  discountValue?: number | null;
  discountMaxAmount?: number | null;
  /** `ExtraDiscount[]` (JSON sütunu). */
  extraDiscounts?: unknown;
  serviceChargeType?: string | null;
  serviceChargeValue?: number | null;
  guestCount?: number | null;
  /** Adisyon kapsamlı promosyon indirimi (kalem indirimlerinden sonra, elle adisyon indiriminden önce). */
  promoAmount?: number;
}

export interface PricedLine {
  id: string;
  /** İndirim ve ikram öncesi. */
  gross: number;
  /** Müşteriden alınan (ikramda 0). */
  net: number;
  lineDiscount: number;
  /** Promosyon payı (kalem ve adisyon promosyonu). */
  promo: number;
  ticketDiscount: number;
  treat: boolean;
  tax: number;
}

export interface Pricing {
  lines: Map<string, PricedLine>;
  /** Üst kalem → alt ağacının toplamları (ekranda kalem satırı). */
  tops: Map<string, { gross: number; net: number; lineDiscount: number; promo: number; ticketDiscount: number; treat: boolean }>;
  subtotal: number;
  treatTotal: number;
  lineDiscountTotal: number;
  ticketDiscount: number;
  /** `ticketDiscount`ın dökümü: ilk indirim, sonra eklenenler. */
  ticketDiscounts: number[];
  /** Elle kalem + adisyon indirimi (ikram ve promosyon hariç). */
  discountTotal: number;
  /** Otomatik promosyon indirimleri (kalem + adisyon). */
  promoTotal: number;
  ticketPromo: number;
  serviceCharge: number;
  serviceChargeTax: number;
  total: number;
  taxTotal: number;
  /** Kişi başı servis ücretinde kişi sayısı girilmemiş (ücret 0; kişi sayısı girilince uygulanır). */
  guestCountMissing: boolean;
}

/** İndirim tutarı: yüzde (on binde) ya da tutar; tabana sığacak şekilde kırpılır. */
export function discountAmount(base: number, type: string | null | undefined, value: number | null | undefined): number {
  if (!type || !value || value <= 0 || base <= 0) return 0;
  if (type === 'PERCENT') return Math.min(base, Math.round((base * Math.min(value, BP)) / BP));
  if (type === 'AMOUNT') return Math.min(base, value);
  return 0;
}

/**
 * POS-4b: indirim türünün "en çok tutarı" (yüzde türünde tek işlemde en çok
 * indirim). Sınır aşılırsa uygulanan indirim sınıra iner.
 */
export function cappedDiscount(base: number, type: string | null | undefined, value: number | null | undefined, maxAmount: number | null | undefined): { amount: number; capped: boolean } {
  const amount = discountAmount(base, type, value);
  if (type === 'PERCENT' && maxAmount !== null && maxAmount !== undefined && maxAmount >= 0 && amount > maxAmount) return { amount: maxAmount, capped: true };
  return { amount, capped: false };
}

/** Servis ücreti tutarı (net tutar üzerinden). */
export function serviceChargeAmount(net: number, type: string | null | undefined, value: number | null | undefined, guestCount: number | null | undefined): number {
  if (!type || !value || value <= 0) return 0;
  if (type === 'FIXED') return net > 0 ? value : 0;
  if (type === 'PERCENT') return Math.round((net * Math.min(value, BP)) / BP);
  // POS-4b: kişi sayısı bilinmiyorsa kişi başı ücret uygulanmaz (eskiden 1 kişi sayılıyordu); adisyon "kişi sayısı gerekli" işaretlenir.
  if (type === 'PER_GUEST') return net > 0 && guestCount && guestCount > 0 ? value * guestCount : 0;
  return 0;
}

export function priceTicket(lines: PriceLine[], t: PriceTicket = {}): Pricing {
  const kids = new Map<string, PriceLine[]>();
  for (const l of lines) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const subtree = (l: PriceLine): PriceLine[] => [l, ...(kids.get(l.id) ?? []).flatMap(subtree)];
  const out = new Map<string, PricedLine>();
  const tops = new Map<string, { gross: number; net: number; lineDiscount: number; promo: number; ticketDiscount: number; treat: boolean }>();
  const known = new Set(lines.map((l) => l.id));
  // Üst kalemi listede olmayan alt satır (veri bozukluğu) kendi başına kalem sayılır.
  const roots = lines.filter((l) => !l.parentLineId || !known.has(l.parentLineId));

  for (const top of roots) {
    const rows = subtree(top);
    const grosses = rows.map((r) => lineTotal(r.unitPrice, r.quantity));
    const gross = grosses.reduce((a, g) => a + g, 0);
    const treat = !!top.treat;
    const disc = treat ? 0 : cappedDiscount(gross, top.discountType, top.discountValue, top.discountMaxAmount).amount;
    const shares = disc ? allocate(disc, grosses) : grosses.map(() => 0);
    const promo = treat ? 0 : Math.max(0, Math.min(top.promoAmount ?? 0, gross - disc));
    const after = grosses.map((g, i) => g - shares[i]);
    const promoShares = promo ? allocate(promo, after) : grosses.map(() => 0);
    rows.forEach((r, i) => {
      const net = treat ? 0 : after[i] - promoShares[i];
      out.set(r.id, { id: r.id, gross: grosses[i], net, lineDiscount: treat ? 0 : shares[i], promo: promoShares[i], ticketDiscount: 0, treat, tax: 0 });
    });
    tops.set(top.id, { gross, net: treat ? 0 : gross - disc - promo, lineDiscount: disc, promo, ticketDiscount: 0, treat });
  }

  const priced = [...out.values()];
  const fees = new Set(lines.filter((l) => l.kind === 'FEE').map((l) => l.id));
  const goods = fees.size ? priced.filter((p) => !fees.has(p.id)) : priced;
  // Adisyon kapsamlı promosyon: kalan nete oranla.
  const tPromo = Math.max(0, Math.min(t.promoAmount ?? 0, goods.reduce((a, p) => a + p.net, 0)));
  if (tPromo) {
    const shares = allocate(tPromo, goods.map((p) => p.net));
    goods.forEach((p, i) => {
      p.promo += shares[i];
      p.net -= shares[i];
    });
  }
  const netBefore = goods.reduce((a, p) => a + p.net, 0);
  const ticketDiscounts: number[] = [];
  let tDisc = 0;
  for (const d of [{ type: t.discountType, value: t.discountValue, maxAmount: t.discountMaxAmount }, ...ticketExtras(t)]) {
    const amount = cappedDiscount(netBefore - tDisc, d.type, d.value, d.maxAmount).amount;
    ticketDiscounts.push(amount);
    tDisc += amount;
  }
  if (tDisc) {
    const shares = allocate(tDisc, goods.map((p) => p.net));
    goods.forEach((p, i) => {
      p.ticketDiscount = shares[i];
      p.net -= shares[i];
    });
  }
  const rateOf = new Map(lines.map((l) => [l.id, l.taxRateBp]));
  for (const p of priced) p.tax = vatOf(p.net, rateOf.get(p.id) ?? 0);
  // Üst kalem toplamlarına adisyon indirimi payı.
  for (const top of roots) {
    const agg = tops.get(top.id)!;
    const rows = subtree(top);
    agg.ticketDiscount = rows.reduce((a, r) => a + out.get(r.id)!.ticketDiscount, 0);
    agg.promo = rows.reduce((a, r) => a + out.get(r.id)!.promo, 0);
    agg.net = rows.reduce((a, r) => a + out.get(r.id)!.net, 0);
  }

  const net = priced.reduce((a, p) => a + p.net, 0);
  const service = serviceChargeAmount(goods.reduce((a, p) => a + p.net, 0), t.serviceChargeType, t.serviceChargeValue, t.guestCount);
  let serviceTax = 0;
  if (service > 0) {
    // Servis ücretinin KDV'si: net tutarın KDV oranlarına dağılımıyla.
    const byRate = new Map<number, number>();
    for (const p of priced) byRate.set(rateOf.get(p.id) ?? 0, (byRate.get(rateOf.get(p.id) ?? 0) ?? 0) + p.net);
    const rates = [...byRate.keys()];
    const parts = allocate(service, rates.map((r) => byRate.get(r)!));
    serviceTax = parts.reduce((a, part, i) => a + vatOf(part, rates[i]), 0);
  }
  const subtotal = priced.reduce((a, p) => a + p.gross, 0);
  const treatTotal = priced.filter((p) => p.treat).reduce((a, p) => a + p.gross, 0);
  const lineDiscountTotal = priced.reduce((a, p) => a + p.lineDiscount, 0);
  return {
    lines: out,
    tops,
    subtotal,
    treatTotal,
    lineDiscountTotal,
    ticketDiscount: tDisc,
    ticketDiscounts,
    discountTotal: lineDiscountTotal + tDisc,
    promoTotal: priced.reduce((a, p) => a + p.promo, 0),
    ticketPromo: tPromo,
    serviceCharge: service,
    serviceChargeTax: serviceTax,
    total: net + service,
    taxTotal: priced.reduce((a, p) => a + p.tax, 0) + serviceTax,
    guestCountMissing: t.serviceChargeType === 'PER_GUEST' && !t.guestCount,
  };
}

/** Uygulanan indirimin brüt tutara oranı (tam yüzde, yukarı yuvarlanmış): rol limiti karşılaştırması. */
export function percentOf(amount: number, base: number): number {
  if (base <= 0) return amount > 0 ? 100 : 0;
  return Math.ceil((amount * 100) / base - 1e-9);
}

/** Kayıtlı kalemlerden tek fiyat hesabı. Ödeme, sadakat, fiş ve müşteri ekranı aynı neti kullanır. */
export function priceOf(t: PriceTicket & {
  /** Zorunlu: sorguda unutulursa toplam yanlış çıkar. */
  extraDiscounts: unknown;
  promoDiscount: number;
  lines: (Omit<PriceLine, 'quantity'> & { quantity: number | { toNumber(): number }; removedAt: Date | null; promoDiscount: number })[];
}): Pricing {
  return priceTicket(
    t.lines.filter(l => !l.removedAt).map(l => ({ ...l, quantity: Number(l.quantity), promoAmount: l.parentLineId ? 0 : l.promoDiscount })),
    { ...t, promoAmount: t.promoDiscount },
  );
}
