/**
 * s-finans: MT940 (SWIFT hesap ekstresi) metin dosyasını okur ve sihirbazın
 * anladığı tabloya çevirir. Dosya tarayıcıda okunur, sunucuya gönderilmez.
 *
 * Desteklenen etiketler: :20: (ekstre ref.), :25: (hesap), :60F:/:60M:
 * (açılış bakiyesi), :61: (hareket), :86: (hareket açıklaması; tek ya da çok
 * satırlı, `?20`…`?33` alt alanlı yapı dahil), :62F:/:62M: (kapanış).
 * Tutar virgül ondalıklıdır; D/RC çıkış, C/RD giriştir. Hareket tarihi
 * (MMDD) varsa "Tarih", valör "Valör" sütununa yazılır.
 */
import type { Table } from './sheet';
import { t, tx } from '../i18n';

export const MT940_HEADERS = [tx('Tarih'), tx('Valör'), tx('Açıklama'), tx('Tutar'), tx('Bakiye'), tx('Referans'), tx('Karşı IBAN'), tx('Karşı taraf')] as const;

export interface Mt940Line {
  date: string;
  valueDate: string;
  amount: number;
  balance: number | null;
  description: string;
  reference: string | null;
  counterpartyIban: string | null;
  counterpartyName: string | null;
}

export interface Mt940Statement {
  account: string | null;
  currency: string | null;
  opening: number | null;
  closing: number | null;
  lines: Mt940Line[];
}

export class Mt940Error extends Error {}

/** Metin MT940'a benziyor mu: en az bir :61: hareket ya da :60F: bakiye etiketi ve :20:/:25: başlığı. */
export function looksLikeMt940(text: string): boolean {
  return /(^|\n)\s*:(20|25):/.test(text) && /(^|\n)\s*:(61|60[FM]):/.test(text);
}

const DAY = (yy: string, mm: string, dd: string) => `20${yy}-${mm}-${dd}`;
const money = (s: string) => Number(s.replace(',', '.'));

function validDay(day: string): boolean {
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Etiketleri sırayla ayırır; etiket olmayan satır önceki etiketin devamıdır. */
function fields(text: string): { tag: string; value: string }[] {
  const out: { tag: string; value: string }[] = [];
  const body = text.replace(/\r\n?/g, '\n').replace(/\{[1-3]:[^}]*\}/g, '').replace(/\{4:/g, '\n');
  for (const raw of body.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (/^-\}?$/.test(line.trim())) continue;
    const m = /^\s*:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) out.push({ tag: m[1], value: m[2] });
    else if (out.length && line.trim()) out[out.length - 1].value += `\n${line}`;
  }
  return out;
}

/** :60F: / :62F: → işaretli tutar (TL birimi). */
function balanceOf(v: string): { amount: number; currency: string } | null {
  const m = /^([CD])(\d{6})([A-Z]{3})(\d+,\d*)/.exec(v.replace(/\s/g, ''));
  if (!m) return null;
  return { amount: (m[1] === 'D' ? -1 : 1) * money(m[4]), currency: m[3] };
}

/** :86: alanı: `?20`…`?29` açıklama, `?31` karşı IBAN/hesap, `?32`/`?33` karşı taraf adı. Yapısızsa metin olduğu gibi. */
export function parseInfo(v: string): { description: string; iban: string | null; name: string | null } {
  const flat = v.replace(/\n/g, '');
  if (/^\d{3}\?|^\?\d{2}/.test(flat)) {
    const parts = new Map<string, string>();
    for (const m of flat.matchAll(/\?(\d{2})([^?]*)/g)) parts.set(m[1], `${parts.get(m[1]) ?? ''}${m[2]}`);
    const desc = [...parts.entries()]
      .filter(([k]) => Number(k) >= 20 && Number(k) <= 29)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, x]) => x.trim())
      .filter(Boolean)
      .join(' ');
    const name = [parts.get('32'), parts.get('33')].filter(Boolean).join('').trim() || null;
    const ibanRaw = (parts.get('31') ?? '').replace(/\s/g, '').toUpperCase();
    return { description: desc || flat, iban: /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(ibanRaw) ? ibanRaw : null, name };
  }
  return { description: v.replace(/\s*\n\s*/g, ' ').trim(), iban: null, name: null };
}

