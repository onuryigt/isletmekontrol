/** Ödeme ekranında önerilen bahşiş oranlarının sonucu: hangisi seçiliyor, hangisi hiç seçilmiyor, elle en çok ne yazılıyor. */
import type { Tx } from '../db/prisma.service';
import { effectiveSettings } from './settings';

/** Bu kadar kez ve bahşişlilerin en az bu payında elle yazılan oran önerilere eklenmeye değer. */
const MIN_TYPED = 10, TYPED_SHARE = 0.15;
/** Önerilen orana bu kadar yakın yazılan ayrı oran sayılmaz. */
const NEAR = 1;
/** Bundan az bahşişte "hiç seçilmedi" denmez. */
const MIN_TIPPED = 30;

export interface TipPayment { amount: number; tip: number }
export interface TipRates {
  /** Bahşiş alınabilen ödeme ve bahşiş alınanı; `base` bahşiş alınan ödemelerin tutarı. */
  offered: number; tipped: number; tip: number; base: number;
  presets: { rate: number; count: number }[]; typed: number;
  add: { rate: number; count: number } | null; unused: number[];
}

/** Saf hesap. Oran, ödeme ekranıyla aynı yuvarlamayla tanınır (web `tipFromPercent`). */
export function tipRates(payments: TipPayment[], presets: number[]): TipRates | null {
  if (!payments.length) return null;
  const tipped = payments.filter((p) => p.tip > 0), counts = new Map(presets.map((r) => [r, 0])), typed = new Map<number, number>();
  let free = 0;
  for (const p of tipped) {
    const preset = presets.find((r) => Math.floor((p.amount * r) / 100) === p.tip);
    if (preset !== undefined) { counts.set(preset, counts.get(preset)! + 1); continue; }
    free++;
    const rate = p.amount > 0 ? Math.round((p.tip * 100) / p.amount) : 0;
    if (rate >= 1 && rate <= 100 && !presets.some((r) => Math.abs(r - rate) <= NEAR)) typed.set(rate, (typed.get(rate) ?? 0) + 1);
  }
  const [rate, count] = [...typed].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  const sum = (k: keyof TipPayment) => tipped.reduce((a, p) => a + p[k], 0);
  return {
    offered: payments.length, tipped: tipped.length, tip: sum('tip'), base: sum('amount'),
    presets: [...counts].map(([r, n]) => ({ rate: r, count: n })), typed: free,
    add: count >= MIN_TYPED && count >= TYPED_SHARE * tipped.length ? { rate, count } : null,
    unused: tipped.length >= MIN_TIPPED ? [...counts].filter(([, n]) => !n).map(([r]) => r) : [],
  };
}

/** İşletmede önerilen oranlar: kasaya ya da profile özel oran da önerilmiştir. */
export async function offeredRates(tx: Tx, businessId: string): Promise<number[]> {
  const [own, profiles, terminals] = await Promise.all([
    tx.posSettings.findUnique({ where: { businessId }, select: { settings: true } }),
    tx.posTerminalProfile.findMany({ where: { businessId, archivedAt: null }, select: { settings: true } }),
    tx.posTerminal.findMany({ where: { branch: { businessId } }, select: { settings: true } }),
  ]);
  const layers = [{}, ...profiles.map((p) => ({ profile: p.settings })), ...terminals.map((t) => ({ terminal: t.settings }))];
  return [...new Set(layers.flatMap((l) => effectiveSettings({ business: own?.settings, ...l }).values.tipPresets))].sort((a, b) => a - b);
}
