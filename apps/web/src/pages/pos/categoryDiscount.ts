import { discountServiceMatches } from './payment/discountService';
import type { SalePackage, Ticket, TicketLine } from '../../lib/pos';
import { discountAmount, discountPreview, type OpsDiscount } from '../../lib/posTicketOps';

export type DiscountMenu = {
  categories: Pick<SalePackage['categories'][number], 'id' | 'parentId'>[];
  items: Pick<SalePackage['items'][number], 'id' | 'categoryId'>[];
};

export function categoryIndex(menu?: DiscountMenu | null) {
  return {
    items: new Map(menu?.items.map(i => [i.id, i.categoryId])),
    parents: new Map(menu?.categories.map(c => [c.id, c.parentId])),
  };
}

type Row = Pick<TicketLine, 'menuItemId' | 'treat' | 'discount' | 'paidQuantity' | 'displayTotal' | 'total'>;

function categoryRate(index: ReturnType<typeof categoryIndex>, rates: Map<string, number>, line: Row, fallback: number) {
  if (line.menuItemId && !index.items.has(line.menuItemId)) return null;
  let id = line.menuItemId && index.items.get(line.menuItemId);
  const visited = new Set<string>();
  while (id && !rates.has(id)) {
    if (visited.has(id) || !index.parents.has(id)) return null;
    visited.add(id);
    id = index.parents.get(id);
  }
  return id ? rates.get(id)! : fallback;
}

// Nakitten vazgeçmek satır indirimini geri almaz. Yalnız sunucudan dönen
// indirim eşleşiyorsa ve yeni uygun satır yoksa aynı adımı geç.
export function categoryDiscountApplied(menu: DiscountMenu | null | undefined, lines: Row[], d: OpsDiscount) {
  if (!menu || !d.categoryRates?.length || d.type !== 'PERCENT') return false;
  const index = categoryIndex(menu);
  const rates = new Map(d.categoryRates.map(r => [r.categoryId, r.value]));
  const cap = d.maxAmount;
  if (cap != null && (!Number.isSafeInteger(cap) || cap <= 0)) return false;
  let matched = false;
  let expected = 0, actual = 0, paid = 0;
  for (const line of lines) {
    if (line.treat || (line.displayTotal ?? line.total) <= 0) continue;
    if (line.paidQuantity) {
      if (cap != null && line.discount?.name === d.name) {
        const amount = line.discount.amount;
        if (!Number.isSafeInteger(amount) || amount < 0) return false;
        paid += amount;
      }
      continue;
    }
    const rate = categoryRate(index, rates, line, d.value);
    if (rate === null) return false;
    const applied = line.discount;
    if (!applied) {
      if (rate > 0) return false;
      continue;
    }
    if (applied.name !== d.name) continue;
    if (rate <= 0 || applied.type !== d.type || applied.value !== rate ||
        !Number.isSafeInteger(applied.amount) || applied.amount <= 0) return false;
    const raw = discountAmount(line.displayTotal ?? line.total, d.type, rate);
    const share = applied.maxAmount;
    if (cap == null ? share != null : share == null || !Number.isSafeInteger(share) || share <= 0 || share > cap) return false;
    if (applied.amount !== Math.min(raw, share ?? raw)) return false;
    expected += raw;
    actual += applied.amount;
    matched = true;
  }
  // Kalemin payı ile tanımın adisyon genelindeki tavanı farklıdır.
  return matched && Number.isSafeInteger(expected) && actual === Math.min(expected, cap == null ? expected : cap - paid);
}

