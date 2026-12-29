/**
 * JSON ya da HTML faturadan taslak. CSV ve metinle aynı sütun adları, aynı sayı okuma ve aynı şüphe
 * işaretleri kullanılır (bkz. text-invoice.ts). Dışarı bağlanmaz, kredi harcamaz, sayfadaki kodu çalıştırmaz.
 */
import {
  AMOUNTS, amountTitles, bestTable, Cells, Column, columnOf, decodeText, draftFromText, draftOf, HEAD, headFromLines, headReader, isFirm, isSummary, key,
  MANY_DOCUMENTS, MAX_ROWS, MAX_TEXT_BYTES, NO_LINES, PARTY, Party, partyOf, RawLine, tableLines, TextInvoiceError, TOO_BIG,
} from './text-invoice';
import type { InvoiceDraft } from './ubl';

/** Sayfa HTML mi: e-Fatura XML de `<` ile başlar, ilk etikete bakılır. */
export function isHtml(buf: Buffer): boolean {
  const start = buf.subarray(0, 4096).toString('utf8').replace(/^(?:\uFEFF|\s|<\?[^>]*>|<!--[\s\S]*?-->)*/, '');
  return /^<(?:!doctype\s+html|(?:html|head|body|meta|title|style|table|div|section|p|h[1-3]|center|font)[\s>])/i.test(start);
}

/** Dosyanın yazısı; ikili dosyada null. Etiket yoğunluğu eski kodlamalı HTML'i ikili dosya gibi göstermesin. */
export const textOf = (buf: Buffer): string | null => decodeText(buf) ?? (isHtml(buf) && !buf.includes(0) ? new TextDecoder('windows-1254').decode(buf) : null);

export function draftFromFile(buf: Buffer): InvoiceDraft {
  if (buf.length > MAX_TEXT_BYTES) throw new TextInvoiceError(TOO_BIG);
  const text = textOf(buf)?.replace(/^\uFEFF/, '').trim();
  if (text && (isHtml(buf) || isHtml(Buffer.from(text.slice(0, 4096))))) return draftFromHtml(text);
  if (text && /^[{[]/.test(text)) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return draftFromText(buf);
    }
    return draftFromJson(data);
  }
  return draftFromText(buf);
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const MAX_DEPTH = 8;
const words = (k: string) => k.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2');
const GROSS = /^(is )?(kdv dahil( mi)?|(vat|tax) included|(prices )?includes? (vat|tax))$/;
/** Başka nesnenin içinde tek başına anlam taşımayan adlar (`tax.name`, `payment.amount`). */
const GENERIC: Column[] = ['productName', 'sellerCode', 'lineTotal'];
const NUMERIC: Column[] = [...AMOUNTS, 'quantity', 'vatRate', 'discountRate'];

function columnFor(parent: string, name: string): Column | null {
  if (!parent) return columnOf(name);
  const joined = columnOf(`${parent} ${name}`);
  if (joined) return joined;
  const owner = columnOf(parent);
  const word = key(name);
  if (owner && (/^(value|deger)$/.test(word) || (/^(amount|tutar)$/.test(word) && AMOUNTS.includes(owner)))) return owner;
  const alone = columnOf(name);
  return alone && (owner === 'productName' || !GENERIC.includes(alone)) ? alone : null;
}

/**
 * Nesnenin tanınan alanları; sığ olan önce gelir. İçindeki diziler (kalemler, ödemeler) sayılmaz.
 * Ad ve vergi numarası yalnız satıcının nesnesindeyse ya da alan adı satıcıyı söylüyorsa alınır; adı tanınmayan
 * nesnedeki numara alıcının olabilir.
 */
function fields(node: Obj, title = ''): { cells: Cells; gross: boolean } {
  const cells: Cells = {};
  let gross = false;
  let level: [string, Obj, Party | null][] = [['', node, partyOf(title)]];
  for (let depth = 0; level.length && depth < MAX_DEPTH; depth += 1) {
    const next: [string, Obj, Party | null][] = [];
    for (const [parent, obj, side] of level) {
      const labels = Object.entries(obj).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k]) => words(k));
      const sides = labels.map((l) => (PARTY.includes(columnOf(l)!) || partyOf(l) === 'BUYER' ? partyOf(l) : null));
      const own = side ?? (!sides.includes('BUYER') && (sides.includes('SELLER') || (!parent && labels.some(isFirm))) ? 'SELLER' : null);
      for (const [k, v] of Object.entries(obj)) {
        const name = words(k);
        if (isObj(v)) {
          const inner = partyOf(name) ?? side;
          if (inner !== 'BUYER' || (side === 'BUYER' && !partyOf(name))) next.push([name, v, inner]);
        } else if (v === true) gross ||= GROSS.test(key(name));
        else if (typeof v === 'string' || (typeof v === 'number' && Math.abs(v) < 1e15)) {
          const column = columnFor(parent, name);
          if (column && PARTY.includes(column) && (partyOf(name) ?? own) !== 'SELLER') continue;
          // JSON sayısının ondalığı bellidir: `1.125` bin yüz yirmi beş diye okunmasın.
          const cell = typeof v === 'number' && column && NUMERIC.includes(column) ? v.toFixed(6) : String(v).trim();
          if (column && cell) cells[column] ??= cell;
        }
      }
    }
    level = next;
  }
  return { cells, gross };
}

