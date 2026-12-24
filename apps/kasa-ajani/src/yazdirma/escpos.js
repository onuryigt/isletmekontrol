// ESC/POS kodlayıcı: panelin gönderdiği belgeyi (satırlar) yazıcı baytlarına çevirir.
// Türkçe karakterler CP857 kod sayfasıyla basılır (ESC t 13). Logo, belgedeki tek renkli nokta verisinden basılır.
//
// Belge biçimi (apps/api/src/pos/printing/print-types.ts PrintDocument):
//   { columns, lines: [{ kind, text, value, align, bold, size, invert, char, font }], cut, openDrawer, beep }

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** ESC t n: CP857 (Türkçe) Epson ve uyumlularında 13. */
export const CP857_PAGE = 13;

/** Unicode → CP857 (yalnız 0x80 üstü). */
const CP857 = new Map(
  Object.entries({
    Ç: 0x80, ü: 0x81, é: 0x82, â: 0x83, ä: 0x84, à: 0x85, å: 0x86, ç: 0x87, ê: 0x88, ë: 0x89, è: 0x8a, ï: 0x8b, î: 0x8c,
    ı: 0x8d, Ä: 0x8e, Å: 0x8f, É: 0x90, æ: 0x91, Æ: 0x92, ô: 0x93, ö: 0x94, ò: 0x95, û: 0x96, ù: 0x97, İ: 0x98, Ö: 0x99,
    Ü: 0x9a, ø: 0x9b, '£': 0x9c, Ø: 0x9d, Ş: 0x9e, ş: 0x9f, á: 0xa0, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, Ğ: 0xa6,
    ğ: 0xa7, '¿': 0xa8, '½': 0xab, '¼': 0xac, '¡': 0xad, '«': 0xae, '»': 0xaf, Á: 0xb5, Â: 0xb6, À: 0xb7, '©': 0xb8,
    '¢': 0xbd, '¥': 0xbe, ã: 0xc6, Ã: 0xc7, '¤': 0xcf, º: 0xd0, ª: 0xd1, Ê: 0xd2, Ë: 0xd3, È: 0xd4, '€': 0xd5, Í: 0xd6,
    Î: 0xd7, Ï: 0xd8, Ì: 0xde, Ó: 0xe0, ß: 0xe1, Ô: 0xe2, Ò: 0xe3, õ: 0xe4, Õ: 0xe5, µ: 0xe6, '×': 0xe8, Ú: 0xe9, Û: 0xea,
    Ù: 0xeb, ì: 0xec, ÿ: 0xed, '¯': 0xee, '´': 0xef, '±': 0xf1, '¾': 0xf3, '¶': 0xf4, '§': 0xf5, '÷': 0xf6, '°': 0xf8,
    '¨': 0xf9, '·': 0xfa, '¹': 0xfb, '³': 0xfc, '²': 0xfd,
  }).map(([k, v]) => [k.codePointAt(0), v]),
);

/** Kod sayfasında olmayan yaygın karakterlerin yakın karşılığı. */
const YAKIN = { '₺': 'TL', '‘': "'", '’': "'", '‚': ',', '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...', '•': '*', ' ': ' ', '\t': ' ' };

/** Metnin kâğıda basılacak hâli: her karakter bir sütun kaplar ("₺" → "TL"); karşılığı olmayan "?" olur. */
function printable(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c < 0x7f) || c === LF || CP857.has(c)) out += ch;
    else if (YAKIN[ch]) out += YAKIN[ch];
    else if (c >= 0x20) out += '?';
  }
  return out;
}

/** Metni CP857 baytlarına çevirir. */
export const encodeCp857 = (text) => Buffer.from([...printable(text)].map((ch) => CP857.get(ch.codePointAt(0)) ?? ch.charCodeAt(0)));

// --- Komutlar ---------------------------------------------------------------