// Kategori indirimi kalemlere yazılır. Aynı isimli eski bir kalem yeni
// komutun kanıtı değildir; uygun satırların her biri değişmiş olmalı.
export function categoryTicketMatches(menu: DiscountMenu | null | undefined, ticket: Ticket, d: OpsDiscount, before?: Ticket) {
  if (!menu || ticket.discount || ticket.discounts?.length || !categoryDiscountApplied(menu, ticket.lines, d)) return false;
  const original = new Map(before?.lines.map(line => [line.id, line]));
  if (before && (original.size !== ticket.lines.length || before.paidTotal !== ticket.paidTotal)) return false;
  const index = categoryIndex(menu);
  const rates = new Map(d.categoryRates?.map(r => [r.categoryId, r.value]));
  let gross = 0, cut = 0, treated = 0, fees = 0, added = false;
  for (const line of ticket.lines) {
    const amount = line.displayTotal ?? line.total;
    const reduction = line.discount?.amount ?? 0;
    if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(reduction) || reduction < 0 || reduction > amount) return false;
    if (before) {
      const old = original.get(line.id);
      if (!old || old.menuItemId !== line.menuItemId || old.quantity !== line.quantity ||
          (old.displayTotal ?? old.total) !== amount || !!old.treat !== !!line.treat || old.paidQuantity !== line.paidQuantity) return false;
      original.delete(line.id);
      if (!old.discount && !old.treat && !old.paidQuantity && amount > 0 && (categoryRate(index, rates, old, d.value) ?? 0) > 0) {
        if (line.discount?.name !== d.name) return false;
        added = true;
      } else if (old.discount?.amount !== line.discount?.amount || old.discount?.name !== line.discount?.name) return false;
    }
    if (line.kind === 'FEE' && !line.treat) fees += amount - reduction;
    gross += amount;
    cut += reduction;
    if (line.treat) treated += amount;
  }
  const promo = ticket.promoTotal ?? 0;
  const service = ticket.serviceChargeTotal ?? ticket.serviceCharge?.amount ?? 0;
  return (!before || added) && (ticket.subtotal ?? gross) === gross && (ticket.discountTotal ?? cut) === cut &&
    (ticket.treatTotal ?? treated) === treated && Number.isSafeInteger(promo) && promo >= 0 && promo <= gross - treated - cut &&
    discountServiceMatches(ticket, gross - treated - cut - promo - fees, before ?? ticket) && ticket.total === gross - treated - cut - promo + service;
}

export function categoryPreview(index: ReturnType<typeof categoryIndex>, lines: Row[], spread: boolean, base: number, d: OpsDiscount, otherLines: Row[] = []) {
  const rates = new Map(d.categoryRates?.map(r => [r.categoryId, r.value]));
  const empty = { amount: 0, after: base, percent: 0, capped: false, empty: true, count: 0, unknown: false, serverOnly: false };
  let amount = 0, percent = 0, count = 0;
  for (const line of lines) {
    const gross = line.displayTotal ?? line.total;
    if (!spread && (line.treat || line.paidQuantity)) return empty;
    if (spread && (line.treat || line.discount || line.paidQuantity || gross <= 0)) continue;
    const rate = categoryRate(index, rates, line, d.value);
    if (rate === null) return { ...empty, unknown: true, serverOnly: spread && !!line.menuItemId && !index.items.has(line.menuItemId) };
    if (!rate && spread) continue;
    const row = discountPreview(gross, 'PERCENT', rate);
    // Sunucu tek bir kalemde bile sıfır kuruşu kabul etmez.
    if (row.amount <= 0) return empty;
    amount += row.amount;
    percent = Math.max(percent, row.percent);
    count++;
  }
  const cap = d.maxAmount;
  if (cap != null && (!Number.isSafeInteger(cap) || cap <= 0)) return empty;
  // Açık seçimde seçilen satırların eski indirimi değişir. Bunun dışında
  // aynı indirimin kullanılmış tutarı, ödenmiş satırlarda da korunur.
  let capped = false;
  if (cap != null) {
    let left = cap;
    for (const line of spread ? lines : otherLines) {
      if (line.treat || line.discount?.name !== d.name) continue;
      const used = line.discount.amount;
      if (!Number.isSafeInteger(used) || used < 0) return { ...empty, unknown: true };
      left -= used;
    }
    if (left <= 0) return { ...empty, capped: true };
    capped = amount > left;
    amount = Math.min(amount, left);
  }
  return { amount, after: base - amount, percent, capped, empty: !count, count, unknown: false, serverOnly: false };
}
