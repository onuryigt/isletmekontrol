/**
 * Satın alma: veritabanından bağımsız hesaplar (sipariş önerisi, teslim günü,
 * fatura karşılaştırması, tedarikçi karnesi). Servisler bunları kullanır;
 * birim testleri `purchasing.spec.ts` içindedir.
 */

export const REQUEST_STATUSES = { SUBMITTED: 'Onay bekliyor', APPROVED: 'Onaylandı', REJECTED: 'Reddedildi', ORDERED: 'Siparişe dönüştü', CANCELLED: 'Geri çekildi' } as const;
export type RequestStatus = keyof typeof REQUEST_STATUSES;

export const ORDER_STATUSES = {
  DRAFT: 'Taslak',
  APPROVED: 'Onaylandı',
  SENT: 'Tedarikçiye gönderildi',
  PARTIAL: 'Kısmen teslim alındı',
  RECEIVED: 'Teslim alındı',
  CLOSED: 'Eksikle kapatıldı',
  CANCELLED: 'İptal edildi',
} as const;
export type OrderStatus = keyof typeof ORDER_STATUSES;

/** Dış programın bildirdiği durum; siparişin kendi durumundan ayrıdır. */
export const EXTERNAL_STATUSES = {
  ACCEPTED: 'Kabul edildi',
  PREPARING: 'Hazırlanıyor',
  SHIPPED: 'Yola çıktı',
  DELIVERED: 'Teslim edildi',
  INVOICED: 'Faturalandı',
  REJECTED: 'Reddedildi',
} as const;
export type ExternalStatus = keyof typeof EXTERNAL_STATUSES;

export const ORDER_SOURCES = { MANUAL: 'Elle', REQUEST: 'Talepten', SUGGESTION: 'Öneriden' } as const;
export type OrderSource = keyof typeof ORDER_SOURCES;

/** Teslim alınabilecek durumlar. */
export const RECEIVABLE: readonly OrderStatus[] = ['APPROVED', 'SENT', 'PARTIAL'];
/** Tedarikçiden mal beklenen (açık) durumlar. */
export const OPEN_ORDER: readonly OrderStatus[] = ['APPROVED', 'SENT', 'PARTIAL'];

export const WEEKDAY_LABELS = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'] as const;

const DAY = 86_400_000;
export const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** 1 = Pazartesi … 7 = Pazar. */
export const isoWeekday = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

export interface DeliverySchedule {
  weekdays: number[];
  leadDays: number;
}

/**
 * Bugün sipariş verilirse ilk teslim günü ve ondan sonraki teslim günü.
 * Takvim yoksa teslim ertesi gün, sonraki teslim `coverDays` sonra sayılır.
 */
export function nextDeliveries(today: string, schedule: DeliverySchedule | null, coverDays: number): { first: string; next: string; fromSchedule: boolean } {
  if (!schedule) {
    const first = addDays(today, 1);
    return { first, next: addDays(first, coverDays), fromSchedule: false };
  }
  const days = schedule.weekdays.length ? new Set(schedule.weekdays) : null;
  const find = (from: string) => {
    for (let i = 0; i < 14; i += 1) {
      const d = addDays(from, i);
      if (!days || days.has(isoWeekday(d))) return d;
    }
    return from;
  };
  const first = find(addDays(today, Math.max(0, schedule.leadDays)));
  const next = find(addDays(first, 1));
  return { first, next, fromSchedule: true };
}