export const cmd = {
  init: () => Buffer.from([ESC, 0x40]),
  codePage: (n = CP857_PAGE) => Buffer.from([ESC, 0x74, n]),
  align: (a) => Buffer.from([ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0]),
  bold: (on) => Buffer.from([ESC, 0x45, on ? 1 : 0]),
  /** GS ! n: 1 normal, 2 iki kat (en ve boy), 3 üç kat. */
  size: (s) => {
    const k = Math.min(3, Math.max(1, Number(s) || 1)) - 1;
    return Buffer.from([GS, 0x21, (k << 4) | k]);
  },
  invert: (on) => Buffer.from([GS, 0x42, on ? 1 : 0]),
  /** ESC M n: yazı tipi A (normal) ya da B (sık/küçük). */
  font: (f) => Buffer.from([ESC, 0x4d, f === 'B' ? 1 : 0]),
  feed: (n = 1) => Buffer.from([ESC, 0x64, Math.min(255, Math.max(0, n))]),
  /** GS V 66 n: n nokta ilerlet, kısmi kes. */
  cut: () => Buffer.from([GS, 0x56, 0x42, 0x03]),
  /** ESC p 0 t1 t2: çekmece (pin 2), 50 ms aç, 500 ms bekle. */
  drawer: () => Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]),
  /** ESC B n t: n kez, t×100 ms bip (zilli mutfak yazıcıları). */
  beep: (n = 3, t = 2) => Buffer.from([ESC, 0x42, n, t]),
  /** DLE EOT n: gerçek zamanlı durum sorgusu (2: kapak, 4: kağıt). */
  status: (n) => Buffer.from([0x10, 0x04, n]),
};

/** QR (GS ( k, model 2): model, modül boyu, hata düzeltme M, veri, bas. */
export function qr(value, moduleSize = 6) {
  const data = Buffer.from(String(value ?? ''), 'utf8');
  const len = data.length + 3;
  return Buffer.concat([
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.min(16, Math.max(1, moduleSize))]),
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    Buffer.from([GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30]),
    data,
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ]);
}

/** EAN-13 denetim basamağı. */
export function ean13Check(d12) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(d12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
}

/**
 * Barkod (GS k, B biçimi). Yalnız denetim basamağı geçerli EAN-13. Diğer kodlar Code 128 B.
 * Önce yükseklik (GS h 80), genişlik (GS w 2), okunur yazı altta (GS H 2).
 */
export function barcode(value) {
  const v = String(value ?? '');
  const head = Buffer.from([GS, 0x68, 80, GS, 0x77, 2, GS, 0x48, 2]);
  if (/^\d{13}$/.test(v) && ean13Check(v.slice(0, 12)) === v[12]) {
    return Buffer.concat([head, Buffer.from([GS, 0x6b, 0x43, 13]), Buffer.from(v, 'ascii')]);
  }
  // PDF ile aynı kodu bas. Karakter silme, rakam ekleme ve kırpma ürün kimliğini değiştirir.
  if (!/^[\x20-\x7e]{1,40}$/.test(v)) throw new Error('Barkod 1–40 yazdırılabilir ASCII karakteri olmalı.');
  const data = Buffer.from(`{B${v.replaceAll('{', '{{')}`, 'ascii');
  return Buffer.concat([head, Buffer.from([GS, 0x6b, 0x49, data.length]), data]);
}

// --- Satır kırma ------------------------------------------------------------

/**
 * Hizalı satır (sunucu sütunları boşlukla dizer) genişliğe sığıyorsa olduğu gibi, taşıyorsa en geniş
 * boşlukları kısaltılmış olarak döner; öyle de sığmıyorsa null.
 */
function fit(row, w) {
  let end = row.length;
  while (row[end - 1] === ' ') end--;
  const line = row.slice(0, end);
  if ([...line].length <= w) return line;
  let parts = line.split(/( +)/);
  if (parts.reduce((n, p) => n + (p[0] === ' ' ? 1 : [...p].length), 0) > w) return null;
  // Satırdan geniş boşluk nasıl olsa kısalır; uzun boşluk tek tek azaltılmaz.
  parts = parts.map((p) => (p[0] === ' ' ? p.slice(0, w) : p));
  let over = [...parts.join('')].length - w;
  while (over > 0) {
    const gap = parts.reduce((best, p, i) => (p[0] === ' ' && p.length > (parts[best]?.length ?? 1) ? i : best), -1);
    parts[gap] = parts[gap].slice(1);
    over--;
  }
  return parts.join('');
}

