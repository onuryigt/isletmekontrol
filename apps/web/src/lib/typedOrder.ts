/**
 * Yazarak ya da klavyenin mikrofonuyla söyleyerek sipariş: "iki çay, bir az pişmiş köfte" satırlara ayrılır.
 * Her şey cihazda, açık menüyle yapılır; internet ve yapay zekâ gerekmez (docs/sozlesme/yazarak-siparis.md).
 */
import type { OptionPick, SaleItem, SaleOptionGroup } from './pos';
import { defaultOptionSelection, type GroupMap, groupActive, isSingle, itemGroups, NOTE_MAX, optionPicks, type OptionSelection, toggleOption, validateOptions } from './posOptions';
import { searchKey } from './searchKey';

/** READY eklenir: her söz kesin anlaşıldı. CHOICE kasiyerin bakmasını ister: seçim, tartı ya da anlaşılmayan söz. PICK hangi ürün olduğu kesin değil; OUT tükendi ya da bu bölümde satılmıyor; NONE menüde yok. */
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
  /** CHOICE: sayı, olumsuzluk ya da iki anlamlı söz kaldı; ürün seçim istemese de sorulur. */
  unsure?: boolean;
  /** PICK: uyan ürünler. */
  options?: SaleItem[];
}

const MAX_ROWS = 30;
const PICKS = 6;
const ONES: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const TENS: Record<string, number> = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90 };
/** Siparişin anlamını değiştirmeyen sözler. */
const FILLER = new Set(['tane', 'adet', 've', 'de', 'da', 'daha', 'lutfen', 'olsun', 'alalim', 'porsiyon', 'and', 'please']);
/** Adedi ya da anlamı değiştiren sözler: ürünün kendi adında ya da seçeneğinde geçmiyorsa sorulur. */
const AMOUNT = new Set(['yarim', 'bucuk', 'ceyrek', 'duble', 'yuz', 'half', 'double', ...Object.keys(ONES), ...Object.keys(TENS)]);
/** Olumsuzluk ve "biri büyük" gibi bölme: seçenek seçilmez, ardındaki söz ayrı ürün sayılmaz. */
const TURNS = /^(olmasin|olmadan|olmaz|yok|istemi\w*|istemez|koyma\w*|katma\w*|haric|cikar\w*|degil|without|no|not|biri\w*|digeri\w*|oteki\w*|oburu\w*|yaris\w*|ikisi\w*|ucu|tanesi\w*|bazi\w*|kalani\w*)$/;
const ENDINGS = new Set(['i', 'u', 'yi', 'yu', 'a', 'e', 'ya', 'ye', 'lar', 'ler']);

