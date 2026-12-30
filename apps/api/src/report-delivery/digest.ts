/**
 * E-posta rapor aboneliğinin saf parçaları: gönderim zamanı, özetlenen dönem
 * ve e-postanın metni. Veritabanına dokunmaz; birim testiyle denenir.
 *
 * E-posta metni, grafik ve XLSX eki alıcının dilinde kurulur (`lang`,
 * varsayılan Türkçe; Türkçe çıktı eskisiyle aynı). Abonelik adı, kapsam,
 * şube/ürün adları gibi veriler çevrilmez.
 */
import { t, type Lang } from '../i18n/dictionary';
import { moneyHead, moneyUnit } from '../sales/currency';
import { countRows, criticalRows, type StockDigestRow, type StockPeriodRow, usageRows, usedQuantity } from '../stock/stock-digest';

export const SECTION_KEYS = ['totals', 'branches', 'products', 'categories', 'payments', 'hours', 'franchise', 'budget', 'mobile', 'chart', 'alerts', 'stockCritical', 'stockOnHand', 'stockUsage', 'stockCounts'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

/** Yalnız stok görme izni isteyen bölümler. */
export const isStockSection = (key: string) => key.startsWith('stock');

/** Satış görme izni isteyen bölümler; stok bölümleri yalnız stok izni ister. */
export const SALES_SECTIONS: ReadonlySet<SectionKey> = new Set(SECTION_KEYS.filter((k) => !isStockSection(k)));

export const SECTION_CATALOG: { key: SectionKey; label: string; description: string }[] = [
  { key: 'totals', label: 'Ciro özeti', description: 'Net ciro, fiş sayısı, ortalama hesap, indirim, iptal ve iade; önceki döneme göre değişim.' },
  { key: 'branches', label: 'Şubeler', description: 'Şube şube net ciro, fiş sayısı ve önceki döneme göre değişim.' },
  { key: 'products', label: 'En çok satan ürünler', description: 'Ciroya göre ilk 10 ürün: adet ve tutar.' },
  { key: 'categories', label: 'Kategoriler', description: 'Kategori kategori adet ve ciro.' },
  { key: 'payments', label: 'Ödeme tipleri', description: 'Nakit, kart, yemek kartı ve diğerlerinin tutarı ve payı.' },
  { key: 'hours', label: 'Yoğun saatler', description: 'En yoğun üç saat ve o saatlerin cirosu.' },
  // k-merkez: franchise günlük raporu
  { key: 'franchise', label: 'Franchise günlük raporu', description: 'Dönemin son günü için bütün şubeler: net ciro, fiş, ortalama hesap, geçen haftanın aynı günüyle kıyas ve uyarılar (satış yok, sert düşüş, yüksek iptal). Yalnız şubeli işletmede.' },
  // u-rapor-isletme: aylık bütçe ilerlemesi ve müşteri uygulaması raporu.
  { key: 'budget', label: 'Aylık bütçe ilerlemesi', description: 'Bu ayın ciro bütçesi, gerçekleşen, bu güne kadar beklenen ve ay sonu tahmini; geride kalan şube işaretli.' },
  { key: 'mobile', label: 'Müşteri uygulaması', description: 'Aktif üye, yeni kurulum, bildirim açılma oranı, uygulamadan sipariş ve puan ortalaması; önceki döneme göre değişim.' },
  // u-rapor-satis (28, 58)
  { key: 'chart', label: 'Satış grafiği (görsel)', description: 'Günlükte saat saat, haftalıkta gün gün net ciro sütun grafiği; e-postaya görsel (SVG) olarak eklenir.' },
  { key: 'alerts', label: 'Eşik uyarıları', description: 'Olağandışı ikram yapan personel-günler, saat başı cirosu alt eşiğin altında kalan personel ve planlanan–gerçekleşen çalışma farkı eşiği aşan kişiler (Satış raporu eşikleri). Uyarı yoksa "uyarı yok" yazar.' },
  { key: 'stockCritical', label: 'Kritik stok', description: 'Kritik seviyenin altına düşen ürünler, şube şube: kalan miktar ve kritik seviye. Yalnız stok görme izni olan alıcıya yazılır.' },
  { key: 'stockOnHand', label: 'Eldeki stok', description: 'Şubelerdeki ürün miktarları ve son alış fiyatıyla değerleri, gönderildiği andaki durumla. Yalnız stok görme izni olan alıcıya yazılır.' },
  { key: 'stockUsage', label: 'Stok tüketimi', description: 'Dönemde satıştan düşen, zayi olan ve sayımda eksik çıkan malzeme, şube şube miktar ve tutarıyla. Yalnız stok görme izni olan alıcıya yazılır.' },
  { key: 'stockCounts', label: 'Sayım farkları', description: 'Dönemde sayımda eksik ya da fazla çıkan ürünler, şube şube miktar ve tutarıyla. Yalnız stok görme izni olan alıcıya yazılır.' },
];

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const WEEKDAY_LABELS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

const DAY_MS = 86_400_000;

/** Bir anın verilen saat dilimindeki yerel tarih ve saat parçaları. */
export function localParts(at: Date, tz: string): { y: number; m: number; d: number; h: number; min: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1;
  return { y: Number(get('year')), m: Number(get('month')), d: Number(get('day')), h: Number(get('hour')) % 24, min: Number(get('minute')), weekday: wd };
}

/** Saat dilimi tanınıyor mu. */
export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Yerel tarih ve saatin (tam saat) gerçek anı. Yaz saati geçişinde en yakın geçerli an. */
export function zonedInstant(y: number, m: number, d: number, hour: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hour);
  let t = guess;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(t), tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    const diff = asUtc - guess;
    if (diff === 0) break;
    t -= diff;
  }
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dayStr = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** YYYY-AA-GG gününe gün ekler. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return dayStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export interface Schedule {
  frequency: Frequency;
  weekday: number | null;
  /** Aylıkta gönderim günü (1-31); kısa ayda ayın son günü. */
  monthDay?: number | null;
  sendHour: number;
  timeZone: string;
}

