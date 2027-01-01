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
  /** "Hangisi?" yanıtının anahtarı; aynı yazı iki kez geçerse ayrıdır. */
  key: string;
  quantity: number;
  /** Satırın yazıldığı hâli; eklenmeyince arama kutusunda kalır. Başındaki "?" satırın kesin olmadığını, sorulmadan eklenmeyeceğini söyler. */
  source: string;
  /** Aynı belirsiz sözden çıkan satırlar: hepsi dururken kutuya tahmin edilen adetler değil, yazının kendisi döner. */
  group?: { text: string; size: number };
  item?: SaleItem;
  choices?: { options?: OptionPick[] };
  /** Seçilen seçeneklerin adları. */
  detail?: string;
  note?: string;
  /** CHOICE: hangi adedin hangi ürüne ait olduğu belirsiz ya da sayı, olumsuzluk ya da iki anlamlı söz kaldı; ürün seçim istemese de sorulur. */
  unsure?: boolean;
  /** PICK: uyan ürünler. */
  options?: SaleItem[];
}

/** Bundan uzun metin sipariş sayılmaz; yazı kutuda kalır. */
const MAX_ROWS = 60;
const PICKS = 6;
const ONES: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const TENS: Record<string, number> = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90 };
/** Siparişin anlamını değiştirmeyen sözler. */
const FILLER = new Set(['tane', 'adet', 've', 'de', 'da', 'daha', 'lutfen', 'olsun', 'alalim', 'porsiyon', 'and', 'please']);
/** Adedi ya da anlamı değiştiren sözler: ürünün kendi adında ya da seçeneğinde geçmiyorsa sorulur. */
const AMOUNT = new Set(['yarim', 'bucuk', 'ceyrek', 'duble', 'yuz', 'half', 'double', ...Object.keys(ONES), ...Object.keys(TENS)]);
/** "onbeş", "oniki": bitişik yazılan sayı. */
const JOINED = new Map(Object.entries(TENS).flatMap(([ten, n]) => Object.entries(ONES).map(([one, m]): [string, number] => [ten + one, n + m])));
const isAmount = (key: string) => /^\d/.test(key) || AMOUNT.has(key) || JOINED.has(key) || /.bucuk$/.test(key);
/** Olumsuzluk ve "biri büyük" gibi bölme: seçenek seçilmez, ardındaki söz ayrı ürün sayılmaz. */
const TURNS = /^(olmasin|olmadan|olmaz|yok|istemi\w*|istemez|koyma\w*|katma\w*|haric|cikar\w*|degil|without|no|not|biri\w*|digeri\w*|oteki\w*|oburu\w*|yaris\w*|ikisi\w*|ucu|tanesi\w*|bazi\w*|kalani\w*)$/;
const ENDINGS = new Set(['i', 'u', 'yi', 'yu', 'a', 'e', 'ya', 'ye', 'lar', 'ler']);

