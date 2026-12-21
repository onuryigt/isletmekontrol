/**
 * Şube ücret çizelgesinin saf hesabı (k-merkez). Veritabanına dokunmaz;
 * birim testiyle denenir.
 *
 * Kurallar:
 *  - Dönem gün olarak kapalı aralıktır (YYYY-AA-GG … YYYY-AA-GG).
 *  - Kalemin geçerlilik aralığı dönemle kısmen örtüşürse yalnız örtüşen günler
 *    hesaplanır. Yüzde kalemde taban o günlerin net cirosudur; sabit kalemde
 *    aylık tutar örtüşen gün / dönem günü oranında bölünür. Böylece ay ortasında
 *    oran değişince (eski kalem biter, yenisi başlar) iki satır doğru çıkar.
 *  - Yüzde kalemde asgari tutar varsa o da gün oranında bölünür; hesaplanan pay
 *    altında kalırsa asgari tutar yazılır ve satıra not düşülür.
 *  - Royalty kaleminde oran boşsa şubenin royalty oranı (satış raporundaki
 *    tablo) kullanılır; o da yoksa satır sıfır tutarla "oran tanımsız" notuyla yazılır.
 */

export const FEE_KINDS = ['ROYALTY', 'SERVICE', 'MARKETING', 'OTHER'] as const;
export type FeeKind = (typeof FEE_KINDS)[number];
export const FEE_BASES = ['PERCENT_NET', 'FIXED'] as const;
export type FeeBasis = (typeof FEE_BASES)[number];

export const FEE_KIND_LABELS: Record<FeeKind, string> = { ROYALTY: 'Royalty', SERVICE: 'Hizmet bedeli', MARKETING: 'Pazarlama payı', OTHER: 'Diğer' };

export interface FeeItemInput {
  id: string;
  kind: FeeKind;
  name: string;
  basis: FeeBasis;
  rateBp: number | null;
  amount: number | null;
  minAmount: number | null;
  validFrom: string;
  validTo: string | null;
}

export interface BillLine {
  itemId: string;
  kind: FeeKind;
  name: string;
  basis: FeeBasis;
  from: string;
  to: string;
  days: number;
  periodDays: number;
  /** Yüzde kalemde örtüşen günlerin net cirosu (kuruş). */
  base: number | null;
  rateBp: number | null;
  amount: number;
  note: string | null;
}

