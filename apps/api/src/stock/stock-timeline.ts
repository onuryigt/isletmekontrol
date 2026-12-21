/**
 * Stok 2 (ikinci tur): ürün zaman çizelgesinin saf hesabı. Veritabanına
 * dokunmaz; servis hareket defterini gün × tür × işaret toplamı olarak okur,
 * burada dönemlere (gün, hafta, ay) dağıtılır.
 *
 * Sınıflama tüketim raporuyla aynıdır: tüketim = satış (reçeteden) + zayi +
 * sayım düzeltmesi (iptaller kendi türüne netlenir). Sayım düzeltmesi
 * işaretine göre ayrılır: eksi "sayım eksiği" (tüketim), artı "sayım
 * fazlası" (giriş, tüketimden düşer). Her hareket tam olarak bir kovaya
 * düştüğü için giriş − çıkış = hareketlerin toplamıdır; dönem sonu bakiye
 * dönem başı bakiyeye bu farkın eklenmesiyle bulunur.
 */
import type { MovementType } from './stock';

export type Granularity = 'day' | 'week' | 'month';
export const GRANULARITIES: readonly Granularity[] = ['day', 'week', 'month'];

/** Bir yanıtta en çok bu kadar dönem olur. */
export const MAX_PERIODS = 400;

/** Tarih verilmezse gösterilen gün sayısı (bitiş günü dahil). */
export const DEFAULT_DAYS: Record<Granularity, number> = { day: 30, week: 84, month: 365 };

export const IN_KEYS = ['purchase', 'transfer', 'production', 'countSurplus', 'initial', 'adjustment'] as const;
export const OUT_KEYS = ['sale', 'waste', 'production', 'countLoss', 'transfer', 'adjustment'] as const;
export type InKey = (typeof IN_KEYS)[number];
export type OutKey = (typeof OUT_KEYS)[number];

/** Kova başlıkları (dışa aktarma ve ekran aynı adları kullanır). */
export const IN_LABELS: Record<InKey, string> = {
  purchase: 'Alış girişi',
  transfer: 'Transfer girişi',
  production: 'Üretim girişi',
  countSurplus: 'Sayım fazlası',
  initial: 'Açılış miktarı',
  adjustment: 'Düzeltme (artı)',
};
export const OUT_LABELS: Record<OutKey, string> = {
  sale: 'Satış tüketimi',
  waste: 'Zayi',
  production: 'Üretimde kullanılan',
  countLoss: 'Sayım eksiği',
  transfer: 'Transfer çıkışı',
  adjustment: 'Düzeltme (eksi)',
};

export interface Flow {
  in: Record<InKey, number>;
  out: Record<OutKey, number>;
}

/**
 * Hareketin kovası. `quantity` işaretli miktardır (giriş artı). Dönen
 * `amount` kovaya eklenecek değerdir: giriş kovalarında miktar, çıkış
 * kovalarında miktarın eksisi (iptaller böylece kendi kovasını azaltır).
 */
export function bucketOf(type: MovementType, quantity: number): { side: 'in'; key: InKey; sign: 1 } | { side: 'out'; key: OutKey; sign: -1 } {
  const inn = (key: InKey) => ({ side: 'in' as const, key, sign: 1 as const });
  const out = (key: OutKey) => ({ side: 'out' as const, key, sign: -1 as const });
  switch (type) {
    case 'OPENING':
      return inn('initial');
    case 'PURCHASE':
    case 'PURCHASE_REVERSAL':
      return inn('purchase');
    case 'TRANSFER_IN':
      return inn('transfer');
    case 'TRANSFER_OUT':
      return out('transfer');
    // Transfer iptali: kaynağa geri dönen (artı) çıkışı, hedeften alınan (eksi) girişi azaltır.
    case 'TRANSFER_REVERSAL':
      return quantity >= 0 ? out('transfer') : inn('transfer');
    case 'SALE':
    case 'SALE_REVERSAL':
      return out('sale');
    case 'WASTE':
    case 'WASTE_REVERSAL':
      return out('waste');
    case 'PRODUCTION_OUTPUT':
      return inn('production');
    case 'PRODUCTION_CONSUME':
      return out('production');
    // Üretim geri alma: geri dönen malzeme (artı) çıkışı, geri alınan mamul (eksi) girişi azaltır.
    case 'PRODUCTION_REVERSAL':
      return quantity >= 0 ? out('production') : inn('production');
    case 'COUNT_CORRECTION':
      return quantity >= 0 ? inn('countSurplus') : out('countLoss');
    case 'ADJUSTMENT':
    case 'RESET':
      return quantity >= 0 ? inn('adjustment') : out('adjustment');
  }
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const DAY = 86_400_000;
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const toDay = (d: Date) => d.toISOString().slice(0, 10);

/** Günün dönem başı: hafta pazartesi başlar, ay ayın birinde. */
export function periodStart(day: string, g: Granularity): string {
  if (g === 'day') return day;
  if (g === 'month') return `${day.slice(0, 7)}-01`;
  const d = toDate(day);
  const back = (d.getUTCDay() + 6) % 7;
  return toDay(new Date(d.getTime() - back * DAY));
}

function nextStart(start: string, g: Granularity): string {
  const d = toDate(start);
  if (g === 'day') return toDay(new Date(d.getTime() + DAY));
  if (g === 'week') return toDay(new Date(d.getTime() + 7 * DAY));
  return toDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
}

/** Aralığın gün sayısı (iki uç dahil). */
export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY) + 1;

