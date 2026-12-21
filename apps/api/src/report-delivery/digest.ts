/**
 * E-posta rapor aboneliğinin saf parçaları: gönderim zamanı, özetlenen dönem
 * ve e-postanın metni. Veritabanına dokunmaz; birim testiyle denenir.
 */

export const SECTION_KEYS = ['totals', 'branches', 'products', 'categories', 'payments', 'hours', 'franchise', 'budget', 'mobile'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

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
];

export type Frequency = 'DAILY' | 'WEEKLY';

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
  sendHour: number;
  timeZone: string;
}

/** `after` anından sonraki ilk gönderim anı (kesinlikle sonra). */
export function nextRunAt(s: Schedule, after: Date): Date {
  const local = localParts(after, s.timeZone);
  let day = dayStr(local.y, local.m, local.d);
  for (let i = 0; i < 15; i += 1) {
    const [y, m, d] = day.split('-').map(Number);
    const at = zonedInstant(y, m, d, s.sendHour, s.timeZone);
    const wd = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
    const dayOk = s.frequency === 'DAILY' || wd === (s.weekday ?? 1);
    if (dayOk && at.getTime() > after.getTime()) return at;
    day = addDays(day, 1);
  }
  // Ulaşılmaz: 15 gün içinde her zaman bir gün bulunur.
  return new Date(after.getTime() + DAY_MS);
}

/**
 * Gönderimin özetlediği dönem: günlükte gönderim gününden önceki gün,
 * haftalıkta önceki yedi gün (dün dahil). Anahtar aynı dönemin iki kez
 * gönderilmesini engeller.
 */
export function periodFor(s: Pick<Schedule, 'frequency' | 'timeZone'>, at: Date): { from: string; to: string; key: string } {
  const local = localParts(at, s.timeZone);
  const today = dayStr(local.y, local.m, local.d);
  const to = addDays(today, -1);
  const from = s.frequency === 'DAILY' ? to : addDays(today, -7);
  return { from, to, key: `${s.frequency === 'DAILY' ? 'D' : 'W'}:${from}` };
}

export function scheduleLabel(s: Schedule): string {
  const hour = `${pad(s.sendHour)}:00`;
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
  period: { from: string; to: string };
  compare: { from: string; to: string; change: { net: number | null; receipts: number | null; avgBasket: number | null } } | null;
  totals: DigestTotals;
  branches: { branchId: string; businessId: string; branchName: string; businessName: string; net: number; receipts: number; change: number | null }[];
  products: { name: string; quantity: number; revenue: number }[];
  categories: { category: string; quantity: number; revenue: number }[];
  payments: { label: string; amount: number; share: number }[];
  hours: { hour: number; net: number; receipts: number }[];
  /** k-merkez: franchise günlük raporu (dönemin son günü); tek işletmede ya da yetki yoksa boş. */
  franchise?: { day: string; compareDay: string; rows: { branch: string; net: number; receipts: number; avgBasket: number; prevNet: number; change: number | null; alerts: string[] }[] } | null;
  /** u-rapor-isletme: içinde bulunulan ayın bütçe ilerlemesi; bütçe yoksa boş dizi. */
  budget?: { month: string; rows: DigestBudgetRow[] } | null;
  /** u-rapor-isletme: müşteri uygulaması (işletme başına); uygulama yetkisi yoksa null. */
  mobile?: DigestMobileRow[] | null;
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
  inAppOrderTotal: number;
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
}

