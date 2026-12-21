/**
 * Muhasebe kapanışı: saf hesaplar ve sabitler (veritabanı yok, birim testli).
 *
 * - Sistem hesap kalemleri ve Tek Düzen Hesap Planı'na göre önerilen kodlar.
 * - Yevmiye satırı, fiş dengesi ve muhasebe programına aktarım düzenleri.
 * - Demirbaş amortisman tablosu (VUK: yıllık; normal ya da azalan bakiyeler).
 * - Dönem (YYYY-MM) yardımcıları.
 *
 * Tutarlar kuruş (tam sayı).
 */

/** Sistem kalemleri: kullanıcı kodu değiştirebilir; boşsa önerilen kod kullanılır. */
export const SYSTEM_ACCOUNTS = {
  CASH: { label: 'Kasa (nakit)', code: '100', name: 'Kasa' },
  BANK: { label: 'Banka', code: '102', name: 'Bankalar' },
  CARD_RECEIVABLE: { label: 'Kredi kartı tahsilatı', code: '108', name: 'Diğer hazır değerler' },
  RECEIVABLE: { label: 'Alıcılar (müşteri carileri)', code: '120', name: 'Alıcılar' },
  INVENTORY: { label: 'Stok (ticari mal / ilk madde)', code: '153', name: 'Ticari mallar' },
  VAT_INPUT: { label: 'İndirilecek KDV (oran eşlemesi yoksa)', code: '191', name: 'İndirilecek KDV' },
  FIXED_ASSET: { label: 'Demirbaşlar', code: '255', name: 'Demirbaşlar' },
  ACCUMULATED_DEPRECIATION: { label: 'Birikmiş amortismanlar', code: '257', name: 'Birikmiş amortismanlar' },
  PAYABLE: { label: 'Satıcılar (tedarikçi carileri)', code: '320', name: 'Satıcılar' },
  VAT_OUTPUT: { label: 'Hesaplanan KDV (oran eşlemesi yoksa)', code: '391', name: 'Hesaplanan KDV' },
  SALES_REVENUE: { label: 'Satış geliri (etiket eşlemesi yoksa)', code: '600', name: 'Yurt içi satışlar' },
  COGS: { label: 'Satılan malın maliyeti', code: '621', name: 'Satılan ticari mallar maliyeti' },
  WASTE: { label: 'Zayi ve fire', code: '689', name: 'Diğer olağandışı gider ve zararlar' },
  INVENTORY_DIFF: { label: 'Sayım ve düzeltme farkı', code: '659', name: 'Diğer olağan gider ve zararlar' },
  EXPENSE_DEFAULT: { label: 'Genel gider (kategori ve etiket eşlemesi yoksa)', code: '770', name: 'Genel yönetim giderleri' },
  DEPRECIATION_EXPENSE: { label: 'Amortisman gideri', code: '770.01', name: 'Amortisman giderleri' },
  ROUNDING: { label: 'Yuvarlama farkı', code: '659.01', name: 'Yuvarlama farkları' },
} as const;
export type SystemAccount = keyof typeof SYSTEM_ACCOUNTS;
export const SYSTEM_ACCOUNT_KEYS = Object.keys(SYSTEM_ACCOUNTS) as SystemAccount[];

export const MAP_SOURCE_TYPES = ['SYSTEM', 'TAG', 'EXPENSE_CATEGORY', 'PAYMENT_METHOD', 'VAT_IN', 'VAT_OUT'] as const;
export type MapSourceType = (typeof MAP_SOURCE_TYPES)[number];

/** Ödeme yönteminin varsayılan karşı hesabı. */
export const PAYMENT_METHOD_SYSTEM: Record<string, SystemAccount> = {
  CASH_REGISTER: 'CASH',
  CASH: 'CASH',
  CARD: 'CARD_RECEIVABLE',
  BANK_TRANSFER: 'BANK',
  OTHER: 'BANK',
};

/** Hesap kodu: rakam, nokta, tire ve harf; 1–40 karakter. */
export function normalizeAccountCode(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().replace(/\s+/g, '');
  if (!v) return null;
  if (!/^[0-9A-Za-z.\-]{1,40}$/.test(v)) throw new Error('Hesap kodu yalnızca rakam, harf, nokta ve tire içerebilir (en çok 40 karakter).');
  return v;
}

