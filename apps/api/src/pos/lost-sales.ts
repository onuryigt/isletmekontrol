/**
 * Tükendiği için kaçan satış (saf mantık; docs/sozlesme/kacan-satis.md): ürün
 * satışa kapalıyken, aynı saatlerde olağan satışına göre kaç adet satılamadı.
 * Bütün anlar şubenin iş gününe göre dakikadır (gün × 1440 + iş gününün dakikası): gece ikide kapanan şubede gün bölünmez.
 */
const DAY = 1440;

/** Özetlenen gün sayısı, bugün dahil. */
export const WINDOW_DAYS = 28;
/** Olağan satış için geriye bakılan hafta ve gereken en az örnek gün. */
export const SAMPLE_WEEKS = 8;
const MIN_SAMPLES = 3;
/** Bundan uzun süredir kapalı ürün menüden bilerek kaldırılmış olabilir: yalnız ilk günleri sayılır. */
const MAX_CLOSED_DAYS = 7;
/** Bilerek kapatma sebepleri: satış kaçmış sayılmaz. */
const ON_PURPOSE = ['MERGED_MENU', 'CLOSED_PERMANENTLY'];
/** Daha çok hazırlamanın çare olmadığı sebepler: satış kaçmıştır ama "şu kadar daha hazırlansa yeterdi" denmez. */
const NOT_PREP = ['MACHINE_FAULT', 'NOT_DELIVERED'];
/** "Genelde şu saatte bitiyor" için en az kapanış ve saatlerin çoğunun sığdığı aralık (dakika). */
const MIN_STARTS = 3;
const START_SPREAD = 60;

export interface OutEvent {
  at: number;
  out: boolean;
  /** Kalan adet sayacıyla işaretlendiyse adet; ürün o kadar satılınca kapanır. */
  remaining: number | null;
  reason: string | null;
  /** Gün sonu: biten ürünlerin işaretini topluca kaldırmıştır; kalanı olan sayaç sürer, açık işaret yoksa etkisizdir. */
  dayEnd?: boolean;
}
export interface SaleAt { at: number; quantity: number; amount: number }
/** `counted` false: satış kaçmış sayılmaz ama o saatler olağan satışa örnek de olmaz. */
export interface Closed { start: number; end: number; counted: boolean; prep: boolean }

const dayOf = (at: number) => Math.floor(at / DAY);
/** 1970-01-01 perşembedir; 0 pazartesi. */
const weekend = (day: number) => (((day + 3) % 7) + 7) % 7 >= 5;

/** Ürünün işaret kayıtlarından kapalı kaldığı aralıklar. `stillOut`: işaret şu an duruyor. */
export function closedTimes(events: OutEvent[], sales: SaleAt[], range: { from: number; now: number }, stillOut: boolean): Closed[] {
  const out: Closed[] = [];
  type Why = Pick<Closed, 'counted' | 'prep'>;
  let open: ({ start: number } & Why) | null = null;
  let counter: ({ from: number; left: number } & Why) | null = null;
  const settleCounter = (until: number) => {
    if (!counter) return;
    let left = counter.left;
    for (const s of sales) {
      if (s.at < counter.from) continue;
      if (s.at >= until) break;
      left -= s.quantity;
      if (left <= 0) {
        // Son satış olmuştur; kayıp ondan sonra başlar.
        open = { start: s.at + 1, counted: counter.counted, prep: counter.prep };
        break;
      }
    }
    counter = null;
  };
  const close = (end: number) => {
    if (open && end > open.start) out.push({ ...open, end });
    open = null;
  };
  const all = [...events].sort((a, b) => a.at - b.at);
  const sorted = all.slice(Math.max(0, all.findIndex((e) => !e.dayEnd)));
  if (sorted[0]?.dayEnd) return out;
  // İlk kayıt açılışsa ürün daha önce kapatılmıştır, ne zaman olduğu bilinmez.
  if (sorted[0] && !sorted[0].out) out.push({ start: range.from, end: sorted[0].at, counted: false, prep: false });
  for (const e of sorted) {
    const running = counter as ({ from: number; left: number } & Why) | null;
    settleCounter(e.at);
    if (e.dayEnd && !open) {
      counter = running;
      continue;
    }
    if (!e.out) {
      close(e.at);
      continue;
    }
    const counted = !ON_PURPOSE.includes(e.reason ?? '');
    const prep = !NOT_PREP.includes(e.reason ?? '');
    if (e.remaining !== null && e.remaining > 0) {
      close(e.at);
      counter = { from: e.at, left: e.remaining, counted, prep };
    } else open = { start: (open as { start: number } | null)?.start ?? e.at, counted, prep };
  }
  settleCounter(range.now);
  // İşareti kaydı olmadan kalkmış ürünün ne zaman açıldığı bilinmez, sayılmaz.
  if (stillOut) close(range.now);
  return out;
}

