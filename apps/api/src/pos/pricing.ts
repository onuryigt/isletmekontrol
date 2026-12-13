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
}

export interface PriceTicket {
  discountType?: string | null;
  discountValue?: number | null;
  serviceChargeType?: string | null;
  serviceChargeValue?: number | null;
  guestCount?: number | null;
}

export interface PricedLine {
  id: string;
  /** İndirim ve ikram öncesi. */
  gross: number;
  /** Müşteriden alınan (ikramda 0). */
  net: number;
  lineDiscount: number;
  ticketDiscount: number;
  treat: boolean;
  tax: number;
}

export interface Pricing {
  lines: Map<string, PricedLine>;
  /** Üst kalem → alt ağacının toplamları (ekranda kalem satırı). */
  tops: Map<string, { gross: number; net: number; lineDiscount: number; ticketDiscount: number; treat: boolean }>;
  subtotal: number;
  treatTotal: number;
  lineDiscountTotal: number;
  ticketDiscount: number;
  /** Kalem + adisyon indirimi (ikram hariç). */
  discountTotal: number;
  serviceCharge: number;
  serviceChargeTax: number;
  total: number;
  taxTotal: number;
  /** Kişi başı servis ücretinde kişi sayısı girilmemiş (1 sayıldı). */
  guestCountMissing: boolean;
}

/** İndirim tutarı: yüzde (on binde) ya da tutar; tabana sığacak şekilde kırpılır. */
export function discountAmount(base: number, type: string | null | undefined, value: number | null | undefined): number {
  if (!type || !value || value <= 0 || base <= 0) return 0;
  if (type === 'PERCENT') return Math.min(base, Math.round((base * Math.min(value, BP)) / BP));
  if (type === 'AMOUNT') return Math.min(base, value);
  return 0;
}

/** Servis ücreti tutarı (net tutar üzerinden). */
export function serviceChargeAmount(net: number, type: string | null | undefined, value: number | null | undefined, guestCount: number | null | undefined): number {
  if (!type || !value || value <= 0) return 0;
  if (type === 'FIXED') return net > 0 ? value : 0;
  if (type === 'PERCENT') return Math.round((net * Math.min(value, BP)) / BP);
  if (type === 'PER_GUEST') return net > 0 ? value * Math.max(1, guestCount ?? 1) : 0;
  return 0;
}

export function priceTicket(lines: PriceLine[], t: PriceTicket = {}): Pricing {
  const kids = new Map<string, PriceLine[]>();
  for (const l of lines) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
  const subtree = (l: PriceLine): PriceLine[] => [l, ...(kids.get(l.id) ?? []).flatMap(subtree)];
  const out = new Map<string, PricedLine>();
  const tops = new Map<string, { gross: number; net: number; lineDiscount: number; ticketDiscount: number; treat: boolean }>();
  const known = new Set(lines.map((l) => l.id));
  // Üst kalemi listede olmayan alt satır (veri bozukluğu) kendi başına kalem sayılır.
  const roots = lines.filter((l) => !l.parentLineId || !known.has(l.parentLineId));

  for (const top of roots) {
    const rows = subtree(top);
    const grosses = rows.map((r) => lineTotal(r.unitPrice, r.quantity));
    const gross = grosses.reduce((a, g) => a + g, 0);
    const treat = !!top.treat;
    const disc = treat ? 0 : discountAmount(gross, top.discountType, top.discountValue);
    const shares = disc ? allocate(disc, grosses) : grosses.map(() => 0);
    rows.forEach((r, i) => {
      const net = treat ? 0 : grosses[i] - shares[i];
      out.set(r.id, { id: r.id, gross: grosses[i], net, lineDiscount: treat ? 0 : shares[i], ticketDiscount: 0, treat, tax: 0 });
    });
    tops.set(top.id, { gross, net: treat ? 0 : gross - disc, lineDiscount: disc, ticketDiscount: 0, treat });
  }

  const priced = [...out.values()];
  const netBefore = priced.reduce((a, p) => a + p.net, 0);
  const tDisc = discountAmount(netBefore, t.discountType, t.discountValue);
  if (tDisc) {
    const shares = allocate(tDisc, priced.map((p) => p.net));
    priced.forEach((p, i) => {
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
    agg.net = rows.reduce((a, r) => a + out.get(r.id)!.net, 0);
  }

  const net = priced.reduce((a, p) => a + p.net, 0);
  const service = serviceChargeAmount(net, t.serviceChargeType, t.serviceChargeValue, t.guestCount);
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
    discountTotal: lineDiscountTotal + tDisc,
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