export interface SuggestionInput {
  /** Şubedeki bütün depoların toplam bakiyesi (stok birimi). */
  stock: number;
  /** Açık siparişlerde gelmeyi bekleyen miktar (stok birimi). */
  incoming: number;
  critical: number | null;
  max: number | null;
  /** Ortalama günlük tüketim (stok birimi). */
  daily: number;
  /** Son 7 günün günlük ortalaması (sapma için). */
  recentDaily: number;
  historyDays: number;
  today: string;
  /** `note`: teslim günü tedarikçinin geçmişinden bulunduysa gerekçesi. */
  delivery: { first: string; next: string; fromSchedule: boolean; note?: string };
  supplierName: string | null;
  unit: string;
  /** Adetle sayılan ürünler tam sayıya yuvarlanır. */
  wholeUnits: boolean;
  /**
   * Bu şubenin depolarından sevk bekleyen onaylı ürün talepleri (kalan,
   * stok birimi): sevk edilince stoktan çıkacağı için teslimde kalandan düşülür.
   */
  requested?: number;
  /** Talep belge numaraları (gerekçede gösterilir). */
  requestNos?: string[];
}

export interface Suggestion {
  quantity: number;
  urgency: 'CRITICAL' | 'SOON';
  projected: number;
  target: number;
  daysUntilDelivery: number;
  coverDays: number;
  /** Hedef miktar bugünkü tüketimle kaç gün yeter; tüketim yoksa null. */
  daysCovered: number | null;
  why: string[];
  deviations: string[];
}

const fmt = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const roundUp = (n: number, whole: boolean) => (whole ? Math.ceil(n - 1e-9) : Math.ceil(n * 100 - 1e-6) / 100);
const dayText = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return `${d}.${String(m).padStart(2, '0')}.${y} ${WEEKDAY_LABELS[isoWeekday(day)]}`;
};

/** Azami seviye bundan uzun yetiyorsa öneri uyarı taşır (seviye yanlış yazılmış ya da ürün az tüketiliyor olabilir). */
export const LONG_COVER_DAYS = 60;

/** Kısa geçmişte ortalamanın bölündüğü en az gün: ilk günün satışı günlük tüketim sayılmasın. */
const MIN_HISTORY_DAYS = 7;

/**
 * Ortalamanın bölüneceği gün sayısı: ürün pencerenin içinde izlenmeye
 * başlandıysa ondan önceki boş günler sayılmaz (28 güne bölünen bir haftalık
 * tüketim dörtte birine iner).
 */
export const trackedDays = (today: string, historyDays: number, trackedSince: string | null) =>
  trackedSince ? Math.min(historyDays, Math.max(MIN_HISTORY_DAYS, dayDiff(trackedSince, today) + 1)) : historyDays;

/**
 * Sipariş önerisi. Teslim gününe kadar tüketimle düşecek stok ("teslimde
 * kalan"), bir sonraki teslime kadar yetecek miktarın ve kritik seviyenin
 * altındaysa öneri verilir. Hedef: azami seviye varsa o, yoksa kritik seviye +
 * bir sonraki teslime kadarki tüketim. Her öneri gerekçesini taşır.
 */
