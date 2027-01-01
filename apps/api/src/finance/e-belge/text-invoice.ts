/**
 * CSV ya da düz metin faturadan taslak. Saf mantık: dışarı bağlanmaz, kredi harcamaz.
 *
 * İki yazım okunur:
 *  - Tablo: başlık satırı (ürün, miktar, birim, birim fiyat, KDV, iskonto, tutar, barkod, kod)
 *    ve altındaki satırlar; ayırıcı noktalı virgül, sekme, dikey çizgi ya da virgül.
 *  - Serbest satır: `Domates 5 kg x 40,00 TL KDV %1`.
 * Belge bilgisi `Fatura No: …` gibi satırlardan ya da tablodaki sütunlardan gelir.
 *
 * Okunamayan ya da iki türlü okunabilen değer tahmin edilip gizlenmez: `uncertainFields` ile işaretlenir.
 */
import { computeInvoice, normalizeTaxId, taxIdError } from '../ledger';
import { currencyCode, currencyWarning } from './document-currency';
import { type InvoiceDraft, type InvoiceDraftLine, VAT_ROUNDED } from './ubl';

export class TextInvoiceError extends Error {}

export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_ROWS = 5_000;
const MAX_LINES = 200;
const MAX_KURUS = 100_000_000_00;

export const NO_LINES = 'Dosyada fatura kalemi bulunamadı. Kalemleri ürün, miktar ve birim fiyat sütunlarıyla yazın ya da fotoğraf, PDF veya e-Fatura XML yükleyin.';
export const MANY_DOCUMENTS = 'Dosyada birden çok fatura numarası var. Her faturayı ayrı dosya olarak yükleyin.';
export const TOO_BIG = 'Metin dosyası en çok 1 MB olabilir.';

/** Metin dosyasıysa içeriği; ikili dosyaysa null. Eski Türkçe Windows kodlaması da okunur. */
export function decodeText(buf: Buffer): string | null {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return new TextDecoder(buf[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf).replace(/\0/g, ''); // Veritabanı NUL saklamaz.
  let control = 0;
  for (const b of buf.subarray(0, 4096)) {
    if (b === 0) return null;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) control += 1;
  }
  if (control) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Çok baytlı ikili dosyayı metin sanmamak için yalnız harf ağırlıklı içerik kabul edilir.
    const text = new TextDecoder('windows-1254').decode(buf);
    const plain = text.match(/[\p{L}\p{N}\s.,;:|%/()"'-]/gu)?.length ?? 0;
    return plain / text.length > 0.9 ? text : null;
  }
}

const SIGNATURES: [string, (b: Buffer) => boolean][] = [
  ['Excel ya da Word', (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])) || b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))],
  ['GIF', (b) => b.toString('ascii', 0, 4) === 'GIF8'],
  ['HEIC', (b) => b.toString('ascii', 4, 8) === 'ftyp'],
  ['RTF', (b) => b.toString('ascii', 0, 5) === '{\\rtf'],
];
/** Okunmayan ama tanınan dosya türünün adı. */
export const refusedKind = (buf: Buffer): string | null => SIGNATURES.find(([, is]) => is(buf))?.[0] ?? null;

