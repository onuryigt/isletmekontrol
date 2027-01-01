/**
 * PDF çıktıları (46. aşama): puantaj cetveli, maaş özeti, kişi maaş dökümü
 * ve İK raporu bu yardımcıyla çizilir.
 *
 * - Arapça belgelerde DejaVu Sans (Bitstream Vera), diğerlerinde Inter (OFL, `assets/fonts`); Türkçe harfler ve ₺ işareti
 *   gömülü alt kümeyle gelir, dosya küçük kalır. `PDF_FONT_DIR` ile başka bir
 *   klasör verilebilir.
 * - Sayfa her zaman açık temadadır (baskı içindir); renkler tasarım dilinin
 *   açık değerleridir.
 * - Tablo başlığı her sayfada tekrar eder; uzun metin hücreye sığmazsa "…"
 *   ile kısalır. Altbilgide sayfa numarası, oluşturma zamanı ve not durur.
 */
import { join } from 'node:path';

import PDFDocument from 'pdfkit';

import { t, type Lang } from '../i18n/dictionary';

export const PDF_MIME = 'application/pdf';

/** Tasarım dilinin açık tema değerleri (docs/tasarim-dili.md). */
export const PDF_COLORS = {
  ink: '#16262C',
  ink2: '#596468',
  ink3: '#596468',
  line: '#DCDBD5',
  line2: '#C6C5BD',
  surface2: '#EFEEEA',
  accentSoft: '#E6E5DF',
  goodSoft: '#E6E5DF',
  warnSoft: '#FFF0C9',
  critSoft: '#F7E4DF',
  crit: '#A3271B',
  good: '#16262C',
} as const;

export type PdfTone = 'warn' | 'crit' | 'good' | 'info' | 'muted' | null;

const TONE_FILL: Record<Exclude<PdfTone, null>, string> = {
  warn: PDF_COLORS.warnSoft,
  crit: PDF_COLORS.critSoft,
  good: PDF_COLORS.goodSoft,
  info: PDF_COLORS.accentSoft,
  muted: PDF_COLORS.surface2,
};

export function fontDir(): string {
  return process.env.PDF_FONT_DIR || join(__dirname, '..', '..', 'assets', 'fonts');
}

export const hasArabic = (text: string) => /\p{Script=Arabic}/u.test(text);

/** PDFKit varsayılan olarak sözcükleri tek tek şekillendirir. Arapçada
 * satırın tamamını Fontkit'e verip sayı ve kodların yönünü koruyoruz. */
export class PrintablePdf extends PDFDocument {
  constructor(options: PDFKit.PDFDocumentOptions, arabic: boolean) {
    super(options);
    const dir = fontDir();
    this.registerFont('R', join(dir, arabic ? 'DejaVuSans.ttf' : 'Inter-Regular.otf'));
    this.registerFont('B', join(dir, arabic ? 'DejaVuSans-Bold.ttf' : 'Inter-SemiBold.otf'));
  }

  override text(text: string, x?: number | PDFKit.Mixins.TextOptions, y?: number, options?: PDFKit.Mixins.TextOptions): this {
    if (!hasArabic(text)) return typeof x === 'object' ? super.text(text, x) : super.text(text, x, y, options);
    const opts = { ...(typeof x === 'object' ? x : options), features: [] };
    // Dizginin yönünü Fontkit ilk harften seçer. Başta Latin metni
    // varsa soldan sağa bırak; aksi halde sayıları ve kodları koru.
    const rtl = /^[^\p{L}]*\p{Script=Arabic}/u.test(text) ? text.replace(/[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]+(?:[.:,/@_+٪%\-٫٬][\p{Script=Latin}\p{Script=Cyrillic}\p{N}]+)*/gu,
      (run) => Array.from(run).reverse().join('')) : text;
    return typeof x === 'object' ? super.text(rtl, opts) : super.text(rtl, x, y, opts);
  }
}

const moneyFmt = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kuruş → "₺1.234,56". */
export function pdfMoney(kurus: number): string {
  const sign = kurus < 0 ? '-' : '';
  return `${sign}₺${moneyFmt.format(Math.abs(kurus) / 100)}`;
}