interface Owner { name: string; obj: Obj }
interface ItemList {
  path: string;
  lines: { cells: Cells; gross: boolean }[];
  /** Listeyi taşıyan nesneler, yakından uzağa. */
  owners: Owner[];
  score: number;
}

function itemLists(node: unknown, path: string, owners: Owner[], out: ItemList[], name = '') {
  if (owners.length > MAX_DEPTH || path.length > 1_000) return;
  if (Array.isArray(node)) {
    const lines = node.slice(0, MAX_ROWS).filter(isObj).map((l) => fields(l));
    const columns = new Set(lines.flatMap((l) => Object.keys(l.cells)));
    // Ad ve tutar tek başına kalem değildir: ödeme ya da vergi dökümü de böyledir.
    if (columns.has('productName') && ['quantity', 'unitPrice', 'grossPrice'].some((c) => columns.has(c))) out.push({ path, lines, owners, score: columns.size });
    for (const v of node.slice(0, MAX_ROWS)) if (isObj(v)) itemLists(v, `${path}[]`, owners, out, name);
  } else if (isObj(node)) {
    for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') itemLists(v, `${path}.${k}`, [{ name, obj: node }, ...owners], out, words(k));
  }
}

export function draftFromJson(data: unknown): InvoiceDraft {
  const lists: ItemList[] = [];
  itemLists(data, '', [], lists);
  const top = lists.reduce<ItemList | null>((best, l) => (!best || l.score > best.score ? l : best), null);
  if (!top) throw new TextInvoiceError(NO_LINES);
  const same = lists.filter((l) => l.path === top.path);
  const heads = same.map((l) => {
    const head: Cells = {};
    let gross = false;
    for (const owner of l.owners) {
      const f = fields(owner.obj, owner.name);
      gross ||= f.gross;
      for (const c of HEAD) if (f.cells[c] !== undefined) head[c] ??= f.cells[c];
      // Belgenin kendi `total` alanı; kalemlerle tutmazsa taslak zaten uyarır.
      if (f.cells.lineTotal !== undefined) head.expectedTotal ??= f.cells.lineTotal;
    }
    return { head, gross };
  });
  // Aynı belgenin gruplanmış kalemleri birleşir; belge bilgisi farklıysa bunlar ayrı faturalardır.
  if (new Set(heads.map((h) => JSON.stringify(HEAD.map((c) => h.head[c] ?? null)))).size > 1) throw new TextInvoiceError(MANY_DOCUMENTS);
  const { head, gross } = heads[0];
  const raw: RawLine[] = same.flatMap((l) => l.lines).map((l) => {
    const { unitPrice, lineTotal, ...cells } = l.cells;
    const row: Cells = gross || l.gross ? { grossPrice: unitPrice, grossTotal: lineTotal, ...cells } : { unitPrice, lineTotal, ...cells };
    return { cells: { ...row, productName: row.productName ?? '' } };
  }).filter((l) => !isSummary(l.cells));
  headFromLines(head, raw);
  return draftOf(head, raw);
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", euro: '€', pound: '£', dollar: '$', percnt: '%',
  uuml: 'ü', Uuml: 'Ü', ouml: 'ö', Ouml: 'Ö', ccedil: 'ç', Ccedil: 'Ç', scedil: 'ş', Scedil: 'Ş', gbreve: 'ğ', Gbreve: 'Ğ', imath: 'ı', Idot: 'İ',
};
const plain = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const SKIP = /^(script|style|noscript|template|title|svg)$/;
const BLOCK = /^(br|p|div|li|ul|ol|h[1-6]|section|article|header|footer|address|hr|dt|dd|center)$/;