export const key = (v: string) =>
  v
    .toLocaleLowerCase('tr-TR')
    .replace(/[ıİ]/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();

export type Column = 'productName' | 'quantity' | 'unit' | 'unitPrice' | 'grossPrice' | 'vatRate' | 'discount' | 'discountRate' | 'lineTotal' | 'grossTotal' | 'barcode' | 'sellerCode' | 'documentNo' | 'documentDate' | 'dueDate' | 'supplierName' | 'supplierTaxId' | 'currency' | 'expectedTotal';
const NAMES: Record<Column, string[]> = {
  productName: ['urun', 'urun adi', 'urun hizmet', 'mal hizmet', 'mal hizmet cinsi', 'malzeme', 'malzeme adi', 'stok adi', 'kalem', 'aciklama', 'ad', 'cinsi', 'product', 'product name', 'item', 'item name', 'name', 'description'],
  quantity: ['miktar', 'miktari', 'adet', 'adedi', 'quantity', 'qty'],
  unit: ['birim', 'birimi', 'olcu birimi', 'unit', 'uom'],
  unitPrice: ['birim fiyat', 'birim fiyati', 'b fiyat', 'fiyat', 'fiyati', 'birim fiyat tl', 'fiyat tl', 'kdv haric birim fiyat', 'kdv haric fiyat', 'unit price', 'price'],
  grossPrice: ['kdv dahil birim fiyat', 'kdv dahil fiyat', 'birim fiyat kdv dahil', 'fiyat kdv dahil', 'gross price'],
  vatRate: ['kdv', 'kdv %', '% kdv', 'kdv orani', 'kdv orani %', 'vat', 'vat %', 'vat rate', 'tax rate'],
  discount: ['iskonto', 'iskonto tutari', 'indirim', 'indirim tutari', 'discount'],
  discountRate: ['iskonto %', '% iskonto', 'iskonto orani', 'iskonto orani %', 'iskonto yuzdesi', 'indirim %', '% indirim', 'indirim orani', 'indirim orani %', 'discount %', 'discount rate'],
  lineTotal: ['tutar', 'tutari', 'satir tutari', 'mal hizmet tutari', 'net tutar', 'toplam', 'tutar tl', 'amount', 'line total', 'total'],
  grossTotal: ['kdv dahil tutar', 'kdv dahil toplam', 'tutar kdv dahil', 'toplam kdv dahil'],
  barcode: ['barkod', 'barkod no', 'barcode', 'ean', 'gtin'],
  sellerCode: ['kod', 'urun kodu', 'stok kodu', 'malzeme kodu', 'sku', 'code'],
  documentNo: ['fatura no', 'fatura numarasi', 'belge no', 'belge numarasi', 'fis no', 'invoice no', 'invoice number'],
  documentDate: ['fatura tarihi', 'belge tarihi', 'tarih', 'duzenleme tarihi', 'issue date', 'invoice date', 'date'],
  dueDate: ['vade', 'vade tarihi', 'son odeme tarihi', 'due date'],
  supplierName: ['tedarikci', 'tedarikci adi', 'satici', 'satici adi', 'firma', 'firma adi', 'unvan', 'unvani', 'gonderen', 'supplier', 'supplier name', 'seller', 'seller name', 'vendor', 'vendor name'],
  supplierTaxId: ['vkn', 'tckn', 'vkn tckn', 'vergi no', 'vergi numarasi', 'vergi kimlik no', 'tax id', 'tax number', 'supplier tax id', 'supplier tax number', 'supplier vkn', 'seller tax id', 'vendor tax id'],
  currency: ['para birimi', 'doviz', 'doviz cinsi', 'currency'],
  expectedTotal: ['genel toplam', 'odenecek tutar', 'odenecek toplam', 'vergiler dahil toplam', 'fatura toplami', 'grand total', 'payable amount', 'amount due'],
};
const COLUMN_OF = new Map(Object.entries(NAMES).flatMap(([c, names]) => names.map((n) => [n, c as Column] as const)));
/** Başlıktaki para birimi (`Birim Fiyat (USD)`) sütunun adından sayılmaz; `currencyIn` ayrıca okur. */
export const columnOf = (v: string) => COLUMN_OF.get(key(v)) ?? COLUMN_OF.get(key(v).replace(/ (tl|try|trl|usd|eur|euro|gbp|chf)$/, '')) ?? null;
export const AMOUNTS: Column[] = ['unitPrice', 'grossPrice', 'discount', 'lineTotal', 'grossTotal', 'expectedTotal'];
export const HEAD: Column[] = ['documentNo', 'documentDate', 'dueDate', 'supplierName', 'supplierTaxId', 'currency', 'expectedTotal'];

/** Alıcının (bizim) ya da teslimatın bilgisini açan başlık ve alan adları. */
const BUYER = /(^| )(alici\w*|musteri\w*|sayin|siparis (veren|eden)|muhatap|(nihai )?tuketici|fatura (edilen|kesilen|adres\w*)|teslim (alan|alici|edilen|adresi|yeri)|teslimat\w*|sevk\w*|buyer|customer|client|receiver|recipient|consignee|bill(ed|ing)?( to)?|ship(ping|ped)?( to)?|deliver\w*)( |$)/;
const SELLER = /(^| )(satici\w*|tedarikci\w*|gonderen|gonderici|duzenleyen|seller|supplier|vendor|issuer)( |$)/;
export type Party = 'SELLER' | 'BUYER';
/** Başlığın ya da alan adının gösterdiği taraf; belli değilse null. */
export function partyOf(label: string): Party | null {
  const k = key(label);
  if (/(^| )musteri hizmet/.test(k)) return null;
  return BUYER.test(k) ? 'BUYER' : SELLER.test(k) ? 'SELLER' : null;
}
/** Kime ait olduğu tek başına anlaşılmayan ad; başka tarafın altında yazmıyorsa satıcınındır. */
export const isFirm = (label: string) => /^firma( adi)?$/.test(key(label));
export const PARTY: Column[] = ['supplierName', 'supplierTaxId'];

/** `Ad: değer` hücresini ikiye böler. */
const split = (cell: string): { text: string; label: boolean }[] => {
  const at = cell.indexOf(':');
  return at < 0 ? [{ text: cell.trim(), label: false }] : [{ text: cell.slice(0, at).trim(), label: true }, { text: cell.slice(at + 1).trim(), label: false }];
};
/** Satıcının bölümünde geçebilen adres ve iletişim satırları; tanınmayan başka satır yeni bir bölümün başlığı olabilir. */
const CONTACT = /^(vergi dairesi|v d|adres\w*|address|tel|telefon\w*|phone|gsm|cep|faks|fax|e posta|eposta|e mail|email|mail|web\w*|https?|mersis\w*|ticaret sicil\w*|sicil no|iban|banka|il|ilce|ulke|posta kodu)( no| numarasi)?$/;
const PLACE = /(^| )(mah|mahallesi|cad|caddesi|cd|sok|sokak|sokagi|sk|bulvari|blv|kat|daire|apt|sitesi|osb|organize sanayi|vergi dairesi|v d|street|road|avenue)( |$)|(^| )no \d|(^| )\d{5}( |$)|^www /;
/** Şirket adı: satıcı başlığının altında etiketsiz duran yazı ancak böyleyse satıcının adı sayılır, yoksa başka bir başlık olabilir. */
const COMPANY = /(^| )(ltd|limited|sti|sirketi|a s|anonim|san|sanayi|tic|ticaret|koop\w*|holding|inc|llc|gmbh|corp)( |$)/;
/** Tanınan alan, adres, iletişim ya da harfsiz değer. */
const known = (label: string) => !!columnOf(label) || CONTACT.test(key(label)) || !/\p{L}/u.test(label);

/**
 * Satır satır belge bilgisi. Satıcının adı ve vergi numarası yalnız dayanağı varsa yazılır: satıcı başlığının altında,
 * satıcı adını taşıyan alanda ya da alıcının numarası ayrıca yazılıysa ondan önceki tek numarada. Yanlış tarafı seçmek
 * boş bırakmaktan kötüdür.
 */
export function headReader() {
  const head: Cells = {};
  const documentNos = new Set<string>();
  const seller = new Set<string>();
  const unknown = new Set<string>();
  const buyer = new Set<string>();
  /** `OTHER`: satıcı başlığından sonra kimin olduğu bilinmeyen bölüm; oradaki numara hiçbir tarafa yazılmaz. */
  let side: Party | 'OTHER' | null = null;
  let named = false;
  /** Satıcı başlığının sütunu: sağındaki sütunda duran numara başka tarafın olabilir. */
  let column = -1;
  /** Satıcının bölümünde adından sonra gelen tanınmayan ilk yazı bölümü kapatır. */
  const foreign = (cells: string[]) => {
    const parts = cells.filter((c) => !PLACE.test(key(c)) && !c.includes('@')).flatMap(split).filter((p) => p.text);
    for (let i = 0; i < parts.length; i += 1) {
      const { text, label } = parts[i];
      const next = parts[i + 1]?.text;
      if (partyOf(text) === 'SELLER' || isFirm(text)) {
        if (!next || known(next)) continue;
        named = true;
        i += 1; // Satıcının adı.
      } else if (known(text)) {
        if (/\p{L}/u.test(text)) i += 1; // Alanın değeri.
      } else if (label || named || !COMPANY.test(key(text))) return true;
      else named = true;
    }
    return false;
  };
  return {
    documentNos,
    /** Yeni bölüm: önceki satıcı başlığı artık geçerli sayılmaz. */
    section() { if (side === 'SELLER') side = null; },
    read(cells: string[]) {
      const labels = cells.map((c) => c.replace(/:.*$/s, ''));
      const sides = new Set(labels.map(partyOf));
      if (sides.has('BUYER')) side = 'BUYER';
      else if (sides.has('SELLER') || (side !== 'BUYER' && side !== 'OTHER' && labels.some(isFirm))) {
        if (side !== 'SELLER') named = false;
        side = 'SELLER';
      }
      const at = labels.findIndex((l) => partyOf(l) === 'SELLER' || isFirm(l));
      if (at >= 0) column = at;
      if (side === 'SELLER' && foreign(cells)) side = 'OTHER';
      for (const [c, v, label, cell] of headPairs(cells)) {
        if (!PARTY.includes(c)) {
          head[c] ??= v;
          if (c === 'documentNo' && /^(fatura|invoice)/.test(key(cells.join(' ')))) documentNos.add(v);
          continue;
        }
        const beside = side === 'SELLER' && at < 0 && cell > column;
        const owner = partyOf(label) ?? (beside ? 'OTHER' : side);
        if (c === 'supplierName') {
          if (owner === 'SELLER') head.supplierName ??= v;
        } else if (owner !== 'OTHER') (owner === 'SELLER' ? seller : owner === 'BUYER' ? buyer : unknown).add(v);
      }
    },
    head(): Cells {
      const found = seller.size ? seller : buyer.size ? new Set([...unknown].filter((v) => !buyer.has(v))) : new Set<string>();
      // Birden çok vergi numarasının hangisi satıcının belli değilse hiçbiri yazılmaz.
      if (found.size === 1) head.supplierTaxId = [...found][0];
      return head;
    },
  };
}

/** Tırnaklı alanları ayıran satır bölücü (tırnak içinde satır sonu desteklenir). */
function table(text: string, sep: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === sep || c === '\n') {
      rows[rows.length - 1].push(cell.trim());
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  rows[rows.length - 1].push(cell.trim());
  return rows;
}

type Decimal = 'COMMA' | 'DOT' | null;
const NUMBER = /-?\d[\d.,\s]*/;

/** Sayı ve iki türlü okunabildiği için şüpheli mi (`1.250` bin iki yüz elli ya da 1,25). */
function number(v: string | undefined, style: Decimal): { value: number; doubtful: boolean } | null {
  const raw = v?.match(NUMBER)?.[0].replace(/\s/g, '').replace(/[.,]$/, '');
  if (!raw) return null;
  const comma = raw.lastIndexOf(',');
  const dot = raw.lastIndexOf('.');
  let decimal = -1;
  let doubtful = false;
  if (comma >= 0 && dot >= 0) decimal = Math.max(comma, dot);
  else if (comma >= 0 || dot >= 0) {
    const at = Math.max(comma, dot);
    const mark = comma >= 0 ? 'COMMA' : 'DOT';
    const grouped = /^-?\d{1,3}([.,]\d{3})+$/.test(raw);
    if (!grouped) decimal = at;
    else if (style === mark) decimal = raw.split(/[.,]/).length === 2 ? at : -1;
    else doubtful = !style;
  }
  const digits = (s: string) => s.replace(/[.,]/g, '');
  const value = Number(decimal < 0 ? digits(raw) : `${digits(raw.slice(0, decimal))}.${raw.slice(decimal + 1)}`);
  return Number.isFinite(value) ? { value, doubtful } : null;
}

/** Dosyanın ondalık yazımı: iki haneli kuruşu olan ilk yazım belirler. */
function decimalStyle(cells: string[]): Decimal {
  const comma = cells.some((c) => /\d,\d{1,2}(?!\d)/.test(c));
  const dot = cells.some((c) => /\d\.\d{1,2}(?![\d.])/.test(c) && !/\d{1,2}\.\d{1,2}\.\d{2,4}/.test(c));
  return comma ? 'COMMA' : dot ? 'DOT' : null;
}

const CURRENCY_MARK = /US\$|[$€£₺]|(?<!\p{L})(?:TL|TRY|TRL|USD|EURO?|GBP|CHF)(?!\p{L})/giu;
/** Tutarların yanında yazan para birimleri (`12,50 USD`, `€40`). */
const currencyIn = (cells: (string | undefined)[]): string[] =>
  [...new Set(cells.flatMap((c) => c?.match(CURRENCY_MARK) ?? []).map((m) => currencyCode(/^euro$/i.test(m) ? 'EUR' : m)).filter((c): c is string => !!c))];

function day(v: string | undefined): string | null {
  const iso = v?.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const tr = v?.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : tr ? [tr[3], tr[2].padStart(2, '0'), tr[1].padStart(2, '0')] : null;
  if (!parts) return null;
  const s = parts.join('-');
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

export type Cells = Partial<Record<Column, string>>;
export interface RawLine {
  cells: Cells;
  /** Satırda başlıktan çok hücre var: sütunlar kaymış olabilir (`40,00` virgülle ayrılmış dosyada). */
  shifted?: boolean;
}

const FREE_LINE = /^[-*•\d.)\s]*?(?<name>\p{L}.*?)\s+(?<qty>\d[\d.,]*)\s*(?<unit>\p{L}{1,12}\.?)?\s*[x×*@]\s*(?<price>(?:US\$|[$€£₺])?\s*\d[\d.,]*\s*(?:TL|TRY|USD|EURO?|GBP|CHF|[$€£₺])?)(?:.*?(?:KDV|VAT)\s*%?\s*(?<vat>\d{1,2}))?/iu;

export interface ItemTable {
  rows: string[][];
  at: number;
  columns: (Column | null)[];
}

/** Başlık satırında en çok bilinen sütunu veren tablo. */
export function bestTable(tables: Iterable<string[][]>): ItemTable | null {
  let best: (ItemTable & { score: number }) | null = null;
  for (const rows of tables) {
    for (const [at, row] of rows.slice(0, 50).entries()) {
      const columns = row.map(columnOf);
      const has = (c: Column) => columns.includes(c);
      if (!has('productName') || !(has('unitPrice') || has('grossPrice') || has('lineTotal') || has('grossTotal'))) continue;
      const score = new Set(columns.filter(Boolean)).size;
      if (!best || score > best.score) best = { rows, at, columns, score };
    }
  }
  return best;
}

/** `Fatura No: A1`, `Fatura No;A1` ya da `Fatura No;A1;Tarih;01.03.2027` satırındaki belge bilgisi. */
export function headPairs(cells: string[]): [Column, string, string, number][] {
  const parts = cells.flatMap((c, cell) => split(c).map((p) => ({ text: p.text, cell }))).filter((p) => p.text);
  const pairs: [Column, string, string, number][] = [];
  for (let i = 0; i + 1 < parts.length; i += 1) {
    const column = columnOf(parts[i].text);
    if (!column || !HEAD.includes(column)) continue;
    pairs.push([column, parts[i + 1].text, parts[i].text, parts[i].cell]);
    i += 1;
  }
  return pairs;
}

/** Belge bilgisi sütunlarda yineleniyorsa ilk satırdan alınır; birden çok fatura numarası reddedilir. */
export function headFromLines(head: Cells, raw: RawLine[]) {
  if (new Set(raw.map((r) => r.cells.documentNo).filter(Boolean)).size > 1) throw new TextInvoiceError(MANY_DOCUMENTS);
  for (const { cells } of raw) for (const c of HEAD) if (cells[c] !== undefined) head[c] ??= cells[c];
}

const SUMMARY = /^(toplam|total|subtotal|kdv|vat|tax|vergi|vergiler|matrah|matrahi|iskonto|indirim|discount|tevkifat|yekun)$/;
const SUMMARY_WORD = /^(hesaplanan|ara|genel|alt|net|brut|sub|grand|haric|dahil|mal|hizmet|odenecek|edilen|tevkif|otv|oiv|tutar|tutari|toplami|orani|amount|due|payable|ve|tl|try|usd|eur|gbp|%?\d*%?)$/;
/** Toplam ya da vergi satırı mı: adı yalnız bu sözcüklerden oluşur ve yanında tek sayı vardır (`Hesaplanan KDV;;;4,00`). */
export function isSummary(cells: Cells): boolean {
  const w = key(cells.productName ?? '').split(' ');
  if (!w.some((x) => SUMMARY.test(x)) || !w.every((x) => SUMMARY.test(x) || SUMMARY_WORD.test(x))) return false;
  return [cells.quantity, cells.unitPrice ?? cells.grossPrice, cells.lineTotal ?? cells.grossTotal].filter(Boolean).length < 2;
}

/** Tablonun kalemleri; kalem olmayan satırlar (`rest`) belge bilgisi taşıyabilir. */
export function tableLines({ rows, at, columns: named }: ItemTable): { raw: RawLine[]; rest: string[][] } {
  const raw: RawLine[] = [];
  const rest: string[][] = [];
  // Sütun başlığı "VKN" ise kimin olduğunu yanındaki sütunlar söyler.
  const sides = rows[at].map(partyOf);
  const sellerTable = !sides.includes('BUYER') && rows[at].some((c, i) => sides[i] === 'SELLER' || isFirm(c));
  // Satıcı sütunuyla numara arasına tanınmayan bir sütun girdiyse numara o sütundakinin olabilir.
  const owned = (i: number) => sellerTable && rows[at].some((c, n) => (sides[n] === 'SELLER' || isFirm(c)) && rows[at].slice(Math.min(n, i) + 1, Math.max(n, i)).every((v) => !v || known(v)));
  const columns = named.map((c, i) => (c && PARTY.includes(c) && sides[i] !== 'SELLER' && !owned(i) ? null : c));
  for (const [i, row] of rows.entries()) {
    if (i === at) continue;
    const cells: Cells = {};
    if (i > at) columns.forEach((c, n) => { if (c && row[n] && cells[c] === undefined) cells[c] = row[n]; });
    const item = cells.productName && !COLUMN_OF.has(key(cells.productName.replace(/:.*$/, ''))) && (cells.quantity ?? cells.unitPrice ?? cells.grossPrice ?? cells.lineTotal ?? cells.grossTotal);
    if (item && !isSummary(cells)) raw.push({ cells, shifted: row.slice(columns.length).some(Boolean) });
    else rest.push(row);
  }
  return { raw, rest };
}

/** Tutar sütunlarının başlıkları: para birimi orada yazabilir. */
export const amountTitles = ({ rows, at, columns }: ItemTable) => rows[at].filter((_, i) => columns[i] && AMOUNTS.includes(columns[i]!));

export function draftFromText(buf: Buffer): InvoiceDraft {
  if (buf.length > MAX_TEXT_BYTES) throw new TextInvoiceError(TOO_BIG);
  const text = decodeText(buf)?.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text) throw new TextInvoiceError(NO_LINES);

  const reader = headReader();
  const raw: RawLine[] = [];
  const found = bestTable([';', '\t', '|', ','].map((sep) => table(text, sep)));
  if (found) {
    const read = tableLines(found);
    read.rest.forEach(reader.read);
    raw.push(...read.raw);
  } else {
    for (const line of text.split('\n').slice(0, MAX_ROWS)) {
      const m = line.length <= 500 ? line.trim().match(FREE_LINE)?.groups : undefined;
      if (m) raw.push({ cells: { productName: m.name, quantity: m.qty, unit: m.unit, unitPrice: m.price, vatRate: m.vat } });
      else reader.read([line]);
    }
  }
  const head = reader.head();
  if (found) headFromLines(head, raw);
  return draftOf(head, raw, found ? amountTitles(found) : []);
}