interface Token { text: string; /** Karşılaştırma: sayı sözü rakama çevrilir, "dört" ile "4" aynıdır. */ key: string; word: string }
const digits = (w: string) => String(ONES[w] ?? TENS[w] ?? JOINED.get(w) ?? w);
const words = (s: string): Token[] => (s.match(/\d+(?:[.,]\d+)?(?:['’]?[^\s\d.,;:()/+&?"'’]+)*|[^\s\d.,;:()/+&?"'’]+/g) ?? []).map((text) => ({ text, word: searchKey(text).replace(',', '.').replace(/['’]/g, '') })).filter((t) => t.word).map((t) => ({ ...t, key: digits(t.word) }));
/** Anlam taşımayan sözler baştan atılır: "3 tane", "çay olsun". */
const tokens = (s: string) => words(s).filter((t) => !FILLER.has(t.word));
const textOf = (t: readonly Token[]) => t.map((w) => w.text).join(' ');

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

/** Adın bütün parçaları yan yana yazılmışsa yerleri (sırası değişebilir); `free` dışındaki sözler başka ürünündür. */
function whole(t: readonly Token[], name: readonly string[], free: (i: number) => boolean = () => true): number[] | null {
  if (!name.length || !cover(t, name, same)) return null;
  for (let at = 0; at + name.length <= t.length; at++) {
    const span = Array.from({ length: name.length }, (_, k) => at + k);
    if (span.every(free) && cover(t.slice(at, at + name.length), name, same)) return span;
  }
  return null;
}

function numberAt(t: readonly Token[], i: number, inName: (i: number) => boolean): { n: number; size: number } | null {
  const key = t[i]?.word;
  if (!key || inName(i)) return null;
  // "bir tanesi büyük", "1 tanesi küçük": adet değil, öncekini bölüyor.
  if (i && TURNS.test(t[i + 1]?.word ?? '')) return null;
  const typed = /^(\d{1,2})[x×]?$/.exec(key);
  if (typed) return Number(typed[1]) > 0 ? { n: Number(typed[1]), size: /^[x×]$/.test(t[i + 1]?.word ?? '') ? 2 : 1 } : null;
  if (JOINED.has(key)) return { n: JOINED.get(key)!, size: 1 };
  if (TENS[key]) {
    const one = ONES[t[i + 1]?.word ?? ''];
    return one && !inName(i + 1) ? { n: TENS[key] + one, size: 2 } : { n: TENS[key], size: 1 };
  }
  return ONES[key] ? { n: ONES[key], size: 1 } : null;
}

interface Segment { quantity: number; words: Token[]; /** Yazıldığı hâli. */ raw: string; numbered: boolean; /** Adet sözlerden sonra yazıldı. */ after?: boolean; /** Kutuya dönmüş, kesin olmayan satır. */ asked?: boolean; /** Ardındakiyle birlikte belirsiz: "lahmacun 2 ayran". */ joined?: boolean; /** Virgülle ayrılan kaçıncı parça. */ part: number; /** "4 peynirli pizza": 4 hem addan hem adet olabilir. */ either?: boolean }

function segments(text: string, items: readonly SaleItem[]): Segment[] {
  const out: Segment[] = [];
  // Ondalık virgül korunur.
  // "6 lı" adet değil, "6'lı"nın ayrı yazılmışıdır.
  const parts = text.replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)\s+(l[ıiuü])(?=\s|$)/gi, '$1$2').split(/[;\n+,]/).filter((p) => p.trim());
  const count = (p: string) => { const t = tokens(p), n = numberAt(t, 0, () => false); return !!n && n.size === t.length; };
  const numbered = (p: string) => tokens(p).some((_, i, t) => !!numberAt(t, i, () => false));
  // "lahmacun, 2", "çay + 2" ve "2, çay": tek başına kalan sayı komşusunundur, atılmaz.
  for (let i = 0; i < parts.length && parts.length > 1;) {
    if (!count(parts[i])) { i++; continue; }
    const back = i > 0 && (!numbered(parts[i - 1]) || i === parts.length - 1);
    if (back) parts[i - 1] += ' ' + parts[i]; else parts[i + 1] = parts[i] + ' ' + parts[i + 1];
    parts.splice(i, 1);
  }
  for (const [no, part] of parts.entries()) {
    const t = tokens(part), asked = part.trim().startsWith('?');
    // "7 Up", "Dört Peynirli Pizza", "Efes 50": sayı ancak adın tamamı yan yana yazılmışsa addandır.
    const named = new Set<number>();
    let either = false;
    for (const x of items) {
      const n = nameOf(x), at = n.length > 1 && n.some(isAmount) ? whole(t, n) : null;
      at?.forEach((i) => named.add(i));
      // Menüde "Peynirli Pizza" da varsa "4 peynirli pizza" iki anlama gelir; "2 dört peynirli pizza" gelmez.
      if (at && /^\d{1,2}$/.test(n[0]) && !(at[0] && numberAt(t, at[0] - 1, () => false)) && items.some((y) => nameOf(y).join(' ') === n.slice(1).join(' '))) either = true;
    }
    const found: (Segment & { number?: Token[] })[] = [];
    for (let i = 0; i < t.length;) {
      const num = numberAt(t, i, (k) => named.has(k));
      if (num) { const number = t.slice(i, i + num.size); found.push({ part: no, quantity: num.n, words: [], number, raw: textOf(number), numbered: true }); i += num.size; }
      else {
        if (!found.length) found.push({ part: no, quantity: 1, words: [], raw: '', numbered: false });
        const last = found.at(-1)!;
        last.words.push(t[i]);
        last.raw = (last.raw + ' ' + t[i++].text).trim();
      }
    }
    if (found.length > 1 && !found[0].numbered && !found.at(-1)!.words.length && found.slice(0, -1).every((f) => f.words.length)) {
      // "çay 2 ayran 3": adet üründen sonra.
      for (let i = 0; i + 1 < found.length; i++) Object.assign(found[i], { quantity: found[i + 1].quantity, numbered: true, after: true, raw: `${textOf(found[i].words)} ${textOf(found[i + 1].number!)}` });
      found.pop();
    } else {
      // Sahipsiz sayı atılmaz, komşu satırda kalır ve sorulur: "2 çay 3", "2 3 çay".
      for (let i = found.length - 1; i >= 0; i--) {
        if (found[i].words.length || found.length === 1) continue;
        const next = found[i + 1], near = next ?? found[i - 1];
        if (next) { next.words.unshift(...found[i].number!); next.raw = `${found[i].raw} ${next.raw}`; } else { near.words.push(...found[i].number!); near.raw += ' ' + found[i].raw; }
        found.splice(i, 1);
      }
      // "lahmacun 2 ayran": 2'nin hangisine ait olduğu bilinmez.
      if (found.length > 1 && !found[0].numbered) found[0].joined = true;
    }
    out.push(...found.filter((f) => f.words.length).map((f) => ({ ...f, asked, either })));
  }
  return out;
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
  return { valid: validateOptions(gs, sel).valid, options, detail: options.map((p) => by.get(p.optionId)).filter(Boolean).join(', '), rest, clash, picked: said.size > 0 };
}

/** Bir ürünün satırı. `own`: ürünün adı dışında kalan sözler. */
function itemRow(item: SaleItem, own: readonly Token[], quantity: number, source: string, asked: boolean, ctx: Ctx): Omit<TypedRow, 'key'> {
  const turns = own.some((w) => TURNS.test(w.word));
  let read = readOptions(item, turns || asked ? [] : own, ctx.groups), unsure = asked || turns || read.clash;
  // Seçeneğin yanında anlaşılmayan söz kaldı ("kaşar koyulmasın"): seçim yapılmaz, hepsi nota yazılıp sorulur.
  if (read.picked && read.rest.length && !read.clash) { unsure = true; read = readOptions(item, [], ctx.groups); }
  const left = turns || asked || (unsure && !read.clash) ? own : read.rest;
  const note = textOf(left).slice(0, NOTE_MAX);
  // Artan sözde sayı ya da başka bir ürünün adının başı ("burger patates") varsa not sayılmaz.
  unsure ||= left.some((w) => isAmount(w.key) || ctx.heads.has(w.key));
  const state: TypedState = item.soldOut || item.centerClosed || ctx.closed(item) ? 'OUT' : unsure || item.kind === 'SET' || item.slots?.length || item.saleUnit === 'KG' || item.openPrice || item.isPackage || !read.valid ? 'CHOICE' : 'READY';
  return { state, quantity, source, item, ...(read.options.length ? { choices: { options: read.options }, detail: read.detail } : {}), ...(note ? { note } : {}), ...(unsure ? { unsure } : {}) };
}
interface Ctx { items: readonly SaleItem[]; groups: GroupMap; closed(item: SaleItem): boolean; picked?: ReadonlyMap<string, string>; key(source: string): string; /** Ürün adlarının ilk sözleri. */ heads: ReadonlySet<string>; /** Tek sözlük ürün adları. */ single: ReadonlySet<string> }

/** Sözlerde yan yana tam yazılmış ürünler, yazılış sırasıyla. Uzun ad kısa ada üstündür. */
function wholes(t: readonly Token[], items: readonly SaleItem[]) {
  const found: { item: SaleItem; at: number[] }[] = [], taken = new Set<number>();
  for (const item of items.filter((x) => whole(t, nameOf(x))).sort((a, b) => nameOf(b).length - nameOf(a).length)) {
    const at = whole(t, nameOf(item), (i) => !taken.has(i));
    if (at) { found.push({ item, at }); at.forEach((i) => taken.add(i)); }
  }
  return found.sort((a, b) => a.at[0] - b.at[0]);
}

const sourceOf = (seg: Segment) => (seg.asked || seg.joined ? '? ' : '') + seg.raw;

/** İki sayı arasındaki sözler. Birden çok satır dönerse hangi adedin kime ait olduğu kesin değildir. */
function readSegment(seg: Segment, ctx: Ctx): Omit<TypedRow, 'key'>[] {
  const { items } = ctx, t = seg.words, asked = !!seg.asked || !!seg.joined || !!seg.either;
  const source = sourceOf(seg), pick = ctx.picked?.get(ctx.key(source)), pinned = pick ? items.find((x) => x.id === pick) : undefined;
  // Ürünün, sözlerden kaçını karşıladığı; adın tamamı gerekmez.
  const part = items.map((item) => {
    const used: number[] = [];
    for (const n of nameOf(item)) { const at = t.findIndex((w, i) => !used.includes(i) && starts(w.key, n)); if (at >= 0) used.push(at); }
    return { item, used };
  }).filter((x) => x.used.some((i) => t[i].key.length >= 3 || nameOf(x.item).includes(t[i].key)));
  const without = (used: readonly number[]) => t.filter((_, i) => !used.includes(i));
  if (pinned) return [itemRow(pinned, without(part.find((x) => x.item === pinned)?.used ?? []), seg.quantity, source, asked, ctx)];
  if (!part.length) return [{ state: 'NONE', quantity: seg.quantity, source }];
  const most = Math.max(...part.map((x) => x.used.length));
  const all = wholes(t, items);
  if (!all.length) {
    const best = part.filter((x) => x.used.length === most), [only] = best;
    // "1 mercimek", tek çorba: bütün sözler tek ürüne uyuyor. Adın kalanı başka bir ürünse ("viski" → Viski Kola) ya da baştaki sayısıysa ("peynirli pizza" → Dört Peynirli Pizza) sorulur.
    if (best.length === 1 && only.used.length === t.length && only.used.every((i) => nameOf(only.item).some((n) => same(t[i].key, n))) &&
      !nameOf(only.item).some((n) => !t.some((w) => same(w.key, n)) && ctx.single.has(n)) && !(/^\d{1,2}$/.test(nameOf(only.item)[0]) && !t.some((w) => w.key === nameOf(only.item)[0]))) return [itemRow(only.item, [], seg.quantity, source, asked, ctx)];
    return [{ state: 'PICK', quantity: seg.quantity, source, options: best.slice(0, PICKS).map((x) => x.item) }];
  }
  // Ürünün seçeneğiyle aynı adlı ürün ("burger kaşar") ayrı sipariş değil, seçenektir.
  const main = all.reduce((a, b) => (b.at.length > a.at.length ? b : a));
  const options = itemGroups(main.item, ctx.groups).flatMap((g) => g.options.map((o) => tokens(o.name).map((w) => w.key).join(' ')));
  const hits = all.filter((x) => x === main || !options.includes(nameOf(x.item).join(' ')));
  if (hits.length > 1) {
    const plain = !seg.numbered && !asked && hits.reduce((n, x) => n + x.at.length, 0) === t.length;
    return hits.map(({ item, at }, i) => {
      const from = i ? at[0] : 0, to = hits[i + 1]?.at[0] ?? t.length, own = t.filter((_, k) => k >= from && k < to && !at.includes(k));
      // "çay tost": sayı da artan söz de yok, birer tanedir.
      if (plain) return itemRow(item, [], 1, textOf(t.slice(from, to)), false, ctx);
      const n = (seg.after ? i === hits.length - 1 : !i) ? seg.quantity : 1;
      return itemRow(item, own, n, `? ${n} ${textOf(t.slice(from, to))}`, true, ctx);
    });
  }
  // Aynı sözlere uyan iki ürün ve sözleri daha çok karşılayan başka ürün sorulur.
  const at = [...main.at].sort().join(), rivals = [...items.filter((x) => x !== main.item && nameOf(x).length === main.at.length && whole(t, nameOf(x))?.slice().sort().join() === at), ...part.filter((x) => x.used.length > main.at.length).map((x) => x.item)];
  if (rivals.length) return [{ state: 'PICK', quantity: seg.quantity, source, options: [...new Set([main.item, ...rivals])].slice(0, PICKS) }];
  return [itemRow(main.item, without(main.at), seg.quantity, source, asked, ctx)];
}

/** `picked`: "Hangisi?" yanıtları; satırın yazısı → ürün. */
export function parseTypedOrder(text: string, items: readonly SaleItem[], groups: GroupMap, closed: (item: SaleItem) => boolean = () => false, picked?: ReadonlyMap<string, string>): TypedRow[] | null {
  if (!/\p{L}/u.test(text)) return null;
  const seen = new Map<string, number>();
  const ctx: Ctx = { items, groups, closed, picked, key: (source) => `${source}#${seen.get(source) ?? 0}`, heads: new Set(items.map((x) => nameOf(x)[0]).filter((n) => n?.length >= 3)), single: new Set(items.map(nameOf).filter((n) => n.length === 1).map((n) => n[0])) };
  const rows: TypedRow[] = [], list = segments(text, items);
  if (list.length > MAX_ROWS) return null;
  // "4 lahmacun 2 acılı", "2 kola 1 litre": virgülsüz gelen sayılı söz bir ürün değilse öncekini anlatır; birlikte sorulur.
  for (let i = 1; i < list.length;) {
    const seg = list[i], prev = list[i - 1], own = wholes(seg.words, items), before = seg.part === prev.part ? wholes(prev.words, items).at(-1)?.item : undefined;
    // "3 latte 2 yulaf sütü": menüde "Süt" olsa da sözlerin daha çoğu lattenin seçeneğidir.
    const longer = !!before && own.length > 0 && itemGroups(before, groups).some((g) => g.options.some((o) => { const n = tokens(o.name).map((w) => w.key); return n.length > Math.max(...own.map((x) => x.at.length)) && !!cover(seg.words, n, same); }));
    const item = !own.length || longer ? before : undefined;
    // "2 poached eggs on toast": öncesi menüde yoksa "on" İngilizce olabilir.
    if (seg.part === prev.part && /^on(?:\s|$)/i.test(seg.raw) && readSegment(prev, ctx)[0].state === 'NONE') seg.asked = true;
    const says = item && itemGroups(item, groups).some((g) => g.options.some((o) => tokens(o.name).some((n) => seg.words.some((w) => same(w.key, n.key)))));
    if (item && (says || readSegment(seg, ctx)[0].state === 'NONE')) { prev.words = [...prev.words, ...tokens(seg.raw)]; prev.raw += ' ' + seg.raw; list.splice(i, 1); } else i++;
  }
  for (let i = 0; i < list.length; i++) {
    const joined = list[i].joined && list[i + 1];
    const read = (seg: Segment) => {
      const source = sourceOf(seg), key = ctx.key(source), out = readSegment(seg, ctx).map((r, n): TypedRow => ({ ...r, key: n ? `${key}/${n}` : key }));
      seen.set(source, (seen.get(source) ?? 0) + 1);
      return out;
    };
    const made = joined ? [...read(list[i]), ...read({ ...list[++i], asked: true })] : read(list[i]);
    if (made.length > 1 && made.some((r) => r.unsure || joined)) {
      const group = { text: (list[i].asked ? '? ' : '') + (joined ? `${list[i - 1].raw} ${list[i].raw}` : list[i].raw), size: made.length };
      for (const r of made) r.group = group;
    }
    rows.push(...made);
  }
  return rows.some((r) => r.state !== 'NONE') ? rows : null;
}

/** Satırların kutuda kalacak yazısı. */
export const leftText = (rows: readonly TypedRow[]) => {
  const whole = (r: TypedRow) => r.group && rows.filter((x) => x.group === r.group).length === r.group.size;
  return rows.filter((r, i) => !whole(r) || rows.findIndex((x) => x.group === r.group) === i).map((r) => (whole(r) ? r.group!.text : r.source)).join(', ');
};