/** Sayfanın yazısı belge sırasıyla: her tablo kendi satırlarıyla, tablo dışı her satır tek hücreyle. */
function htmlBlocks(html: string): string[][][] {
  interface Open { rows: string[][]; row: string[] | null; cell: string | null; span: number }
  const blocks: string[][][] = [];
  const open: Open[] = [];
  let line = '';
  const flush = () => {
    if (line.trim() && blocks.length < MAX_ROWS) blocks.push([[oneLine(plain(line))]]);
    line = '';
  };
  const endCell = (t: Open) => {
    if (t.cell === null) return;
    t.row ??= [];
    t.row.push(plain(t.cell).split('\n').map(oneLine).filter(Boolean).join('\n'), ...Array<string>(t.span - 1).fill(''));
    t.cell = null;
  };
  const endRow = (t: Open) => {
    endCell(t);
    if (t.row?.some(Boolean) && t.rows.length < MAX_ROWS) t.rows.push(t.row);
    t.row = null;
  };
  const write = (s: string) => {
    const t = open.at(-1);
    if (!t) line += s;
    else if (t.cell !== null) t.cell += s;
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    write((lt < 0 ? html.slice(i) : html.slice(i, lt)).replace(/\s+/g, ' '));
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[lt + 1] ?? '')) {
      write('<');
      i = lt + 1;
      continue;
    }
    // Etiketin sonu: tırnak içindeki `>` sayılmaz.
    let end = lt + 1;
    for (let quote = ''; end < html.length && (quote || html[end] !== '>'); end += 1) {
      if (quote) quote = html[end] === quote ? '' : quote;
      else if (html[end] === '"' || html[end] === "'") quote = html[end];
    }
    const tag = html.slice(lt + 1, end);
    i = end + 1;
    const [, close, rawName] = tag.match(/^(\/?)([a-z][a-z0-9]*)/i) ?? [];
    if (!rawName) continue;
    const name = rawName.toLowerCase();
    if (!close && SKIP.test(name) && !tag.endsWith('/')) {
      const after = new RegExp(`</${name}`, 'gi');
      after.lastIndex = i;
      const stop = after.exec(html);
      if (!stop) break;
      i = stop.index;
      continue;
    }
    const t = open.at(-1);
    if (name === 'table') {
      if (!close) {
        flush();
        const rows: string[][] = [];
        if (blocks.length < MAX_ROWS) blocks.push(rows);
        open.push({ rows, row: null, cell: null, span: 1 });
      } else if (t) {
        endRow(t);
        open.pop();
      }
    } else if (t && name === 'tr') endRow(t);
    else if (t && (name === 'td' || name === 'th')) {
      endCell(t);
      if (!close) {
        t.cell = '';
        t.span = Math.min(Math.max(Number(tag.match(/\bcolspan\s*=\s*["']?(\d{1,3})/i)?.[1] ?? 1), 1), 50);
      }
    } else if (BLOCK.test(name)) {
      if (t) write('\n');
      else flush();
    }
  }
  flush();
  for (const t of open) endRow(t);
  return blocks;
}

function draftFromHtml(html: string): InvoiceDraft {
  const blocks = htmlBlocks(html);
  const tables = blocks.map((rows) => rows.map((r) => r.map(oneLine)));
  const top = bestTable(tables);
  if (!top) throw new TextInvoiceError(NO_LINES);

  const raw: RawLine[] = [];
  const reader = headReader();
  const layout = JSON.stringify(top.columns);
  for (const [i, rows] of tables.entries()) {
    // Sayfa sonunda bölünen kalem tablosu aynı başlıkla sürer.
    const own = rows === top.rows ? top : bestTable([rows]);
    if (own && JSON.stringify(own.columns) === layout) {
      const read = tableLines(own);
      raw.push(...read.raw);
      read.rest.forEach(reader.read);
      continue;
    }
    if (rows.length > 1) reader.section();
    for (const row of blocks[i]) {
      if (row.some((c) => c.includes('\n'))) for (const c of row) for (const l of c.split('\n')) reader.read([l]);
      else reader.read(row);
    }
  }
  if (reader.documentNos.size > 1) throw new TextInvoiceError(MANY_DOCUMENTS);
  const head = reader.head();
  headFromLines(head, raw);
  return draftOf(head, raw, amountTitles(top));
}
