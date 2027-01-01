/**
 * Fiyatı artan ürünün satışı (saf mantık; docs/sozlesme/fiyat-artisi-etkisi.md): fiyat değişikliğinden önceki ve
 * sonraki haftalar, şubenin adisyon sayısındaki değişim ayrılarak karşılaştırılır.
 */
import { addDays } from '../common/clock';

/** Her iki yanda en çok bu kadar gün okunur; en az bu kadar sayılabilen gün gerekir. */
export const SIDE_DAYS = 28;
export const MIN_DAYS = 14;
/** Hafta günleri eşitlenince iki yanda da en az bu kadar gün kalmalı. */
const MIN_EVEN_DAYS = 10;
/** Kategorideki öteki ürünler birlikte günde bundan az satıyorsa oranları rastlantıyla oynar, kıyas yapılmaz. */
const CATEGORY_LINES_PER_DAY = 8;
/** Öncesinde bundan az satır satılmışsa değişim rastlantıdan ayrılamaz. */
const MIN_LINES = 20;
/** Adedin düştüğü, rastlantı payını aşan ve en az bu oranda olan azalışta söylenir. */
const DROP = 0.1;
/** Bundan küçük para farkı "aşağı yukarı aynı" sayılır. */
const SAME_MONEY = 0.03;
/** Beklenen satış kategori yüzünden en az bu kadar indiyse söylenir. */
const EXCUSED = 0.95;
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

export interface Span { from: string; to: string }
/** `skip`: sayılmayan günler; hafta günleri iki yanda eşit kalsın diye düşülenler de içindedir. */
export interface Rise { step: PriceStep; before: Side; after: Side; spans: { before: Span; after: Span }; skip: Set<string> }

const daysIn = (s: Span) => Math.round((Date.parse(s.to) - Date.parse(s.from)) / 86_400_000) + 1;

/**
 * Her hafta günü iki yanda aynı oranda sayılsın: zamdan sonra hafta sonları tükenen ürün, hafta sonu çok sattığı için
 * düşmüş görünmesin. Fazla olan yandan karşılaştırma gününe uzak günler düşer. Aralıklar tam haftalardır.
 */
export function evenWeekdays(spans: Rise['spans'], tickets: Map<string, number>, skip: Set<string>): Set<string> {
  const read = (s: Span, near: 'from' | 'to') => {
    const days: string[][] = Array.from({ length: 7 }, () => []);
    const length = daysIn(s);
    for (let i = 0; i < length; i += 1) {
      const day = addDays(s[near], near === 'from' ? i : -i);
      // Sıra sayısı değil haftanın günü eşlenir: iki aralık arasında zam günü vardır.
      if (tickets.get(day) && !skip.has(day)) days[Math.round(Date.parse(day) / 86_400_000) % 7].push(day);
    }
    return { days, weeks: length / 7 };
  };
  const [a, b] = [read(spans.before, 'to'), read(spans.after, 'from')];
  let out = skip;
  for (let w = 0; w < 7; w += 1) {
    const share = Math.min(a.days[w].length / a.weeks, b.days[w].length / b.weeks);
    for (const s of [a, b]) {
      const extra = s.days[w].slice(Math.round(share * s.weeks));
      if (!extra.length) continue;
      if (out === skip) out = new Set(skip);
      for (const d of extra) out.add(d);
    }
  }
  return out;
}

/**
 * Ürünün bir şubedeki son zammı; son değişiklik indirimse ya da zammın sonucu henüz okunamıyorsa null: geri alınan ya da
 * üstüne yenisi gelen zam için yapılacak bir şey kalmamıştır. `until`: biten son gün.
 */