/** Dakika → "7:30" (0 ise boş). */
export function pdfHm(minutes: number, zero = ''): string {
  if (!minutes) return zero;
  const sign = minutes < 0 ? '-' : '';
  const m = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Tarih biçiminin yerel ayarı: Türkçede "tr-TR", Sırpçada Latin yazısı, öbür dillerde dil kodu. */
const locale = (lang: Lang) => (lang === 'tr' ? 'tr-TR' : lang === 'sr' ? 'sr-Latn-RS' : lang);

/** "2026-11-05" → "5 Kasım 2026". */
export function pdfDate(day: string, withYear = true, lang: Lang = 'tr'): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  return new Intl.DateTimeFormat(locale(lang), { timeZone: 'UTC', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }).format(d);
}

/** Oluşturma zamanı, verilen saat diliminde ("13 Aralık 2026 21:40"). */
export function pdfStamp(now: Date, timeZone: string, lang: Lang = 'tr'): string {
  try {
    return new Intl.DateTimeFormat(locale(lang), { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(now);
  } catch {
    return now.toISOString();
  }
}

/** Dosya adı için güvenli parça (Türkçe harfler sadeleşir). */
export function fileSlug(text: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
  return (
    text
      .replace(/[çğıöşüÇĞİÖŞÜ]/g, (c) => map[c] ?? c)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'rapor'
  );
}

export interface PdfColumn<T> {
  header: string;
  /** Göreli genişlik: kalan alan bu oranlarla bölünür. */
  width: number;
  align?: 'left' | 'right' | 'center';
  value(row: T): string;
}

export interface PdfTableOptions<T> {
  fontSize?: number;
  /** Satır zemini (ör. devamsız gün). */
  tone?(row: T): PdfTone;
  /** Kalın yazılacak satır (ör. ara toplam). */
  bold?(row: T): boolean;
  /** Tablonun altındaki toplam satırı (sütun sırasıyla). */
  totals?: string[];
  /** Boş tabloda yazılacak cümle. */
  empty?: string;
  /** Hücre zemini (satır zemininin üstüne). */
  cellTone?(row: T, columnIndex: number): PdfTone;
}

export interface PdfReportOptions {
  title: string;
  subtitle?: string;
  /** Başlığın altındaki bilgi satırları ("İşletme: …"). */
  meta?: [string, string][];
  landscape?: boolean;
  /** Altbilgideki not (ör. "Tahmindir, resmi bordro değildir."). */
  footerNote?: string;
  generatedAt: Date;
  timeZone: string;
  /** Sabit metinlerin (altbilgi, boş tablo, imza) dili; varsayılan Türkçe. */
  lang?: Lang;
  /** İçerikte Arapça metin var (başlık ve dil Arapça değilse). */
  arabic?: boolean;
}

const MARGIN = 32;
const FOOTER_SPACE = 26;

export class PdfReport {
  readonly doc: PDFKit.PDFDocument;
  private readonly opts: PdfReportOptions;

  constructor(opts: PdfReportOptions) {
    this.opts = opts;
    this.doc = new PrintablePdf({
      size: 'A4',
      layout: opts.landscape ? 'landscape' : 'portrait',
      margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
      bufferPages: true,
      compress: true,
      info: { Title: opts.title, Creator: 'İşletme Kontrol', Producer: 'İşletme Kontrol' },
    }, opts.arabic || opts.lang === 'ar' || hasArabic(opts.title));
    this.doc.font('R').fillColor(PDF_COLORS.ink);
    this.header();
  }

  get left() {
    return this.doc.page.margins.left;
  }
  get width() {
    return this.doc.page.width - this.doc.page.margins.left - this.doc.page.margins.right;
  }
  private get bottom() {
    return this.doc.page.height - this.doc.page.margins.bottom - FOOTER_SPACE;
  }

  private header() {
    const d = this.doc;
    d.font('B').fontSize(16).fillColor(PDF_COLORS.ink).text(this.opts.title, this.left, MARGIN, { width: this.width });
    if (this.opts.subtitle) d.font('R').fontSize(9.5).fillColor(PDF_COLORS.ink2).text(this.opts.subtitle, { width: this.width });
    if (this.opts.meta?.length) {
      d.moveDown(0.4);
      const line = this.opts.meta.map(([k, v]) => `${k}: ${v}`).join('    ');
      d.font('R').fontSize(8.5).fillColor(PDF_COLORS.ink3).text(line, { width: this.width });
    }
    d.moveDown(0.6);
    const y = d.y;
    d.moveTo(this.left, y).lineTo(this.left + this.width, y).lineWidth(0.6).strokeColor(PDF_COLORS.line2).stroke();
    d.y = y + 8;
    d.fillColor(PDF_COLORS.ink);
  }

  /** Yeni sayfa (başlıksız, yalnızca kenar boşluğundan). */
  addPage() {
    this.doc.addPage();
    this.doc.y = MARGIN;
  }

  /** Kalan yer `h`den azsa yeni sayfa. */
  ensure(h: number) {
    if (this.doc.y + h > this.bottom) this.addPage();
  }

  heading(text: string) {
    this.ensure(40);
    this.doc.moveDown(0.3);
    this.doc.font('B').fontSize(11.5).fillColor(PDF_COLORS.ink).text(text, this.left, this.doc.y, { width: this.width });
    this.doc.moveDown(0.3);
  }

  paragraph(text: string, opts: { muted?: boolean; size?: number } = {}) {
    this.ensure(20);
    this.doc
      .font('R')
      .fontSize(opts.size ?? 8.5)
      .fillColor(opts.muted ? PDF_COLORS.ink3 : PDF_COLORS.ink)
      .text(text, this.left, this.doc.y, { width: this.width });
    this.doc.moveDown(0.3);
    this.doc.fillColor(PDF_COLORS.ink);
  }

  /** Rakam kutuları: etiket üstte, değer altta; satıra `perRow` kutu. */
  stats(items: { label: string; value: string; note?: string }[], perRow = 4) {
    const gap = 8;
    const w = (this.width - gap * (perRow - 1)) / perRow;
    const h = 44;
    for (let i = 0; i < items.length; i += perRow) {
      this.ensure(h + 6);
      const y = this.doc.y;
      items.slice(i, i + perRow).forEach((it, j) => {
        const x = this.left + j * (w + gap);
        this.doc.roundedRect(x, y, w, h, 5).lineWidth(0.6).strokeColor(PDF_COLORS.line).stroke();
        this.doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.ink3).text(it.label, x + 8, y + 6, { width: w - 16, lineBreak: false, ellipsis: true });
        this.doc.font('B').fontSize(12).fillColor(PDF_COLORS.ink).text(it.value, x + 8, y + 17, { width: w - 16, lineBreak: false, ellipsis: true });
        if (it.note) this.doc.font('R').fontSize(6.5).fillColor(PDF_COLORS.ink3).text(it.note, x + 8, y + 33, { width: w - 16, lineBreak: false, ellipsis: true });
      });
      this.doc.y = y + h + 6;
    }
    this.doc.x = this.left;
    this.doc.fillColor(PDF_COLORS.ink);
  }

  /** İki sütunlu "ad: değer" listesi. */
  keyValues(pairs: [string, string][]) {
    const colW = this.width / 2;
    for (let i = 0; i < pairs.length; i += 2) {
      this.ensure(14);
      const y = this.doc.y;
      pairs.slice(i, i + 2).forEach(([k, v], j) => {
        const x = this.left + j * colW;
        this.doc.font('R').fontSize(8).fillColor(PDF_COLORS.ink3).text(k, x, y, { width: colW * 0.45 - 6, lineBreak: false, ellipsis: true });
        this.doc.font('R').fontSize(8.5).fillColor(PDF_COLORS.ink).text(v, x + colW * 0.45, y, { width: colW * 0.55 - 8, lineBreak: false, ellipsis: true });
      });
      this.doc.y = y + 13;
    }
    this.doc.x = this.left;
    this.doc.moveDown(0.3);
  }

  table<T>(columns: PdfColumn<T>[], rows: T[], o: PdfTableOptions<T> = {}) {
    for (const _ of this.drawTable(columns, rows, o));
  }

  /** `table` gibi; uzun tabloda satır aralarında sunucunun öbür işlerine (kasa istekleri) sıra verir. */
  async tableInTurns<T>(columns: PdfColumn<T>[], rows: T[], o: PdfTableOptions<T> = {}) {
    for (const _ of this.drawTable(columns, rows, o)) await new Promise((r) => setImmediate(r));
  }

  private *drawTable<T>(columns: PdfColumn<T>[], rows: T[], o: PdfTableOptions<T>): Generator<void> {
    const d = this.doc;
    const size = o.fontSize ?? 8;
    const rowH = size + 7;
    const totalW = columns.reduce((s, c) => s + c.width, 0);
    const widths = columns.map((c) => (c.width / totalW) * this.width);
    const xs = widths.map((_, i) => this.left + widths.slice(0, i).reduce((s, w) => s + w, 0));

    const drawHeader = () => {
      const y = d.y;
      d.rect(this.left, y, this.width, rowH + 2).fill(PDF_COLORS.surface2);
      d.font('B').fontSize(size - 0.5).fillColor(PDF_COLORS.ink3);
      columns.forEach((c, i) => this.cell(c.header, xs[i], widths[i], y + 4, size - 0.5, c.align));
      d.moveTo(this.left, y + rowH + 2).lineTo(this.left + this.width, y + rowH + 2).lineWidth(0.6).strokeColor(PDF_COLORS.line2).stroke();
      d.y = y + rowH + 2;
    };
    const drawRow = (cells: string[], opts: { bold?: boolean; tone?: PdfTone; cellTones?: PdfTone[]; top?: boolean }) => {
      if (d.y + rowH > this.bottom) {
        this.addPage();
        drawHeader();
      }
      const y = d.y;
      if (opts.tone) d.rect(this.left, y, this.width, rowH).fill(TONE_FILL[opts.tone]);
      opts.cellTones?.forEach((t, i) => {
        if (t) d.rect(xs[i], y, widths[i], rowH).fill(TONE_FILL[t]);
      });
      d.font(opts.bold ? 'B' : 'R').fillColor(PDF_COLORS.ink);
      cells.forEach((v, i) => this.cell(v, xs[i], widths[i], y + 3.5, size, columns[i].align));
      if (opts.top) d.moveTo(this.left, y).lineTo(this.left + this.width, y).lineWidth(0.8).strokeColor(PDF_COLORS.line2).stroke();
      d.moveTo(this.left, y + rowH).lineTo(this.left + this.width, y + rowH).lineWidth(0.4).strokeColor(PDF_COLORS.line).stroke();
      d.y = y + rowH;
    };

    this.ensure(rowH * 3);
    drawHeader();
    if (rows.length === 0) {
      d.font('R').fontSize(size).fillColor(PDF_COLORS.ink3).text(o.empty ?? t(this.opts.lang, 'Kayıt yok.'), this.left + 3, d.y + 4, { width: this.width });
      d.y += rowH + 4;
    }
    for (const [n, r] of rows.entries()) {
      if (n % 20 === 0) yield;
      drawRow(
        columns.map((c) => c.value(r)),
        { bold: o.bold?.(r), tone: o.tone?.(r) ?? null, cellTones: o.cellTone ? columns.map((_, i) => o.cellTone!(r, i)) : undefined },
      );
    }
    if (o.totals && rows.length > 0) drawRow(o.totals, { bold: true, top: true });
    d.x = this.left;
    d.y += 6;
    d.fillColor(PDF_COLORS.ink);
  }

  /**
   * Tek satırlık hücre yazısı. Sığmazsa önce yazı biraz küçülür (en çok
   * %20), yine sığmazsa sondan kısaltılıp "…" eklenir; satır hiç kaymaz.
   */
  private cell(text: string, x: number, w: number, y: number, size: number, align: 'left' | 'right' | 'center' = 'left') {
    const d = this.doc;
    const pad = w < 30 ? 1 : 3;
    const room = Math.max(1, w - pad * 2);
    let fs = size;
    d.fontSize(fs);
    let tw = d.widthOfString(text);
    if (tw > room) {
      fs = Math.max(size * 0.8, (size * room) / tw);
      d.fontSize(fs);
      tw = d.widthOfString(text);
    }
    let t = text;
    if (tw > room) {
      // Sığan en uzun baş: harf harf kısaltmak uzun metinde her adımda yeniden ölçerdi.
      let fit = 1;
      for (let high = text.length - 1; fit < high; ) {
        const mid = Math.ceil((fit + high) / 2);
        if (d.widthOfString(`${text.slice(0, mid)}…`) <= room) fit = mid;
        else high = mid - 1;
      }
      t = `${text.slice(0, fit).trimEnd()}…`;
      tw = d.widthOfString(t);
    }
    const tx = align === 'right' ? x + w - pad - tw : align === 'center' ? x + (w - tw) / 2 : x + pad;
    d.text(t, tx, y + (size - fs) / 2, { lineBreak: false });
  }

  /**
   * İmza kutuları (ör. "Teslim eden" / "Teslim alan"): her kutuda başlık,
   * ad soyad ve imza çizgisi. Kutular aynı satırda yan yana durur.
   */
  signatures(labels: string[]) {
    const gap = 16;
    const n = Math.max(1, labels.length);
    const w = (this.width - gap * (n - 1)) / n;
    const h = 70;
    this.ensure(h + 10);
    const y = this.doc.y + 4;
    labels.forEach((label, i) => {
      const x = this.left + i * (w + gap);
      this.doc.roundedRect(x, y, w, h, 4).lineWidth(0.6).strokeColor(PDF_COLORS.line).stroke();
      this.doc.font('B').fontSize(8.5).fillColor(PDF_COLORS.ink).text(label, x + 8, y + 6, { width: w - 16, lineBreak: false, ellipsis: true });
      this.doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.ink3).text(t(this.opts.lang, 'Ad soyad:'), x + 8, y + 24, { width: w - 16, lineBreak: false });
      this.doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.ink3).text(t(this.opts.lang, 'İmza:'), x + 8, y + 46, { width: w - 16, lineBreak: false });
      this.doc.moveTo(x + 46, y + 56).lineTo(x + w - 10, y + 56).lineWidth(0.4).strokeColor(PDF_COLORS.line2).stroke();
    });
    this.doc.x = this.left;
    this.doc.y = y + h + 8;
    this.doc.fillColor(PDF_COLORS.ink);
  }

  /** Lejant: kısaltma ve açıklaması yan yana. */
  legend(items: [string, string][]) {
    this.ensure(16);
    const text = items.map(([k, v]) => `${k}: ${v}`).join('   ·   ');
    this.paragraph(text, { muted: true, size: 7.5 });
  }

  /** Altbilgiler yazılır ve dosya üretilir. */
  async toBuffer(): Promise<Buffer> {
    const d = this.doc;
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      d.on('data', (c: Buffer) => chunks.push(c));
      d.on('end', () => resolve(Buffer.concat(chunks)));
      d.on('error', reject);
    });
    const range = d.bufferedPageRange();
    const stamp = t(this.opts.lang, 'Oluşturuldu: {stamp}', { stamp: pdfStamp(this.opts.generatedAt, this.opts.timeZone, this.opts.lang) });
    for (let i = range.start; i < range.start + range.count; i++) {
      d.switchToPage(i);
      const y = d.page.height - d.page.margins.bottom - 12;
      // Altbilgi kenar boşluğuna yazılır; pdfkit'in otomatik sayfa açmasını önlemek için alt boşluk geçici sıfırlanır.
      const bottom = d.page.margins.bottom;
      d.page.margins.bottom = 0;
      d.moveTo(this.left, y - 4).lineTo(this.left + this.width, y - 4).lineWidth(0.4).strokeColor(PDF_COLORS.line).stroke();
      d.font('R').fontSize(7).fillColor(PDF_COLORS.ink3);
      const note = this.opts.footerNote ? `${this.opts.footerNote}  ·  ${stamp}` : stamp;
      d.text(note, this.left, y, { width: this.width * 0.8, lineBreak: false, ellipsis: true });
      d.text(t(this.opts.lang, 'Sayfa {page} / {count}', { page: i - range.start + 1, count: range.count }), this.left + this.width * 0.8, y, { width: this.width * 0.2, align: 'right', lineBreak: false });
      d.page.margins.bottom = bottom;
    }
    d.end();
    return done;
  }
}
