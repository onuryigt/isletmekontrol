/**
 * İki kez yazılmış olabilecek gider (saf mantık; docs/sozlesme/cift-gider.md): aynı şubede aynı tutar hem
 * faturadan hem elle, hem sabit maliyetten hem elle ya da iki kez elle yazılmış mı.
 */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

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
/** Kategorisi ve tedarikçisi tutmayan ya da açıklamaları ayrı olan iki kayıtta tutar bunun katıysa rastlantıdır. */
const ROUND = 5_000;

const PAPER: ExpenseSourceKey[] = ['INVOICE', 'RECURRING'];
const fold = (s: string | null) => (s ?? '').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '');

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

/** İki kayıt aynı paranın iki yazılışı olabilir mi; aynı giderin başka günleri de bununla bulunur. */
function alike(a: ExpenseFact, b: ExpenseFact): boolean {
  const supplier = supplierOf(a, b);
  if (a.amount !== b.amount || supplier === 'DIFFERENT') return false;
  if (supplier === 'SAME' || a.amount % ROUND !== 0) return true;
  // "Fırın ödemesi" ile "Manav ödemesi": iki ayrı iş, tutar rastlantıyla eşit. Faturanın açıklaması elle yazılana benzemez, bakılmaz.
  const otherJob = !PAPER.includes(a.source) && !PAPER.includes(b.source) && sameName(a.note, b.note) === false;
  return a.categoryId === b.categoryId && !otherJob;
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

/** Bir şubenin giderlerinden şüpheli çiftler, en yenisi önce. `from`: iki kayıttan yenisi en az bu gün yazılmış olmalı. */
export function doubleExpenses(list: ExpenseFact[], from: string): [ExpenseFact, ExpenseFact][] {
  const byAmount = new Map<number, ExpenseFact[]>();
  for (const e of list) if (e.amount >= MIN_AMOUNT) byAmount.get(e.amount)?.push(e) ?? byAmount.set(e.amount, [e]);
  const out: [ExpenseFact, ExpenseFact][] = [];
  for (const group of byAmount.values()) {
    const sorted = [...group].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
    const pairs = sorted.flatMap((a, i) =>
      sorted.slice(i + 1).flatMap((b) => {
        const gap = daysBetween(a.day, b.day);
        return b.day >= from && gap <= gapLimit(a, b) && !(a.confirmed && b.confirmed) && alike(a, b) && !regular(a, b, sorted) ? [{ a, b, gap }] : [];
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
