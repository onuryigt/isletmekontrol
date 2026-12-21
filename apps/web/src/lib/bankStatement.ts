/**
 * Banka ekstresi içe aktarma sihirbazının saf işlevleri. Dosya tarayıcıda
 * `readSheetFile` ile okunur; burada başlık satırı bulunur, sütunlar tahmin
 * edilir, Türkçe sayı ve tarih biçimleri çözülür ve sunucuya gidecek
 * satırlar (`rows[]`) ile satır bazında hata listesi üretilir.
 *
 * Bankalar dosyanın üstüne hesap bilgisi (hesap no, dönem, müşteri adı)
 * yazar; başlık ilk 15 satır içinde aranır. Tutar tek sütunda (+ giriş,
 * − çıkış) ya da ayrı Borç / Alacak sütunlarında olabilir: borç çıkıştır.
 */
import { type Cell, decodeText, guessDecimal, MAX_FILE_BYTES, parseCsv, readXlsx, SheetError, type Table } from './sheet';
import { looksLikeMt940, mt940ToTable } from './mt940';
import type { StatementRowInput } from './treasury';
import { t as translate, tx } from '../i18n';

export type StatementField =
  | 'date'
  | 'valueDate'
  | 'description'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'balance'
  | 'counterpartyIban'
  | 'counterpartyName'
  | 'reference';

export const STATEMENT_FIELDS: { key: StatementField; label: string; hint?: string }[] = [
  { key: 'date', label: tx('İşlem tarihi'), hint: tx('Zorunlu') },
  { key: 'valueDate', label: tx('Valör'), hint: tx('İşlem tarihi yoksa kullanılır') },
  { key: 'description', label: tx('Açıklama') },
  { key: 'amount', label: tx('Tutar (tek sütun)'), hint: tx('Eksi tutar çıkıştır') },
  { key: 'debit', label: tx('Borç (çıkış)'), hint: tx('Ayrı sütunlu ekstrede') },
  { key: 'credit', label: tx('Alacak (giriş)'), hint: tx('Ayrı sütunlu ekstrede') },
  { key: 'balance', label: tx('Bakiye') },
  { key: 'counterpartyIban', label: tx('Karşı IBAN'), hint: tx('Yoksa açıklamadaki IBAN aranır') },
  { key: 'counterpartyName', label: tx('Karşı taraf') },
  { key: 'reference', label: tx('Dekont / referans no') },
];

export type AmountMode = 'SINGLE' | 'SPLIT';
export type DateOrder = 'DMY' | 'YMD' | 'MDY';

export interface StatementMapping {
  /** Alan → sütun sırası (0 tabanlı). Aynı adlı iki başlık olabildiği için ad değil sıra tutulur. */
  columns: Partial<Record<StatementField, number>>;
  amountMode: AmountMode;
  decimal: ',' | '.';
  dateOrder: DateOrder;
}

export interface RowError {
  /** Okunan tablodaki satır (1 tabanlı, başlık satırı dahil sayılır). */
  line: number;
  message: string;
}

export interface BuildResult {
  rows: StatementRowInput[];
  /** rows[i] tablonun hangi satırından geldi (1 tabanlı): sunucunun atladığı satırı dosyada göstermek için. */
  lines: number[];
  errors: RowError[];
  /** Toplam, devir gibi işlem olmayan satırlar (hata sayılmaz). */
  ignored: number;
  inflow: number;
  outflow: number;
}

export const MAX_STATEMENT_ROWS = 5000;
export const HEADER_SEARCH_ROWS = 15;

// ---------------------------------------------------------------------------
// Dosya
// ---------------------------------------------------------------------------

/**
 * Tablonun bütün satırlarını en geniş satır kadar doldurur. `trimTable`
 * genişliği ilk dolu satırdan aldığı için banka dosyalarında (üstte iki
 * hücreli hesap bilgisi) sütunları keserdi; burada kesilmez.
 */
