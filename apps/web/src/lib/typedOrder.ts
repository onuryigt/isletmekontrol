/**
 * Yazarak ya da klavyenin mikrofonuyla söyleyerek sipariş: "iki çay, bir az pişmiş köfte" satırlara ayrılır.
 * Her şey cihazda, açık menüyle yapılır; internet ve yapay zekâ gerekmez (docs/sozlesme/yazarak-siparis.md).
 */
import type { OptionPick, SaleItem, SaleOptionGroup } from './pos';
import { defaultOptionSelection, type GroupMap, groupActive, itemGroups, NOTE_MAX, optionPicks, type OptionSelection, toggleOption, validateOptions } from './posOptions';
import { searchKey } from './searchKey';

/** READY eklenir; CHOICE ürünün penceresini ister; PICK birkaç ürüne uyar; OUT tükendi ya da bu bölümde satılmıyor; NONE menüde yok. */
export type TypedState = 'READY' | 'CHOICE' | 'PICK' | 'OUT' | 'NONE';
export interface TypedRow {
  state: TypedState;
  quantity: number;
  /** Satırın yazıldığı hâli; eklenmeyince arama kutusunda kalır. */
  source: string;
  item?: SaleItem;
  choices?: { options?: OptionPick[] };
  /** Seçilen seçeneklerin adları. */
  detail?: string;
  note?: string;
  /** PICK: uyan ürünler. */
  options?: SaleItem[];
}

const MAX_QTY = 99;
const MAX_ROWS = 30;
const PICKS = 6;
const ONES: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const TENS: Record<string, number> = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50 };
/** Siparişin anlamını değiştirmeyen sözler. */
const FILLER = new Set(['tane', 'adet', 've', 'de', 'da', 'daha', 'lutfen', 'olsun', 'alalim', 'and', 'please']);
const ENDINGS = new Set(['i', 'u', 'yi', 'yu', 'a', 'e', 'ya', 'ye', 'lar', 'ler']);