/** `after` anından sonraki ilk gönderim anı (kesinlikle sonra). */
export function nextRunAt(s: Schedule, after: Date): Date {
  const local = localParts(after, s.timeZone);
  let day = dayStr(local.y, local.m, local.d);
  for (let i = 0; i < 40; i += 1) {
    const [y, m, d] = day.split('-').map(Number);
    const at = zonedInstant(y, m, d, s.sendHour, s.timeZone);
    const wd = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const dayOk = s.frequency === 'DAILY' || (s.frequency === 'MONTHLY' ? d === Math.min(s.monthDay ?? 1, lastDay) : wd === (s.weekday ?? 1));
    if (dayOk && at.getTime() > after.getTime()) return at;
    day = addDays(day, 1);
  }
  // Ulaşılmaz: 40 gün içinde her zaman bir gün bulunur.
  return new Date(after.getTime() + DAY_MS);
}

/**
 * Gönderimin özetlediği dönem: günlükte gönderim gününden önceki gün,
 * haftalıkta önceki yedi gün (dün dahil), aylıkta önceki takvim ayı. Anahtar
 * aynı dönemin iki kez gönderilmesini engeller.
 */
export function periodFor(s: Pick<Schedule, 'frequency' | 'timeZone'>, at: Date): { from: string; to: string; key: string } {
  const local = localParts(at, s.timeZone);
  const today = dayStr(local.y, local.m, local.d);
  if (s.frequency === 'MONTHLY') {
    const to = addDays(dayStr(local.y, local.m, 1), -1);
    const from = `${to.slice(0, 7)}-01`;
    return { from, to, key: `M:${from}` };
  }
  const to = addDays(today, -1);
  const from = s.frequency === 'DAILY' ? to : addDays(today, -7);
  return { from, to, key: `${s.frequency === 'DAILY' ? 'D' : 'W'}:${from}` };
}

export function scheduleLabel(s: Schedule): string {
  const hour = `${pad(s.sendHour)}:00`;
  if (s.frequency === 'MONTHLY') return `Her ayın ${(s.monthDay ?? 1) >= 31 ? 'son günü' : `${s.monthDay ?? 1}. günü`} ${hour}`;
  return s.frequency === 'DAILY' ? `Her gün ${hour}` : `Her ${WEEKDAY_LABELS[(s.weekday ?? 1) - 1]} ${hour}`;
}

// ---------------------------------------------------------------------------
// E-posta metni
// ---------------------------------------------------------------------------

export interface DigestTotals {
  net: number;
  gross: number;
  receipts: number;
  avgBasket: number;
  discount: number;
  cancelledCount: number;
  cancelledTotal: number;
  returnCount: number;
}

export interface DigestData {
  /** Dönemin para birimi; yoksa lira yazılır. */
  currency?: string | null;
  period: { from: string; to: string };
  compare: { from: string; to: string; change: { net: number | null; receipts: number | null; avgBasket: number | null } } | null;
  totals: DigestTotals;
  branches: { branchId: string; businessId: string; branchName: string; businessName: string; net: number; receipts: number; change: number | null }[];
  products: { name: string; quantity: number; revenue: number }[];
  categories: { category: string; quantity: number; revenue: number }[];
  payments: { label: string; amount: number; share: number }[];
  hours: { hour: number; net: number; receipts: number }[];
  /** u-rapor-satis (28): dönemin günleri (haftalık grafik için). */
  days?: { day: string; net: number }[];
  /** u-rapor-satis (58): eşik uyarıları; yetki yoksa ya da hesaplanmadıysa boş. */
  alerts?: { limits: string; rows: { kind: string; day: string; branch: string; staff: string; detail: string }[]; skipped: string[] } | null;
  /** k-merkez: franchise günlük raporu (dönemin son günü); tek işletmede ya da yetki yoksa boş. */
  franchise?: { day: string; compareDay: string; rows: { branch: string; currency?: string | null; net: number | null; receipts: number; avgBasket: number | null; prevNet: number | null; change: number | null; alerts: string[] }[] } | null;
  /** u-rapor-isletme: içinde bulunulan ayın bütçe ilerlemesi; bütçe yoksa boş dizi. */
  budget?: { month: string; rows: DigestBudgetRow[] } | null;
  /** Bütçe başka para birimindeyse bölüm e-postaya hiç yazılmaz. */
  budgetHidden?: boolean;
  /** u-rapor-isletme: müşteri uygulaması (işletme başına); uygulama yetkisi yoksa null. */
  mobile?: DigestMobileRow[] | null;
  /** Stok satırları (şube × ürün); stok bölümü seçilmediyse ya da izin yoksa boş. */
  stock?: StockDigestRow[] | null;
  /** Dönemin tüketimi ve sayım farkı (şube × ürün); bölümü seçilmediyse ya da izin yoksa boş. */
  stockPeriod?: StockPeriodRow[] | null;
  /** Alıcının görme izni olmayan bölümler: e-postaya ve eklere hiç yazılmaz. */
  hidden?: SectionKey[];
}