export function suggest(i: SuggestionInput): Suggestion | null {
  const critical = i.critical && i.critical > 0 ? i.critical : 0;
  const max = i.max && i.max > 0 ? i.max : null;
  const daysUntil = Math.max(0, dayDiff(i.today, i.delivery.first));
  const cover = Math.max(1, dayDiff(i.delivery.first, i.delivery.next));
  const requested = i.requested && i.requested > 0 ? i.requested : 0;
  const projected = i.stock + i.incoming - i.daily * daysUntil - requested;
  const need = i.daily * cover;
  if (!critical && !max && i.daily <= 0 && requested <= 0) return null;
  const threshold = critical + need;
  if (projected > threshold && !(max && projected < critical)) return null;
  const target = max ?? critical + need;
  const quantity = roundUp(target - projected, i.wholeUnits);
  if (quantity <= 0) return null;
  const u = i.unit;
  const why: string[] = [];
  why.push(`Şubede şu an ${fmt(i.stock)} ${u} var${critical ? `; kritik seviye ${fmt(critical)} ${u}` : ''}.`);
  if (i.daily > 0) why.push(`Son ${i.historyDays} günde günlük ortalama ${fmt(i.daily)} ${u} tüketildi.`);
  else why.push(`Son ${i.historyDays} günde tüketim yok; öneri seviyelere göre.`);
  if (i.incoming > 0) why.push(`Açık siparişlerde ${fmt(i.incoming)} ${u} yolda; hesaba katıldı.`);
  if (requested > 0) why.push(`Onaylı ürün taleplerinde ${fmt(requested)} ${u} sevk bekliyor${i.requestNos?.length ? ` (${i.requestNos.join(', ')})` : ''}; stoktan çıkacağı için düşüldü.`);
  why.push(
    i.delivery.note ? i.delivery.note : i.delivery.fromSchedule
      ? `${i.supplierName ?? 'Tedarikçi'} en erken ${dayText(i.delivery.first)} teslim edebilir (${daysUntil} gün); sonraki teslim ${dayText(i.delivery.next)}.`
      : `Teslim takvimi girilmemiş; teslim ${daysUntil} gün sonra, sonraki teslim ${cover} gün sonra varsayıldı.`,
  );
  why.push(`Teslim günü elde kalacak: ${fmt(Math.max(projected, 0))} ${u}${projected < 0 ? ` (${fmt(-projected)} ${u} eksik kalır)` : ''}.`);
  why.push(max ? `Hedef azami seviye: ${fmt(max)} ${u}.` : `Hedef: kritik seviye + ${cover} günlük tüketim = ${fmt(target)} ${u}.`);
  const deviations: string[] = [];
  if (i.daily > 0 && i.recentDaily > 0) {
    const pct = Math.round(((i.recentDaily - i.daily) / i.daily) * 100);
    if (Math.abs(pct) >= 30) deviations.push(`Son 7 günde tüketim ortalamanın %${Math.abs(pct)} ${pct > 0 ? 'üstünde' : 'altında'}; miktarı gözden geçirin.`);
  } else if (i.daily > 0 && i.recentDaily === 0) {
    deviations.push('Son 7 günde hiç tüketim yok; ürün kullanımdan kalkmış olabilir.');
  }
  if (i.stock < 0) deviations.push('Stok eksiye düşmüş; önce sayım ya da giriş eksikliğini kontrol edin.');
  if (!i.supplierName) deviations.push('Bu ürün için tedarikçi bulunamadı; siparişte seçmeniz gerekir.');
  return { quantity, urgency: i.stock - requested <= critical ? 'CRITICAL' : 'SOON', projected, target, daysUntilDelivery: daysUntil, coverDays: cover, daysCovered: i.daily > 0 ? Math.floor(target / i.daily + 1e-6) : null, why, deviations };
}

// ---------------------------------------------------------------------------
// Fatura karşılaştırması (üçlü eşleme: sipariş, teslim alınan, faturalanan)
// ---------------------------------------------------------------------------

export interface CompareOrderLine {
  productId: string;
  name: string;
  unit: string;
  /** Stok biriminde. */
  ordered: number;
  received: number;
  /** Stok birimi başına kuruş; bilinmiyorsa null. */
  orderPrice: number | null;
}

export interface CompareInvoiceLine {
  productId: string | null;
  name: string;
  /** Stok biriminde (kartı yoksa faturadaki miktar). */
  quantity: number;
  /** Stok birimi başına KDV hariç kuruş. */
  unitPrice: number;
}

export interface CompareRow {
  productId: string | null;
  name: string;
  unit: string;
  ordered: number;
  received: number;
  invoiced: number;
  orderPrice: number | null;
  invoicePrice: number | null;
  /** Faturalanan − (teslim alınan ya da teslim yoksa sipariş). */
  quantityDiff: number;
  /** Binde fiyat sapması. */
  priceDiffPermille: number | null;
  flags: ('QTY' | 'PRICE' | 'NOT_ORDERED' | 'NOT_INVOICED')[];
}

const EPS = 1e-6;