/** Hesap kodu çözümleyici: eşleme anahtarı → kod ve ad. */
export interface AccountRef {
  code: string;
  name: string;
}
export type MapLookup = Map<string, { code: string; name: string | null }>;
export const mapKey = (type: MapSourceType, key: string) => `${type}:${key}`;

export function systemAccount(maps: MapLookup, key: SystemAccount): AccountRef {
  const m = maps.get(mapKey('SYSTEM', key));
  const d = SYSTEM_ACCOUNTS[key];
  return { code: m?.code ?? d.code, name: m?.name ?? d.name };
}

// --- Yevmiye ---

export interface JournalLine {
  account: AccountRef;
  debit: number;
  credit: number;
  /** Satır açıklaması. */
  text: string;
}

export interface JournalEntry {
  /** Fiş numarası (dosyada sıra numarası olarak da yazılır). */
  no: number;
  date: string;
  /** Kaynak: SALES, PURCHASE, PAYMENT, COLLECTION, EXPENSE, COST_CLOSE, DEPRECIATION */
  source: string;
  documentNo: string;
  description: string;
  branchName: string;
  partyName: string | null;
  partyTaxId: string | null;
  lines: JournalLine[];
}

/** Satırları sadeleştirir (aynı hesap ve yöndeki satırları birleştirir, sıfırları atar) ve fişi dengeler. */
export function balanceEntry(lines: JournalLine[], rounding: AccountRef): JournalLine[] {
  const merged: JournalLine[] = [];
  for (const raw of lines) {
    // Satırın net tutarı tek yöne yazılır: eksi borç alacağa geçer (ör. iade, eksi yuvarlama).
    const net = raw.debit - raw.credit;
    if (!net) continue;
    const l: JournalLine = { ...raw, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
    const same = merged.find((m) => m.account.code === l.account.code && m.text === l.text && !!m.debit === !!l.debit);
    if (same) {
      same.debit += l.debit;
      same.credit += l.credit;
    } else merged.push({ ...l });
  }
  const diff = merged.reduce((s, l) => s + l.debit - l.credit, 0);
  if (diff !== 0) merged.push({ account: rounding, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, text: 'Yuvarlama farkı' });
  return merged;
}

export const entryTotals = (e: Pick<JournalEntry, 'lines'>) => ({
  debit: e.lines.reduce((s, l) => s + l.debit, 0),
  credit: e.lines.reduce((s, l) => s + l.credit, 0),
});

/** Hesap bazında borç/alacak toplamları (mizan özeti). */
export function trialBalance(entries: JournalEntry[]): { code: string; name: string; debit: number; credit: number; balance: number }[] {
  const by = new Map<string, { code: string; name: string; debit: number; credit: number }>();
  for (const e of entries)
    for (const l of e.lines) {
      const row = by.get(l.account.code) ?? { code: l.account.code, name: l.account.name, debit: 0, credit: 0 };
      row.debit += l.debit;
      row.credit += l.credit;
      by.set(l.account.code, row);
    }
  return [...by.values()].sort((a, b) => a.code.localeCompare(b.code, 'tr', { numeric: true })).map((r) => ({ ...r, balance: r.debit - r.credit }));
}

// --- Aktarım düzenleri ---

export const EXPORT_LAYOUTS = {
  GENEL: { label: 'Genel yevmiye (her programa uyarlanabilir)', dateStyle: 'iso' },
  LUCA: { label: 'Luca fiş aktarımı düzeni', dateStyle: 'tr' },
  LOGO: { label: 'Logo fiş aktarımı düzeni', dateStyle: 'tr' },
  MIKRO: { label: 'Mikro yevmiye aktarımı düzeni', dateStyle: 'tr' },
} as const;
export type ExportLayout = keyof typeof EXPORT_LAYOUTS;
export const EXPORT_LAYOUT_KEYS = Object.keys(EXPORT_LAYOUTS) as ExportLayout[];

export interface FlatJournalRow {
  entry: JournalEntry;
  line: JournalLine;
  lineNo: number;
}

export const trDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;
const tl = (kurus: number) => (kurus ? kurus / 100 : 0);

/** Düzene göre sütunlar. Değerler sayı ya da metin; tarih düzenin biçiminde. */
export function layoutColumns(layout: ExportLayout): { header: string; value: (r: FlatJournalRow) => string | number }[] {
  const date = (d: string) => (EXPORT_LAYOUTS[layout].dateStyle === 'tr' ? trDate(d) : d);
  const detail = (r: FlatJournalRow) => [r.line.text, r.entry.partyName].filter(Boolean).join(' · ');
  switch (layout) {
    case 'LUCA':
      return [
        { header: 'Fiş No', value: (r) => r.entry.no },
        { header: 'Fiş Tarihi', value: (r) => date(r.entry.date) },
        { header: 'Fiş Açıklama', value: (r) => r.entry.description },
        { header: 'Hesap Kodu', value: (r) => r.line.account.code },
        { header: 'Evrak No', value: (r) => r.entry.documentNo },
        { header: 'Evrak Tarihi', value: (r) => date(r.entry.date) },
        { header: 'Detay Açıklama', value: detail },
        { header: 'Borç', value: (r) => tl(r.line.debit) },
        { header: 'Alacak', value: (r) => tl(r.line.credit) },
      ];
    case 'LOGO':
      return [
        { header: 'FİŞ NO', value: (r) => r.entry.no },
        { header: 'TARİH', value: (r) => date(r.entry.date) },
        { header: 'SATIR NO', value: (r) => r.lineNo },
        { header: 'HESAP KODU', value: (r) => r.line.account.code },
        { header: 'BELGE NO', value: (r) => r.entry.documentNo },
        { header: 'AÇIKLAMA', value: detail },
        { header: 'BORÇ', value: (r) => tl(r.line.debit) },
        { header: 'ALACAK', value: (r) => tl(r.line.credit) },
        { header: 'İŞYERİ', value: (r) => r.entry.branchName },
      ];
    case 'MIKRO':
      return [
        { header: 'Fiş Tarihi', value: (r) => date(r.entry.date) },
        { header: 'Fiş Sıra No', value: (r) => r.entry.no },
        { header: 'Satır No', value: (r) => r.lineNo },
        { header: 'Hesap Kodu', value: (r) => r.line.account.code },
        { header: 'Açıklama', value: detail },
        { header: 'Evrak No', value: (r) => r.entry.documentNo },
        { header: 'Borç', value: (r) => tl(r.line.debit) },
        { header: 'Alacak', value: (r) => tl(r.line.credit) },
      ];
    default:
      return [
        { header: 'Fiş no', value: (r) => r.entry.no },
        { header: 'Tarih', value: (r) => date(r.entry.date) },
        { header: 'Kaynak', value: (r) => SOURCE_LABEL[r.entry.source] ?? r.entry.source },
        { header: 'Belge no', value: (r) => r.entry.documentNo },
        { header: 'Fiş açıklaması', value: (r) => r.entry.description },
        { header: 'Satır', value: (r) => r.lineNo },
        { header: 'Hesap kodu', value: (r) => r.line.account.code },
        { header: 'Hesap adı', value: (r) => r.line.account.name },
        { header: 'Satır açıklaması', value: (r) => r.line.text },
        { header: 'Borç (TL)', value: (r) => tl(r.line.debit) },
        { header: 'Alacak (TL)', value: (r) => tl(r.line.credit) },
        { header: 'Cari', value: (r) => r.entry.partyName ?? '' },
        { header: 'Vergi no', value: (r) => r.entry.partyTaxId ?? '' },
        { header: 'Şube', value: (r) => r.entry.branchName },
      ];
  }
}

export const SOURCE_LABEL: Record<string, string> = {
  SALES: 'Satış faturası',
  PURCHASE: 'Alış faturası',
  PAYMENT: 'Tedarikçi ödemesi',
  COLLECTION: 'Müşteri tahsilatı',
  EXPENSE: 'Gider',
  COST_CLOSE: 'Maliyet kapanışı',
  DEPRECIATION: 'Amortisman',
};

export function flatten(entries: JournalEntry[]): FlatJournalRow[] {
  return entries.flatMap((entry) => entry.lines.map((line, i) => ({ entry, line, lineNo: i + 1 })));
}

// --- Dönem ---

/** YYYY-MM → ilk ve son gün. */
export function periodRange(period: string): { start: string; end: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Dönem YYYY-AA biçiminde olmalı.');
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${period}-${String(last).padStart(2, '0')}` };
}

export const periodOf = (day: string) => day.slice(0, 7);

/** `period`ten `n` ay önceki/sonraki dönem. */
export function shiftPeriod(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const periodLabel = (period: string) => `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

// --- Maliyet kapanışı mutabakatı ---

export interface CostFlows {
  opening: number;
  purchases: number;
  cogs: number;
  waste: number;
  countDiff: number;
  adjustment: number;
  closing: number;
}

/**
 * Dönem başı + alış − satılan malın maliyeti − zayi ± sayım farkı ± elle düzeltme
 * = dönem sonu olmalı. Kalan fark (transfer, açılış yüklemesi, fiyat değişimi
 * kaynaklı değerleme farkı) "diğer" satırına yazılır; böylece tablo her zaman tutar.
 */
export function reconcile(f: CostFlows): CostFlows & { other: number } {
  const other = f.closing - (f.opening + f.purchases - f.cogs - f.waste + f.countDiff + f.adjustment);
  return { ...f, other };
}

// --- Demirbaş amortismanı ---

export const ASSET_CATEGORIES = {
  FURNITURE: { label: 'Mobilya ve dekorasyon', years: 5 },
  KITCHEN: { label: 'Mutfak ve bar ekipmanı', years: 5 },
  ELECTRONICS: { label: 'Bilgisayar, kasa ve elektronik', years: 4 },
  VEHICLE: { label: 'Taşıt', years: 5 },
  LEASEHOLD: { label: 'Özel maliyet (kiralık yer tadilatı)', years: 5 },
  OTHER: { label: 'Diğer demirbaş', years: 5 },
} as const;
export type AssetCategory = keyof typeof ASSET_CATEGORIES;
export const ASSET_CATEGORY_KEYS = Object.keys(ASSET_CATEGORIES) as AssetCategory[];

export const DEPRECIATION_METHODS = {
  STRAIGHT_LINE: 'Normal (eşit tutarlı)',
  DECLINING_BALANCE: 'Azalan bakiyeler',
} as const;
export type DepreciationMethod = keyof typeof DEPRECIATION_METHODS;

export interface ScheduleRow {
  year: number;
  /** Yıl başı net değer. */
  opening: number;
  depreciation: number;
  accumulated: number;
  /** Yıl sonu net değer. */
  closing: number;
  /** Bu yılın aylık gider payı (yönetim raporları için). */
  monthly: number;
}

/**
 * Yıllık amortisman tablosu (VUK 315-317 mantığı): ilk yıl tam yıl sayılır.
 * Normal yöntemde oran 1/ömür; azalan bakiyelerde oran 2/ömür (en çok %50),
 * son yılda kalan değer tamamen yazılır. Hurda değeri altına inilmez.
 */
export function depreciationSchedule(a: { cost: number; salvageValue: number; usefulLifeYears: number; method: DepreciationMethod; acquisitionYear: number }): ScheduleRow[] {
  const base = a.cost - a.salvageValue;
  if (base <= 0 || a.usefulLifeYears < 1) return [];
  const rows: ScheduleRow[] = [];
  let accumulated = 0;
  const declRate = Math.min(0.5, 2 / a.usefulLifeYears);
  for (let i = 0; i < a.usefulLifeYears; i++) {
    const remaining = base - accumulated;
    const last = i === a.usefulLifeYears - 1;
    let dep: number;
    if (last) dep = remaining;
    else if (a.method === 'DECLINING_BALANCE') dep = Math.round((a.cost - accumulated) * declRate);
    else dep = Math.round(base / a.usefulLifeYears);
    dep = Math.max(0, Math.min(dep, remaining));
    const opening = a.cost - accumulated;
    accumulated += dep;
    rows.push({ year: a.acquisitionYear + i, opening, depreciation: dep, accumulated, closing: a.cost - accumulated, monthly: Math.round(dep / 12) });
  }
  return rows;
}

/** Belli bir günde birikmiş amortisman ve net defter değeri (yıl içinde aylık pay). */
export function bookValueAt(schedule: ScheduleRow[], cost: number, day: string): { accumulated: number; net: number } {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  let accumulated = 0;
  for (const r of schedule) {
    if (r.year < year) accumulated = r.accumulated;
    else if (r.year === year) accumulated = r.accumulated - r.depreciation + Math.round((r.depreciation * month) / 12);
  }
  return { accumulated, net: cost - accumulated };
}