export interface DigestBudgetRow {
  branch: string;
  budget: number;
  actual: number;
  progressPct: number | null;
  expectedPct: number | null;
  forecast: number | null;
  behind: boolean;
}

export interface DigestMobileFigures {
  activeMembers: number;
  installs: number;
  notificationsSent: number;
  openRate: number | null;
  inAppOrders: number;
  /** İşletmenin para birimi özetinkinden farklıysa null. */
  inAppOrderTotal: number | null;
  ratingAvg: number | null;
}

export interface DigestMobileRow {
  business: string;
  current: DigestMobileFigures;
  previous: DigestMobileFigures;
}

/** Önceki döneme göre yüzde değişim (bir ondalık); önceki 0 ise null. */
export function changePct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

export interface DigestInput {
  name: string;
  sections: SectionKey[];
  scopeLabel: string;
  appName: string;
  link: string;
  test?: boolean;
  /** Başlığın altına yazılan ek bilgiler (ör. ekteki rapor dosyası). */
  notes?: string[];
}

/** Kuruş → "1.234,50 TL"; `unit` başka para biriminin yazısıdır. */
function moneyText(kurus: number, unit: string): string {
  return `${(Math.round(kurus) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`;
}

const qty = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 3 });
const pct = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${n.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}%`);

function dayTr(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}

export function periodLabel(p: { from: string; to: string }): string {
  return p.from === p.to ? dayTr(p.from) : `${dayTr(p.from)} – ${dayTr(p.to)}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

interface Block {
  title: string;
  head: string[];
  rows: string[][];
  empty: string;
}

/** E-posta gövdesinde bir stok bölümünün en çok satırı; tamamı stok durumu sayfasında ve XLSX ekindedir. */
const STOCK_ROWS = 50;

function stockBlock(key: 'stockCritical' | 'stockOnHand', rows: StockDigestRow[], lang: Lang): Block {
  const critical = key === 'stockCritical';
  const list = critical ? criticalRows(rows) : rows;
  const amount = (r: StockDigestRow) => `${qty(r.quantity)} ${r.unit}`;
  const more = list.length - STOCK_ROWS;
  return {
    title: critical ? t(lang, 'Kritik stok (gönderim anındaki durum)') : t(lang, 'Eldeki stok (gönderim anındaki durum)'),
    head: [t(lang, 'Şube'), t(lang, 'Ürün'), t(lang, 'Kalan'), critical ? t(lang, 'Kritik seviye') : t(lang, 'Değer')],
    rows: [
      ...list.slice(0, STOCK_ROWS).map((r) => [r.branch, r.name, amount(r), critical ? `${qty(r.criticalLevel ?? 0)} ${r.unit}` : r.value === null ? '—' : moneyText(r.value, moneyUnit(r.currency))]),
      ...(more > 0 ? [[t(lang, '{n} satır daha var; tamamı stok durumu sayfasındadır.', { n: more }), '', '', '']] : []),
    ],
    empty: critical ? t(lang, 'Kritik seviyenin altında ürün yok.') : t(lang, 'Elde stok yok.'),
  };
}

/** Tüketim dökümünde sayım farkı, tüketim raporundaki gibi eksik artıdır: üç sütunun toplamı tüketimi verir. */
const missing = (r: StockPeriodRow) => (r.counted ? -r.counted : 0);

/** Dönem bölümü: tüketim ya da sayım farkı. Tutarı bilinmeyen satır toplama girmez, toplamın yanında yazılır. */
function stockPeriodBlock(key: 'stockUsage' | 'stockCounts', all: StockPeriodRow[], lang: Lang): Block {
  const counts = key === 'stockCounts';
  const list = counts ? countRows(all) : usageRows(all);
  const value = (r: StockPeriodRow) => (counts ? r.countedValue : r.usedValue);
  const amount = (r: StockPeriodRow) => {
    const n = counts ? r.counted : usedQuantity(r);
    return `${counts && n > 0 ? '+' : ''}${qty(n)} ${r.unit}`;
  };
  const total = [...new Set(list.map((r) => r.currency))].map((c) => moneyText(list.reduce((sum, r) => sum + (r.currency === c ? (value(r) ?? 0) : 0), 0), moneyUnit(c))).join(' + ');
  const unpriced = list.filter((r) => value(r) === null).length;
  const more = list.length - STOCK_ROWS;
  return {
    title: counts ? t(lang, 'Sayım farkları') : t(lang, 'Stok tüketimi'),
    head: [t(lang, 'Şube'), t(lang, 'Ürün'), counts ? t(lang, 'Sayım farkı') : t(lang, 'Tüketim'), t(lang, 'Tutar')],
    rows: [
      ...(list.length > 1 ? [[t(lang, 'Toplam'), unpriced ? t(lang, 'fiyatı bilinmeyen {n} ürün hariç', { n: unpriced }) : '', '', total]] : []),
      ...list.slice(0, STOCK_ROWS).map((r) => { const v = value(r); return [r.branch, r.name, amount(r), v === null ? '—' : moneyText(v, moneyUnit(r.currency))]; }),
      ...(more > 0 ? [[t(lang, '{n} satır daha var; tamamı stok raporlarındadır.', { n: more }), '', '', '']] : []),
    ],
    empty: counts ? t(lang, 'Bu dönemde sayım farkı yok.') : t(lang, 'Bu dönemde stok tüketimi yok.'),
  };
}