export function squareTable(table: Table): Table {
  const rows = table.filter((r) => r.some((c) => c !== null && String(c).trim() !== ''));
  const width = rows.reduce((w, r) => Math.max(w, r.reduce<number>((x, c, i) => (c === null || String(c).trim() === '' ? x : i + 1), 0)), 0);
  return rows.map((r) => {
    const out = r.slice(0, width).map((c) => (typeof c === 'string' ? (c.trim() === '' ? null : c.slice(0, 500)) : c));
    while (out.length < width) out.push(null);
    return out;
  });
}

type FileLike = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };

/** Ekstre dosyasını (CSV, TXT ya da XLSX) okur; dosya sunucuya gönderilmez. */
export async function readStatementFile(file: FileLike): Promise<Table> {
  if (file.size > MAX_FILE_BYTES) throw new SheetError(translate('Dosya 15 MB’tan büyük. Ekstreyi daha kısa bir tarih aralığıyla indirin.'));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (file.name.toLowerCase().endsWith('.xls') && !isZip) throw new SheetError(translate('Eski Excel biçimi (.xls) okunamıyor. Dosyayı Excel’de .xlsx ya da CSV olarak kaydedip yükleyin.'));
  if (!isZip) {
    // s-finans: MT940 (SWIFT) metin ekstresi; .sta, .940, .mt940 ya da .txt uzantılı olabilir.
    const text = decodeText(bytes);
    if (looksLikeMt940(text)) {
      try {
        return squareTable(mt940ToTable(text));
      } catch (e) {
        throw new SheetError(e instanceof Error ? e.message : translate('MT940 dosyası okunamadı.'));
      }
    }
    return squareTable(parseCsv(text));
  }
  return squareTable((await readXlsx(bytes)).table);
}

// ---------------------------------------------------------------------------
// Metin
// ---------------------------------------------------------------------------

export function normHeader(s: unknown): string {
  return String(s ?? '')
    .toLocaleLowerCase('tr')
    .replace(/i̇/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/â/g, 'a')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Alan → başlık kalıbı. Sıra önemli: IBAN addan, bakiye tutardan, valör tarihten önce denenir. */
const PATTERNS: [StatementField, RegExp][] = [
  ['counterpartyIban', /\biban\b/],
  ['balance', /\b(bakiye|balance|kalan)\b/],
  ['valueDate', /\b(valor|value date)\b/],
  ['date', /^(tarih|islem tarihi|islem tar|hareket tarihi|tarih saat|islem zamani|islem tarih saat|date|transaction date|posting date|kayit tarihi)$|\btarih/],
  ['reference', /\b(dekont|referans|ref|ref no|fis no|islem no|islem numarasi|reference|sira no|belge no)\b/],
  ['debit', /^(borc|borc tutari|borc tl|cikan|cikis|cikan tutar|para cikisi|debit|harcama)$/],
  ['credit', /^(alacak|alacak tutari|alacak tl|giren|giris|giren tutar|para girisi|credit)$/],
  ['amount', /^(tutar|islem tutari|tutar tl|islem tutari tl|miktar|amount|net tutar|hareket tutari)$|\btutar/],
  ['counterpartyName', /\b(karsi taraf|karsi hesap|gonderen|alici|unvan|counterparty|ad soyad|musteri adi)\b/],
  ['description', /\b(aciklama|aciklamalar|islem aciklamasi|detay|islem detayi|description|narrative|islem turu|islem)\b/],
];

function fieldOf(header: unknown): StatementField | null {
  const k = normHeader(header);
  if (!k) return null;
  for (const [f, re] of PATTERNS) if (re.test(k)) return f;
  return null;
}

/**
 * Başlık satırını ilk 15 satırda arar: en çok tanınan başlığı olan ve tarih
 * ile bir tutar sütunu (tutar ya da borç/alacak) içeren satır. Bulunamazsa -1.
 */
export function findHeaderRow(table: Table, limit = HEADER_SEARCH_ROWS): number {
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < Math.min(limit, table.length); i++) {
    const fields = new Set(table[i].map(fieldOf).filter(Boolean) as StatementField[]);
    const hasDate = fields.has('date') || fields.has('valueDate');
    const hasMoney = fields.has('amount') || fields.has('debit') || fields.has('credit');
    if (!hasDate || !hasMoney) continue;
    if (fields.size > bestScore) {
      best = i;
      bestScore = fields.size;
    }
  }
  return best;
}