const LINE61 = /^(\d{2})(\d{2})(\d{2})(\d{2})?(\d{2})?(RC|RD|C|D)([A-Z](?=\d))?(\d+,\d*)([NFS][A-Z0-9]{3})([^\n/]*)(?:\/\/([^\n]*))?/;

export function parseMt940(text: string): Mt940Statement[] {
  if (!looksLikeMt940(text)) throw new Mt940Error(t('Dosya MT940 biçiminde değil (:20:, :25: ve :61: etiketleri bulunamadı).'));
  const out: Mt940Statement[] = [];
  let cur: Mt940Statement | null = null;
  let last: Mt940Line | null = null;
  let running: number | null = null;
  const start = () => {
    cur = { account: null, currency: null, opening: null, closing: null, lines: [] };
    out.push(cur);
    last = null;
    running = null;
    return cur;
  };
  for (const f of fields(text)) {
    const st: Mt940Statement = cur ?? start();
    switch (f.tag) {
      case '20':
        if (st.lines.length || st.opening !== null) start();
        break;
      case '25':
        st.account = f.value.trim();
        break;
      case '60F':
      case '60M': {
        const b = balanceOf(f.value);
        if (b) {
          st.opening = b.amount;
          st.currency = b.currency;
          running = b.amount;
        }
        break;
      }
      case '61': {
        const m = LINE61.exec(f.value.replace(/\n/g, ''));
        if (!m) throw new Mt940Error(t('Hareket satırı okunamadı: :61:{slice}', { slice: f.value.slice(0, 40) }));
        const [, yy, mm, dd, em, ed, mark, , amt, , ref, bankRef] = m;
        const valueDate = DAY(yy, mm, dd);
        let date = valueDate;
        if (em && ed) {
          // Kayıt tarihi valörün yılındadır; Aralık valörü + Ocak kaydı yıl atlar (ve tersi).
          let y = Number(`20${yy}`);
          if (mm === '12' && em === '01') y += 1;
          if (mm === '01' && em === '12') y -= 1;
          date = `${y}-${em}-${ed}`;
        }
        if (!validDay(valueDate) || !validDay(date)) throw new Mt940Error(t('Geçersiz tarih: :61:{slice}', { slice: f.value.slice(0, 12) }));
        const out61 = mark === 'D' || mark === 'RC';
        const amount = (out61 ? -1 : 1) * money(amt);
        if (running !== null) running = Math.round((running + amount) * 100) / 100;
        const reference = [ref, bankRef].map((x) => (x ?? '').trim()).filter((x) => x && x !== 'NONREF')[0] ?? null;
        last = { date, valueDate, amount, balance: running, description: '', reference, counterpartyIban: null, counterpartyName: null };
        st.lines.push(last);
        break;
      }
      case '86': {
        const info = parseInfo(f.value);
        if (last) {
          last.description = info.description;
          last.counterpartyIban = info.iban;
          last.counterpartyName = info.name;
        }
        break;
      }
      case '62F':
      case '62M': {
        const b = balanceOf(f.value);
        if (b) st.closing = b.amount;
        break;
      }
      default:
        break;
    }
  }
  return out.filter((s) => s.lines.length || s.opening !== null);
}

/** Kapanış bakiyesi açılış + hareketlerle tutuyor mu (dosya bütün mü)? Tutmayan ekstrelerin hesap numaraları. */
export function mt940Mismatches(statements: Mt940Statement[]): string[] {
  return statements
    .filter((s) => s.opening !== null && s.closing !== null && Math.round((s.opening + s.lines.reduce((a, l) => a + l.amount, 0)) * 100) !== Math.round(s.closing * 100))
    .map((s) => s.account ?? '?');
}

/** Sihirbazın tablosu: başlık satırı + her hareket. Açıklama boşsa referans yazılır. */
export function mt940ToTable(text: string): Table {
  const statements = parseMt940(text);
  const rows: Table = [[...MT940_HEADERS]];
  for (const s of statements)
    for (const l of s.lines)
      rows.push([l.date, l.valueDate, l.description || l.reference || 'MT940 hareketi', l.amount, l.balance, l.reference, l.counterpartyIban, l.counterpartyName]);
  if (rows.length < 2) throw new Mt940Error(t('MT940 dosyasında hareket (:61:) yok.'));
  return rows;
}
