// Sunucudaki apps/api/src/pos/printing/receipt-render.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * POS-6: fiş şablonu işleyicisi (saf mantık; veritabanına dokunmaz).
 *
 * `renderReceipt(kind, blocks, data, columns, settings)` şablon bloklarını ve
 * fiş verisini satır genişliğine (32/42/48) göre kırılmış `PrintDocument`
 * satırlarına çevirir; köprü ESC/POS'u bu satırlardan üretir.
 * `documentToText(doc)` aynı belgenin eş aralıklı metin hâlidir (sahte
 * sürücünün çıktısı, panel ön izlemesi, anlık görüntü testleri):
 *
 *  - 2/3 kat punto: harflerin arasına boşluk (genişlik iki/üç kat);
 *  - ters renk: köşeli parantezli bant `[ … ]`;
 *  - ayraç: satır boyu `-` (ya da `=`);
 *  - QR: `[QR] bağlantı`, barkod: `[BARKOD] numara`, logo: `[LOGO]`.
 *
 * Tutarlar kuruştur ve Türkçe biçimde yazılır ("1.234,50"); tarih ve saat
 * fiş verisindeki saat dilimindedir.
 */
import { DEFAULT_PRINT_SETTINGS, type PrintSettingsValues } from './print-settings';
import { moneyUnit, withSign } from './money-unit';
import type { BillReceiptData, KitchenReceiptData, LabelReceiptData, PrintDocument, PrintLine, ReceiptBlock, ReceiptDetail, ReceiptKind, ReportReceiptData } from './print-types';
import { escposSize } from './receipt-blocks';
import { reportWords } from './report-words';

export type ReceiptData = BillReceiptData | KitchenReceiptData | ReportReceiptData | LabelReceiptData;
export type RenderSettings = Pick<PrintSettingsValues, 'logoOnReceipt' | 'receiptNumber' | 'staffName' | 'notesOnBill' | 'kitchenSmallFont' | 'setMenuSingleLine' | 'taxTableOnBill'>;

// ---------------------------------------------------------------------------
// Biçimler
// ---------------------------------------------------------------------------