const writes = (data: DigestData, key: SectionKey) => !data.hidden?.includes(key);

function blocks(data: DigestData, sections: SectionKey[], lang: Lang = 'tr'): Block[] {
  const out: Block[] = [];
  const unit = moneyUnit(data.currency);
  const money = (kurus: number | null) => (kurus === null ? '—' : moneyText(kurus, unit));
  const tot = data.totals;
  for (const key of SECTION_KEYS) {
    if (!sections.includes(key) || !writes(data, key) || (key === 'budget' && data.budgetHidden)) continue;
    if (key === 'stockCritical' || key === 'stockOnHand') {
      if (data.stock) out.push(stockBlock(key, data.stock, lang));
      continue;
    }
    if (key === 'stockUsage' || key === 'stockCounts') {
      if (data.stockPeriod) out.push(stockPeriodBlock(key, data.stockPeriod, lang));
      continue;
    }
    if (key === 'totals') {
      const ch = data.compare?.change;
      out.push({
        title: t(lang, 'Ciro özeti'),
        head: [t(lang, 'Gösterge'), t(lang, 'Değer'), t(lang, 'Önceki döneme göre')],
        rows: [
          [t(lang, 'Net ciro'), money(tot.net), pct(ch?.net ?? null)],
          [t(lang, 'Fiş sayısı'), qty(tot.receipts), pct(ch?.receipts ?? null)],
          [t(lang, 'Ortalama hesap'), money(tot.avgBasket), pct(ch?.avgBasket ?? null)],
          [t(lang, 'İndirim'), money(tot.discount), ''],
          [t(lang, 'İptal'), t(lang, '{count} fiş · {amount}', { count: qty(tot.cancelledCount), amount: money(tot.cancelledTotal) }), ''],
          [t(lang, 'İade'), t(lang, '{count} fiş', { count: qty(tot.returnCount) }), ''],
        ],
        empty: '',
      });
    } else if (key === 'branches') {
      out.push({ title: t(lang, 'Şubeler'), head: [t(lang, 'Şube'), t(lang, 'Net ciro'), t(lang, 'Fiş'), t(lang, 'Değişim')], rows: data.branches.map((b) => [b.branchName, money(b.net), qty(b.receipts), pct(b.change)]), empty: t(lang, 'Şube satışı yok.') });
    } else if (key === 'products') {
      out.push({ title: t(lang, 'En çok satan ürünler'), head: [t(lang, 'Ürün'), t(lang, 'Adet'), t(lang, 'Tutar')], rows: data.products.slice(0, 10).map((p) => [p.name, qty(p.quantity), money(p.revenue)]), empty: t(lang, 'Ürün satışı yok.') });
    } else if (key === 'categories') {
      out.push({ title: t(lang, 'Kategoriler'), head: [t(lang, 'Kategori'), t(lang, 'Adet'), t(lang, 'Ciro')], rows: data.categories.slice(0, 15).map((c) => [c.category, qty(c.quantity), money(c.revenue)]), empty: t(lang, 'Kategori satışı yok.') });
    } else if (key === 'payments') {
      out.push({ title: t(lang, 'Ödeme tipleri'), head: [t(lang, 'Ödeme tipi'), t(lang, 'Tutar'), t(lang, 'Pay')], rows: data.payments.map((p) => [p.label, money(p.amount), `%${p.share.toLocaleString('tr-TR')}`]), empty: t(lang, 'Ödeme yok.') });
    } else if (key === 'franchise') {
      const f = data.franchise;
      out.push({
        title: f ? t(lang, 'Franchise günlük raporu · {day} (kıyas {compareDay})', { day: dayTr(f.day), compareDay: dayTr(f.compareDay) }) : t(lang, 'Franchise günlük raporu'),
        head: [t(lang, 'Şube'), t(lang, 'Net ciro'), t(lang, 'Fiş'), t(lang, 'Ort. hesap'), t(lang, 'Geçen hafta'), t(lang, 'Değişim'), t(lang, 'Uyarı')],
        // Satışsız şubenin geçen haftası özetten başka birimde olabilir: satır kendi birimiyle yazılır.
        rows: (f?.rows ?? []).map((r) => {
          const own = (kurus: number | null) => (kurus === null ? '—' : moneyText(kurus, moneyUnit(r.currency ?? data.currency)));
          return [r.branch, own(r.net), qty(r.receipts), own(r.avgBasket), own(r.prevNet), pct(r.change), r.alerts.join('; ') || '—'];
        }),
        empty: f ? t(lang, 'Şube yok.') : t(lang, 'Franchise günlük raporu yalnız şubeli işletmede hazırlanır.'),
      });
    } else if (key === 'budget') {
      const b = data.budget;
      out.push({
        title: b ? t(lang, 'Aylık bütçe ilerlemesi · {month}', { month: b.month }) : t(lang, 'Aylık bütçe ilerlemesi'),
        head: [t(lang, 'Şube'), t(lang, 'Bütçe'), t(lang, 'Gerçekleşen'), t(lang, 'İlerleme'), t(lang, 'Beklenen'), t(lang, 'Ay sonu tahmini')],
        rows: (b?.rows ?? []).map((r) => [
          r.behind ? t(lang, '{branch} (geride)', { branch: r.branch }) : r.branch,
          money(r.budget),
          money(r.actual),
          r.progressPct === null ? '—' : `%${r.progressPct.toLocaleString('tr-TR')}`,
          r.expectedPct === null ? '—' : `%${r.expectedPct.toLocaleString('tr-TR')}`,
          r.forecast === null ? '—' : money(r.forecast),
        ]),
        empty: t(lang, 'Bu ay için girilmiş bütçe yok.'),
      });
    } else if (key === 'mobile') {
      const rows: string[][] = [];
      for (const m of data.mobile ?? []) {
        const c = m.current;
        const p = m.previous;
        const rate = (v: number | null) => (v === null ? '—' : `%${(Math.round(v * 1000) / 10).toLocaleString('tr-TR')}`);
        rows.push(
          [m.business, t(lang, 'Aktif üye'), qty(c.activeMembers), pct(changePct(c.activeMembers, p.activeMembers))],
          [m.business, t(lang, 'Yeni kurulum'), qty(c.installs), pct(changePct(c.installs, p.installs))],
          [m.business, t(lang, 'Bildirim açılma oranı'), rate(c.openRate), t(lang, 'önceki {value}', { value: rate(p.openRate) })],
          [m.business, t(lang, 'Uygulamadan sipariş'), `${qty(c.inAppOrders)} · ${money(c.inAppOrderTotal)}`, pct(c.inAppOrderTotal === null || p.inAppOrderTotal === null ? null : changePct(c.inAppOrderTotal, p.inAppOrderTotal))],
          [m.business, t(lang, 'Puan ortalaması'), c.ratingAvg === null ? '—' : c.ratingAvg.toLocaleString('tr-TR', { maximumFractionDigits: 1 }), p.ratingAvg === null ? '' : t(lang, 'önceki {value}', { value: p.ratingAvg.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) })],
        );
      }
      out.push({ title: t(lang, 'Müşteri uygulaması'), head: [t(lang, 'İşletme'), t(lang, 'Gösterge'), t(lang, 'Değer'), t(lang, 'Önceki döneme göre')], rows, empty: data.mobile ? t(lang, 'Müşteri uygulaması açık işletme yok.') : t(lang, 'Müşteri uygulaması raporunu görme yetkiniz yok.') });
    } else if (key === 'chart') {
      const ch = chartSeries(data, lang);
      out.push({ title: t(lang, '{title} (görsel ekte)', { title: ch.title }), head: [ch.axis, t(lang, 'Net ciro')], rows: ch.points.filter((p) => p.value !== 0).map((p) => [p.label, money(p.value)]), empty: t(lang, 'Grafikte gösterilecek satış yok.') });
    } else if (key === 'alerts') {
      const a = data.alerts;
      out.push({
        title: a ? t(lang, 'Eşik uyarıları · {limits}', { limits: a.limits }) : t(lang, 'Eşik uyarıları'),
        head: [t(lang, 'Uyarı'), t(lang, 'Gün'), t(lang, 'Şube'), t(lang, 'Personel'), t(lang, 'Ayrıntı')],
        rows: (a?.rows ?? []).map((r) => [r.kind, r.day ? dayTr(r.day) : '—', r.branch || '—', r.staff, r.detail]),
        empty: a ? `${t(lang, 'Uyarı yok.')}${a.skipped.length ? ` (${a.skipped.join(' ')})` : ''}` : t(lang, 'Eşik uyarıları hesaplanamadı (yetki yok).'),
      });
    } else if (key === 'hours') {
      const top = [...data.hours].filter((h) => h.net > 0).sort((a, b) => b.net - a.net).slice(0, 3);
      out.push({ title: t(lang, 'Yoğun saatler'), head: [t(lang, 'Saat'), t(lang, 'Net ciro'), t(lang, 'Fiş')], rows: top.map((h) => [`${pad(h.hour)}:00–${pad((h.hour + 1) % 24)}:00`, money(h.net), qty(h.receipts)]), empty: t(lang, 'Saatlik satış yok.') });
    }
  }
  return out;
}