/** Metni satırlara böler; genişliğe sığan satırın hizası korunur, sığmayan sözcük sınırından bölünür. */
export function wrap(text, width) {
  const w = Math.max(1, width);
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const whole = fit(para, w);
    if (whole !== null) {
      out.push(whole);
      continue;
    }
    let line = '';
    for (const word of para.split(/ +/)) {
      if (!word) continue;
      const chars = [...word];
      let at = 0;
      for (; chars.length - at > w; at += w) {
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(chars.slice(at, at + w).join(''));
      }
      const wd = chars.slice(at).join('');
      if (!line) line = wd;
      else if ([...line].length + 1 + [...wd].length <= w) line += ` ${wd}`;
      else {
        out.push(line);
        line = wd;
      }
    }
    out.push(line);
  }
  return out;
}

const widthFor = (cols, size) => Math.max(1, Math.floor(cols / (Math.min(3, Math.max(1, Number(size) || 1)))));

/** Belgenin satır genişliği: yazıcınınki önce gelir. */
const columnsOf = (doc, columns) => Math.min(80, Math.max(16, Number(columns ?? doc?.columns) || 42));

// --- Belge → bayt -------------------------------------------------------------

/**
 * Belgeyi ESC/POS baytlarına çevirir.
 * @param {{ columns?: number, lines?: object[], cut?: boolean, openDrawer?: boolean, beep?: boolean }} doc
 * @param {{ columns?: number, copies?: number, codePage?: number, onImageError?: () => void }} o
 */
export function encodeDocument(doc, o = {}) {
  const cols = columnsOf(doc, o.columns);
  const copies = Math.min(30, Math.max(1, Number(o.copies) || 1));
  const one = [];
  one.push(cmd.init(), cmd.codePage(o.codePage ?? CP857_PAGE));
  for (const l of doc?.lines ?? []) {
    const kind = l.kind ?? 'text';
    if (kind === 'feed') {
      one.push(cmd.feed(1));
      continue;
    }
    if (kind === 'cut') {
      one.push(cmd.feed(3), cmd.cut());
      continue;
    }
    one.push(cmd.align(l.align ?? (kind === 'qr' || kind === 'barcode' ? 'center' : 'left')));
    if (kind === 'divider') {
      const ch = String(l.char || '-').slice(0, 1);
      one.push(encodeCp857(ch.repeat(cols)), Buffer.from([LF]));
    } else if (kind === 'image' && l.raster) {
      const { stride, height, bits } = l.raster;
      // Only accept complete bounded rows. Never fetch a URL or emit unframed bytes.
      if (!Number.isInteger(stride) || stride < 1 || stride > 40 ||
          !Number.isInteger(height) || height < 1 || height > 160 ||
          typeof bits !== 'string' || bits.length !== 4 * Math.ceil(stride * height / 3)) {
        o.onImageError?.();
        continue;
      }
      const pixels = Buffer.from(bits, 'base64');
      if (pixels.length !== stride * height || pixels.toString('base64') !== bits) {
        o.onImageError?.();
        continue;
      }
      one.push(Buffer.from([GS, 0x76, 0x30, 0, stride, 0, height, 0]), pixels, Buffer.from([LF]));
    } else if (kind === 'qr') {
      if (l.value) one.push(qr(l.value), Buffer.from([LF]));
      if (l.text) one.push(encodeCp857(l.text), Buffer.from([LF]));
    } else if (kind === 'barcode') {
      if (l.value) one.push(barcode(l.value), Buffer.from([LF]));
    } else {
      // Eski belgelerde yalnız adres varsa metinle devam et.
      if (kind === 'image' && !l.text) { o.onImageError?.(); continue; }
      const size = Number(l.size) || 1;
      const small = l.font === 'B';
      if (small) one.push(cmd.font('B'));
      one.push(cmd.bold(!!l.bold), cmd.size(size), cmd.invert(!!l.invert));
      // B yazı tipinde satıra yaklaşık 4/3 kat karakter sığar.
      const width = small ? Math.floor((cols * 4) / 3) : cols;
      for (const row of wrap(printable(l.text), widthFor(width, size))) one.push(encodeCp857(row), Buffer.from([LF]));
      one.push(cmd.invert(false), cmd.size(1), cmd.bold(false));
      if (small) one.push(cmd.font('A'));
    }
  }
  one.push(cmd.align('left'));
  if (doc?.beep) one.push(cmd.beep());
  if (doc?.cut !== false) one.push(cmd.feed(4), cmd.cut());
  else one.push(cmd.feed(2));
  const body = Buffer.concat(one);
  const parts = Array.from({ length: copies }, () => body);
  // Çekmece kopya sayısından bağımsız bir kez açılır.
  if (doc?.openDrawer) parts.push(cmd.drawer());
  return Buffer.concat(parts);
}

