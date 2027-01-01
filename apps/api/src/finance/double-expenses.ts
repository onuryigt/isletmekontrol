/**
 * İki kez yazılmış olabilecek gider (saf mantık; docs/sozlesme/cift-gider.md): aynı şubede aynı tutar hem
 * faturadan hem elle, hem sabit maliyetten hem elle ya da iki kez elle yazılmış mı.
 */
const dayNumbers = new Map<string, number>();
/** Aynı günler çok kez karşılaştırılır; bir kez çevrilir. En çok birkaç yüz gün birikir. */
function dayNumber(day: string): number {
  let n = dayNumbers.get(day);
  if (n === undefined) {
    if (dayNumbers.size > 2_000) dayNumbers.clear();
    dayNumbers.set(day, (n = Math.round(Date.parse(day) / 86_400_000)));
  }
  return n;
}
const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);

export type ExpenseSourceKey = 'MANUAL' | 'RECURRING' | 'CLOSING' | 'POS' | 'INVOICE';

export interface ExpenseFact {
  id: string;
  categoryId: string;
  supplierId: string | null;
  supplierName: string | null;
  /** Yazan kişinin açıklaması. */
  note: string | null;
  amount: number;
  day: string;
  source: ExpenseSourceKey;
  /** "İkisi de doğru" denmiş. */
  confirmed: boolean;
}

/** Bundan küçük gider sorulmaz (kuruş): küçük tutarlar sık sık rastlantıyla eşit çıkar. */
export const MIN_AMOUNT = 10_000;
/** Fatura ve sabit ödeme kendi gününde, elle yazılan para çıktığı gün yazılır: araları bu kadar açılabilir. */
const PAPER_GAP = 10;
const SAME_GAP = 1;
/** Tedarikçisi bilinmeyen iki kayıtta tutar bunun katıysa kategori ya da açıklama da tutmalıdır: yuvarlak tutar rastlantıyla eşit çıkar. */
const ROUND = 1_000;
/** Bir işin sıklığına bu kadar gün öncesi ve sonrasıyla bakılır. */
export const JOB_DAYS = 30;
/** "İkisi de doğru" denen çift bu kadar eskiyse yenisine örnek olur; aynı günlerdeki üçüncü kayıt yine sorulur. */
const KNOWN_DAYS = 20;

const PAPER: ExpenseSourceKey[] = ['INVOICE', 'RECURRING'];
/** Aynı adlar çok kez karşılaştırılır; yalnız bir hesap boyunca tutulur (`doubleExpenses` başında boşalır). */
const folded = new Map<string, string>();
function fold(s: string | null): string {
  if (!s) return '';
  let f = folded.get(s);
  if (f === undefined) {
    folded.set(s, (f = s.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '')));
  }
  return f;
}

/** Elle yazılan ad kısadır: "Metro", "METRO GROSMARKET A.Ş.". Biri boşsa bilinmez. */
function sameName(a: string | null, b: string | null): boolean | null {
  const [x, y] = [fold(a), fold(b)];
  return x && y ? x.startsWith(y) || y.startsWith(x) : null;
}

function supplierOf(a: ExpenseFact, b: ExpenseFact): 'SAME' | 'DIFFERENT' | 'UNKNOWN' {
  if (a.supplierId && b.supplierId) return a.supplierId === b.supplierId ? 'SAME' : 'DIFFERENT';
  const same = sameName(a.supplierName, b.supplierName);
  return same === null ? 'UNKNOWN' : same ? 'SAME' : 'DIFFERENT';
}

/** Açıklamaların ortak bir sözcüğü var mı: "Aralık elektrik" ile "elektrik faturası". İlk dört harfe bakılır, ekler değişir. */
function shareWord(a: string | null, b: string | null): boolean {
  const words = (x: string | null) => (x ?? '').toLocaleLowerCase('tr-TR').split(/[^\p{L}]+/u).filter((w) => w.length >= 4).map((w) => w.slice(0, 4));
  const other = new Set(words(b));
  return words(a).some((w) => other.has(w));
}

/** İki kayıt aynı paranın iki yazılışı olabilir mi; aynı giderin başka günleri de bununla bulunur. */
function alike(a: ExpenseFact, b: ExpenseFact): boolean {
  const supplier = supplierOf(a, b);
  if (a.amount !== b.amount || supplier === 'DIFFERENT') return false;
  if (supplier === 'SAME') return true;
  // Faturanın açıklaması elle yazılana benzemez, bakılmaz.
  const notes = a.source === 'INVOICE' || b.source === 'INVOICE' ? null : sameName(a.note, b.note);
  const category = a.categoryId === b.categoryId;
  if (a.amount % ROUND !== 0) return category || notes !== false;
  return category ? notes !== false || shareWord(a.note, b.note) : notes === true;
}

const jobKey = (e: ExpenseFact) => `${e.source}:${e.categoryId}`;

/** Aynı kaynak ve kategoride (`jobKey`) aynı iş mi (her günkü ekmek alışı): tutarına bakılmaz. */
function sameJob(e: ExpenseFact, o: ExpenseFact): boolean {
  const supplier = supplierOf(e, o);
  return supplier === 'UNKNOWN' ? sameName(e.note, o.note) !== false : supplier === 'SAME';
}