export function renderDigest(input: DigestInput, data: DigestData, lang: Lang = 'tr'): { subject: string; text: string; html: string } {
  const period = periodLabel(data.period);
  const subject = `${input.test ? t(lang, '[Deneme] ') : ''}${input.name} · ${period}`;
  const list = blocks(data, input.sections, lang);
  // Yalnız stok ya da rapor dosyası giden e-postada satıştan söz edilmez.
  const noSales = input.sections.some((k) => SALES_SECTIONS.has(k) && writes(data, k)) && data.totals.receipts === 0 && data.totals.net === 0;
  const notes = input.notes ?? [];
  const footer = t(lang, 'Bu e-postayı {app} üzerindeki rapor aboneliği gönderdi. Aboneliği panelde Raporlar › Rapor dosyaları ve abonelikler sayfasından değiştirebilir ya da kapatabilirsiniz.', { app: '{app}' });
  const lines: string[] = [];
  if (input.test) lines.push(t(lang, 'Bu bir deneme gönderimidir.'), '');
  lines.push(`${input.name}`, t(lang, 'Dönem: {period}', { period }), t(lang, 'Kapsam: {scope}', { scope: input.scopeLabel }));
  if (data.compare) lines.push(t(lang, 'Karşılaştırma: {period}', { period: periodLabel(data.compare) }));
  lines.push('');
  if (notes.length) lines.push(...notes, '');
  if (noSales) lines.push(t(lang, 'Bu dönemde satış kaydı yok.'), '');
  for (const b of list) {
    lines.push(b.title.toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : lang));
    if (!b.rows.length) lines.push(`  ${b.empty}`);
    for (const r of b.rows) lines.push(`  ${r.filter((c) => c !== '').join(' · ')}`);
    lines.push('');
  }
  lines.push(t(lang, 'Ayrıntılar için: {link}', { link: input.link }), '', footer.replace('{app}', () => input.appName));
  const text = lines.join('\n');

  const cell = 'padding:6px 10px;border-bottom:1px solid #dcdbd5;text-align:left;font-size:14px';
  const tables = list
    .map((b) => {
      const body = b.rows.length
        ? b.rows.map((r) => `<tr>${r.map((c) => `<td style="${cell}">${escapeHtml(c)}</td>`).join('')}</tr>`).join('')
        : `<tr><td style="${cell}" colspan="${b.head.length}">${escapeHtml(b.empty)}</td></tr>`;
      return `<h2 style="font-size:16px;margin:20px 0 8px">${escapeHtml(b.title)}</h2><table role="presentation" style="border-collapse:collapse;width:100%"><thead><tr>${b.head.map((h) => `<th style="${cell};color:#596468;font-weight:600">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
    })
    .join('');
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#16262c;max-width:640px">',
    input.test ? `<p style="background:#fff0c9;padding:8px 12px;border-radius:6px">${escapeHtml(t(lang, 'Bu bir deneme gönderimidir.'))}</p>` : '',
    `<h1 style="font-size:20px;margin:0 0 4px">${escapeHtml(input.name)}</h1>`,
    `<p style="margin:0;color:#596468">${escapeHtml(t(lang, 'Dönem: {period}', { period }))} · ${escapeHtml(t(lang, 'Kapsam: {scope}', { scope: input.scopeLabel }))}${data.compare ? ` · ${escapeHtml(t(lang, 'Karşılaştırma: {period}', { period: periodLabel(data.compare) }))}` : ''}</p>`,
    ...notes.map((n) => `<p>${escapeHtml(n)}</p>`),
    noSales ? `<p>${escapeHtml(t(lang, 'Bu dönemde satış kaydı yok.'))}</p>` : '',
    tables,
    `<p style="margin-top:24px"><a href="${escapeHtml(input.link)}">${escapeHtml(t(lang, 'Ayrıntıları panelde aç'))}</a></p>`,
    `<p style="color:#596468;font-size:12px">${escapeHtml(footer).replace('{app}', () => escapeHtml(input.appName))}</p>`,
    '</div>',
  ].join('');
  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// Grafik eki (u-rapor-satis, 28)