/** Başlıklara (ve örnek satırlara) bakarak sütun eşlemesi önerir. */
export function guessStatementMapping(headers: Cell[], sample: Table = []): StatementMapping {
  const columns: Partial<Record<StatementField, number>> = {};
  headers.forEach((h, i) => {
    const f = fieldOf(h);
    if (f && columns[f] === undefined) columns[f] = i;
  });
  if (columns.date === undefined && columns.valueDate !== undefined) {
    columns.date = columns.valueDate;
    delete columns.valueDate;
  }
  const amountMode: AmountMode = columns.amount === undefined && (columns.debit !== undefined || columns.credit !== undefined) ? 'SPLIT' : 'SINGLE';
  const moneyCols = [columns.amount, columns.debit, columns.credit, columns.balance].filter((c): c is number => c !== undefined);
  const values = sample.flatMap((r) => moneyCols.map((c) => r[c] ?? null));
  const dateCol = columns.date;
  const dates = dateCol === undefined ? [] : sample.map((r) => r[dateCol]);
  return { columns, amountMode, decimal: guessMoneyDecimal(values), dateOrder: guessDateOrder(dates) };
}

/** Binlik ayraçlı örneklerde de doğru tahmin: "1.234,56" → virgül, "1,234.56" → nokta. */
function guessMoneyDecimal(values: Cell[]): ',' | '.' {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const t = v.trim();
    const lc = t.lastIndexOf(',');
    const ld = t.lastIndexOf('.');
    if (lc >= 0 && ld >= 0) (lc > ld ? comma++ : dot++);
  }
  if (comma || dot) return dot > comma ? '.' : ',';
  return guessDecimal(values);
}

function guessDateOrder(values: Cell[]): DateOrder {
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const t = v.trim();
    if (/^\d{4}[-./]\d{1,2}[-./]\d{1,2}/.test(t)) return 'YMD';
    const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/.exec(t);
    if (m && Number(m[2]) > 12 && Number(m[1]) <= 12) return 'MDY';
  }
  return 'DMY';
}

// ---------------------------------------------------------------------------
// Sayı ve tarih
// ---------------------------------------------------------------------------

/**
 * Türkçe ya da İngilizce yazılmış tutarı kuruşa çevirir. Kabul edilenler:
 * "1.234,56", "-1.234,56", "1.234,56 TL", "(1.234,56)", "1.234,56-",
 * "₺1.234,56", "1,234.56", Excel sayısı (TL). Boşsa ya da okunamazsa null.
 */