const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(s: string): boolean {
  if (!DAY_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export const dayNum = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY_MS);
export const numDay = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => numDay(dayNum(s) + n);
/** İki gün arasındaki gün sayısı (ikisi de dahil). */
export const spanDays = (from: string, to: string) => dayNum(to) - dayNum(from) + 1;

/** "2027-03" → ayın ilk ve son günü. */
export function monthBounds(ym: string): { start: string; end: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error('Ay YYYY-AA biçiminde olmalı.');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const start = `${m[1]}-${m[2]}-01`;
  const next = mo === 12 ? `${y + 1}-01-01` : `${m[1]}-${String(mo + 1).padStart(2, '0')}-01`;
  return { start, end: addDays(next, -1) };
}

/** Kalemin dönemle örtüşen günleri; örtüşme yoksa null. */
export function overlap(item: Pick<FeeItemInput, 'validFrom' | 'validTo'>, start: string, end: string): { from: string; to: string; days: number } | null {
  const from = item.validFrom > start ? item.validFrom : start;
  const to = item.validTo && item.validTo < end ? item.validTo : end;
  if (from > to) return null;
  return { from, to, days: spanDays(from, to) };
}

/** Günlük net ciro sözlüğünden aralığın toplamı. */
export function sumNet(daily: ReadonlyMap<string, number>, from: string, to: string): number {
  let total = 0;
  for (const [day, net] of daily) if (day >= from && day <= to) total += net;
  return total;
}

const prorate = (monthly: number, days: number, periodDays: number) => (days >= periodDays ? monthly : Math.round((monthly * days) / periodDays));

/**
 * Bir şubenin dönem faturası. `daily`: dönemdeki günlük net ciro (kuruş).
 * `royaltyBp`: şubenin royalty tablosundaki oranı (yoksa null).
 */
export function computeBill(items: readonly FeeItemInput[], start: string, end: string, daily: ReadonlyMap<string, number>, royaltyBp: number | null): { lines: BillLine[]; total: number; netRevenue: number } {
  const periodDays = spanDays(start, end);
  const lines: BillLine[] = [];
  const ordered = [...items].sort((a, b) => FEE_KINDS.indexOf(a.kind) - FEE_KINDS.indexOf(b.kind) || a.validFrom.localeCompare(b.validFrom) || a.name.localeCompare(b.name, 'tr'));
  for (const item of ordered) {
    const o = overlap(item, start, end);
    if (!o) continue;
    const partial = o.days < periodDays ? `${o.days}/${periodDays} gün` : null;
    if (item.basis === 'FIXED') {
      lines.push({ itemId: item.id, kind: item.kind, name: item.name, basis: item.basis, from: o.from, to: o.to, days: o.days, periodDays, base: null, rateBp: null, amount: prorate(item.amount ?? 0, o.days, periodDays), note: partial ? `Gün oranında: ${partial}` : null });
      continue;
    }
    const base = sumNet(daily, o.from, o.to);
    const bp = item.rateBp ?? (item.kind === 'ROYALTY' ? royaltyBp : null);
    const notes: string[] = [];
    if (partial) notes.push(`Gün oranında: ${partial}`);
    if (item.rateBp === null && item.kind === 'ROYALTY' && bp !== null) notes.push('Oran şubenin royalty oranından');
    if (bp === null) {
      lines.push({ itemId: item.id, kind: item.kind, name: item.name, basis: item.basis, from: o.from, to: o.to, days: o.days, periodDays, base, rateBp: null, amount: 0, note: 'Oran tanımsız: tutar hesaplanmadı' });
      continue;
    }
    let amount = Math.max(0, Math.round((base * bp) / 10_000));
    if (item.minAmount !== null && item.minAmount > 0) {
      const floor = prorate(item.minAmount, o.days, periodDays);
      if (amount < floor) {
        notes.push(`Asgari tutar uygulandı (hesaplanan ${(amount / 100).toFixed(2)})`);
        amount = floor;
      }
    }
    lines.push({ itemId: item.id, kind: item.kind, name: item.name, basis: item.basis, from: o.from, to: o.to, days: o.days, periodDays, base, rateBp: bp, amount, note: notes.length ? notes.join(' · ') : null });
  }
  return { lines, total: lines.reduce((a, l) => a + l.amount, 0), netRevenue: sumNet(daily, start, end) };
}

/**
 * Ortak gideri şubelere paylaştırır. `weights` şube başına ağırlık (ciro ya da 1).
 * Kuruş kalanı en büyük paya sahip şubeye eklenir; toplam her zaman tutara eşittir.
 */
export function splitAmount(total: number, weights: readonly { id: string; weight: number }[]): { id: string; amount: number }[] {
  const sum = weights.reduce((a, w) => a + Math.max(0, w.weight), 0);
  if (!weights.length) return [];
  const raw = weights.map((w) => ({ id: w.id, amount: sum > 0 ? Math.floor((total * Math.max(0, w.weight)) / sum) : Math.floor(total / weights.length) }));
  const rest = total - raw.reduce((a, r) => a + r.amount, 0);
  if (rest) {
    let idx = 0;
    const key = sum > 0 ? (i: number) => weights[i].weight : (i: number) => -i;
    for (let i = 1; i < raw.length; i += 1) if (key(i) > key(idx)) idx = i;
    raw[idx].amount += rest;
  }
  return raw;
}

/** Fatura numarası: MRK-YYYYAA-0001. */
export function billNumber(periodStart: string, seq: number): string {
  return `MRK-${periodStart.slice(0, 4)}${periodStart.slice(5, 7)}-${String(seq).padStart(4, '0')}`;
}