/** Kuruş → "1.234,50" (eksi işaretli). */
export function money(kurus: number): string {
  const sign = kurus < 0 ? '-' : '';
  const abs = Math.abs(Math.round(kurus));
  const lira = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${lira},${String(abs % 100).padStart(2, '0')}`;
}

/** Kuruş → "₺1.234,50"; başka birimde "€1.234,50". */
export const tl = (kurus: number, currency?: string | null) => withSign(money(Math.abs(kurus)), kurus < 0, currency);

/** Adet: 2 → "2", 1.5 → "1,5", 0.25 → "0,25". */
export function qty(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return String(r).replace('.', ',');
}

/** ISO → "13.12.2026 21:42" (verilen saat diliminde). */
export function dateTime(iso: string, timeZone: string, withDate = true): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  }
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  const time = `${p('hour')}:${p('minute')}`;
  return withDate ? `${p('day')}.${p('month')}.${p('year')} ${time}` : time;
}

const bp = (rateBp: number) => qty(rateBp / 100);

export const ORDER_TYPE_LABEL: Record<string, string> = { DINE_IN: 'Masa', TAKEAWAY: 'Gel-al', DELIVERY: 'Paket' };

const typeText = (d: { orderType: string; typeName?: string | null }) => d.typeName || (ORDER_TYPE_LABEL[d.orderType] ?? d.orderType);

/** Mutfak fişinin bandı: iptal, zayi, tekrar … (boş: yeni sipariş). */
export const KITCHEN_BAND: Record<KitchenReceiptData['kind'], string> = {
  ORDER: '',
  RESEND: 'TEKRAR',
  VOID: 'İPTAL',
  WASTE: 'ZAYİ',
  CHANGE: 'DEĞİŞİKLİK',
  MOVE: 'MASA TAŞINDI',
  MERGE: 'MASA BİRLEŞTİ',
};

/** Metni sözcük sınırından `width` karaktere böler; sığmayan sözcük kesilir. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(1, width);
  const out: string[] = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let cur = '';
    for (let word of words) {
      while (word.length > w) {
        if (cur) {
          out.push(cur);
          cur = '';
        }
        out.push(word.slice(0, w));
        word = word.slice(w);
      }
      if (!word) continue;
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= w) cur += ` ${word}`;
      else {
        out.push(cur);
        cur = word;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Yazıcının kod sayfasındaki (CP857) ASCII dışı harfler; kodlayıcıdaki tabloyla aynıdır (`apps/kasa-ajani/src/yazdirma/escpos.js`). */
export const PAPER_LETTERS = 'ÇüéâäàåçêëèïîıÄÅÉæÆôöòûùİÖÜø£ØŞşáíóúñÑĞğ¿½¼¡«»ÁÂÀ©¢¥ãÃ¤ºªÊËÈ€ÍÎÏÌÓßÔÒõÕµ×ÚÛÙìÿ¯´±¾¶§÷°¨·¹³²';
const ON_PAPER = new Set([...PAPER_LETTERS, ...'‘’‚“”„–—']);
const NEAR_LETTER: Record<string, string> = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ʻ: "'", ʼ: "'", œ: 'oe', Œ: 'OE', ẞ: 'SS', '•': '*', '‹': "'", '›': "'", '\u2011': '-' };

/** Metnin kâğıda basılabilen hâli: tabloda olmayan harf işaretsiz karşılığına döner ("ż" → "z"); karşılığı da yoksa `null`. */
export function paperText(text: string): string | null {
  const prints = (c: string) => (c >= ' ' && c <= '~') || ON_PAPER.has(c);
  let out = '';
  for (const c of text.normalize('NFC')) {
    const near = prints(c) ? c : (NEAR_LETTER[c] ?? c.normalize('NFKD').replace(/\p{M}/gu, ''));
    if (!near || ![...near].every(prints)) return null;
    out += near;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Satır kurucu
// ---------------------------------------------------------------------------

interface Style {
  align?: PrintLine['align'];
  bold?: boolean;
  size?: 1 | 2 | 3;
  invert?: boolean;
  font?: 'A' | 'B';
}

/** Değer sütunları genişlerken ada bırakılan en az yer. */
const MIN_NAME = 8;

class Out {
  readonly lines: PrintLine[] = [];
  /** Tutarların toplanmadığı notu fişte bir kez yazılır. */
  mixedNoted = false;
  constructor(readonly columns: number) {}

  /** Bir satıra sığan karakter (punto ve ters bant hesaba katılır). */
  avail(s: Style = {}): number {
    return Math.max(4, Math.floor((this.columns - (s.invert ? 2 : 0)) / (s.size ?? 1)));
  }

  push(text: string, s: Style = {}) {
    const line: PrintLine = { text };
    if (s.align && s.align !== 'left') line.align = s.align;
    if (s.bold) line.bold = true;
    if (s.size && s.size > 1) line.size = s.size;
    if (s.invert) line.invert = true;
    if (s.font === 'B') line.font = 'B';
    this.lines.push(line);
  }

  text(text: string | null | undefined, s: Style = {}, indent = 0) {
    if (text === null || text === undefined || text === '') return;
    const pad = ' '.repeat(indent);
    for (const l of wrap(text, this.avail(s) - indent)) this.push(pad + l, s);
  }

  /** Sol metin + sağa yaslı değer (değer ilk satırda). */
  row(left: string, right: string, s: Style = {}, indent = 0) {
    const w = this.avail(s);
    const lw = Math.max(4, w - right.length - 1 - indent);
    const parts = wrap(left, lw);
    parts.forEach((p, i) => {
      const l = ' '.repeat(indent) + p;
      this.push(i === 0 ? l + ' '.repeat(Math.max(1, w - l.length - right.length)) + right : l, { ...s, align: 'left' });
    });
  }

  /**
   * Sabit genişlikli sütunlar; ilk sütun kalan yeri alır ve kırılır. Değer
   * kesilmez: sütununa sığmazsa o satırda sütun genişler, ada yer kalmazsa
   * değerler adın altına, sağa yaslı yazılır.
   */
  table(cells: string[], widths: number[], s: Style = {}) {
    const w = this.avail(s);
    const values = cells.slice(1);
    if (values.some((c, j) => c.length > widths[j])) {
      widths = widths.map((x, j) => Math.max(x, values[j].length));
      if (w - widths.reduce((a, x) => a + x + 1, 0) < MIN_NAME) {
        this.text(cells[0], { ...s, align: 'left' });
        for (const l of wrap(values.join(' '), w)) this.push(l.padStart(w), { ...s, align: 'left' });
        return;
      }
    }
    const fixed = widths.reduce((a, x) => a + x + 1, 0);
    const first = Math.max(4, w - fixed);
    const parts = wrap(cells[0], first);
    parts.forEach((p, i) => {
      let l = p.padEnd(first);
      if (i === 0) values.forEach((c, j) => (l += ' ' + c.padStart(widths[j])));
      this.push(l.trimEnd(), { ...s, align: 'left' });
    });
  }

  divider(char = '-') {
    this.lines.push({ kind: 'divider', char });
  }

  feed(n = 1) {
    for (let i = 0; i < n; i++) this.lines.push({ kind: 'feed' });
  }
}

const styleOf = (b: ReceiptBlock, over: Style = {}): Style => ({ align: b.align, bold: b.bold, invert: b.invert, size: escposSize(b.size), font: b.font === 'B' ? 'B' : 'A', ...over });
const opt = (b: ReceiptBlock, key: string, def = true) => (typeof b.options?.[key] === 'boolean' ? (b.options[key] as boolean) : def);
const optLines = (b: ReceiptBlock, key = 'lines'): string[] => (Array.isArray(b.options?.[key]) ? (b.options[key] as unknown[]).filter((x): x is string => typeof x === 'string') : []);
const optText = (b: ReceiptBlock, key: string) => (typeof b.options?.[key] === 'string' ? (b.options[key] as string).trim() : '');
const SPACE_FEEDS = { NONE: 0, SMALL: 1, MEDIUM: 2, LARGE: 3 } as const;

// ---------------------------------------------------------------------------
// Ana işleyici
// ---------------------------------------------------------------------------

/**
 * Bahşiş önerisi yalnız müşteriye ödemeden önce verilen hesapta basılır: ödeme
 * başlamışsa (kart yanıtı bekleniyorsa ya da sipariş internetten ödendiyse de)
 * ve paket siparişinde basılmaz.
 */
export const tipsAllowed = (d: Pick<BillReceiptData, 'kind' | 'paidTotal' | 'paymentStarted' | 'orderType'>) =>
  d.kind === 'BILL' && d.paidTotal === 0 && !d.paymentStarted && d.orderType !== 'DELIVERY';

export function renderReceipt(kind: ReceiptKind, blocks: ReceiptBlock[], data: ReceiptData, columns: number, settings: Partial<RenderSettings> = {}): PrintDocument {
  const cfg: RenderSettings = { ...pickRender(DEFAULT_PRINT_SETTINGS), ...settings };
  const cols = [32, 42, 48].includes(columns) ? columns : Math.min(64, Math.max(24, Math.round(columns) || 42));
  const out = new Out(cols);
  const kitchenLike = kind === 'KITCHEN' || kind === 'VOID' || kind === 'MOVE';
  // Bant kapalı olsa da iptal/zayi/tekrar bilgisi fişte kalır.
  if (kitchenLike) {
    const k = data as KitchenReceiptData;
    const band = blocks.find((b) => b.type === 'TICKET_BAND');
    const label = bandLabel(k);
    if ((!band || !band.enabled) && label) {
      out.text(label, { align: 'center', bold: true, size: 2, invert: true });
      out.feed();
    }
  }
  const itemBlocks = blocks.filter((b) => b.enabled && b.type === 'ITEMS');
  if (itemBlocks.some((b) => opt(b, 'mergeSame', false))) {
    if (kind === 'BILL') data = { ...(data as BillReceiptData), lines: mergeLines((data as BillReceiptData).lines) };
    else if (kitchenLike) data = { ...(data as KitchenReceiptData), items: mergeItems(data as KitchenReceiptData, itemBlocks.map((b) => optText(b, 'secondLanguage'))) };
  }
  const sections = kind === 'REPORT' ? (data as ReportReceiptData).sections : undefined;
  for (const b of sections ? sectionBlocks(blocks, sections) : blocks) {
    if (!b.enabled) continue;
    const before = out.lines.length;
    if (kind === 'BILL') renderBill(out, b, data as BillReceiptData, cfg);
    else if (kitchenLike) renderKitchen(out, b, data as KitchenReceiptData, cfg);
    else if (kind === 'REPORT') renderReport(out, b, data as ReportReceiptData);
    else if (kind === 'LABEL') renderLabel(out, b, data as LabelReceiptData);
    if (out.lines.length === before) continue;
    if (b.font.length > 1) for (const line of out.lines.slice(before)) line.family = b.font;
    if (b.divider) out.divider();
    out.feed(SPACE_FEEDS[b.spaceAfter] ?? 0);
  }
  const doc: PrintDocument = { columns: cols, lines: out.lines, cut: kind !== 'LABEL' };
  if (kitchenLike) doc.beep = true;
  return doc;
}

function pickRender(v: PrintSettingsValues): RenderSettings {
  return { logoOnReceipt: v.logoOnReceipt, receiptNumber: v.receiptNumber, staffName: v.staffName, notesOnBill: v.notesOnBill, kitchenSmallFont: v.kitchenSmallFont, setMenuSingleLine: v.setMenuSingleLine, taxTableOnBill: v.taxTableOnBill };
}

/** Ayrıntının karşılaştırma anahtarı. Menü bileşeninde sıra korunur: seçim hangi bileşenin altındaysa onundur. */
function detailKey(detail: ReceiptDetail[]): string {
  const keys = detail.map((d) => JSON.stringify([d.kind, d.name, d.quantity ?? 1, d.group ?? null]));
  return (detail.some((d) => d.kind === 'COMPONENT') ? keys : keys.sort()).join();
}

const countable = (x: { quantity: number; weighed?: boolean }) => !x.weighed && Number.isInteger(x.quantity) && x.quantity > 0;

/** Aynı adisyon satırlarını ilkinin yerinde toplar; gelen veri değişmez. KDV oranı bildirilmemiş satır ayrı kalır. */
function mergeLines(lines: BillReceiptData['lines']): BillReceiptData['lines'] {
  const out: BillReceiptData['lines'] = [];
  const seen = new Map<string, number[]>();
  for (const l of lines) {
    if (!countable(l) || l.unit || l.taxRateBp === undefined) {
      out.push(l);
      continue;
    }
    const key = JSON.stringify([l.name, l.unitPrice, detailKey(l.detail), l.note || null, !!l.treat, !!l.printAsSingleLine, l.taxRateBp]);
    const places = seen.get(key) ?? [];
    // Tutar ve indirim adet başına aynı değilse satır ayrı kalır.
    const at = places.find((i) => out[i].total * l.quantity === l.total * out[i].quantity && (out[i].discount ?? 0) * l.quantity === (l.discount ?? 0) * out[i].quantity);
    if (at === undefined) {
      seen.set(key, [...places, out.length]);
      out.push(l);
    } else out[at] = { ...out[at], quantity: out[at].quantity + l.quantity, total: out[at].total + l.total, discount: (out[at].discount ?? 0) + (l.discount ?? 0) };
  }
  return out;
}

/** Kalemin altına basılacak ikinci dildeki ad; dil kapalıysa, çeviri yoksa ya da asıl adla aynıysa boş. */
function secondName(it: KitchenReceiptData['items'][number], language: string): string {
  const second = paperText((language && it.names?.[language]) || '');
  return second && second.toLocaleLowerCase('tr') !== it.name.toLocaleLowerCase('tr') ? second : '';
}

/** Mutfak kalemlerini aynı marş içinde toplar; ikinci dilde başka adla basılan ya da marşı bildirilmemiş kalem ayrı kalır. Adet değişikliğinde her satır kendi eski ve yeni adedini anlatır, toplanmaz. */
function mergeItems(d: KitchenReceiptData, languages: string[]): KitchenReceiptData['items'] {
  if (d.kind === 'CHANGE') return d.items;
  const out: KitchenReceiptData['items'] = [];
  const seen = new Map<string, number>();
  for (const it of d.items) {
    const mergeable = countable(it) && it.course !== undefined;
    const key = JSON.stringify([it.name, detailKey(it.detail), it.note || null, it.course, !!it.printAsSingleLine, languages.map((l) => secondName(it, l))]);
    const at = mergeable ? seen.get(key) : undefined;
    if (at !== undefined) out[at] = { ...out[at], quantity: out[at].quantity + it.quantity };
    else {
      if (mergeable) seen.set(key, out.length);
      out.push(it);
    }
  }
  return out;
}

/** Ayrıntı satırları (seçenek, porsiyon, bileşen); menü tek satırsa bileşenler yazılmaz. */
function detailLines(detail: ReceiptDetail[], showOptions: boolean, singleLine: boolean): string[] {
  const out: string[] = [];
  for (const d of detail) {
    if (d.noPrint) continue;
    if (d.kind === 'COMPONENT') {
      if (singleLine) continue;
      out.push(`- ${d.quantity && d.quantity !== 1 ? `${qty(d.quantity)} x ` : ''}${d.name}`);
    } else if (showOptions) {
      out.push(`${d.kind === 'PORTION' ? '' : '+ '}${d.quantity && d.quantity !== 1 ? `${qty(d.quantity)} x ` : ''}${d.name}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Adisyon fişi
// ---------------------------------------------------------------------------

/** Elle yazılacak boşluk. */
const TIP_BLANK = '.'.repeat(10);

function renderBill(out: Out, b: ReceiptBlock, d: BillReceiptData, cfg: RenderSettings) {
  const s = styleOf(b);
  switch (b.type) {
    case 'TICKET_BAND':
      if (cfg.receiptNumber) out.text(`#${d.callNumber || d.ticketNumber}`, s);
      return;
    case 'LOGO':
      if (cfg.logoOnReceipt && d.business.logoUrl) out.lines.push({ kind: 'image', value: d.business.logoUrl, align: b.align });
      if (opt(b, 'showName')) out.text(d.business.name, s);
      return;
    case 'HEADER': {
      out.text(d.kind === 'BILL' ? 'ÖN HESAP' : 'ADİSYON', { ...s, align: 'center', bold: true });
      const st = { ...s, bold: s.bold };
      if (opt(b, 'table')) out.text(d.tableName ? `Masa: ${d.tableName}` : `Tür: ${typeText(d)}`, st);
      if (d.flight) out.text(`Uçuş: ${d.flight}`, st);
      if (opt(b, 'date')) out.text(`Tarih: ${dateTime(d.closedAt ?? d.printedAt, d.timezone)}`, st);
      if (opt(b, 'ticket') && cfg.receiptNumber) out.text(`Adisyon: #${d.ticketNumber}${d.callNumber ? ` (Zil ${d.callNumber})` : ''}`, st);
      const staff = d.waiterName || d.staffName;
      if (opt(b, 'staff') && cfg.staffName && staff) out.text(`Personel: ${staff}`, st);
      const customer = d.customerName || d.customerLabel;
      if (opt(b, 'customer') && (customer || d.guestCount)) out.text(`Müşteri: ${[customer, d.guestCount ? `${d.guestCount} kişi` : null].filter(Boolean).join(', ')}`, st);
      // Satırın biçimi değişirse `hideWifiPasswords` de değişmeli.
      if (opt(b, 'wifi')) for (const w of d.wifi) out.text(`WiFi: ${w.label ? `${w.label} ` : ''}${w.ssid}${w.password ? ` / Şifre: ${w.password}` : ''}`, st);
      return;
    }
    case 'ITEMS': {
      const showUnit = opt(b, 'unitPrice');
      const showOptions = opt(b, 'options');
      const showNotes = opt(b, 'notes') && cfg.notesOnBill;
      const base: Style = { size: s.size, font: s.font };
      const w = out.columns >= 42 ? [9, 10] : [8, 9];
      if (showUnit) out.table(['Ürün', 'Birim', 'Tutar'], w, { ...base, invert: b.invert, bold: true });
      else out.table(['Ürün', 'Tutar'], [w[1]], { ...base, invert: b.invert, bold: true });
      for (const l of d.lines) {
        const name = `${qty(l.quantity)}${l.unit ? ' ' + l.unit : ''} x ${l.name}`;
        const total = l.treat ? 'İKRAM' : money(l.total);
        if (showUnit) out.table([name, money(l.unitPrice), total], w, base);
        else out.table([name, total], [w[1]], base);
        const single = cfg.setMenuSingleLine || !!l.printAsSingleLine;
        for (const x of detailLines(l.detail, showOptions, single)) out.text(x, base, 2);
        if (l.discount && !l.treat) out.row('İndirim', `-${money(l.discount)}`, base, 2);
        if (showNotes && l.note) out.text(`Not: ${l.note}`, base, 2);
      }
      return;
    }
    case 'TOTALS': {
      const plain: Style = { size: s.size, font: s.font };
      if (d.discountTotal || d.treatTotal || d.serviceCharge) out.row('Ara toplam', money(d.subtotal), plain);
      if (d.treatTotal) out.row('İkram', `-${money(d.treatTotal)}`, plain);
      if (d.discountTotal) out.row('İndirim', `-${money(d.discountTotal)}`, plain);
      if (d.serviceCharge) out.row('Servis ücreti', money(d.serviceCharge), plain);
      out.row('GENEL TOPLAM', tl(d.total, d.currency), { ...plain, bold: b.bold });
      if (d.paidTotal > 0) {
        out.row('ÖDENEN TUTAR', tl(d.paidTotal, d.currency), { ...plain, bold: b.bold });
        out.row('KALAN TUTAR', tl(Math.max(0, d.total - d.paidTotal), d.currency), { ...plain, bold: b.bold });
      }
      const guests = d.guestCount ?? 0;
      if (opt(b, 'perPerson', false) && guests >= 2 && d.total > 0) {
        // Bölünmeyen kuruşlar ilk kişilere birer birer yazılır: payların toplamı hesaba eşittir.
        const share = Math.floor(d.total / guests);
        const extra = d.total % guests;
        out.text(`KİŞİ BAŞI (${guests} kişi)`, { ...plain, bold: b.bold });
        for (const [n, each] of [[extra, share + 1], [guests - extra, share]]) if (n) out.row(`${n} kişi x ${money(each)}`, money(n * each), plain);
      }
      if (opt(b, 'tipSuggestions', false)) {
        // Telefondaki öneriyle aynı yuvarlama (`mobileTipOptions`).
        const tips = (d.tipRates ?? []).map((rate) => ({ rate, amount: Math.floor((d.total * rate + 50) / 100) })).filter((t) => t.amount > 0);
        const view = optText(b, 'tipView');
        const writeIn = view === 'WRITE' && !!d.tipRates && d.total > 0;
        if (tips.length || writeIn) out.text('Bahşiş önerisi (isteğe bağlı)', { ...plain, bold: b.bold });
        if (writeIn) for (const label of ['Bahşiş', 'Toplam']) out.row(label, TIP_BLANK, plain);
        else if (view === 'SUM' && tips.length) {
          const w = out.columns >= 42 ? [10, 12] : [9, 10];
          out.table(['Oran', 'Bahşiş', 'Toplam'], w, plain);
          for (const t of tips) out.table([`%${t.rate}`, money(t.amount), money(d.total + t.amount)], w, plain);
        } else if (view === 'TOTAL') for (const t of tips) out.row(`%${t.rate} bahşişle toplam`, money(d.total + t.amount), plain);
        else if (view === 'LINE') out.text(tips.map((t) => `%${t.rate}: ${money(t.amount)}`).join('   '), plain);
        else {
          const box = view === 'TICK' ? '[ ] ' : '';
          for (const t of tips) out.row(`${box}%${t.rate}`, money(t.amount), plain);
          if (box && tips.length) out.row(`${box}Başka tutar`, TIP_BLANK, plain);
        }
      }
      return;
    }
    case 'PAYMENTS': {
      if (!d.payments.length) return;
      const plain: Style = { size: s.size, font: s.font };
      out.text('ÖDEMELER', { ...plain, bold: true, invert: b.invert, align: b.align });
      for (const p of d.payments) {
        out.row(p.name, money(p.amount), plain);
        if (p.foreign) out.row(`${(p.foreign.amount / 100).toFixed(2)} ${p.foreign.code} x ${p.foreign.rate}`, '', plain, 2);
        if (p.tip) out.row('Bahşiş', money(p.tip), plain, 2);
        if (p.tendered) out.row('Verilen', money(p.tendered), plain, 2);
        if (p.change) out.row('Para üstü', money(p.change), plain, 2);
      }
      return;
    }
    case 'TAX_TABLE': {
      if (!cfg.taxTableOnBill || !d.taxes.length) return;
      const plain: Style = { size: s.size, font: s.font };
      const w = out.columns >= 42 ? [10, 9, 10] : [8, 7, 8];
      out.table(['KDV %', 'Matrah', 'KDV', 'Toplam'], w, { ...plain, bold: true, invert: b.invert });
      for (const t of d.taxes) out.table([`%${bp(t.rateBp)}`, money(t.base), money(t.tax), money(t.base + t.tax)], w, plain);
      return;
    }
    case 'NOTE':
      if (cfg.notesOnBill && d.ticketNote) out.text(`Not: ${d.ticketNote}`, s);
      return;
    case 'QR': {
      const receipt = opt(b, 'digitalReceipt', false);
      if (receipt || opt(b, 'orderTracking', false)) {
        // Kesintide kasanın kendi bastığı fişte kod üretilemez; boş değer yalnız önizlemede gelir.
        if (d.trackingUrl === undefined) return;
        out.text(receipt ? 'Fişinizi telefonunuzda açın' : 'Siparişinizi takip edin', { align: 'center' });
        if (d.trackingUrl) out.lines.push({ kind: 'qr', value: d.trackingUrl, align: 'center' });
        else out.text('[Takip kodu baskıda oluşur]', { align: 'center' });
        return;
      }
      const url = optText(b, 'url') || d.qr?.url || '';
      if (!url) return;
      const caption = optText(b, 'caption') || d.qr?.caption || '';
      out.text(caption, { align: 'center' });
      out.lines.push({ kind: 'qr', value: url, align: 'center' });
      return;
    }
    case 'FOOTER': {
      for (const l of optLines(b)) out.text(l, s);
      if (opt(b, 'branchFooter') && d.footer) out.text(d.footer, s);
      if (opt(b, 'noFiscalValue')) out.text('Mali değeri yoktur.', s);
      return;
    }
    case 'BUSINESS_INFO': {
      const biz = {
        ...d.business,
        legalName: optText(b, 'titleText') || d.business.legalName,
        address: optText(b, 'addressText') || d.business.address,
        phone: optText(b, 'phoneText') || d.business.phone,
        taxNumber: optText(b, 'taxText') || d.business.taxNumber,
      };
      if (opt(b, 'legalName') && biz.legalName) out.text(biz.legalName, s);
      if (opt(b, 'address') && biz.address) out.text(biz.address, s);
      if (opt(b, 'phone') && biz.phone) out.text(`Tel: ${biz.phone}`, s);
      if (opt(b, 'tax') && (biz.taxOffice || biz.taxNumber)) {
        const no = biz.taxNumber ? `${biz.taxNumber.length === 11 ? 'TCKN' : 'VKN'}: ${biz.taxNumber}` : '';
        out.text([biz.taxOffice ? `V.D.: ${biz.taxOffice}` : '', no].filter(Boolean).join('  '), s);
      }
      for (const l of optLines(b)) out.text(l, s);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Mutfak, iptal ve taşıma fişi
// ---------------------------------------------------------------------------

function bandLabel(d: KitchenReceiptData): string {
  const parts = [KITCHEN_BAND[d.kind]];
  if (d.course && (d.kind === 'ORDER' || d.kind === 'RESEND')) parts.push(`${d.course}. MARŞ`);
  return parts.filter(Boolean).join(' · ');
}

function renderKitchen(out: Out, b: ReceiptBlock, d: KitchenReceiptData, cfg: RenderSettings) {
  const small = cfg.kitchenSmallFont;
  const s = styleOf(b, small && (b.type === 'ITEMS' || b.type === 'HEADER') ? { size: 1, font: 'B' } : {});
  switch (b.type) {
    case 'TICKET_BAND': {
      const label = bandLabel(d);
      out.text([`#${d.callNumber || d.ticketNumber}`, label].filter(Boolean).join(' '), s);
      return;
    }
    case 'MOVE_INFO': {
      const verb = d.kind === 'MERGE' ? 'Birleşti' : 'Taşındı';
      out.text(`${verb}: ${d.fromTableName ?? '?'} → ${d.tableName ?? '?'}`, s);
      return;
    }
    case 'HEADER': {
      if (opt(b, 'table')) out.text(d.tableName ? `Masa: ${d.tableName}` : `Tür: ${typeText(d)}`, s);
      if (opt(b, 'ticket')) out.text(`Adisyon: #${d.ticketNumber}`, s);
      if (opt(b, 'wifiBell') && d.callNumber) out.text(`Zil: ${d.callNumber}`, { ...s, bold: true });
      if (opt(b, 'date')) out.text(`Saat: ${dateTime(d.at, d.timezone, false)}`, s);
      if (opt(b, 'orderType') && d.tableName) out.text(`Tür: ${typeText(d)}`, s);
      if (opt(b, 'staff')) out.text(`Garson: ${d.waiterName || d.staffName}`, s);
      if (opt(b, 'customer') && d.guestCount) out.text(`Kişi: ${d.guestCount}`, s);
      if (opt(b, 'station') && d.stationName) out.text(`İstasyon: ${d.stationName}`, s);
      if (d.courseName && d.course) out.text(`Marş: ${d.course}. ${d.courseName}`, s);
      return;
    }
    case 'ITEMS': {
      const showOptions = opt(b, 'options');
      const showNotes = opt(b, 'notes');
      const divider = opt(b, 'productDivider');
      const language = optText(b, 'secondLanguage');
      const plain: Style = { size: s.size, font: s.font };
      if (b.invert) out.text('AD ÜRÜNLER', { ...plain, invert: true, bold: true });
      d.items.forEach((it, i) => {
        if (i > 0 && divider) out.divider();
        const count = d.kind === 'CHANGE' && it.delta ? `${it.delta > 0 ? '+' : ''}${qty(it.delta)}` : qty(it.quantity);
        out.text(`${count} x ${it.name}${d.kind === 'CHANGE' && it.delta ? ` (şimdi ${qty(it.quantity)})` : ''}`, { ...plain, bold: b.bold });
        const second = secondName(it, language);
        if (second) out.text(second, { ...plain, bold: b.bold }, 2);
        const single = cfg.setMenuSingleLine || !!it.printAsSingleLine;
        for (const x of detailLines(it.detail, showOptions, single)) out.text(x, plain, 2);
        if (showNotes && it.note) out.text(`NOT: ${it.note}`, plain, 2);
      });
      return;
    }
    case 'NOTE': {
      if (d.ticketNote) out.text(`NOT: ${d.ticketNote}`, s);
      if (d.reason) out.text(`SEBEP: ${d.reason}`, s);
      if (opt(b, 'allergens')) for (const it of d.items) if (it.note && /alerj/i.test(it.note)) out.text(`! ${it.name}: ${it.note}`, s);
      return;
    }
    case 'FOOTER':
      for (const l of optLines(b)) out.text(l, s);
      return;
  }
}

// ---------------------------------------------------------------------------
// Rapor (X/Z) fişi
// ---------------------------------------------------------------------------

/** Lira dışında çalışan işletmenin raporunda bölüm başlığı birimi de yazar. */
const withUnit = (text: string, d: ReportReceiptData, currency: string | null) => (d.showUnit && currency ? `${text} (${moneyUnit(currency)})` : text);
/** Karışık birimde tutar null gelir: satır tutarsız basılır. */
const amountRow = (out: Out, left: string, value: number | null, s: Style = {}, indent = 0) => (value === null ? out.text(left, s, indent) : out.row(left, money(value), s, indent));
const less = (value: number | null) => (value === null ? null : -value);
function mixedNote(out: Out, d: ReportReceiptData, s: Style = {}) {
  if (!out.mixedNoted) out.text(reportWords(d.language).mixedNote, s);
  out.mixedNoted = true;
}

const pct = (part: number, whole: number) => (whole > 0 ? `%${Math.round((part * 100) / whole)}` : '%0');

/** Şablonda olmayan bölümler: özel şablonda kapalı gelmesinler diye kataloğa eklenmez. */
const extraBlock = (type: string): ReceiptBlock => ({ type, enabled: true, align: 'left', bold: false, invert: false, font: 'A', size: 26, divider: true, spaceAfter: 'NONE', options: {} });

/** Bölüm istenen rapor: başlık, kapsam, istenirse özet, ürünler, kuryeler ve en sonda alt metin. */
function sectionBlocks(blocks: ReceiptBlock[], sections: NonNullable<ReportReceiptData['sections']>): ReceiptBlock[] {
  const own = blocks.filter((b) => b.enabled && b.type !== 'FOOTER' && (b.type === 'TITLE' || sections.includes('SUMMARY')));
  own.splice(own.findIndex((b) => b.type === 'TITLE') + 1, 0, extraBlock('SCOPE'));
  for (const type of ['PRODUCTS', 'COURIERS'] as const) if (sections.includes(type)) own.push(extraBlock(type));
  return [...own, ...blocks.filter((b) => b.type === 'FOOTER')];
}

function renderProducts(out: Out, d: ReportReceiptData) {
  const w = reportWords(d.language);
  const list = d.products;
  out.text(withUnit(w.products, d, list?.currency ?? null), { bold: true });
  if (!list?.categories.length) {
    out.text(w.noProducts);
    return;
  }
  const mixed = list.currency === null;
  if (mixed) mixedNote(out, d);
  const count = (n: number, unit: string) => (unit === 'KG' ? `${qty(n)} kg` : unit === 'LODGING' ? `${qty(n)} ${w.night}` : qty(n));
  for (const c of list.categories) {
    amountRow(out, c.name, c.net, { bold: true });
    for (const p of c.products) {
      amountRow(out, `${count(p.quantity, p.unit)} x ${p.name}`, p.total);
      if (d.withOptions !== false) {
        for (const o of p.options) {
          if (o.total) out.row(`+ ${qty(o.quantity)} x ${o.name}`, money(o.total), {}, 2);
          else out.text(`+ ${qty(o.quantity)} x ${o.name}`, {}, 2);
        }
      }
      if (p.treatQuantity) out.text(`${w.treat} ${count(p.treatQuantity, p.unit)}`, {}, 2);
      if (p.returnedQuantity || p.returnedTotal) amountRow(out, `${w.returned} ${count(p.returnedQuantity, p.unit)}`, less(p.returnedTotal), {}, 2);
    }
  }
  out.divider();
  const amounts = [list.pieces ? `${qty(list.pieces)} ${w.pieces}` : '', list.kg ? `${qty(list.kg)} kg` : ''].filter(Boolean).join(' · ');
  amountRow(out, `${w.total}${amounts ? `: ${amounts}` : ''}`, mixed ? null : list.categories.reduce((a, c) => a + (c.net ?? 0), 0), { bold: true });
  // Kategori seçilse de ciroya geçiş listenin tamamına aittir.
  if (d.selected) out.text(w.wholeList, { bold: true });
  const bridge = (r: typeof list.reconcile) => {
    amountRow(out, w.items, r.items);
    amountRow(out, w.returned, less(r.returned));
    amountRow(out, w.service, r.service);
    amountRow(out, w.nonRevenue, less(r.nonRevenue));
    amountRow(out, d.openTickets ? w.openAmount : w.revenue, r.revenue, { bold: true });
    if (r.difference) amountRow(out, w.difference, r.difference, { bold: true });
  };
  if (!mixed) return bridge(list.reconcile);
  for (const t of list.currencyTotals) {
    out.row(`${w.total} (${moneyUnit(t.currency)})`, money(t.net), { bold: true });
    bridge(t);
  }
}

function renderCouriers(out: Out, d: ReportReceiptData) {
  const w = reportWords(d.language);
  const list = d.couriers;
  out.text(withUnit(w.couriers, d, list?.currency ?? null), { bold: true });
  if (!list?.rows.length) {
    out.text(w.noCouriers);
    return;
  }
  const cash = (n: number | null) => (n === null ? '-' : money(n));
  const mixed = list.currency === null;
  if (mixed) mixedNote(out, d);
  type Row = Omit<(typeof list.rows)[number], 'kind' | 'index' | 'name' | 'averageMinutes'>;
  const amounts = (r: Pick<Row, 'cash' | 'card' | 'online' | 'returnedTotal'>) => {
    amountRow(out, w.cash, r.cash, {}, 2);
    amountRow(out, w.card, r.card, {}, 2);
    amountRow(out, w.online, r.online, {}, 2);
    if (r.returnedTotal) amountRow(out, w.returned, -r.returnedTotal, {}, 2);
  };
  const held = (r: Pick<Row, 'cashOnHand' | 'cashHandedOver'>) => {
    out.row(w.cashOnHand, cash(r.cashOnHand), {}, 2);
    out.row(w.cashHandedOver, cash(r.cashHandedOver), {}, 2);
  };
  const row = (name: string, r: Row, minutes: number | null, handover: boolean) => {
    amountRow(out, name, r.total, { bold: true });
    out.row(w.delivered, qty(r.delivered), {}, 2);
    if (!mixed) amounts(r);
    if (r.failed) out.row(w.failed, qty(r.failed), {}, 2);
    if (r.active) out.row(w.active, qty(r.active), {}, 2);
    if (minutes !== null) out.row(w.average, `${qty(minutes)} ${w.minutes}`, {}, 2);
    if (handover && !mixed) held(r);
  };
  // Dış kurye ve kuryesiz teslimatta nakit devri tutulmaz.
  for (const c of list.rows) row(c.kind === 'PLATFORM' ? w.platform : c.kind === 'UNASSIGNED' ? w.unassigned : c.name, c, c.averageMinutes, c.kind === 'MEMBER');
  out.divider();
  const members = list.rows.some((c) => c.kind === 'MEMBER');
  row(w.total, list.totals, null, members);
  for (const t of list.totals.currencyTotals) {
    out.row(`${w.total} (${moneyUnit(t.currency)})`, money(t.total), { bold: true });
    amounts(t);
    if (members) held(t);
  }
  out.text(w.cashNote);
}

function renderReport(out: Out, b: ReceiptBlock, d: ReportReceiptData) {
  const s = styleOf(b);
  const plain: Style = { size: s.size, font: s.font };
  switch (b.type) {
    case 'SCOPE':
      for (const l of d.scopeLines ?? []) out.text(l);
      return;
    case 'PRODUCTS':
      return renderProducts(out, d);
    case 'COURIERS':
      return renderCouriers(out, d);
    case 'TITLE':
      out.text(d.businessName, s);
      out.text(d.title, s);
      out.text(d.branchName, { ...s, bold: false });
      out.text(`${dateTime(d.from, d.timezone)} - ${dateTime(d.to, d.timezone)}`, { ...s, bold: false, invert: false });
      return;
    case 'CATEGORIES': {
      if (!d.categories.length) return;
      const total = d.categories.reduce((a, c) => a + (c.total ?? 0), 0);
      out.text(withUnit('Kategorilere göre ürünler', d, d.currency), { ...plain, bold: true, invert: b.invert });
      if (d.currency === null) {
        mixedNote(out, d, plain);
        for (const c of d.categories) out.row(c.name, `${qty(c.quantity)} adet`, plain);
        return;
      }
      out.table(['Kategori', '%', 'Adet', 'Tutar'], [4, 6, 11], { ...plain, bold: true });
      for (const c of d.categories) out.table([c.name, pct(c.total ?? 0, total), qty(c.quantity), money(c.total ?? 0)], [4, 6, 11], plain);
      out.row('Toplam', money(total), { ...plain, bold: true });
      return;
    }
    case 'PAYMENTS': {
      if (!d.payments.length && !d.refunds?.length) return;
      const total = d.payments.reduce((a, c) => a + (c.total ?? 0), 0);
      const currency = d.paymentCurrency === undefined ? d.currency : d.paymentCurrency;
      out.text(withUnit('Ödeme türleri', d, currency), { ...plain, bold: true, invert: b.invert });
      if (currency === null) {
        mixedNote(out, d, plain);
        for (const p of d.payments) out.row(p.name, `${qty(p.quantity ?? 0)} adet`, plain);
        return;
      }
      for (const p of d.payments) out.table([p.name, pct(p.total ?? 0, total), money(p.total ?? 0)], [4, 11], plain);
      out.row('Brüt toplam', money(total), { ...plain, bold: true });
      if (d.refunds?.length) {
        for (const r of d.refunds) out.row(`İade: ${r.name}`, money(-r.total), plain);
        if (d.uncollected) out.row('Ödenmez ve puan', money(-d.uncollected), plain);
        out.row('Net ödeme', money(total - (d.uncollected ?? 0) - d.refunds.reduce((a, r) => a + r.total, 0)), { ...plain, bold: true });
      }
      return;
    }
    case 'SUMMARY':
      out.text('Tutarlar', { ...plain, bold: true, invert: b.invert });
      if (d.currency === null || d.mixed) mixedNote(out, d, plain);
      for (const x of d.summary) out.row(x.label, x.value, { ...plain, bold: b.bold });
      if (d.noSaleOpened !== undefined) out.row('Satışsız çekmece açılışı', String(d.noSaleOpened), plain);
      out.row('Çıktı', dateTime(d.printedAt, d.timezone), plain);
      return;
    case 'FOOTER':
      for (const l of optLines(b)) out.text(l, s);
      if (d.footer) out.text(d.footer, s);
      return;
  }
}

// ---------------------------------------------------------------------------
// Etiket (etiket yazıcısı)
// ---------------------------------------------------------------------------

function renderLabel(out: Out, b: ReceiptBlock, d: LabelReceiptData) {
  const s = styleOf(b);
  const kg = d.saleUnit === 'KG';
  switch (b.type) {
    case 'NAME':
      out.text(d.name, s);
      return;
    case 'PRICE':
      out.text(`${tl(d.price, d.currency)}${kg ? ' / kg' : ''}`, s);
      return;
    case 'UNIT_PRICE': {
      const unit = d.unitPrice ?? (kg ? d.price : null);
      if (unit !== null && unit !== undefined) out.text(`Birim fiyat: ${tl(unit, d.currency)} / kg`, s);
      return;
    }
    case 'BARCODE':
      if (d.barcode) out.lines.push({ kind: 'barcode', value: d.barcode, align: b.align === 'left' ? undefined : b.align });
      return;
  }
}

// ---------------------------------------------------------------------------
// Metin çıktı
// ---------------------------------------------------------------------------

/** Belgenin eş aralıklı metin hâli (sahte sürücü, ön izleme, testler). */
export function documentToText(doc: PrintDocument): string {
  const W = doc.columns;
  const rows: string[] = [];
  const place = (text: string, width: number, align: PrintLine['align']) => {
    const t = text.length > width ? text.slice(0, width) : text;
    const free = width - t.length;
    if (align === 'center') return ' '.repeat(Math.floor(free / 2)) + t + ' '.repeat(Math.ceil(free / 2));
    if (align === 'right') return ' '.repeat(free) + t;
    return t + ' '.repeat(free);
  };
  for (const l of doc.lines) {
    switch (l.kind ?? 'text') {
      case 'divider':
        rows.push((l.char || '-').repeat(W));
        break;
      case 'feed':
        rows.push('');
        break;
      case 'cut':
        rows.push('');
        break;
      case 'qr':
        rows.push(place(`[QR] ${l.value ?? ''}`, W, l.align ?? 'center'));
        break;
      case 'barcode':
        rows.push(place(`[BARKOD] ${l.value ?? ''}`, W, l.align ?? 'center'));
        break;
      case 'image':
        rows.push(place('[LOGO]', W, l.align ?? 'center'));
        break;
      default: {
        const size = l.size ?? 1;
        const raw = l.text ?? '';
        const text = size > 1 ? [...raw].join(' '.repeat(size - 1)) : raw;
        if (l.invert) rows.push(`[${place(text, W - 2, l.align ?? 'left')}]`);
        else rows.push(place(text, W, l.align ?? 'left'));
      }
    }
  }
  return rows.map((r) => r.replace(/\s+$/, '')).join('\n') + '\n';
}