export function parseMoney(cell: Cell, decimal: ',' | '.' = ','): number | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === 'number') return Number.isFinite(cell) ? Math.round(cell * 100) : null;
  let t = String(cell).trim();
  if (!t) return null;
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/\s|\u00a0|₺|TL|TRY|YTL/gi, '');
  // Bazı bankalar yönü sona yazar: "1.234,56-", "1.234,56 B" (borç), "1.234,56 A" (alacak).
  if (/[-−]$/.test(t)) {
    negative = !negative;
    t = t.slice(0, -1);
  } else if (/[Bb]$/.test(t) && /\d[Bb]$/.test(t)) {
    negative = !negative;
    t = t.slice(0, -1);
  } else if (/\d[Aa]$/.test(t)) t = t.slice(0, -1);
  if (/^[-−]/.test(t)) {
    negative = !negative;
    t = t.slice(1);
  } else if (t.startsWith('+')) t = t.slice(1);
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const lc = t.lastIndexOf(',');
  const ld = t.lastIndexOf('.');
  let dec: ',' | '.' | null = null;
  if (lc >= 0 && ld >= 0) dec = lc > ld ? ',' : '.';
  else if (lc >= 0) dec = (t.match(/,/g)!.length > 1 ? null : decimal === ',' || !/,\d{3}$/.test(t) ? ',' : null);
  else if (ld >= 0) dec = (t.match(/\./g)!.length > 1 ? null : decimal === '.' || !/\.\d{3}$/.test(t) ? '.' : null);
  const thousands = dec === ',' ? '.' : dec === '.' ? ',' : null;
  let n = t;
  if (thousands) n = n.split(thousands).join('');
  if (dec) n = n.replace(dec, '.');
  else n = n.replace(/[.,]/g, '');
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  const kurus = Math.round(Number(n) * 100);
  if (!Number.isFinite(kurus)) return null;
  return negative ? -kurus : kurus;
}

const pad = (n: number) => String(n).padStart(2, '0');

function validDay(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Excel seri günü (1900 sistemi) → YYYY-MM-DD. Saat kesri atılır. */
export function excelSerialToDay(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const dt = new Date(Math.round((Math.floor(serial) - 25569) * 86400000));
  return validDay(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Tarih hücresini YYYY-MM-DD'ye çevirir: "31.12.2026", "31/12/2026",
 * "31-12-26", "2026-12-31", "2026-12-31T10:20:00", "31.12.2026 14:05",
 * Excel seri günü (46022) ya da metin olarak seri gün ("46022").
 */
export function parseDay(cell: Cell, order: DateOrder = 'DMY'): string | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === 'number') return excelSerialToDay(cell);
  const t = String(cell).trim();
  if (!t) return null;
  if (/^\d{5}(\.\d+)?$/.test(t)) return excelSerialToDay(Number(t));
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (m) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{2}|\d{4})(?:\s.*)?$/.exec(t);
  if (m) {
    let y = Number(m[3]);
    if (m[3].length === 2) y += 2000;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return order === 'MDY' ? validDay(y, a, b) : validDay(y, b, a);
  }
  return null;
}

/** IBAN'ı boşluksuz büyük harfe çevirir; IBAN'a benzemiyorsa null. */
export function cleanIban(cell: Cell): string | null {
  if (cell === null || cell === undefined) return null;
  const v = String(cell).replace(/[\s-]+/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v) ? v : null;
}

/** Açıklamanın içindeki TR IBAN (boşluklu da olabilir). */
export function ibanInText(text: string): string | null {
  const m = /TR\s?\d{2}(?:\s?[0-9A-Z]){22}/i.exec(text);
  return m ? cleanIban(m[0]) : null;
}

// ---------------------------------------------------------------------------
// Satırlar
// ---------------------------------------------------------------------------

const textCell = (c: Cell) => (c === null || c === undefined ? '' : typeof c === 'number' ? String(c) : c.trim());
const NON_TX = /^(toplam|genel toplam|ara toplam|devir|devreden|onceki bakiye|acilis bakiyesi|kapanis bakiyesi|donem sonu|bakiye)\b/;

/** Eşlemenin eksiği: içe aktarmadan önce gösterilir. */
export function mappingProblem(m: StatementMapping): string | null {
  if (m.columns.date === undefined) return translate('Tarih sütununu seçin.');
  if (m.amountMode === 'SINGLE' && m.columns.amount === undefined) return translate('Tutar sütununu seçin ya da ayrı Borç / Alacak düzenine geçin.');
  if (m.amountMode === 'SPLIT' && m.columns.debit === undefined && m.columns.credit === undefined) return translate('Borç ya da alacak sütunlarından en az birini seçin.');
  if (m.columns.description === undefined && m.columns.counterpartyName === undefined && m.columns.reference === undefined) return translate('Açıklama sütununu seçin.');
  return null;
}

