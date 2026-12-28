import { fmtMoney } from '../../lib/format';
import type { MarketItem } from '../panel/market/catalog';

export const marketPath = '/platform/market';
type Entry = Pick<MarketItem, 'key' | 'label' | 'description' | 'category' | 'version' | 'status' | 'requires' | 'monthlyKurus'>
  & { kind: 'module' | 'integration'; open: boolean; standard?: boolean };
export interface MarketPricing {
  revision: number;
  updatedAt: string | null;
  vatPercent: number;
  yearlyFreeMonths: number;
  multiBranchUpTo: number;
  singleBranchMonthlyKurus: number;
  multiBranchMonthlyKurus: number;
  extraBranchMonthlyKurus: number;
  items: Entry[];
}
export const tiers = (limit: number) => [
  ['singleBranchMonthlyKurus', 'Tek şube'],
  ['multiBranchMonthlyKurus', '2–' + limit + ' şube'],
  ['extraBranchMonthlyKurus', limit + '. şubeden sonra her ek şube'],
] as const;
export const priceText = (kurus: number) => (kurus / 100).toFixed(2).replace('.', ',');

export function parsePrice(text: string) {
  const parts = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!parts) return null;
  const cents = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return cents >= 1 && cents <= 10_000_000 ? cents : null;
}

export function startDraft(source: MarketPricing) {
  return {
    source,
    yearlyFreeMonths: source.yearlyFreeMonths,
    prices: Object.fromEntries([
      ...tiers(source.multiBranchUpTo).map(([key]) => [key, priceText(source[key])]),
      ...source.items.filter(i => i.monthlyKurus !== null && !i.standard).map(i => [i.key, priceText(i.monthlyKurus!)]),
    ]) as Record<string, string>,
    open: Object.fromEntries(source.items.map(i => [i.key, i.open])),
  };
}
export type Draft = ReturnType<typeof startDraft>;

export function reviewDraft({ source, prices, yearlyFreeMonths, open }: Draft) {
  const changes: { label: string; before: string; after: string }[] = [];
  const invalid = new Set<string>();
  function amount(key: string, label: string, before: number) {
    const after = parsePrice(prices[key]);
    if (after === null) invalid.add(key);
    else if (after !== before) changes.push({ label, before: fmtMoney(before), after: fmtMoney(after) });
    return after;
  }
  const tierPrices = Object.fromEntries(tiers(source.multiBranchUpTo).map(([key, label]) => [key, amount(key, label, source[key])]));
  if (source.yearlyFreeMonths !== yearlyFreeMonths) {
    changes.push({ label: 'Yıllık ödemede ücretsiz süre', before: source.yearlyFreeMonths + ' ay', after: yearlyFreeMonths + ' ay' });
  }
  const items = source.items.map(i => {
    // Standart modülün ayrı ücreti yoktur; sunucudaki değer olduğu gibi geri gider.
    const monthlyKurus = i.monthlyKurus === null || i.standard ? i.monthlyKurus : amount(i.key, i.label, i.monthlyKurus);
    if (open[i.key] !== i.open) {
      changes.push({ label: i.label, before: i.open ? 'Açık' : 'Kapalı', after: open[i.key] ? 'Açık' : 'Kapalı' });
    }
    return { key: i.key, open: open[i.key], monthlyKurus };
  });
  return { changes, invalid, body: { revision: source.revision, ...tierPrices, yearlyFreeMonths, items } };
}