/** Ham hücrelerden taslak; tutarlar burada sayıya döner, şüpheli olan işaretlenir. */
export function draftOf(head: Cells, raw: RawLine[], titles: string[] = []): InvoiceDraft {
  const amounts = [...raw.flatMap((r) => [r.cells.quantity, r.cells.unitPrice, r.cells.grossPrice, r.cells.discount, r.cells.lineTotal, r.cells.grossTotal]), head.expectedTotal].filter((c): c is string => !!c);
  const style = decimalStyle(amounts);
  const warnings: string[] = [];
  const uncertain = new Set<string>();
  const lines: InvoiceDraftLine[] = [];
  let skipped = 0;
  let fractional = false;
  for (const { cells, shifted } of raw) {
    const quantity = number(cells.quantity, style) ?? { value: 1, doubtful: true };
    const vat = number(cells.vatRate, style);
    const exactVat = vat && vat.value >= 0 && vat.value <= 100 ? Math.round((vat.value > 0 && vat.value < 1 ? vat.value * 100 : vat.value) * 100) / 100 : null; // 0,20 = %20
    const vatRate = exactVat === null ? null : Math.round(exactVat);
    const percent = number(cells.discountRate ?? (cells.discount?.includes('%') ? cells.discount : undefined), style);
    const rate = percent && percent.value > 0 && percent.value < 100 ? percent.value / 100 : 0;
    const discount = percent ? null : number(cells.discount, style);
    const gross = cells.grossPrice !== undefined || (cells.unitPrice === undefined && cells.lineTotal === undefined && cells.grossTotal !== undefined);
    const price = number(cells.unitPrice ?? cells.grossPrice, style);
    const total = number(gross ? cells.grossTotal : cells.lineTotal, style);
    const given = Math.max(0, Math.round((discount?.value ?? 0) * 100));
    const unitPrice = price ? price.value * 100 : total && quantity.value > 0 ? (total.value * 100) / (1 - rate) / quantity.value + given / quantity.value : null;
    const off = rate && unitPrice !== null ? Math.round(quantity.value * unitPrice * rate) : given;
    const name = cells.productName!.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!name || unitPrice === null || unitPrice < 0 || unitPrice > MAX_KURUS || quantity.value <= 0) {
      skipped += 1;
      continue;
    }
    if (lines.length >= MAX_LINES) continue;
    const at = `lines.${lines.length}`;
    if (quantity.doubtful) uncertain.add(`${at}.quantity`);
    if (price ? price.doubtful : total!.doubtful) uncertain.add(`${at}.unitPrice`);
    if (discount?.doubtful || (percent && !rate && percent.value !== 0)) uncertain.add(`${at}.discount`);
    // `5 KG`: birim ayrı sütunda değilse miktarın yanında yazar.
    const unit = cells.unit?.trim() || cells.quantity?.match(/\d\s*(\p{L}{1,12})\.?$/u)?.[1];
    if (!unit) uncertain.add(`${at}.unit`);
    if (vatRate === null || vatRate !== exactVat) uncertain.add(`${at}.vatRate`);
    if (vatRate !== exactVat) fractional = true;
    const line: InvoiceDraftLine = {
      productName: name,
      quantity: Math.round(quantity.value * 1000) / 1000,
      unit: (unit || 'Adet').slice(0, 20),
      unitPrice: Math.round(unitPrice * 100) / 100,
      vatRate: vatRate ?? 0,
      vatIncluded: gross,
      discount: off,
      barcode: cells.barcode?.slice(0, 64) ?? null,
      sellerCode: cells.sellerCode?.slice(0, 64) ?? null,
    };
    if (shifted) for (const f of ['quantity', 'unit', 'unitPrice', 'vatRate', 'discount']) uncertain.add(`${at}.${f}`);
    // Miktar × fiyat dosyadaki satır tutarını vermiyorsa iki alandan biri yanlış okunmuştur.
    if (price && total && Math.abs(Math.round(line.quantity * line.unitPrice) - line.discount - Math.round(total.value * 100)) > 100) for (const f of ['quantity', 'unitPrice']) uncertain.add(`${at}.${f}`);
    lines.push(line);
  }
  if (!lines.length) throw new TextInvoiceError(NO_LINES);
  if (raw.length - skipped > MAX_LINES) warnings.push(`Belgede ${raw.length} kalem var; ilk ${MAX_LINES} kalem aktarıldı.`);
  if (raw.some((r) => r.shifted)) warnings.push('Bazı satırlarda başlıktan çok sütun var; tutarlar kaymış olabilir. Ondalığı virgülle yazan dosyayı noktalı virgülle ayırın.');
  if (fractional) warnings.push(VAT_ROUNDED);
  if (skipped) warnings.push(`${skipped} kalem eksik bilgi yüzünden atlandı; belgeyle karşılaştırın.`);

  const documentNo = head.documentNo?.slice(0, 40) ?? null;
  const documentDate = day(head.documentDate);
  const supplierName = head.supplierName?.slice(0, 200) ?? null;
  const supplierTaxId = normalizeTaxId(head.supplierTaxId?.replace(/\D/g, ''))?.slice(0, 11) ?? null;
  // Yazılı para birimi yoksa tutarların yanındaki işarete bakılır; hiçbiri yoksa bilinmiyor (null) kalır, TL varsayılmaz.
  const marks = currencyIn([...raw.flatMap((r) => AMOUNTS.map((c) => r.cells[c])), ...titles, head.expectedTotal]);
  const currency = head.currency ? currencyCode(head.currency) : (marks.find((c) => c !== 'TRY') ?? marks[0] ?? null);
  if (!documentNo) uncertain.add('documentNo');
  if (!documentDate) uncertain.add('documentDate');
  if (!supplierName) uncertain.add('supplierName');
  if (!supplierTaxId || taxIdError(supplierTaxId)) uncertain.add('supplierTaxId');
  if ((head.currency && !currency) || marks.some((c) => c !== currency)) uncertain.add('currency');
  if (currency && currency !== 'TRY') warnings.push(currencyWarning(currency));
  const total = number(head.expectedTotal, style);
  const expectedTotal = total && total.value >= 0 ? Math.round(total.value * 100) : null;
  const gap = expectedTotal === null ? 0 : expectedTotal - computeInvoice(lines, { discount: 0 }).grandTotal;
  if (expectedTotal === null || total!.doubtful || Math.abs(gap) > 100) uncertain.add('expectedTotal');
  if (Math.abs(gap) > 100) warnings.push('Kalemlerden hesaplanan toplam belgedeki ödenecek tutardan farklı; kalemleri kontrol edin.');
  return {
    documentNo, documentDate, dueDate: day(head.dueDate), supplierName, supplierTaxId, isReturn: false, lines, expectedTotal,
    rounding: Math.abs(gap) <= 100 ? gap : 0, discount: 0, warnings, currency, exchangeRate: null, uncertainFields: [...uncertain],
  };
}
