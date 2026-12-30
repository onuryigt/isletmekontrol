/**
 * Banka, çek/senet, hazine ve vergi takvimi: veritabanından bağımsız kurallar.
 * Tutarlar kuruş, günler `YYYY-MM-DD`.
 */
import { createHash } from 'node:crypto';

import type { PermissionKey } from '../access/permissions';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

export const TREASURY_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_APPROVE'] as const satisfies readonly PermissionKey[];

export const MAX_IMPORT_ROWS = 5000;
export const MAX_LINE_LIST = 1000;
export const MAX_BULK_CONFIRM = 200;
export const MAX_MONEY = 2_000_000_000;

const DAY_MS = 86_400_000;
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const dayStr = (d: Date) => d.toISOString().slice(0, 10);
export const addDay = (day: string, n: number) => dayStr(new Date(dayDate(day).getTime() + n * DAY_MS));
export const diffDays = (from: string, to: string) => Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / DAY_MS);
export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dayDate(v).getTime()) && dayStr(dayDate(v)) === v;

export const tlText = (kurus: number) =>
  `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

// ---------------------------------------------------------------------------
// IBAN
// ---------------------------------------------------------------------------

/** Boşlukları atar, büyük harfe çevirir; boşsa null. */
export function normalizeIban(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/[\s-]/g, '').toUpperCase();
  return v ? v : null;
}

export const IBAN_INVALID = 'IBAN geçersiz: ülke kodu, uzunluk ya da sağlama hanesi tutmuyor.';

/** ISO 13616 sağlaması (mod 97). TR IBAN 26 karakterdir. */
export function validIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('TR') && iban.length !== 26) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of code) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** Serbest metindeki TR IBAN'ları (boşluklu yazılmış olsa da) bulur. */
export function ibansIn(text: string): string[] {
  const found = new Set<string>();
  const compact = text.toUpperCase().replace(/(?<=TR[\d ]*)\s+(?=\d)/g, '');
  for (const m of compact.matchAll(/TR\d{24}/g)) if (validIban(m[0])) found.add(m[0]);
  return [...found];
}

// ---------------------------------------------------------------------------
// Metin karşılaştırma
// ---------------------------------------------------------------------------

const FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Küçük harf, Türkçe harfler sadeleşir, harf/rakam dışı boşluk olur. */
export function foldText(s: string | null | undefined): string {
  return (s ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşüâîû]|i̇/g, (c) => FOLD[c] ?? c)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Şirket adlarındaki ayırt etmeyen sözcükler. */
const STOP = new Set(['ltd', 'sti', 'as', 'a', 's', 'tic', 'ticaret', 'san', 'sanayi', 've', 'gida', 'insaat', 'pazarlama', 'limited', 'sirketi', 'anonim', 'ith', 'ihr', 'turizm', 'hizmetleri', 'urunleri', 'ltd.', 'co']);

export function nameTokens(name: string): string[] {
  return [...new Set(foldText(name).split(' ').filter((t) => t.length >= 3 && !STOP.has(t)))];
}

/** Cari adının metinde geçme derecesi: tümü, bir kısmı ya da hiç. */
export function nameHit(name: string, text: string): 'FULL' | 'PARTIAL' | null {
  const tokens = nameTokens(name);
  if (!tokens.length) return null;
  const words = new Set(foldText(text).split(' '));
  const hits = tokens.filter((t) => words.has(t));
  if (hits.length === tokens.length) return 'FULL';
  if (hits.some((t) => t.length >= 4) && hits.length * 2 >= tokens.length) return 'PARTIAL';
  return null;
}

// ---------------------------------------------------------------------------
// Ekstre satırı
// ---------------------------------------------------------------------------

export interface StatementRowInput {
  date: string;
  description: string;
  amount: number;
  balance?: number | null;
  counterpartyIban?: string | null;
  counterpartyName?: string | null;
  reference?: string | null;
}

/**
 * Satırın kimliği. Aynı dosyada birebir aynı iki satır olabilir (aynı gün
 * iki eşit havale): `ordinal` dosyadaki kaçıncı tekrar olduğunu taşır, böylece
 * ikisi de yazılır; aynı dosya yeniden yüklenince ikisi de yinelenen sayılır.
 */
export function rowKey(r: StatementRowInput): string {
  return [r.date, r.amount, foldText(r.description), (r.reference ?? '').trim().toUpperCase()].join('|');
}

export function fingerprint(r: StatementRowInput, ordinal: number): string {
  return createHash('sha256').update(`${rowKey(r)}|${ordinal}`).digest('hex').slice(0, 40);
}

/** Satırı denetler; hata metni ya da null. */
export function rowError(r: StatementRowInput): string | null {
  if (!r || typeof r !== 'object') return 'Satır okunamadı.';
  if (typeof r.date !== 'string' || !isDay(r.date)) return 'Tarih geçersiz.';
  if (!Number.isInteger(r.amount) || r.amount === 0) return 'Tutar boş ya da sıfır.';
  if (Math.abs(r.amount) > MAX_MONEY) return 'Tutar çok büyük.';
  if (typeof r.description !== 'string') return 'Açıklama okunamadı.';
  if (r.balance != null && !Number.isInteger(r.balance)) return 'Bakiye geçersiz.';
  return null;
}

// ---------------------------------------------------------------------------
// Eşleme önerileri
// ---------------------------------------------------------------------------

export type SuggestionKind = 'PARTY' | 'EXPENSE' | 'CHEQUE';
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Suggestion {
  key: string;
  kind: SuggestionKind;
  score: number;
  confidence: Confidence;
  reasons: string[];
  partyId?: string;
  partyName?: string;
  partyRole?: 'SUPPLIER' | 'CUSTOMER';
  invoiceId?: string;
  invoiceNo?: string;
  invoiceOpen?: number;
  invoiceDueDate?: string | null;
  expenseId?: string;
  expenseLabel?: string;
  chequeId?: string;
  chequeLabel?: string;
}

export interface LineFacts {
  date: string;
  amount: number;
  description: string;
  counterpartyIban: string | null;
  counterpartyName: string | null;
  reference: string | null;
}

export interface PartyFacts {
  id: string;
  name: string;
  isSupplier: boolean;
  isCustomer: boolean;
  iban: string | null;
}

export interface OpenDocFacts {
  id: string;
  partyId: string;
  /** SALES (müşteriden alacak) ya da PURCHASE (tedarikçiye borç). */
  kind: 'SALES' | 'PURCHASE';
  documentNo: string;
  open: number;
  dueDate: string | null;
}

export interface ExpenseFacts {
  id: string;
  date: string;
  amount: number;
  label: string;
  supplierName: string | null;
}

export interface ChequeFacts {
  id: string;
  direction: 'RECEIVED' | 'ISSUED';
  amount: number;
  dueDate: string;
  serialNo: string;
  label: string;
  partyName: string;
}

export interface SuggestContext {
  parties: PartyFacts[];
  openDocs: OpenDocFacts[];
  /** IBAN → cari (bilinen IBAN listesi). */
  knownIbans: Map<string, string>;
  expenses: ExpenseFacts[];
  cheques: ChequeFacts[];
}

const confidenceOf = (score: number, identity: boolean): Confidence => (score >= 70 && identity ? 'HIGH' : score >= 45 ? 'MEDIUM' : 'LOW');

/**
 * Satır için en iyi üç öneri. Cari önerisi kimlik kanıtı (IBAN ya da ad)
 * olmadan asla "yüksek güvenli" olmaz: yalnız tutar tutması toplu onaya girmez.
 */
export function suggestFor(line: LineFacts, ctx: SuggestContext): Suggestion[] {
  const incoming = line.amount > 0;
  const abs = Math.abs(line.amount);
  const text = `${line.description} ${line.counterpartyName ?? ''}`;
  const folded = ` ${foldText(text)} `;
  const lineIbans = new Set([...(line.counterpartyIban ? [line.counterpartyIban] : []), ...ibansIn(line.description)]);
  const out: Suggestion[] = [];

  const docsByParty = new Map<string, OpenDocFacts[]>();
  const wantKind = incoming ? 'SALES' : 'PURCHASE';
  for (const d of ctx.openDocs) {
    if (d.kind !== wantKind) continue;
    const list = docsByParty.get(d.partyId) ?? [];
    list.push(d);
    docsByParty.set(d.partyId, list);
  }
  const amountTwins = ctx.openDocs.filter((d) => d.kind === wantKind && d.open === abs);

  for (const p of ctx.parties) {
    if (incoming ? !p.isCustomer : !p.isSupplier) continue;
    let score = 0;
    let identity = false;
    const reasons: string[] = [];
    const known = [...lineIbans].some((i) => ctx.knownIbans.get(i) === p.id);
    if (known) {
      score += 70;
      identity = true;
      reasons.push('Bilinen IBAN');
    } else if (p.iban && lineIbans.has(p.iban)) {
      score += 70;
      identity = true;
      reasons.push('IBAN cari kartındakiyle aynı');
    }
    const hit = nameHit(p.name, text);
    if (hit === 'FULL') {
      score += 40;
      identity = true;
      reasons.push('Açıklamada cari adı geçiyor');
    } else if (hit === 'PARTIAL') {
      score += 15;
      reasons.push('Açıklamada cari adının bir kısmı geçiyor');
    }
    const docs = docsByParty.get(p.id) ?? [];
    const byNo = docs.find((d) => {
      const no = foldText(d.documentNo);
      return no.length >= 4 && folded.includes(` ${no} `);
    });
    const byAmount = docs.filter((d) => d.open === abs);
    let invoice: OpenDocFacts | undefined;
    if (byNo) {
      score += 30;
      invoice = byNo;
      reasons.push(`Açıklamada ${byNo.documentNo} numaralı fatura geçiyor`);
      if (byNo.open === abs) {
        score += 10;
        reasons.push('Tutar faturanın açık tutarına eşit');
      }
    } else if (byAmount.length) {
      invoice = byAmount.sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))[0];
      // Aynı tutarlı tek açık fatura bu cariye aitse kanıt güçlüdür.
      score += amountTwins.length === 1 ? 30 : 20;
      reasons.push(`Tutar ${invoice.documentNo} faturasının açık tutarına eşit`);
    } else if (docs.length > 1 && docs.reduce((a, d) => a + d.open, 0) === abs) {
      score += 20;
      reasons.push('Tutar carinin açık bakiyesine eşit');
    }
    if (score < 25) continue;
    out.push({
      key: `PARTY:${p.id}:${invoice?.id ?? '-'}`,
      kind: 'PARTY',
      score: Math.min(100, score),
      confidence: confidenceOf(Math.min(100, score), identity),
      reasons,
      partyId: p.id,
      partyName: p.name,
      partyRole: incoming ? 'CUSTOMER' : 'SUPPLIER',
      ...(invoice ? { invoiceId: invoice.id, invoiceNo: invoice.documentNo, invoiceOpen: invoice.open, invoiceDueDate: invoice.dueDate } : {}),
    });
  }

  if (!incoming) {
    for (const e of ctx.expenses) {
      if (e.amount !== abs) continue;
      const gap = Math.abs(diffDays(e.date, line.date));
      if (gap > 7) continue;
      let score = 50;
      const reasons = ['Tutar gider kaydına eşit'];
      if (gap === 0) {
        score += 15;
        reasons.push('Aynı gün');
      } else if (gap <= 3) {
        score += 10;
        reasons.push(`${gap} gün arayla`);
      }
      if (e.supplierName && nameHit(e.supplierName, text)) {
        score += 20;
        reasons.push('Açıklamada tedarikçi adı geçiyor');
      }
      out.push({ key: `EXPENSE:${e.id}`, kind: 'EXPENSE', score, confidence: confidenceOf(score, score >= 70), reasons, expenseId: e.id, expenseLabel: e.label });
    }
  }

  for (const c of ctx.cheques) {
    if ((c.direction === 'RECEIVED') !== incoming || c.amount !== abs) continue;
    const gap = Math.abs(diffDays(c.dueDate, line.date));
    if (gap > 10) continue;
    let score = 55;
    const reasons = ['Tutar çekin tutarına eşit'];
    const serial = foldText(c.serialNo);
    if (serial.length >= 3 && folded.includes(` ${serial} `)) {
      score += 30;
      reasons.push('Açıklamada çek numarası geçiyor');
    }
    if (gap <= 3) {
      score += 10;
      reasons.push(gap === 0 ? 'Vade günü' : 'Vadeye yakın');
    }
    if (nameHit(c.partyName, text)) {
      score += 10;
      reasons.push('Açıklamada cari adı geçiyor');
    }
    out.push({ key: `CHEQUE:${c.id}`, kind: 'CHEQUE', score: Math.min(100, score), confidence: confidenceOf(Math.min(100, score), score >= 70), reasons, chequeId: c.id, chequeLabel: c.label, partyName: c.partyName });
  }

  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** Toplu onaya girer mi: en iyi öneri yüksek güvenli ve ikincisinden açıkça önde. */
export function autoConfirmable(s: Suggestion[]): Suggestion | null {
  const [best, second] = s;
  if (!best || best.confidence !== 'HIGH') return null;
  if (second && second.confidence === 'HIGH' && best.score - second.score < 15) return null;
  return best;
}

// ---------------------------------------------------------------------------
// Çek ve senet
// ---------------------------------------------------------------------------

export type ChequeDirection = 'RECEIVED' | 'ISSUED';
export type Instrument = 'CHEQUE' | 'NOTE';
export type ChequeStatus = 'PORTFOLIO' | 'ENDORSED' | 'COLLECTED' | 'BOUNCED' | 'RETURNED' | 'ISSUED' | 'PAID';
export type ChequeNeed = 'party' | 'bankAccount' | 'reason';

export const CHEQUE_STATUS_LABEL: Record<ChequeStatus, string> = {
  PORTFOLIO: 'Portföyde',
  ENDORSED: 'Ciro edildi',
  COLLECTED: 'Tahsil edildi',
  BOUNCED: 'Karşılıksız',
  RETURNED: 'İade edildi',
  ISSUED: 'Ödenecek',
  PAID: 'Ödendi',
};

/** Geçiş düğmesinin adı. */
export const CHEQUE_ACTION_LABEL: Record<ChequeStatus, string> = {
  PORTFOLIO: 'Portföye al',
  ENDORSED: 'Ciro et',
  COLLECTED: 'Tahsil edildi',
  BOUNCED: 'Karşılıksız',
  RETURNED: 'İade et',
  ISSUED: 'Ver',
  PAID: 'Ödendi',
};

export const INSTRUMENT_LABEL: Record<Instrument, string> = { CHEQUE: 'Çek', NOTE: 'Senet' };

export const CHEQUE_FLOW: Record<ChequeDirection, Partial<Record<ChequeStatus, { to: ChequeStatus; needs: ChequeNeed[] }[]>>> = {
  RECEIVED: {
    PORTFOLIO: [
      { to: 'COLLECTED', needs: ['bankAccount'] },
      { to: 'ENDORSED', needs: ['party'] },
      { to: 'BOUNCED', needs: ['reason'] },
      { to: 'RETURNED', needs: ['reason'] },
    ],
    ENDORSED: [{ to: 'BOUNCED', needs: ['reason'] }],
    BOUNCED: [{ to: 'RETURNED', needs: ['reason'] }],
  },
  ISSUED: {
    ISSUED: [
      { to: 'PAID', needs: ['bankAccount'] },
      { to: 'BOUNCED', needs: ['reason'] },
      { to: 'RETURNED', needs: ['reason'] },
    ],
  },
};

export const initialStatus = (d: ChequeDirection): ChequeStatus => (d === 'RECEIVED' ? 'PORTFOLIO' : 'ISSUED');

export function nextSteps(direction: ChequeDirection, status: ChequeStatus) {
  return (CHEQUE_FLOW[direction][status] ?? []).map((s) => ({ ...s, label: labelText(CHEQUE_ACTION_LABEL[s.to]) }));
}

export function transitionError(direction: ChequeDirection, from: ChequeStatus, to: ChequeStatus): string | null {
  if ((CHEQUE_FLOW[direction][from] ?? []).some((s) => s.to === to)) return null;
  const vars = { from: CHEQUE_STATUS_LABEL[from], to: CHEQUE_STATUS_LABEL[to] };
  return direction === 'RECEIVED'
    ? tmsg('"{from}" durumundaki alınan belge "{to}" yapılamaz.', vars)
    : tmsg('"{from}" durumundaki verilen belge "{to}" yapılamaz.', vars);
}

/** Durum, çekin hâlâ hazinede (gelecek nakit) sayılıp sayılmadığı. */
export const isOutstanding = (direction: ChequeDirection, status: ChequeStatus) => (direction === 'RECEIVED' ? status === 'PORTFOLIO' : status === 'ISSUED');

// ---------------------------------------------------------------------------
// Vergi takvimi
// ---------------------------------------------------------------------------

export type TaxKind = 'KDV' | 'MUHSGK' | 'SGK' | 'BABS' | 'GECICI' | 'KURUMLAR' | 'GELIR' | 'CUSTOM';
export const TAX_KINDS: Exclude<TaxKind, 'CUSTOM'>[] = ['KDV', 'MUHSGK', 'SGK', 'BABS', 'GECICI', 'KURUMLAR', 'GELIR'];

export const TAX_KIND_INFO: Record<TaxKind, { label: string; description: string }> = {
  KDV: { label: 'KDV beyannamesi', description: 'Aylık KDV beyanı ve ödemesi: izleyen ayın 28. günü.' },
  MUHSGK: { label: 'Muhtasar ve prim hizmet', description: 'Aylık muhtasar ve prim hizmet beyannamesi (stopaj, damga vergisi): izleyen ayın 26. günü.' },
  SGK: { label: 'SGK prim ödemesi', description: 'Çalışan primlerinin ödemesi: izleyen ayın son günü.' },
  BABS: { label: 'Ba-Bs formları', description: 'Mal ve hizmet alış/satış bildirimi: izleyen ayın son günü.' },
  GECICI: { label: 'Geçici vergi', description: 'Üç aylık geçici vergi beyanı ve ödemesi: 17 Mayıs, 17 Ağustos, 17 Kasım.' },
  KURUMLAR: { label: 'Kurumlar vergisi', description: 'Şirketler için yıllık beyan ve ödeme: 30 Nisan.' },
  GELIR: { label: 'Gelir vergisi', description: 'Şahıs işletmeleri için yıllık beyan: 31 Mart.' },
  CUSTOM: { label: 'Diğer', description: 'Elle eklenen son gün.' },
};

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Yılı değişmeyen resmî tatiller (ay-gün). */
const FIXED_HOLIDAYS = new Set(['01-01', '04-23', '05-01', '05-19', '07-15', '08-30', '10-29']);

/**
 * s-finans: dinî bayramlar (yıllara göre tablo). Ramazan Bayramı 3, Kurban Bayramı 4 tam gün;
 * arife öğleden sonra yarım gündür ve son günü kaydırmaz (sabah çalışılır).
 * 2026–2027 Diyanet takvimindeki ilan edilmiş tarihlerdir; 2028–2030 hesaplanmış tarihlerdir,
 * resmî ilanla bir gün kayabilir. Tablo dışındaki yıllarda bayram kaydırması yapılmaz,
 * kayıt üstünde son gün elle düzeltilir.
 */
export const RELIGIOUS_HOLIDAYS: Record<number, { name: string; start: string; days: number; confirmed: boolean }[]> = {
  2026: [
    { name: 'Ramazan Bayramı', start: '2026-03-20', days: 3, confirmed: true },
    { name: 'Kurban Bayramı', start: '2026-05-27', days: 4, confirmed: true },
  ],
  2027: [
    { name: 'Ramazan Bayramı', start: '2027-03-09', days: 3, confirmed: true },
    { name: 'Kurban Bayramı', start: '2027-05-16', days: 4, confirmed: true },
  ],
  2028: [
    { name: 'Ramazan Bayramı', start: '2028-02-26', days: 3, confirmed: false },
    { name: 'Kurban Bayramı', start: '2028-05-05', days: 4, confirmed: false },
  ],
  2029: [
    { name: 'Ramazan Bayramı', start: '2029-02-14', days: 3, confirmed: false },
    { name: 'Kurban Bayramı', start: '2029-04-24', days: 4, confirmed: false },
  ],
  2030: [
    { name: 'Ramazan Bayramı', start: '2030-02-04', days: 3, confirmed: false },
    { name: 'Kurban Bayramı', start: '2030-04-13', days: 4, confirmed: false },
  ],
};
export const RELIGIOUS_HOLIDAY_YEARS = Object.keys(RELIGIOUS_HOLIDAYS).map(Number);

const RELIGIOUS_DAYS: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const list of Object.values(RELIGIOUS_HOLIDAYS))
    for (const h of list) {
      let d = h.start;
      for (let i = 0; i < h.days; i++, d = addDay(d, 1)) m.set(d, `${h.name} ${i + 1}. gün`);
    }
  return m;
})();

/** Günün tatil adı (hafta sonu hariç); tatil değilse null. */
export function holidayOf(day: string): string | null {
  if (RELIGIOUS_DAYS.has(day)) return RELIGIOUS_DAYS.get(day)!;
  if (FIXED_HOLIDAYS.has(day.slice(5))) return 'Resmî tatil';
  return null;
}

export function isNonWorkingDay(day: string): boolean {
  const wd = dayDate(day).getUTCDay();
  return wd === 0 || wd === 6 || FIXED_HOLIDAYS.has(day.slice(5)) || RELIGIOUS_DAYS.has(day);
}

/** Kaydırmanın nedeni: asıl günden kaydırılan güne kadar rastlanan tatil adları. */
export function shiftReason(original: string, shifted: string): string | null {
  if (original === shifted) return null;
  const names = new Set<string>();
  for (let d = original; d < shifted; d = addDay(d, 1)) {
    const h = holidayOf(d);
    const wd = dayDate(d).getUTCDay();
    names.add(h ? h.replace(/ \d+\. gün$/, '') : wd === 0 || wd === 6 ? 'Hafta sonu' : 'Tatil');
  }
  return [...names].join(', ');
}

/** Son gün tatile denk gelirse izleyen ilk iş gününe kayar (VUK 18). */
export function shiftToWorkingDay(day: string): string {
  let d = day;
  while (isNonWorkingDay(d)) d = addDay(d, 1);
  return d;
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function periodLabel(kind: TaxKind, period: string): string {
  if (/^\d{4}-\d{2}$/.test(period)) return `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;
  if (/^\d{4}-Q\d$/.test(period)) return `${period.slice(0, 4)} ${period.slice(6)}. dönem`;
  if (/^\d{4}$/.test(period)) return `${period} yılı`;
  return kind === 'CUSTOM' ? '' : period;
}