// ---------------------------------------------------------------------------

/** Grafiğin noktaları: tek günlük dönemde saatler, uzun dönemde günler. */
export function chartSeries(data: DigestData, lang: Lang = 'tr'): { title: string; axis: string; points: { label: string; value: number }[] } {
  if (data.period.from === data.period.to || !data.days?.length) {
    return { title: t(lang, 'Saat saat net ciro'), axis: t(lang, 'Saat'), points: data.hours.map((h) => ({ label: `${pad(h.hour)}:00`, value: h.net })) };
  }
  const byDay = new Map(data.days.map((d) => [d.day, d.net]));
  const points: { label: string; value: number }[] = [];
  for (let d = data.period.from; d <= data.period.to; d = addDays(d, 1)) points.push({ label: dayTr(d).slice(0, 5), value: byDay.get(d) ?? 0 });
  return { title: t(lang, 'Gün gün net ciro'), axis: t(lang, 'Gün'), points };
}

/**
 * Net ciro sütun grafiği, bağımsız SVG (e-posta eki). Paket gerektirmez;
 * metinler kaçışlanır. Eksi değer (iade ağırlıklı gün) sıfır çizgisinin altına çizilir.
 */
export function salesChartSvg(name: string, data: DigestData, lang: Lang = 'tr'): string {
  const ch = chartSeries(data, lang);
  const unit = moneyUnit(data.currency);
  const W = 720;
  const H = 360;
  const left = 70;
  const right = 16;
  const top = 56;
  const bottom = 48;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const max = Math.max(0, ...ch.points.map((p) => p.value));
  const min = Math.min(0, ...ch.points.map((p) => p.value));
  const span = max - min || 1;
  const y = (v: number) => top + ((max - v) / span) * plotH;
  const n = Math.max(ch.points.length, 1);
  const slot = plotW / n;
  const bar = Math.max(2, slot * 0.7);
  const label = (k: number) => `${(Math.round(k) / 100).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} ${unit}`;
  const step = n > 16 ? Math.ceil(n / 12) : 1;
  const bars = ch.points
    .map((p, i) => {
      const x = left + i * slot + (slot - bar) / 2;
      const y0 = y(Math.max(p.value, 0));
      const h = Math.abs(y(p.value) - y(0));
      const text = i % step === 0 ? `<text x="${(x + bar / 2).toFixed(1)}" y="${H - bottom + 18}" font-size="11" text-anchor="middle" fill="#596468">${escapeHtml(p.label)}</text>` : '';
      return `<rect x="${x.toFixed(1)}" y="${y0.toFixed(1)}" width="${bar.toFixed(1)}" height="${Math.max(h, p.value ? 1 : 0).toFixed(1)}" fill="${p.value < 0 ? '#a3271b' : '#16262c'}"><title>${escapeHtml(`${p.label}: ${moneyText(p.value, unit)}`)}</title></rect>${text}`;
    })
    .join('');
  const total = ch.points.reduce((a, p) => a + p.value, 0);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`${ch.title}, ${periodLabel(data.period)}`)}" font-family="Arial, Helvetica, sans-serif">`,
    `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
    `<text x="${left}" y="24" font-size="16" font-weight="700" fill="#16262c">${escapeHtml(name)} · ${escapeHtml(ch.title)}</text>`,
    `<text x="${left}" y="42" font-size="12" fill="#596468">${escapeHtml(periodLabel(data.period))} · ${escapeHtml(t(lang, 'toplam {amount}', { amount: moneyText(total, unit) }))}</text>`,
    `<line x1="${left}" y1="${y(0).toFixed(1)}" x2="${W - right}" y2="${y(0).toFixed(1)}" stroke="#737f83"/>`,
    `<text x="${left - 6}" y="${(y(max) + 4).toFixed(1)}" font-size="11" text-anchor="end" fill="#596468">${escapeHtml(label(max))}</text>`,
    min < 0 ? `<text x="${left - 6}" y="${(y(min) + 4).toFixed(1)}" font-size="11" text-anchor="end" fill="#596468">${escapeHtml(label(min))}</text>` : '',
    bars,
    '</svg>',
  ].join('');
}

/** Grafik ekinin dosya adı: XLSX ekiyle aynı kök, "_grafik.svg". */
export function chartAttachmentName(name: string, period: { from: string; to: string }): string {
  return attachmentName(name, period).replace(/\.xlsx$/, '_grafik.svg');
}

// ---------------------------------------------------------------------------
// XLSX eki (s-rapor)
// ---------------------------------------------------------------------------

export interface DigestSheet {
  name: string;
  rows: (string | number | null)[][];
  widths?: number[];
}

const tl = (kurus: number) => Math.round(kurus) / 100;

/** Özetin seçilen bölümleri, sayılar sayı olarak (tutarlar aboneliğin para biriminde). E-postaya XLSX eki olur. */
export function digestSheets(input: Pick<DigestInput, 'name' | 'sections' | 'scopeLabel'>, data: DigestData, lang: Lang = 'tr'): DigestSheet[] {
  const tot = data.totals;
  const head = (text: string) => moneyHead(text, data.currency);
  const ch = data.compare?.change;
  const on = (k: SectionKey) => input.sections.includes(k) && writes(data, k);
  // Özet sayfası ciro yazar: satış bölümü gitmeyen alıcının ekinde olmaz.
  const sheets: DigestSheet[] = !input.sections.some((k) => SALES_SECTIONS.has(k) && writes(data, k)) ? [] : [
    {
      name: t(lang, 'Özet'),
      widths: [28, 18, 22],
      rows: [
        [input.name],
        [t(lang, 'Dönem'), periodLabel(data.period)],
        [t(lang, 'Kapsam'), input.scopeLabel],
        ...(data.compare ? [[t(lang, 'Karşılaştırma'), periodLabel(data.compare)]] : []),
        [],
        [t(lang, 'Gösterge'), t(lang, 'Değer'), t(lang, 'Önceki döneme göre (%)')],
        [head(t(lang, 'Net ciro (TL)')), tl(tot.net), ch?.net ?? null],
        [t(lang, 'Fiş sayısı'), tot.receipts, ch?.receipts ?? null],
        [head(t(lang, 'Ortalama hesap (TL)')), tl(tot.avgBasket), ch?.avgBasket ?? null],
        [head(t(lang, 'İndirim (TL)')), tl(tot.discount), null],
        [t(lang, 'İptal fiş'), tot.cancelledCount, null],
        [head(t(lang, 'İptal tutarı (TL)')), tl(tot.cancelledTotal), null],
        [t(lang, 'İade fiş'), tot.returnCount, null],
      ],
    },
  ];
  if (on('branches')) sheets.push({ name: t(lang, 'Şubeler'), widths: [30, 30, 16, 10, 12], rows: [[t(lang, 'İşletme'), t(lang, 'Şube'), head(t(lang, 'Net ciro (TL)')), t(lang, 'Fiş'), t(lang, 'Değişim (%)')], ...data.branches.map((b) => [b.businessName, b.branchName, tl(b.net), b.receipts, b.change])] });
  if (on('products')) sheets.push({ name: t(lang, 'Ürünler'), widths: [36, 10, 16], rows: [[t(lang, 'Ürün'), t(lang, 'Adet'), head(t(lang, 'Tutar (TL)'))], ...data.products.map((p) => [p.name, p.quantity, tl(p.revenue)])] });
  if (on('categories')) sheets.push({ name: t(lang, 'Kategoriler'), widths: [30, 10, 16], rows: [[t(lang, 'Kategori'), t(lang, 'Adet'), head(t(lang, 'Ciro (TL)'))], ...data.categories.map((c) => [c.category, c.quantity, tl(c.revenue)])] });
  if (on('payments')) sheets.push({ name: t(lang, 'Ödeme tipleri'), widths: [24, 16, 10], rows: [[t(lang, 'Ödeme tipi'), head(t(lang, 'Tutar (TL)')), t(lang, 'Pay (%)')], ...data.payments.map((p) => [p.label, tl(p.amount), p.share])] });
  if (on('budget') && data.budget && !data.budgetHidden) {
    sheets.push({ name: t(lang, 'Bütçe'), widths: [30, 16, 16, 12, 12, 18, 10], rows: [[t(lang, 'Şube'), head(t(lang, 'Bütçe (TL)')), head(t(lang, 'Gerçekleşen (TL)')), t(lang, 'İlerleme (%)'), t(lang, 'Beklenen (%)'), head(t(lang, 'Ay sonu tahmini (TL)')), t(lang, 'Geride')], ...data.budget.rows.map((r) => [r.branch, tl(r.budget), tl(r.actual), r.progressPct, r.expectedPct, r.forecast === null ? null : tl(r.forecast), r.behind ? t(lang, 'Evet') : t(lang, 'Hayır')])] });
  }
  if (on('mobile') && data.mobile) {
    const h = [t(lang, 'İşletme'), t(lang, 'Aktif üye'), t(lang, 'Yeni kurulum'), t(lang, 'Gönderilen bildirim'), t(lang, 'Açılma oranı (%)'), t(lang, 'Uygulamadan sipariş'), head(t(lang, 'Sipariş tutarı (TL)')), t(lang, 'Puan ortalaması')];
    const row = (b: string, f: DigestMobileFigures, label: string) => [`${b} (${label})`, f.activeMembers, f.installs, f.notificationsSent, f.openRate === null ? null : Math.round(f.openRate * 1000) / 10, f.inAppOrders, f.inAppOrderTotal === null ? null : tl(f.inAppOrderTotal), f.ratingAvg === null ? null : Math.round(f.ratingAvg * 10) / 10];
    sheets.push({ name: t(lang, 'Müşteri uygulaması'), widths: [34, 12, 12, 14, 14, 14, 16, 12], rows: [h, ...data.mobile.flatMap((m) => [row(m.business, m.current, t(lang, 'dönem')), row(m.business, m.previous, t(lang, 'önceki'))])] });
  }
  if (on('alerts') && data.alerts) sheets.push({ name: t(lang, 'Uyarılar'), widths: [16, 12, 24, 28, 60], rows: [[t(lang, 'Uyarı'), t(lang, 'Gün'), t(lang, 'Şube'), t(lang, 'Personel'), t(lang, 'Ayrıntı')], ...data.alerts.rows.map((r) => [r.kind, r.day || null, r.branch, r.staff, r.detail])] });
  if (on('hours')) sheets.push({ name: t(lang, 'Saatler'), widths: [14, 16, 10], rows: [[t(lang, 'Saat'), head(t(lang, 'Net ciro (TL)')), t(lang, 'Fiş')], ...data.hours.map((h) => [`${pad(h.hour)}:00–${pad((h.hour + 1) % 24)}:00`, tl(h.net), h.receipts])] });
  if (data.stock) {
    const headRow = [t(lang, 'İşletme'), t(lang, 'Şube'), t(lang, 'Stok kodu'), t(lang, 'Ürün'), t(lang, 'Kategori'), t(lang, 'Kalan'), t(lang, 'Birim'), t(lang, 'Kritik seviye'), t(lang, 'Değer'), t(lang, 'Para birimi')];
    const row = (r: StockDigestRow) => [r.business, r.branch, r.code, r.name, r.category, r.quantity, r.unit, r.criticalLevel, r.value === null ? null : tl(r.value), r.currency];
    const widths = [24, 24, 14, 32, 20, 12, 8, 14, 14, 12];
    if (on('stockCritical')) sheets.push({ name: t(lang, 'Kritik stok'), widths, rows: [headRow, ...criticalRows(data.stock).map(row)] });
    if (on('stockOnHand')) sheets.push({ name: t(lang, 'Eldeki stok'), widths, rows: [headRow, ...data.stock.map(row)] });
  }
  if (data.stockPeriod) {
    const lead = [t(lang, 'İşletme'), t(lang, 'Şube'), t(lang, 'Stok kodu'), t(lang, 'Ürün'), t(lang, 'Kategori'), t(lang, 'Birim')];
    const leadOf = (r: StockPeriodRow) => [r.business, r.branch, r.code, r.name, r.category, r.unit];
    const value = (v: number | null) => (v === null ? null : tl(v));
    if (on('stockUsage')) sheets.push({ name: t(lang, 'Stok tüketimi'), widths: [24, 24, 14, 32, 20, 8, 14, 12, 14, 14, 14, 12], rows: [[...lead, t(lang, 'Satıştan düşen'), t(lang, 'Zayi'), t(lang, 'Sayım farkı'), t(lang, 'Tüketim'), t(lang, 'Tutar'), t(lang, 'Para birimi')], ...usageRows(data.stockPeriod).map((r) => [...leadOf(r), r.sold, r.waste, missing(r), usedQuantity(r), value(r.usedValue), r.currency])] });
    if (on('stockCounts')) sheets.push({ name: t(lang, 'Sayım farkları'), widths: [24, 24, 14, 32, 20, 8, 14, 14, 12], rows: [[...lead, t(lang, 'Sayım farkı'), t(lang, 'Tutar'), t(lang, 'Para birimi')], ...countRows(data.stockPeriod).map((r) => [...leadOf(r), r.counted, value(r.countedValue), r.currency])] });
  }
  return sheets;
}

/** Ek dosya adı: "Gunluk-ozet_2026-12-20.xlsx" (ASCII, boşluksuz). */
export function attachmentName(name: string, period: { from: string; to: string }): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' };
  const base = name.replace(/[çğıöşüÇĞİÖŞÜ]/g, (c) => map[c] ?? c).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'rapor';
  return `${base}_${period.from === period.to ? period.from : `${period.from}_${period.to}`}.xlsx`;
}