/** Kuruş → "1.234,50 TL". */
export function money(kurus: number): string {
  return `${(Math.round(kurus) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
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

function blocks(data: DigestData, sections: SectionKey[]): Block[] {
  const out: Block[] = [];
  const t = data.totals;
  for (const key of SECTION_KEYS) {
    if (!sections.includes(key)) continue;
    if (key === 'totals') {
      const ch = data.compare?.change;
      out.push({
        title: 'Ciro özeti',
        head: ['Gösterge', 'Değer', 'Önceki döneme göre'],
        rows: [
          ['Net ciro', money(t.net), pct(ch?.net ?? null)],
          ['Fiş sayısı', qty(t.receipts), pct(ch?.receipts ?? null)],
          ['Ortalama hesap', money(t.avgBasket), pct(ch?.avgBasket ?? null)],
          ['İndirim', money(t.discount), ''],
          ['İptal', `${qty(t.cancelledCount)} fiş · ${money(t.cancelledTotal)}`, ''],
          ['İade', `${qty(t.returnCount)} fiş`, ''],
        ],
        empty: '',
      });
    } else if (key === 'branches') {
      out.push({ title: 'Şubeler', head: ['Şube', 'Net ciro', 'Fiş', 'Değişim'], rows: data.branches.map((b) => [b.branchName, money(b.net), qty(b.receipts), pct(b.change)]), empty: 'Şube satışı yok.' });
    } else if (key === 'products') {
      out.push({ title: 'En çok satan ürünler', head: ['Ürün', 'Adet', 'Tutar'], rows: data.products.slice(0, 10).map((p) => [p.name, qty(p.quantity), money(p.revenue)]), empty: 'Ürün satışı yok.' });
    } else if (key === 'categories') {
      out.push({ title: 'Kategoriler', head: ['Kategori', 'Adet', 'Ciro'], rows: data.categories.slice(0, 15).map((c) => [c.category, qty(c.quantity), money(c.revenue)]), empty: 'Kategori satışı yok.' });
    } else if (key === 'payments') {
      out.push({ title: 'Ödeme tipleri', head: ['Ödeme tipi', 'Tutar', 'Pay'], rows: data.payments.map((p) => [p.label, money(p.amount), `%${p.share.toLocaleString('tr-TR')}`]), empty: 'Ödeme yok.' });
    } else if (key === 'franchise') {
      const f = data.franchise;
      out.push({
        title: f ? `Franchise günlük raporu · ${dayTr(f.day)} (kıyas ${dayTr(f.compareDay)})` : 'Franchise günlük raporu',
        head: ['Şube', 'Net ciro', 'Fiş', 'Ort. hesap', 'Geçen hafta', 'Değişim', 'Uyarı'],
        rows: (f?.rows ?? []).map((r) => [r.branch, money(r.net), qty(r.receipts), money(r.avgBasket), money(r.prevNet), pct(r.change), r.alerts.join('; ') || '—']),
        empty: f ? 'Şube yok.' : 'Franchise günlük raporu yalnız şubeli işletmede hazırlanır.',
      });
    } else if (key === 'budget') {
      const b = data.budget;
      out.push({
        title: b ? `Aylık bütçe ilerlemesi · ${b.month}` : 'Aylık bütçe ilerlemesi',
        head: ['Şube', 'Bütçe', 'Gerçekleşen', 'İlerleme', 'Beklenen', 'Ay sonu tahmini'],
        rows: (b?.rows ?? []).map((r) => [
          r.behind ? `${r.branch} (geride)` : r.branch,
          money(r.budget),
          money(r.actual),
          r.progressPct === null ? '—' : `%${r.progressPct.toLocaleString('tr-TR')}`,
          r.expectedPct === null ? '—' : `%${r.expectedPct.toLocaleString('tr-TR')}`,
          r.forecast === null ? '—' : money(r.forecast),
        ]),
        empty: 'Bu ay için girilmiş bütçe yok.',
      });
    } else if (key === 'mobile') {
      const rows: string[][] = [];
      for (const m of data.mobile ?? []) {
        const c = m.current;
        const p = m.previous;
        const rate = (v: number | null) => (v === null ? '—' : `%${(Math.round(v * 1000) / 10).toLocaleString('tr-TR')}`);
        rows.push(
          [m.business, 'Aktif üye', qty(c.activeMembers), pct(changePct(c.activeMembers, p.activeMembers))],
          [m.business, 'Yeni kurulum', qty(c.installs), pct(changePct(c.installs, p.installs))],
          [m.business, 'Bildirim açılma oranı', rate(c.openRate), `önceki ${rate(p.openRate)}`],
          [m.business, 'Uygulamadan sipariş', `${qty(c.inAppOrders)} · ${money(c.inAppOrderTotal)}`, pct(changePct(c.inAppOrderTotal, p.inAppOrderTotal))],
          [m.business, 'Puan ortalaması', c.ratingAvg === null ? '—' : c.ratingAvg.toLocaleString('tr-TR', { maximumFractionDigits: 1 }), p.ratingAvg === null ? '' : `önceki ${p.ratingAvg.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`],
        );
      }
      out.push({ title: 'Müşteri uygulaması', head: ['İşletme', 'Gösterge', 'Değer', 'Önceki döneme göre'], rows, empty: data.mobile ? 'Müşteri uygulaması açık işletme yok.' : 'Müşteri uygulaması raporunu görme yetkiniz yok.' });
    } else if (key === 'hours') {
      const top = [...data.hours].filter((h) => h.net > 0).sort((a, b) => b.net - a.net).slice(0, 3);
      out.push({ title: 'Yoğun saatler', head: ['Saat', 'Net ciro', 'Fiş'], rows: top.map((h) => [`${pad(h.hour)}:00–${pad((h.hour + 1) % 24)}:00`, money(h.net), qty(h.receipts)]), empty: 'Saatlik satış yok.' });
    }
  }
  return out;
}

export function renderDigest(input: DigestInput, data: DigestData): { subject: string; text: string; html: string } {
  const period = periodLabel(data.period);
  const subject = `${input.test ? '[Deneme] ' : ''}${input.name} · ${period}`;
  const list = blocks(data, input.sections);
  const noSales = data.totals.receipts === 0 && data.totals.net === 0;
  const lines: string[] = [];
  if (input.test) lines.push('Bu bir deneme gönderimidir.', '');
  lines.push(`${input.name}`, `Dönem: ${period}`, `Kapsam: ${input.scopeLabel}`);
  if (data.compare) lines.push(`Karşılaştırma: ${periodLabel(data.compare)}`);
  lines.push('');
  if (noSales) lines.push('Bu dönemde satış kaydı yok.', '');
  for (const b of list) {
    lines.push(b.title.toLocaleUpperCase('tr-TR'));
    if (!b.rows.length) lines.push(`  ${b.empty}`);
    for (const r of b.rows) lines.push(`  ${r.filter((c) => c !== '').join(' · ')}`);
    lines.push('');
  }
  lines.push(`Ayrıntılar için: ${input.link}`, '', `Bu e-postayı ${input.appName} üzerindeki rapor aboneliği gönderdi. Aboneliği panelde Raporlar › Rapor dosyaları ve abonelikler sayfasından değiştirebilir ya da kapatabilirsiniz.`);
  const text = lines.join('\n');

  const cell = 'padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:left;font-size:14px';
  const tables = list
    .map((b) => {
      const body = b.rows.length
        ? b.rows.map((r) => `<tr>${r.map((c) => `<td style="${cell}">${escapeHtml(c)}</td>`).join('')}</tr>`).join('')
        : `<tr><td style="${cell}" colspan="${b.head.length}">${escapeHtml(b.empty)}</td></tr>`;
      return `<h2 style="font-size:16px;margin:20px 0 8px">${escapeHtml(b.title)}</h2><table role="presentation" style="border-collapse:collapse;width:100%"><thead><tr>${b.head.map((h) => `<th style="${cell};color:#6b7280;font-weight:600">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
    })
    .join('');
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:640px">',
    input.test ? '<p style="background:#fef3c7;padding:8px 12px;border-radius:6px">Bu bir deneme gönderimidir.</p>' : '',
    `<h1 style="font-size:20px;margin:0 0 4px">${escapeHtml(input.name)}</h1>`,
    `<p style="margin:0;color:#4b5563">Dönem: ${escapeHtml(period)} · Kapsam: ${escapeHtml(input.scopeLabel)}${data.compare ? ` · Karşılaştırma: ${escapeHtml(periodLabel(data.compare))}` : ''}</p>`,
    noSales ? '<p>Bu dönemde satış kaydı yok.</p>' : '',
    tables,
    `<p style="margin-top:24px"><a href="${escapeHtml(input.link)}">Ayrıntıları panelde aç</a></p>`,
    `<p style="color:#6b7280;font-size:12px">Bu e-postayı ${escapeHtml(input.appName)} üzerindeki rapor aboneliği gönderdi. Aboneliği panelde Raporlar › Rapor dosyaları ve abonelikler sayfasından değiştirebilir ya da kapatabilirsiniz.</p>`,
    '</div>',
  ].join('');
  return { subject, text, html };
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

/** Özetin seçilen bölümleri, sayılar sayı olarak (tutarlar TL). E-postaya XLSX eki olur. */
export function digestSheets(input: Pick<DigestInput, 'name' | 'sections' | 'scopeLabel'>, data: DigestData): DigestSheet[] {
  const t = data.totals;
  const ch = data.compare?.change;
  const sheets: DigestSheet[] = [
    {
      name: 'Özet',
      widths: [28, 18, 22],
      rows: [
        [input.name],
        ['Dönem', periodLabel(data.period)],
        ['Kapsam', input.scopeLabel],
        ...(data.compare ? [['Karşılaştırma', periodLabel(data.compare)]] : []),
        [],
        ['Gösterge', 'Değer', 'Önceki döneme göre (%)'],
        ['Net ciro (TL)', tl(t.net), ch?.net ?? null],
        ['Fiş sayısı', t.receipts, ch?.receipts ?? null],
        ['Ortalama hesap (TL)', tl(t.avgBasket), ch?.avgBasket ?? null],
        ['İndirim (TL)', tl(t.discount), null],
        ['İptal fiş', t.cancelledCount, null],
        ['İptal tutarı (TL)', tl(t.cancelledTotal), null],
        ['İade fiş', t.returnCount, null],
      ],
    },
  ];
  const on = (k: SectionKey) => input.sections.includes(k);
  if (on('branches')) sheets.push({ name: 'Şubeler', widths: [30, 30, 16, 10, 12], rows: [['İşletme', 'Şube', 'Net ciro (TL)', 'Fiş', 'Değişim (%)'], ...data.branches.map((b) => [b.businessName, b.branchName, tl(b.net), b.receipts, b.change])] });
  if (on('products')) sheets.push({ name: 'Ürünler', widths: [36, 10, 16], rows: [['Ürün', 'Adet', 'Tutar (TL)'], ...data.products.map((p) => [p.name, p.quantity, tl(p.revenue)])] });
  if (on('categories')) sheets.push({ name: 'Kategoriler', widths: [30, 10, 16], rows: [['Kategori', 'Adet', 'Ciro (TL)'], ...data.categories.map((c) => [c.category, c.quantity, tl(c.revenue)])] });
  if (on('payments')) sheets.push({ name: 'Ödeme tipleri', widths: [24, 16, 10], rows: [['Ödeme tipi', 'Tutar (TL)', 'Pay (%)'], ...data.payments.map((p) => [p.label, tl(p.amount), p.share])] });
  if (on('budget') && data.budget) {
    sheets.push({ name: 'Bütçe', widths: [30, 16, 16, 12, 12, 18, 10], rows: [['Şube', 'Bütçe (TL)', 'Gerçekleşen (TL)', 'İlerleme (%)', 'Beklenen (%)', 'Ay sonu tahmini (TL)', 'Geride'], ...data.budget.rows.map((r) => [r.branch, tl(r.budget), tl(r.actual), r.progressPct, r.expectedPct, r.forecast === null ? null : tl(r.forecast), r.behind ? 'Evet' : 'Hayır'])] });
  }
  if (on('mobile') && data.mobile) {
    const h = ['İşletme', 'Aktif üye', 'Yeni kurulum', 'Gönderilen bildirim', 'Açılma oranı (%)', 'Uygulamadan sipariş', 'Sipariş tutarı (TL)', 'Puan ortalaması'];
    const row = (b: string, f: DigestMobileFigures, label: string) => [`${b} (${label})`, f.activeMembers, f.installs, f.notificationsSent, f.openRate === null ? null : Math.round(f.openRate * 1000) / 10, f.inAppOrders, tl(f.inAppOrderTotal), f.ratingAvg === null ? null : Math.round(f.ratingAvg * 10) / 10];
    sheets.push({ name: 'Müşteri uygulaması', widths: [34, 12, 12, 14, 14, 14, 16, 12], rows: [h, ...data.mobile.flatMap((m) => [row(m.business, m.current, 'dönem'), row(m.business, m.previous, 'önceki')])] });
  }
  if (on('hours')) sheets.push({ name: 'Saatler', widths: [14, 16, 10], rows: [['Saat', 'Net ciro (TL)', 'Fiş'], ...data.hours.map((h) => [`${pad(h.hour)}:00–${pad((h.hour + 1) % 24)}:00`, tl(h.net), h.receipts])] });
  return sheets;
}

/** Ek dosya adı: "Gunluk-ozet_2026-12-20.xlsx" (ASCII, boşluksuz). */
export function attachmentName(name: string, period: { from: string; to: string }): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' };
  const base = name.replace(/[çğıöşüÇĞİÖŞÜ]/g, (c) => map[c] ?? c).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'rapor';
  return `${base}_${period.from === period.to ? period.from : `${period.from}_${period.to}`}.xlsx`;
}