export interface TaxDraft {
  kind: TaxKind;
  period: string;
  title: string;
  originalDueDate: string;
  dueDate: string;
}

/**
 * Bir yılın son günlerini üretir. Aylık türlerde yılın 12 dönemi (Aralık'ın
 * son günü izleyen yılın Ocak'ındadır); geçici vergide ilk üç dönem; yıllık
 * türlerde önceki yılın beyanı (son günü bu yıldadır).
 */
export function taxDrafts(year: number, kinds: TaxKind[]): TaxDraft[] {
  const out: TaxDraft[] = [];
  const push = (kind: TaxKind, period: string, due: string) => {
    out.push({ kind, period, title: `${TAX_KIND_INFO[kind].label} · ${periodLabel(kind, period)}`, originalDueDate: due, dueDate: shiftToWorkingDay(due) });
  };
  for (const kind of new Set(kinds)) {
    if (kind === 'KDV' || kind === 'MUHSGK' || kind === 'SGK' || kind === 'BABS') {
      for (let m = 1; m <= 12; m++) {
        const y2 = m === 12 ? year + 1 : year;
        const m2 = m === 12 ? 1 : m + 1;
        const day = kind === 'KDV' ? 28 : kind === 'MUHSGK' ? 26 : lastDayOf(y2, m2);
        push(kind, `${year}-${pad(m)}`, `${y2}-${pad(m2)}-${pad(day)}`);
      }
    } else if (kind === 'GECICI') {
      push(kind, `${year}-Q1`, `${year}-05-17`);
      push(kind, `${year}-Q2`, `${year}-08-17`);
      push(kind, `${year}-Q3`, `${year}-11-17`);
    } else if (kind === 'KURUMLAR') {
      push(kind, `${year - 1}`, `${year}-04-30`);
    } else if (kind === 'GELIR') {
      push(kind, `${year - 1}`, `${year}-03-31`);
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.kind.localeCompare(b.kind));
}

export type TaxState = 'OVERDUE' | 'SOON' | 'LATER' | 'DONE';
export const TAX_SOON_DAYS = 7;

export function taxState(status: string, dueDate: string, today: string): { state: TaxState; daysLeft: number } {
  const daysLeft = diffDays(today, dueDate);
  if (status === 'DONE') return { state: 'DONE', daysLeft };
  return { state: daysLeft < 0 ? 'OVERDUE' : daysLeft <= TAX_SOON_DAYS ? 'SOON' : 'LATER', daysLeft };
}

/** Hatırlatma günleri (vadeye kalan gün). */
export const TAX_REMIND_DAYS = [3, 1] as const;

/** Bugün gönderilmesi gereken hatırlatma (kalan gün) ya da null. */
export function dueReminder(dueDate: string, today: string, sent: number[]): number | null {
  const left = diffDays(today, dueDate);
  if (left < 0) return null;
  // Ulaşılan en dar eşik: bir günde yalnız bir hatırlatma gider, geç kalınan geniş eşik atlanır.
  const target = [...TAX_REMIND_DAYS].sort((a, b) => a - b).find((d) => left <= d);
  return target != null && !sent.includes(target) ? target : null;
}

// ---------------------------------------------------------------------------
// Hazine: haftalık kovalar
// ---------------------------------------------------------------------------

export interface WeekBucket {
  start: string;
  end: string;
  label: string;
}

const SHORT_MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const shortDay = (d: string) => `${Number(d.slice(8))} ${SHORT_MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** Bugünden başlayan n tane yedi günlük dönem. */
export function weekBuckets(today: string, n: number): WeekBucket[] {
  return Array.from({ length: n }, (_, i) => {
    const start = addDay(today, i * 7);
    const end = addDay(start, 6);
    return { start, end, label: `${shortDay(start)} – ${shortDay(end)}` };
  });
}

/** Günün düştüğü dönemin sırası; vadesi geçmişse -1, ufkun dışındaysa null. */
export function bucketOf(buckets: WeekBucket[], day: string): number | null {
  if (!buckets.length) return null;
  if (day < buckets[0].start) return -1;
  const i = Math.floor(diffDays(buckets[0].start, day) / 7);
  return i < buckets.length ? i : null;
}

// ---------------------------------------------------------------------------
// s-finans: döviz banka hesabı (kur elle girilir)
// ---------------------------------------------------------------------------

export const BANK_CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP', 'CHF'] as const;
export type BankCurrency = (typeof BANK_CURRENCIES)[number];
export const CURRENCY_LABEL: Record<BankCurrency, string> = { TRY: 'Türk lirası', USD: 'ABD doları', EUR: 'Avro', GBP: 'İngiliz sterlini', CHF: 'İsviçre frangı' };
/** Kur üst sınırı: elle yazım hatasını yakalamak için (1 birim döviz en çok 10.000 TL). */
export const MAX_FX_RATE = 10_000;

/** Döviz tutarını (kuruş karşılığı alt birim) TL kuruşa çevirir; TL hesapta aynen döner, kur yoksa null. */
export function toTry(minor: number, currency: string, rate: number | null | undefined): number | null {
  if (currency === 'TRY') return minor;
  if (!rate || !(rate > 0)) return null;
  return Math.round(minor * rate);
}

/** Kuru metne çevirir: 32,5 → "32,5000". */
export const rateText = (rate: number) => rate.toLocaleString('tr-TR', { minimumFractionDigits: 4, maximumFractionDigits: 6 });

/** Döviz tutarı metni: 123456, USD → "1.234,56 USD". */
export function fxText(minor: number, currency: string): string {
  const v = (minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'TRY' ? `${v} TL` : `${v} ${currency}`;
}