interface Token { text: string; key: string }
const tokens = (s: string): Token[] => (s.match(/\d+(?:[.,]\d+)?|[^\s\d.,;:()/+&"'’]+/g) ?? []).map((text) => ({ text, key: searchKey(text).replace(',', '.') })).filter((t) => t.key);

const names = new WeakMap<SaleItem, string[]>();
const nameOf = (item: SaleItem) => {
  let n = names.get(item);
  if (!n) names.set(item, n = tokens(item.name).map((t) => t.key));
  return n;
};

/** Söz adın bu parçası mı: aynısı, "çayı" gibi eklisi ya da en az üç harfle başlangıcı. */
const same = (typed: string, name: string) => typed === name || (name.length >= 3 && typed.startsWith(name) && ENDINGS.has(typed.slice(name.length)));
const starts = (typed: string, name: string) => same(typed, name) || (typed.length >= 3 && !/^\d/.test(typed) && name.startsWith(typed));

/** Adın her parçasını karşılayan söz; biri bile yoksa null. */
function cover(seg: readonly Token[], name: readonly string[], test: (typed: string, name: string) => boolean): number[] | null {
  const used: number[] = [];
  for (const part of name) {
    const at = seg.findIndex((t, i) => !used.includes(i) && test(t.key, part));
    if (at < 0) return null;
    used.push(at);
  }
  return used;
}

function numberAt(t: readonly Token[], i: number, inName: (i: number) => boolean): { n: number; size: number } | null {
  const key = t[i]?.key;
  if (!key || inName(i)) return null;
  const digits = /^(\d{1,2})$/.exec(key);
  if (digits) return Number(key) > 0 ? { n: Number(key), size: /^[x×]$/.test(t[i + 1]?.key ?? '') ? 2 : 1 } : null;
  if (TENS[key]) {
    const one = ONES[t[i + 1]?.key ?? ''];
    return one && !inName(i + 1) ? { n: TENS[key] + one, size: 2 } : { n: TENS[key], size: 1 };
  }
  return ONES[key] ? { n: ONES[key], size: 1 } : null;
}

interface Segment { quantity: number; words: Token[] }

function segments(text: string, items: readonly SaleItem[]): Segment[] {
  const out: Segment[] = [];
  for (const part of text.replace(/(\d),(\d)/g, '$1.$2').split(/[;\n+,]/)) {
    const t = tokens(part);
    // "7 Up", "Dört Peynirli", "2.5 lt": sayı, yanındaki sözle birlikte bir ürünün adındadır.
    const inName = (i: number) => !!t[i + 1] && items.some((x) => { const n = nameOf(x); return n.some((w, j) => w === t[i].key && j + 1 < n.length && starts(t[i + 1].key, n[j + 1])); });
    const found: Segment[] = [];
    for (let i = 0; i < t.length;) {
      const num = numberAt(t, i, inName);
      if (num) { found.push({ quantity: Math.min(num.n, MAX_QTY), words: [] }); i += num.size; }
      else {
        if (!found.length) found.push({ quantity: 0, words: [] });
        found.at(-1)!.words.push(t[i++]);
      }
    }
    // "çay 2": tek ürün, adedi sonda.
    if (found.length === 2 && !found[0].quantity && !found[1].words.length) { found[0].quantity = found[1].quantity; found.pop(); }
    out.push(...found);
  }
  return out.map((s) => ({ quantity: s.quantity || 1, words: s.words })).filter((s) => s.words.some((w) => !FILLER.has(w.key)));
}

/** Ürünün seçenekleri: sözlerde geçen uzun ad önce. Kalan sözler döner. */
function readOptions(item: SaleItem, seg: readonly Token[], groups: GroupMap) {
  const gs: SaleOptionGroup[] = itemGroups(item, groups);
  let sel: OptionSelection = defaultOptionSelection(gs), rest = [...seg];
  const all = gs.flatMap((g) => g.options.filter((o) => !o.soldOut).map((o) => ({ g, o, name: tokens(o.name).map((t) => t.key) }))).filter((x) => x.name.length).sort((a, b) => b.name.length - a.name.length);
  // Koşullu soru, onu açan seçenek okununca anlam kazanır.
  for (let changed = true; changed && rest.length;) {
    changed = false;
    const chosen = new Set(Object.values(sel).flatMap((p) => Object.keys(p)));
    for (const { g, o, name } of all) {
      if (!groupActive(g, chosen)) continue;
      const used = cover(rest, name, same);
      if (!used) continue;
      if (!sel[g.id]?.[o.id]) sel = toggleOption(sel, g, o.id, gs);
      if (!sel[g.id]?.[o.id]) continue;
      rest = rest.filter((_, i) => !used.includes(i));
      changed = true;
      break;
    }
  }
  const options = optionPicks(gs, sel), by = new Map(gs.flatMap((g) => g.options.map((o) => [o.id, o.name])));
  return { valid: validateOptions(gs, sel).valid, options, detail: options.map((p) => by.get(p.optionId)).filter(Boolean).join(', '), rest };
}

const sourceOf = (quantity: number, words: readonly Token[]) => `${quantity} ${words.map((w) => w.text).join(' ')}`;

export function parseTypedOrder(text: string, items: readonly SaleItem[], groups: GroupMap, closed: (item: SaleItem) => boolean = () => false): TypedRow[] | null {
  if (!/\p{L}/u.test(text)) return null;
  const rows: TypedRow[] = [];
  for (const { quantity, words } of segments(text, items)) {
    let rest = words, count = quantity;
    for (let first = true; rest.length && rows.length < MAX_ROWS; first = false, count = 1) {
      // Adı bütünüyle geçen ürünlerden en uzunu, eşitse önce yazılanı.
      const full = items.map((item) => ({ item, used: nameOf(item).length ? cover(rest, nameOf(item), same) : null })).filter((x): x is { item: SaleItem; used: number[] } => !!x.used)
        .sort((a, b) => b.used.length - a.used.length || Math.min(...a.used) - Math.min(...b.used));
      let hit = full[0], rivals = full.filter((x) => x.used.length === hit.used.length && x.used.every((i) => hit.used.includes(i)));
      if (!hit && first) {
        // Adın bir kısmı: en çok sözü karşılayanlar.
        const part = items.map((item) => {
          const used: number[] = [];
          for (const n of nameOf(item)) { const at = rest.findIndex((t, i) => !used.includes(i) && !FILLER.has(t.key) && starts(t.key, n)); if (at >= 0) used.push(at); }
          return { item, used };
        }).filter((x) => x.used.some((i) => rest[i].key.length >= 3));
        const most = Math.max(0, ...part.map((x) => x.used.length));
        rivals = part.filter((x) => x.used.length === most);
        hit = rivals[0];
      }
      if (!hit) {
        if (first) rows.push({ state: 'NONE', quantity: count, source: sourceOf(count, rest) });
        break;
      }
      const source = sourceOf(count, rest);
      if (rivals.length > 1) {
        rows.push({ state: 'PICK', quantity: count, source, options: rivals.slice(0, PICKS).map((x) => x.item) });
        break;
      }
      const { item } = hit;
      const own = rest.filter((_, i) => !hit.used.includes(i));
      const read = readOptions(item, own, groups);
      // Aynı parçada sayısız yazılan başka ürün: "çay tost".
      const more = read.rest.length ? items.map((x) => (nameOf(x).length ? cover(read.rest, nameOf(x), same) : null)).filter((u): u is number[] => !!u).sort((a, b) => b.length - a.length)[0] : undefined;
      const next = more ? read.rest.slice(Math.min(...more)) : [];
      const noteWords = (more ? read.rest.slice(0, Math.min(...more)) : read.rest).filter((w) => !FILLER.has(w.key));
      const note = noteWords.map((w) => w.text).join(' ').slice(0, NOTE_MAX);
      const taken = rest.filter((w) => !next.includes(w));
      const state: TypedState = item.soldOut || item.centerClosed || closed(item) ? 'OUT' : item.kind === 'SET' || item.slots?.length || item.saleUnit === 'KG' || item.openPrice || item.isPackage || !read.valid ? 'CHOICE' : 'READY';
      rows.push({ state, quantity: count, source: sourceOf(count, taken), item, ...(read.options.length ? { choices: { options: read.options }, detail: read.detail } : {}), ...(note ? { note } : {}) });
      rest = next;
    }
  }
  return rows.some((r) => r.state !== 'NONE') ? rows : null;
}

export const leftText = (rows: readonly TypedRow[]) => rows.map((r) => r.source).join(', ');

/** Sorulan satırda seçilen ürün: adı yazılır, adı karşılamayan sözler (seçenek, not) kalır. */
export function pickedRow(row: TypedRow, item: SaleItem): TypedRow {
  const name = nameOf(item), words = tokens(row.source).slice(1).filter((w) => !name.some((n) => starts(w.key, n)));
  return { state: 'READY', quantity: row.quantity, item, source: [row.quantity, item.name, ...words.map((w) => w.text)].join(' ') };
}