interface Token { text: string; key: string }
const tokens = (s: string): Token[] => (s.match(/\d+(?:[.,]\d+)?[^\s\d.,;:()/+&"'’]*|[^\s\d.,;:()/+&"'’]+/g) ?? []).map((text) => ({ text, key: searchKey(text).replace(',', '.') })).filter((t) => t.key);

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
  const digits = /^(\d{1,2})[x×]?$/.exec(key);
  if (digits) return Number(digits[1]) > 0 ? { n: Number(digits[1]), size: /^[x×]$/.test(t[i + 1]?.key ?? '') ? 2 : 1 } : null;
  if (TENS[key]) {
    const one = ONES[t[i + 1]?.key ?? ''];
    return one && !inName(i + 1) ? { n: TENS[key] + one, size: 2 } : { n: TENS[key], size: 1 };
  }
  return ONES[key] ? { n: ONES[key], size: 1 } : null;
}

interface Segment { quantity: number; words: Token[]; /** Adet sözlerden sonra yazıldı: birden çok ürüne uyuyorsa hangisinin olduğu bilinmez. */ after?: boolean }

function segments(text: string, items: readonly SaleItem[]): Segment[] {
  const out: Segment[] = [];
  for (const part of text.replace(/(\d),(\d)/g, '$1.$2').split(/[;\n+,]/)) {
    const t = tokens(part);
    // "7 Up", "Dört Peynirli", "2.5 lt", "Efes 50": sayı, yanındaki sözle birlikte bir ürünün adındadır.
    const inName = (i: number) => items.some((x) => { const n = nameOf(x); return n.some((w, j) => w === t[i].key && ((!!t[i + 1] && j + 1 < n.length && starts(t[i + 1].key, n[j + 1])) || (i > 0 && j > 0 && starts(t[i - 1].key, n[j - 1])))); });
    const found: (Segment & { number?: Token[] })[] = [];
    for (let i = 0; i < t.length;) {
      const num = numberAt(t, i, inName);
      if (num) { found.push({ quantity: num.n, words: [], number: t.slice(i, i + num.size) }); i += num.size; }
      else {
        if (!found.length) found.push({ quantity: 0, words: [] });
        found.at(-1)!.words.push(t[i++]);
      }
    }
    if (found.length > 1 && !found[0].quantity && !found.at(-1)!.words.length && found.slice(0, -1).every((f) => f.words.length)) {
      // "çay 2 ayran 3": adet üründen sonra.
      for (let i = 0; i + 1 < found.length; i++) { found[i].quantity = found[i + 1].quantity; found[i].after = true; }
      found.pop();
    } else {
      // Sahipsiz sayı atılmaz, komşu satırda kalır ve sorulur: "2 çay 3", "2 3 çay".
      for (let i = found.length - 1; i >= 0; i--) {
        if (found[i].words.length || found.length === 1) continue;
        const near = found[i + 1] ?? found[i - 1];
        if (near === found[i + 1]) near.words.unshift(...found[i].number!); else near.words.push(...found[i].number!);
        found.splice(i, 1);
      }
    }
    out.push(...found);
  }
  return out.map((s) => ({ quantity: s.quantity || 1, words: s.words, after: s.after })).filter((s) => s.words.some((w) => !FILLER.has(w.key)));
}

/** Ürünün seçenekleri: sözlerde geçen uzun ad önce. Kalan sözler döner. */
function readOptions(item: SaleItem, seg: readonly Token[], groups: GroupMap) {
  const gs: SaleOptionGroup[] = itemGroups(item, groups);
  let sel: OptionSelection = defaultOptionSelection(gs), rest = [...seg], clash = false;
  const said = new Set<string>();
  const all = gs.flatMap((g) => g.options.filter((o) => !o.soldOut).map((o) => ({ g, o, name: tokens(o.name).map((t) => t.key) }))).filter((x) => x.name.length).sort((a, b) => b.name.length - a.name.length);
  // Koşullu soru, onu açan seçenek okununca anlam kazanır.
  for (let changed = true; changed && rest.length;) {
    changed = false;
    const chosen = new Set(Object.values(sel).flatMap((p) => Object.keys(p)));
    for (const { g, o, name } of all) {
      if (!groupActive(g, chosen)) continue;
      const used = cover(rest, name, same);
      if (!used) continue;
      // Aynı tek seçimlik soruya ikinci yanıt ya da aynı adlı seçeneği olan başka soru: hangisi olduğu bilinmez.
      if ((isSingle(g) && said.has(g.id)) || all.some((x) => x.g !== g && groupActive(x.g, chosen) && x.name.join(' ') === name.join(' '))) { clash = true; continue; }
      if (!sel[g.id]?.[o.id]) sel = toggleOption(sel, g, o.id, gs);
      if (!sel[g.id]?.[o.id]) { clash = true; continue; }
      said.add(g.id);
      rest = rest.filter((_, i) => !used.includes(i));
      changed = true;
      break;
    }
  }
  const options = optionPicks(gs, sel), by = new Map(gs.flatMap((g) => g.options.map((o) => [o.id, o.name])));
  return { valid: validateOptions(gs, sel).valid, options, detail: options.map((p) => by.get(p.optionId)).filter(Boolean).join(', '), rest, clash };
}

const sourceOf = (quantity: number, words: readonly Token[]) => `${quantity} ${words.map((w) => w.text).join(' ')}`;

/** `picked`: "Hangisi?" yanıtları; satırın yazısı → ürün. */
export function parseTypedOrder(text: string, items: readonly SaleItem[], groups: GroupMap, closed: (item: SaleItem) => boolean = () => false, picked?: ReadonlyMap<string, string>): TypedRow[] | null {
  if (!/\p{L}/u.test(text)) return null;
  const rows: TypedRow[] = [];
  for (const { quantity, words, after } of segments(text, items)) {
    const from = rows.length;
    let rest = words, count = quantity;
    for (let first = true; rest.length && rows.length < MAX_ROWS; first = false, count = 1) {
      const turns = rest.some((w) => TURNS.test(w.key));
      // Ürünün, sözlerden kaçını karşıladığı; adın tamamı gerekmez.
      const part = items.map((item) => {
        const used: number[] = [];
        for (const n of nameOf(item)) { const at = rest.findIndex((t, i) => !used.includes(i) && !FILLER.has(t.key) && starts(t.key, n)); if (at >= 0) used.push(at); }
        return { item, used };
      }).filter((x) => x.used.some((i) => rest[i].key.length >= 3));
      const most = Math.max(0, ...part.map((x) => x.used.length));
      // Adı bütünüyle geçenlerden en uzunu, eşitse önce yazılanı.
      const full = items.map((item) => ({ item, used: nameOf(item).length ? cover(rest, nameOf(item), same) : null })).filter((x): x is { item: SaleItem; used: number[] } => !!x.used)
        .sort((a, b) => b.used.length - a.used.length || Math.min(...a.used) - Math.min(...b.used));
      const source = sourceOf(count, rest);
      const pin = picked?.get(source), pinned = pin ? items.find((x) => x.id === pin) : undefined;
      const hit = pinned ? part.find((x) => x.item === pinned) ?? { item: pinned, used: [] } : full[0];
      if (!hit && (!first || !part.length)) {
        if (first) rows.push({ state: 'NONE', quantity: count, source });
        break;
      }
      // Yalnız bir kısmı yazılan ad, aynı sözlere uyan iki ürün ve sözleri daha çok karşılayan başka ürün sorulur.
      const rivals = pinned ? [] : !hit ? part.filter((x) => x.used.length === most)
        : [...full.filter((x) => x !== hit && x.used.length === hit.used.length && x.used.every((i) => hit.used.includes(i))), ...part.filter((x) => x.used.length > hit.used.length)];
      if (!hit || rivals.length) {
        rows.push({ state: 'PICK', quantity: count, source, options: [...new Set([...(hit ? [hit.item] : []), ...rivals.map((x) => x.item)])].slice(0, PICKS) });
        break;
      }
      const { item } = hit;
      const own = rest.filter((_, i) => !hit.used.includes(i));
      const read = readOptions(item, turns ? [] : own, groups);
      const left = turns ? own : read.rest;
      // Aynı parçada sayısız yazılan başka ürün: "çay tost".
      const more = left.length && !turns ? items.map((x) => (nameOf(x).length ? cover(left, nameOf(x), same) : null)).filter((u): u is number[] => !!u).sort((a, b) => b.length - a.length)[0] : undefined;
      const next = more ? left.slice(Math.min(...more)) : [];
      const noteWords = (more ? left.slice(0, Math.min(...more)) : left).filter((w) => !FILLER.has(w.key));
      const note = noteWords.map((w) => w.text).join(' ').slice(0, NOTE_MAX);
      const unsure = turns || read.clash || noteWords.some((w) => /^\d/.test(w.key) || AMOUNT.has(w.key));
      const state: TypedState = item.soldOut || item.centerClosed || closed(item) ? 'OUT' : unsure || item.kind === 'SET' || item.slots?.length || item.saleUnit === 'KG' || item.openPrice || item.isPackage || !read.valid ? 'CHOICE' : 'READY';
      rows.push({ state, quantity: count, source: more ? sourceOf(count, rest.filter((w) => !next.includes(w))) : source, item, ...(read.options.length ? { choices: { options: read.options }, detail: read.detail } : {}), ...(note ? { note } : {}), ...(unsure ? { unsure } : {}) });
      rest = next;
    }
    if (after && rows.length - from > 1) for (const x of rows.slice(from)) if (x.state === 'READY') Object.assign(x, { state: 'CHOICE', unsure: true });
  }
  return rows.some((r) => r.state !== 'NONE') ? rows : null;
}

export const leftText = (rows: readonly TypedRow[]) => rows.map((r) => r.source).join(', ');