/**
 * Aralığı dönemlere böler. İlk ve son dönem aralığın sınırlarıyla kırpılır
 * (ör. çarşambadan başlayan haftalık görünümde ilk hafta çarşamba başlar).
 * Dönem sayısı `MAX_PERIODS`'u aşarsa null.
 */
export function periodsOf(from: string, to: string, g: Granularity): { key: string; from: string; to: string }[] | null {
  const out: { key: string; from: string; to: string }[] = [];
  let start = periodStart(from, g);
  while (start <= to) {
    if (out.length >= MAX_PERIODS) return null;
    const next = nextStart(start, g);
    const last = toDay(new Date(toDate(next).getTime() - DAY));
    out.push({ key: start, from: start < from ? from : start, to: last > to ? to : last });
    start = next;
  }
  return out;
}

export const emptyFlow = (): Flow => ({
  in: Object.fromEntries(IN_KEYS.map((k) => [k, 0])) as Record<InKey, number>,
  out: Object.fromEntries(OUT_KEYS.map((k) => [k, 0])) as Record<OutKey, number>,
});

export function addTo(flow: Flow, type: MovementType, quantity: number, factor = 1) {
  const b = bucketOf(type, quantity);
  if (b.side === 'in') flow.in[b.key] += b.sign * quantity * factor;
  else flow.out[b.key] += b.sign * quantity * factor;
}

const round = (flow: Flow, fn: (n: number) => number): Flow => ({
  in: Object.fromEntries(IN_KEYS.map((k) => [k, fn(flow.in[k])])) as Record<InKey, number>,
  out: Object.fromEntries(OUT_KEYS.map((k) => [k, fn(flow.out[k])])) as Record<OutKey, number>,
});

export const totalIn = (f: Flow) => IN_KEYS.reduce((s, k) => s + f.in[k], 0);
export const totalOut = (f: Flow) => OUT_KEYS.reduce((s, k) => s + f.out[k], 0);
/** Tüketim raporundaki tüketim: satış + zayi + sayım düzeltmesi (fazla düşülür). */
export const consumptionOf = (f: Flow) => f.out.sale + f.out.waste + f.out.countLoss - f.in.countSurplus;

export interface MovementSum {
  /** "YYYY-AA-GG" */
  day: string;
  type: MovementType;
  quantity: number;
  /** Miktar × birim maliyet (kuruş); maliyetsiz hareketler 0 sayılır. */
  value: number;
}

export interface TimelinePeriod {
  key: string;
  from: string;
  to: string;
  in: Flow['in'];
  out: Flow['out'];
  totalIn: number;
  totalOut: number;
  consumption: number;
  /** Dönem sonu bakiye. */
  balance: number;
  /** Maliyet tutarları (kuruş); maliyet görmeyene null. */
  value: { purchase: number; consumption: number; waste: number; totalIn: number; totalOut: number } | null;
}

/**
 * Dönem tablosunu kurar. `sums` aralık içindeki hareketlerin gün × tür
 * (× işaret) toplamlarıdır; aynı tür iki işaretle ayrı satır gelebilir.
 */
export function buildTimeline(input: { from: string; to: string; granularity: Granularity; opening: number; sums: readonly MovementSum[]; seesCost: boolean }) {
  const periods = periodsOf(input.from, input.to, input.granularity);
  if (!periods) return null;
  const qty = new Map(periods.map((p) => [p.key, emptyFlow()]));
  const val = new Map(periods.map((p) => [p.key, emptyFlow()]));
  const all = emptyFlow();
  const allVal = emptyFlow();
  for (const s of input.sums) {
    if (s.day < input.from || s.day > input.to) continue;
    const key = periodStart(s.day, input.granularity);
    const q = qty.get(key);
    if (!q) continue;
    addTo(q, s.type, s.quantity);
    addTo(all, s.type, s.quantity);
    // Değer, miktarla aynı kovaya yazılır: kova miktarın işaretiyle seçilir, eklenen tutar satırın değeridir.
    const perUnit = s.quantity === 0 ? 0 : s.value / s.quantity;
    addTo(val.get(key)!, s.type, s.quantity, perUnit);
    addTo(allVal, s.type, s.quantity, perUnit);
  }
  const money = (f: Flow) => ({
    purchase: f.in.purchase,
    consumption: consumptionOf(f),
    waste: f.out.waste,
    totalIn: totalIn(f),
    totalOut: totalOut(f),
  });
  const kurus = (n: number) => Math.round(n);
  let balance = input.opening;
  const list: TimelinePeriod[] = periods.map((p) => {
    const f = round(qty.get(p.key)!, r4);
    balance = r4(balance + totalIn(f) - totalOut(f));
    const v = round(val.get(p.key)!, kurus);
    return {
      ...p,
      in: f.in,
      out: f.out,
      totalIn: r4(totalIn(f)),
      totalOut: r4(totalOut(f)),
      consumption: r4(consumptionOf(f)),
      balance,
      value: input.seesCost ? money(v) : null,
    };
  });
  const t = round(all, r4);
  const days = daysBetween(input.from, input.to);
  const consumption = r4(consumptionOf(t));
  return {
    periods: list,
    opening: r4(input.opening),
    closing: balance,
    days,
    totals: {
      in: t.in,
      out: t.out,
      totalIn: r4(totalIn(t)),
      totalOut: r4(totalOut(t)),
      consumption,
      avgDailyConsumption: r4(consumption / days),
      value: input.seesCost ? money(round(allVal, kurus)) : null,
    },
  };
}