/**
 * Başlıktan sonraki satırları sunucunun beklediği biçime çevirir. Boş
 * satırlar ve "Toplam / Devir" gibi işlem olmayan satırlar sessizce atlanır;
 * tarihi ya da tutarı okunamayan satırlar hata listesine girer.
 */
export function buildStatementRows(table: Table, headerIndex: number, m: StatementMapping): BuildResult {
  const out: BuildResult = { rows: [], lines: [], errors: [], ignored: 0, inflow: 0, outflow: 0 };
  const col = (r: Cell[], f: StatementField) => {
    const i = m.columns[f];
    return i === undefined ? null : (r[i] ?? null);
  };
  for (let i = headerIndex + 1; i < table.length; i++) {
    const r = table[i];
    const line = i + 1;
    if (!r.some((c) => c !== null && String(c).trim() !== '')) continue;
    const description = textCell(col(r, 'description'));
    const dateCell = col(r, 'date') ?? col(r, 'valueDate');
    const first = normHeader(textCell(dateCell) || description || textCell(r.find((c) => c !== null) ?? null));
    if (NON_TX.test(first) || (dateCell === null && NON_TX.test(normHeader(description)))) {
      out.ignored++;
      continue;
    }
    const date = parseDay(dateCell, m.dateOrder);
    if (!date) {
      out.errors.push({ line, message: dateCell === null ? translate('Tarih boş.') : translate('Tarih okunamadı: “{textCell}”.', { textCell: textCell(dateCell) }) });
      continue;
    }
    let amount: number | null;
    if (m.amountMode === 'SINGLE') {
      const raw = col(r, 'amount');
      amount = parseMoney(raw, m.decimal);
      if (amount === null) {
        out.errors.push({ line, message: raw === null ? translate('Tutar boş.') : translate('Tutar okunamadı: “{textCell}”.', { textCell: textCell(raw) }) });
        continue;
      }
    } else {
      const dRaw = col(r, 'debit');
      const cRaw = col(r, 'credit');
      const debit = parseMoney(dRaw, m.decimal);
      const credit = parseMoney(cRaw, m.decimal);
      if ((dRaw !== null && debit === null) || (cRaw !== null && credit === null)) {
        out.errors.push({ line, message: translate('Borç / alacak okunamadı: “{textCell}”.', { textCell: textCell(debit === null ? dRaw : cRaw) }) });
        continue;
      }
      amount = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
    }
    if (amount === 0) {
      out.errors.push({ line, message: translate('Tutar sıfır.') });
      continue;
    }
    const balanceRaw = col(r, 'balance');
    const balance = balanceRaw === null ? null : parseMoney(balanceRaw, m.decimal);
    const name = textCell(col(r, 'counterpartyName')) || null;
    const reference = textCell(col(r, 'reference')) || null;
    const iban = cleanIban(col(r, 'counterpartyIban')) ?? ibanInText(description);
    out.rows.push({
      date,
      description: (description || name || reference || translate('Açıklamasız işlem')).slice(0, 500),
      amount,
      balance,
      counterpartyIban: iban,
      counterpartyName: name ? name.slice(0, 200) : null,
      reference: reference ? reference.slice(0, 100) : null,
    });
    out.lines.push(line);
    if (amount > 0) out.inflow += amount;
    else out.outflow += -amount;
  }
  if (out.rows.length > MAX_STATEMENT_ROWS) {
    out.errors.unshift({ line: out.lines[MAX_STATEMENT_ROWS], message: translate('Bir dosyada en çok {MAX_STATEMENT_ROWS} satır aktarılabilir; dosyayı tarih aralığına bölün.', { MAX_STATEMENT_ROWS }) });
  }
  return out;
}

/** Sütun seçicisinde gösterilen ad: "C · Açıklama". */
export function columnLabel(headers: Cell[], i: number): string {
  let n = i;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  const h = textCell(headers[i] ?? null);
  return h ? `${letters} · ${h}` : letters;
}