export function compareInvoice(order: CompareOrderLine[], invoice: CompareInvoiceLine[], tolerancePermille: number, anyReceipt: boolean) {
  const byProduct = new Map<string, { quantity: number; amount: number; name: string }>();
  const extras: CompareRow[] = [];
  for (const l of invoice) {
    if (!l.productId) {
      extras.push({ productId: null, name: l.name, unit: '', ordered: 0, received: 0, invoiced: l.quantity, orderPrice: null, invoicePrice: l.unitPrice, quantityDiff: l.quantity, priceDiffPermille: null, flags: ['NOT_ORDERED'] });
      continue;
    }
    const cur = byProduct.get(l.productId) ?? { quantity: 0, amount: 0, name: l.name };
    cur.quantity += l.quantity;
    cur.amount += l.quantity * l.unitPrice;
    byProduct.set(l.productId, cur);
  }
  const seen = new Set<string>();
  const rows: CompareRow[] = [];
  const agg = new Map<string, CompareOrderLine>();
  for (const o of order) {
    const cur = agg.get(o.productId);
    if (!cur) agg.set(o.productId, { ...o });
    else {
      const amount = (cur.orderPrice ?? 0) * cur.ordered + (o.orderPrice ?? 0) * o.ordered;
      cur.ordered += o.ordered;
      cur.received += o.received;
      cur.orderPrice = cur.orderPrice === null && o.orderPrice === null ? null : cur.ordered > 0 ? amount / cur.ordered : null;
    }
  }
  for (const o of agg.values()) {
    seen.add(o.productId);
    const inv = byProduct.get(o.productId);
    const invoiced = inv?.quantity ?? 0;
    const invoicePrice = inv && inv.quantity > 0 ? inv.amount / inv.quantity : null;
    const basis = anyReceipt ? o.received : o.ordered;
    const quantityDiff = invoiced - basis;
    const priceDiffPermille = invoicePrice !== null && o.orderPrice ? Math.round(((invoicePrice - o.orderPrice) / o.orderPrice) * 1000) : null;
    const flags: CompareRow['flags'] = [];
    if (!inv) flags.push('NOT_INVOICED');
    else if (Math.abs(quantityDiff) > EPS) flags.push('QTY');
    if (priceDiffPermille !== null && Math.abs(priceDiffPermille) > tolerancePermille) flags.push('PRICE');
    rows.push({ productId: o.productId, name: o.name, unit: o.unit, ordered: o.ordered, received: o.received, invoiced, orderPrice: o.orderPrice, invoicePrice, quantityDiff, priceDiffPermille, flags });
  }
  for (const [productId, inv] of byProduct) {
    if (seen.has(productId)) continue;
    rows.push({ productId, name: inv.name, unit: '', ordered: 0, received: 0, invoiced: inv.quantity, orderPrice: null, invoicePrice: inv.quantity > 0 ? inv.amount / inv.quantity : null, quantityDiff: inv.quantity, priceDiffPermille: null, flags: ['NOT_ORDERED'] });
  }
  rows.push(...extras);
  const matchedLines = rows.filter((r) => r.ordered > 0 && r.invoiced > 0).length;
  const orderLines = rows.filter((r) => r.ordered > 0).length;
  return {
    rows,
    quantityDiff: rows.some((r) => r.flags.includes('QTY') || r.flags.includes('NOT_INVOICED') || (r.flags.includes('NOT_ORDERED') && r.productId !== null)),
    priceDiff: rows.some((r) => r.flags.includes('PRICE')),
    /** Siparişin kalemlerinden kaçı faturada var (0–1). */
    coverage: orderLines ? matchedLines / orderLines : 0,
  };
}

// ---------------------------------------------------------------------------
// Tedarikçi karnesi
// ---------------------------------------------------------------------------