/**
 * Tutarı değişen ama sık yazılan iş (günde 40-60 ekmek): yakın günlerde aynı tutarın yinelenmesi rastlantıdır. Yalnız ikisi
 * de elle, kasadan ya da kapanıştan yazılmış çiftte bakılır; fatura ile elle yazılanın tutması rastlantı değildir.
 */
function busyJob(a: ExpenseFact, b: ExpenseFact, jobs: ReadonlyMap<string, ExpenseFact[]>): boolean {
  if (PAPER.includes(a.source) || PAPER.includes(b.source)) return false;
  const gap = daysBetween(a.day, b.day);
  return [a, b].some((e) => {
    const perDay = new Map<string, number>();
    for (const o of jobs.get(jobKey(e)) ?? []) if (o.id !== a.id && o.id !== b.id && Math.abs(daysBetween(o.day, e.day)) <= JOB_DAYS && sameJob(e, o)) perDay.set(o.day, (perDay.get(o.day) ?? 0) + 1);
    if (gap === 0) return [...perDay.values()].filter((n) => n > 1).length * 2 >= Math.max(2, perDay.size);
    const series = [...new Set([...perDay.keys(), e.day])].sort();
    if (series.length < 4) return false;
    const gaps = series.slice(1).map((d, i) => daysBetween(series[i], d)).sort((x, y) => x - y);
    return gap * 2 >= gaps[gaps.length >> 1];
  });
}

/** Aynı tutarda aynı iki kaynaktan bir çifte daha önce "ikisi de doğru" denmiş: aynı maaşlı iki kişi her ay sorulmaz. */
function known(a: ExpenseFact, b: ExpenseFact, all: ExpenseFact[]): boolean {
  const ok = all.filter((o) => o.confirmed && alike(a, o) && alike(b, o) && daysBetween(o.day, b.day) >= KNOWN_DAYS);
  return ok.some((x) => x.source === a.source && ok.some((y) => y !== x && y.source === b.source && Math.abs(daysBetween(x.day, y.day)) <= PAPER_GAP));
}

function gapLimit(a: ExpenseFact, b: ExpenseFact): number {
  const paper = [a, b].filter((e) => PAPER.includes(e.source));
  if (paper.length === 1) return PAPER_GAP;
  // Aynı firmanın aynı gün aynı tutarda iki faturası olabilir ama seyrektir; iki sabit ödeme iki ayrı tanımdır.
  if (paper.length === 2) return a.source === 'RECURRING' && b.source === 'RECURRING' ? -1 : a.source === b.source ? 0 : PAPER_GAP;
  return SAME_GAP;
}

/**
 * Aynı tutar düzenli yazılıyorsa (her gün ekmek) araları olağandır. Her kaynak kendi içinde bakılır: kirası her ay hem
 * sabit maliyetten hem elle yazılan şubede çiftler birbirini olağan göstermesin.
 */
function regular(a: ExpenseFact, b: ExpenseFact, all: ExpenseFact[]): boolean {
  const gap = daysBetween(a.day, b.day);
  return [a, b].some((e) => {
    const days = all.filter((o) => o !== a && o !== b && o.source === e.source && alike(e, o)).map((o) => o.day);
    if (gap === 0) return new Set(days).size < days.length;
    const series = [...new Set([...days, e.day])].sort();
    if (series.length < 3) return false;
    const gaps = series.slice(1).map((d, i) => daysBetween(series[i], d)).sort((x, y) => x - y);
    return gap * 2 >= gaps[gaps.length >> 1];
  });
}

/**
 * Bir şubenin giderlerinden şüpheli çiftler, en yenisi önce. `from`: iki kayıttan yenisi en az bu gün yazılmış olmalı.
 * `list` tutarı yinelenen giderler, `jobs` işin sıklığına bakılacak öteki giderler de dahil hepsi.
 */
export function doubleExpenses(list: ExpenseFact[], from: string, jobs: ExpenseFact[] = list): [ExpenseFact, ExpenseFact][] {
  folded.clear();
  const byJob = new Map<string, ExpenseFact[]>();
  for (const e of jobs) byJob.get(jobKey(e))?.push(e) ?? byJob.set(jobKey(e), [e]);
  const byAmount = new Map<number, ExpenseFact[]>();
  for (const e of list) if (e.amount >= MIN_AMOUNT) byAmount.get(e.amount)?.push(e) ?? byAmount.set(e.amount, [e]);
  const out: [ExpenseFact, ExpenseFact][] = [];
  for (const group of byAmount.values()) {
    const sorted = [...group].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
    const pairs = sorted.flatMap((a, i) =>
      sorted.slice(i + 1).flatMap((b) => {
        const gap = daysBetween(a.day, b.day);
        return b.day >= from && gap <= gapLimit(a, b) && !(a.confirmed && b.confirmed) && alike(a, b) && !regular(a, b, sorted) && !known(a, b, sorted) && !busyJob(a, b, byJob) ? [{ a, b, gap }] : [];
      }),
    );
    // Bir kayıt tek çiftte sorulur: en yakın günlü olan. Fazlası silinince kalan yeniden bakılır.
    const used = new Set<string>();
    for (const { a, b } of pairs.sort((x, y) => x.gap - y.gap || y.b.day.localeCompare(x.b.day))) {
      if (used.has(a.id) || used.has(b.id)) continue;
      used.add(a.id).add(b.id);
      out.push([a, b]);
    }
  }
  return out.sort((x, y) => y[1].day.localeCompare(x[1].day) || y[0].amount - x[0].amount || x[0].id.localeCompare(y[0].id));
}