/** Yalnız metni olan iş (belgesiz) için belge. */
export function documentFromText(content, columns = 42) {
  return { columns, lines: String(content ?? '').split('\n').map((text) => ({ kind: 'text', text })), cut: true };
}

/** Belgenin düz metin görünümü (sahte yazıcı ve günlük için). */
export function renderText(doc, o = {}) {
  const cols = columnsOf(doc, o.columns);
  const out = [];
  const pad = (s, align, w) => {
    const n = Math.max(0, w - [...s].length);
    if (align === 'center') return ' '.repeat(Math.floor(n / 2)) + s;
    if (align === 'right') return ' '.repeat(n) + s;
    return s;
  };
  for (const l of doc?.lines ?? []) {
    const kind = l.kind ?? 'text';
    if (kind === 'feed') out.push('');
    else if (kind === 'cut') out.push('✂'.repeat(cols));
    else if (kind === 'divider') out.push(String(l.char || '-').slice(0, 1).repeat(cols));
    else if (kind === 'qr') out.push(pad(`[QR: ${l.value ?? ''}]`, 'center', cols), ...(l.text ? [pad(l.text, 'center', cols)] : []));
    else if (kind === 'barcode') out.push(pad(`[BARKOD: ${l.value ?? ''}]`, 'center', cols));
    else if (kind === 'image' && !l.text) continue;
    else {
      const size = Number(l.size) || 1;
      for (const row of wrap(l.text ?? '', widthFor(cols, size))) {
        // Büyük yazı, harf aralarına boşlukla gösterilir.
        const shown = size > 1 ? [...row].join(' '.repeat(size - 1)) : row;
        out.push(pad(l.invert ? `[${shown}]` : shown, l.align, cols));
      }
    }
  }
  if (doc?.beep) out.push('(bip)');
  if (doc?.cut !== false) out.push('✂'.repeat(cols));
  if (doc?.openDrawer) out.push('(çekmece açıldı)');
  return `${out.join('\n')}\n`;
}

/** Yazıcı deneme sayfası (--yazici-dene). */
export function testPage(name, columns = 42) {
  return {
    columns,
    lines: [
      { kind: 'text', text: 'DENEME SAYFASI', align: 'center', bold: true, size: 2 },
      { kind: 'text', text: `Yazıcı: ${name}`, align: 'center' },
      { kind: 'text', text: new Date().toLocaleString('tr-TR'), align: 'center' },
      { kind: 'divider', char: '=' },
      { kind: 'text', text: 'Türkçe: ğĞ üÜ şŞ ıİ öÖ çÇ' },
      { kind: 'text', text: 'Sola dayalı', align: 'left' },
      { kind: 'text', text: 'Ortalı', align: 'center' },
      { kind: 'text', text: 'Sağa dayalı', align: 'right' },
      { kind: 'text', text: 'Kalın yazı', bold: true },
      { kind: 'text', text: 'Ters renk bant', invert: true },
      { kind: 'text', text: 'Üç kat', size: 3 },
      { kind: 'divider', char: '-' },
      { kind: 'qr', value: 'https://ornek.com/deneme', text: 'QR kod' },
      { kind: 'barcode', value: '869000000001' },
      { kind: 'text', text: `${columns} sütun: ${'1234567890'.repeat(8).slice(0, columns)}` },
    ],
    cut: true,
  };
}