export function latestRise(steps: PriceStep[], sold: Map<string, DaySale>, tickets: Map<string, number>, skip: Set<string>, until: string): Rise | null {
  const firstSale = [...sold.keys()].sort()[0];
  if (!firstSale) return null;
  const step = steps.at(-1);
  if (!step || step.newPrice <= step.oldPrice) return null;
  const earlier = steps.at(-2);
  // Değişiklik günü iki fiyatla satılmıştır. İki yan da tam haftalardır: hafta sonu çok satan ürün eksik haftada düşmüş görünür.
  const first = [addDays(step.day, -SIDE_DAYS), ...(earlier ? [addDays(earlier.day, 1)] : []), firstSale].sort().at(-1)!;
  const last = [addDays(step.day, SIDE_DAYS), until].sort()[0];
  const weeks = (s: Span) => Math.floor(daysIn(s) / 7) * 7;
  const spans = {
    before: { from: addDays(step.day, -weeks({ from: first, to: addDays(step.day, -1) })), to: addDays(step.day, -1) },
    after: { from: addDays(step.day, 1), to: addDays(step.day, weeks({ from: addDays(step.day, 1), to: last })) },
  };
  const read = (s: Span, closed: Set<string>) => side(s.from, s.to, sold, tickets, closed);
  if (read(spans.before, skip).days < MIN_DAYS || read(spans.after, skip).days < MIN_DAYS) return null;
  const even = evenWeekdays(spans, tickets, skip);
  const [before, after] = [read(spans.before, even), read(spans.after, even)];
  if (before.days < MIN_EVEN_DAYS || after.days < MIN_EVEN_DAYS || before.lines < MIN_LINES) return null;
  if (after.quantity > 0 && after.amount / after.quantity < (before.amount / before.quantity) * REAL_RISE) return null;
  return { step, before, after, spans, skip: even };
}

/**
 * Fiyatı değişmeyen aynı kategorideki ürünlerin adisyon başına satışının sonraki/önceki oranı: Ramazan ve mevsim gibi
 * kategorinin tamamını etkileyen değişim zamma yazılmasın. Kıyaslanacak satış azsa null. `skip` hafta günleri eşitlenmiş gelir.
 */
export function categoryRatio(spans: Rise['spans'], others: { sold: Map<string, DaySale>; skip: Set<string> }[], tickets: Map<string, number>, skip: Set<string>): number | null {
  let [expected, actual, lines, days] = [0, 0, 0, 0];
  for (const o of others) {
    const closed = o.skip.size ? evenWeekdays(spans, tickets, new Set([...skip, ...o.skip])) : skip;
    const before = side(spans.before.from, spans.before.to, o.sold, tickets, closed);
    const after = side(spans.after.from, spans.after.to, o.sold, tickets, closed);
    if (!before.tickets || !after.tickets) continue;
    lines += before.lines;
    days = Math.max(days, before.days);
    expected += (before.lines * after.tickets) / before.tickets;
    actual += after.lines;
  }
  return lines > 0 && lines >= days * CATEGORY_LINES_PER_DAY ? actual / expected : null;
}

/** Ürünün kendi düşüşünün (`own`: gerçekleşen / beklenen) kategoriyle açıklanan kısmı: yaşanmamış düşüş açıklanmaz. */
export const excusedBy = (own: number, category: number | null) => Math.min(1, Math.max(category ?? 1, Math.min(1, own)));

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
  /** Aynı kategorideki, fiyatı değişmeyen ürünlerin değişimi, yüzde; kıyaslanacak ürün yoksa null ve sonuç kesin sayılmaz. */
  category: number | null;
  /** Ürünün kendi düşüşünden bir bölümü kategoriye sayıldı. */
  excused: boolean;
  /** Günlük adisyon sayısının değişimi, yüzde. */
  tickets: number;
}

/** `sides`: aynı zammın şubeleri; `category`: `categoryRatio`, yalnız aşağı yönde hesaba girer. `cost`: bir adedin bugünkü maliyeti; bilinmiyorsa null. */
export function priceEffect(sides: { before: Side; after: Side; category: number | null }[], cost: number | null): PriceEffect {
  const compared = sides.every((s) => s.category !== null);
  let [plain, full, ticketsWas, ticketsIs, expected, actual, was, is, days, linesBefore, linesAfter] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const money = (s: Side) => (cost === null ? s.amount : s.net - s.quantity * cost);
  for (const { before, after, category } of sides) {
    const even = after.tickets / before.tickets;
    const scale = even * excusedBy(after.quantity / (before.quantity * even), category);
    plain += before.quantity * even * (category ?? 1);
    full += before.quantity * even;
    ticketsWas += before.tickets / before.days;
    ticketsIs += after.tickets / after.days;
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
  return { verdict, change: Math.round((ratio - 1) * 100), expectedPerDay: expected / days, perDay: actual / days, monthly: Math.round((gain / days) * 30), basis: cost === null ? 'REVENUE' : 'PROFIT', category: compared ? Math.round((plain / full - 1) * 100) : null, excused: expected < full * EXCUSED, tickets: Math.round((ticketsIs / ticketsWas - 1) * 100) };
}
