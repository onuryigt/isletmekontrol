/**
 * Fiyatı artan ürünün satışı (saf mantık; docs/sozlesme/fiyat-artisi-etkisi.md): fiyat değişikliğinden önceki ve
 * sonraki haftalar, şubenin adisyon sayısındaki değişim ayrılarak karşılaştırılır.
 */
import { addDays } from '../common/clock';

/** Her iki yanda en çok bu kadar gün okunur; en az bu kadar sayılabilen gün gerekir. */
export const SIDE_DAYS = 28;
export const MIN_DAYS = 14;
/** Öncesinde bundan az satır satılmışsa değişim rastlantıdan ayrılamaz. */
const MIN_LINES = 20;
/** Adedin düştüğü, rastlantı payını aşan ve en az bu oranda olan azalışta söylenir. */
const DROP = 0.1;
/** Bundan küçük para farkı "aşağı yukarı aynı" sayılır. */
const SAME_MONEY = 0.03;
/** İndirimle eski fiyattan satılmaya devam eden ürün ayıklanır. */
const REAL_RISE = 1.01;

export interface DaySale { quantity: number; lines: number; amount: number; net: number }
export interface Side { days: number; tickets: number; quantity: number; lines: number; amount: number; net: number }
export interface PriceStep { day: string; oldPrice: number; newPrice: number }

/** Aynı gün içindeki değişiklikler tek adımdır: ilk eski, son yeni fiyat. Geri alınan değişiklik düşer. */
export function priceSteps(changes: PriceStep[]): PriceStep[] {
  const out: PriceStep[] = [];
  for (const c of changes) {
    const last = out.at(-1);
    if (last?.day === c.day) last.newPrice = c.newPrice;
    else out.push({ ...c });
  }
  return out.filter((s) => s.newPrice !== s.oldPrice);
}

/** `skip`: ürünün satışa kapalı kaldığı günler. Adisyonu olmayan (kapalı) gün de sayılmaz. */
export function side(from: string, to: string, sold: Map<string, DaySale>, tickets: Map<string, number>, skip: Set<string>): Side {
  const s: Side = { days: 0, tickets: 0, quantity: 0, lines: 0, amount: 0, net: 0 };
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const n = tickets.get(day) ?? 0;
    if (!n || skip.has(day)) continue;
    s.days += 1;
    s.tickets += n;
    const d = sold.get(day);
    if (!d) continue;
    s.quantity += d.quantity;
    s.lines += d.lines;
    s.amount += d.amount;
    s.net += d.net;
  }
  return s;
}

/** Ürünün bir şubedeki, sonucu okunabilen en yeni zammı. `until`: biten son gün. */
export function latestRise(steps: PriceStep[], sold: Map<string, DaySale>, tickets: Map<string, number>, skip: Set<string>, until: string): { step: PriceStep; before: Side; after: Side } | null {
  const firstSale = [...sold.keys()].sort()[0];
  if (!firstSale) return null;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step.newPrice <= step.oldPrice) continue;
    // Değişiklik günü iki fiyatla satılmıştır; araya başka fiyat girerse orada durulur.
    const max = (...d: (string | undefined)[]) => d.filter((x): x is string => !!x).sort().at(-1)!;
    const min = (...d: (string | undefined)[]) => d.filter((x): x is string => !!x).sort()[0];
    const before = side(max(addDays(step.day, -SIDE_DAYS), steps[i - 1] && addDays(steps[i - 1].day, 1), firstSale), addDays(step.day, -1), sold, tickets, skip);
    const after = side(addDays(step.day, 1), min(addDays(step.day, SIDE_DAYS), steps[i + 1] && addDays(steps[i + 1].day, -1), until), sold, tickets, skip);
    if (before.days < MIN_DAYS || after.days < MIN_DAYS || before.lines < MIN_LINES) continue;
    if (after.quantity > 0 && after.amount / after.quantity < (before.amount / before.quantity) * REAL_RISE) continue;
    return { step, before, after };
  }
  return null;
}

/** Azalış en az `least` oranında ve satır sayısına göre rastlantı payının üstünde mi. */
export function clearDrop(ratio: number, least: number, linesBefore: number, linesAfter: number): boolean {
  // Satışlar günden güne rastlantıdan daha çok oynar: sayım hatası iki katına çıkarılır.
  const noise = Math.sqrt(2 * (1 / linesBefore + 1 / Math.max(linesAfter, 1)));
  return ratio <= 1 - least && -Math.log(Math.max(ratio, 1e-6)) > 2 * noise;
}

export type PriceVerdict = 'HELD' | 'BETTER' | 'SAME' | 'WORSE';
export interface PriceEffect {
  verdict: PriceVerdict;
  /** Beklenene göre adet değişimi, yüzde; adisyon sayısındaki değişim ayrılmıştır. */
  change: number;
  /** Günde satılan adet: zam olmasa beklenen ve gerçekleşen. */
  expectedPerDay: number;
  perDay: number;
  /** 30 günlük fark (kuruş): maliyet biliniyorsa KDV hariç kâr, bilinmiyorsa ciro. */
  monthly: number;
  basis: 'PROFIT' | 'REVENUE';
}

/** `sides`: aynı zammın şubeleri. `cost`: bir adedin bugünkü maliyeti; bilinmiyorsa null. */
export function priceEffect(sides: { before: Side; after: Side }[], cost: number | null): PriceEffect {
  let [expected, actual, was, is, days, linesBefore, linesAfter] = [0, 0, 0, 0, 0, 0, 0];
  const money = (s: Side) => (cost === null ? s.amount : s.net - s.quantity * cost);
  for (const { before, after } of sides) {
    const scale = after.tickets / before.tickets;
    expected += before.quantity * scale;
    actual += after.quantity;
    was += money(before) * scale;
    is += money(after);
    days = Math.max(days, after.days);
    linesBefore += before.lines;
    linesAfter += after.lines;
  }
  const ratio = actual / expected;
  const dropped = clearDrop(ratio, DROP, linesBefore, linesAfter);
  const gain = is - was;
  const verdict = !dropped ? 'HELD' : Math.abs(gain) < Math.abs(was) * SAME_MONEY ? 'SAME' : gain > 0 ? 'BETTER' : 'WORSE';
  return { verdict, change: Math.round((ratio - 1) * 100), expectedPerDay: expected / days, perDay: actual / days, monthly: Math.round((gain / days) * 30), basis: cost === null ? 'REVENUE' : 'PROFIT' };
}