export interface ScoreOrder {
  orderDate: string;
  expectedDate: string | null;
  firstReceipt: string | null;
  /** Sipariş durumu tamamlanmış mı (teslim alındı ya da eksikle kapatıldı). */
  done: boolean;
  /** Satır başına sipariş, teslim ve teslimde geri çevrilen miktar. */
  lines: { ordered: number; received: number; rejected?: number }[];
  /** Mal geri çevrilen teslim satırı sayısı. */
  rejectedLines?: number;
  /** Teslim ve fatura fiyatlarının sipariş fiyatına göre bindeki sapmaları. */
  priceDeviations: number[];
}

export function scorecard(orders: ScoreOrder[]) {
  const withReceipt = orders.filter((o) => o.firstReceipt);
  const timed = withReceipt.filter((o) => o.expectedDate);
  const onTime = timed.filter((o) => o.firstReceipt! <= o.expectedDate!).length;
  const done = orders.filter((o) => o.done);
  let ordered = 0;
  let filled = 0;
  let shortOrders = 0;
  for (const o of done) {
    let short = false;
    for (const l of o.lines) {
      ordered += l.ordered;
      filled += Math.min(l.ordered, l.received);
      if (l.received + EPS < l.ordered) short = true;
    }
    if (short) shortOrders += 1;
  }
  // Oran gelen mala göredir: kabul edilen + geri çevrilen.
  const sumOf = (k: 'received' | 'rejected') => orders.reduce((s, o) => s + o.lines.reduce((t, l) => t + (l[k] ?? 0), 0), 0);
  const rejected = sumOf('rejected');
  const arrived = sumOf('received') + rejected;
  const rejectRate = arrived > 0 ? rejected / arrived : null;
  const devs = orders.flatMap((o) => o.priceDeviations);
  const avgDev = devs.length ? devs.reduce((s, d) => s + d, 0) / devs.length : null;
  const leads = withReceipt.map((o) => dayDiff(o.orderDate, o.firstReceipt!));
  const onTimeRate = timed.length ? onTime / timed.length : null;
  const fillRate = ordered > 0 ? filled / ordered : null;
  const pricePart = avgDev === null ? 1 : 1 - Math.min(Math.abs(avgDev) / 100, 1);
  // Geri çevrilen mal yerine gelmediyse zaten eksik teslimdir; iki kez düşülmez, büyük olan sayılır.
  const goods = Math.min(fillRate ?? 1, 1 - (rejectRate ?? 0));
  const scored = onTimeRate !== null || fillRate !== null || avgDev !== null || rejected > 0;
  // Kabul edilir hiç mal getirmemiş tedarikçi zamanında sayılmaz.
  const timePart = onTimeRate ?? (rejected > 0 && !withReceipt.length ? 0 : 1);
  const score = scored ? Math.round((timePart * 0.4 + goods * 0.4 + pricePart * 0.2) * 100) : null;
  return {
    orders: orders.length,
    receivedOrders: withReceipt.length,
    onTime,
    late: timed.length - onTime,
    onTimeRate,
    fillRate,
    shortOrders,
    rejectRate,
    rejectedLines: orders.reduce((s, o) => s + (o.rejectedLines ?? 0), 0),
    avgPriceDeviationPermille: avgDev === null ? null : Math.round(avgDev),
    avgLeadDays: leads.length ? Math.round((leads.reduce((s, d) => s + d, 0) / leads.length) * 10) / 10 : null,
    score,
    grade: score === null ? null : score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D',
  };
}

/** Siparişin teslim durumuna göre yeni durumu. Hiç teslim kalmadıysa `idle` (onaylı ya da gönderildi). */
export function statusAfterReceipt(lines: { quantity: number; received: number }[], idle: 'APPROVED' | 'SENT'): OrderStatus {
  const any = lines.some((l) => l.received > EPS);
  const all = lines.every((l) => l.received + EPS >= l.quantity);
  if (all) return 'RECEIVED';
  if (any) return 'PARTIAL';
  return idle;
}

export const orderNo = (n: number) => `S-${String(n).padStart(5, '0')}`;
export const requestNo = (n: number) => `T-${String(n).padStart(5, '0')}`;