export interface Lost {
  /** Satış kaçan gün sayısı. */
  days: number;
  quantity: number;
  amount: number;
  /** Genelde bittiği saat (günün dakikası); düzensizse ya da üçten az kapanışta null. */
  usualStart: number | null;
  /** Hepsi daha çok hazırlamakla önlenebilir miydi. */
  prep: boolean;
}

/** `active`: şubede satış olan günler. `from`: özetin ilk anı. */
export function lostSales(closed: Closed[], sales: SaleAt[], active: Set<number>, range: { from: number; now: number }): Lost {
  const byDay = new Map<number, SaleAt[]>();
  for (const s of sales) byDay.get(dayOf(s.at))?.push(s) ?? byDay.set(dayOf(s.at), [s]);
  const firstSale = Math.min(...byDay.keys());
  const soldIn = (start: number, end: number) => (byDay.get(dayOf(start)) ?? []).reduce((a, s) => a + (s.at >= start && s.at < end ? s.quantity : 0), 0);
  /** O gün aynı saatlerde ürün satıştaysa satılan adet. */
  const sample = (day: number, start: number, end: number): number | null => {
    const [s, e] = [day * DAY + start, day * DAY + end];
    return active.has(day) && day >= firstSale && !closed.some((c) => c.start < e && c.end > s) ? soldIn(s, e) : null;
  };
  const usual = (day: number, start: number, end: number): number | null => {
    const pick = (days: number[]) => {
      const got = days.flatMap((d) => sample(d, start, end) ?? []).slice(0, SAMPLE_WEEKS);
      if (got.length < MIN_SAMPLES) return null;
      // Tek büyük grup siparişi ortalamayı haftalarca şişirmesin: en yüksek gün ikinciye indirilir.
      const [first, second] = [...got].sort((a, b) => b - a);
      return (got.reduce((a, q) => a + q, 0) - first + second) / got.length;
    };
    // Önce haftanın aynı günü; o gün hep tükeniyorsa hafta içi hafta içiyle, hafta sonu hafta sonuyla kıyaslanır.
    return (
      pick(Array.from({ length: SAMPLE_WEEKS }, (_, i) => day - 7 * (i + 1))) ??
      pick(Array.from({ length: SAMPLE_WEEKS * 7 }, (_, i) => day - i - 1).filter((d) => weekend(d) === weekend(day)))
    );
  };
  const units = sales.reduce((a, s) => a + s.quantity, 0);
  const price = units > 0 ? sales.reduce((a, s) => a + s.amount, 0) / units : 0;
  const days = new Set<number>();
  const starts: number[] = [];
  let quantity = 0;
  let prep = true;
  for (const c of closed) {
    if (!c.counted) continue;
    const end = Math.min(c.end, c.start + MAX_CLOSED_DAYS * DAY);
    for (let day = dayOf(Math.max(c.start, range.from)); day * DAY < end; day += 1) {
      const s = Math.max(c.start, day * DAY, range.from);
      const e = Math.min(end, (day + 1) * DAY);
      if (e <= s || !active.has(day)) continue;
      const lost = (usual(day, s - day * DAY, e - day * DAY) ?? 0) - soldIn(s, e);
      if (lost <= 0) continue;
      quantity += lost;
      prep &&= c.prep;
      days.add(day);
      if (dayOf(c.start) === day) starts.push(c.start - day * DAY);
    }
  }
  starts.sort((a, b) => a - b);
  const mid = starts[starts.length >> 1];
  const regular = starts.length >= MIN_STARTS && starts.filter((m) => Math.abs(m - mid) <= START_SPREAD).length * 3 >= starts.length * 2;
  return { days: days.size, quantity, amount: Math.round(quantity * price), usualStart: regular ? Math.round(mid / 30) * 30 : null, prep };
}
