/**
 * Bağlantı yokken mutfak fişini ve adisyonu kasada üretir (docs/pos-cevrimdisi.md §22).
 *
 * Çizim sunucudakiyle aynı koddur (`lib/printRender`); yönlendirme ve şablonlar
 * çevrimiçiyken alınan "yazdırma paketi"nden (`GET /pos/print/kit`) gelir.
 * Sınırlar: marş bekletme yok (kesikte gönderilen her ürün hemen basılır), set
 * menü bileşenleri ayrı istasyona bölünmez. Logo, yazıcıya uygun veri pakette varsa basılır.
 */
import { type BoardingPass, flightText } from '../../../lib/boardingPass';
import { recordedCurrency } from '../../../lib/format';
import { POS_PRINT_KIT_KEY } from '../../../lib/posTerminal';
import { DEFAULT_PRINT_SETTINGS, targetsFor, type PrintSettingsValues } from '../../../lib/printRender/print-settings';
import type { BillReceiptData, KitchenReceiptData, PrintLine, PrintChannel, PrintEvent, PrintRule, ReceiptBlock, ReceiptDetail } from '../../../lib/printRender/print-types';
import { allocate, QTY_SCALE, toMilli, vatOf } from '../../../lib/posPricing/money';
import { renderReceipt } from '../../../lib/printRender/receipt-render';
import type { OutboxEntry } from './outbox';
import { notDelivered, printOnTill, tillAlive, type TillJob, type TillOptions, type TillPrinter, type TillResult, type PendingPaymentPrint } from './tillPrint';

export const KIT_KEY = POS_PRINT_KIT_KEY;
export const SENT_KEY = 'ik.pos.lp.sent';

interface Destination { stationId: string | null; printerIds: string[] }

export interface PrintKit {
  version: number;
  at: string;
  business: BillReceiptData['business'];
  itemNames?: Record<string, Record<string, string>>;
  weighedItemIds?: string[];
  /** Fişe yazılmayacak seçenekler; hiçbiri yoksa alan gelmez. */
  hiddenOptions?: { bill: string[]; kitchen: string[] };
  billLogoByColumns?: Partial<Record<number, PrintLine['raster']>>;
  branchName: string;
  terminalName: string;
  timezone: string;
  currency: string;
  wifi: BillReceiptData['wifi'];
  footer: string | null;
  qr: BillReceiptData['qr'];
  settings: Partial<PrintSettingsValues>;
  rules: PrintRule[];
  printers: (TillPrinter & { copies: number; stationId: string | null })[];
  stations: { id: string; name: string }[];
  billPrinterId: string | null;
  paymentDrawer: boolean;
  methods: { id: string; name: string; openDrawer: boolean; printReceipt: boolean }[];
  destinations: Record<string, Destination[]>;
  fallback: Destination[];
  /** Kendi hazırlık yeri olan gelir merkezleri. `tables` içinde olmayan masada ve masasız satışta `terminal` geçer; boş değer genel yönlendirmedir. */
  centerRoutes?: { terminal: string | null; tables: Record<string, string | null>; routes: Record<string, { destinations: Record<string, Destination[]>; fallback: Destination[] }> };
  blocks: { kitchen: ReceiptBlock[]; kitchenByStation: Record<string, ReceiptBlock[]>; bill: ReceiptBlock[] };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function saveKit(kit: PrintKit, store: Store = localStorage) {
  try {
    store.setItem(KIT_KEY, JSON.stringify(kit));
  } catch {
    // Görsel sığmıyorsa yazıcı yönlendirmesini ve fiş içeriğini yine de güncelle.
    if (kit.billLogoByColumns) {
      try {
        store.setItem(KIT_KEY, JSON.stringify({ ...kit, billLogoByColumns: undefined }));
        return;
      } catch { /* Eski yazıcıya yönlendirme. */ }
    }
    try { store.removeItem(KIT_KEY); } catch { /* Depolama kapalı. */ }
  }
}

export function loadKit(store: Store = localStorage): PrintKit | null {
  try {
    const kit = JSON.parse(store.getItem(KIT_KEY) ?? 'null') as PrintKit | null;
    return kit && kit.version === 1 && Array.isArray(kit.printers) ? kit : null;
  } catch {
    return null;
  }
}

/** Fişe girecek kalem (ekrandaki kalemden). */
export interface LocalLine {
  id: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  taxRateBp: number;
  course?: number | null;
  note: string | null;
  treat?: boolean;
  discount?: number;
  taxParts?: TaxPart[] | null;
  promoDiscount?: number;
  children: { kind: string; name: string; quantity: number; groupName: string | null; optionId?: string | null; paid?: boolean }[];
}

export interface LocalTicket {
  currency?: string | null;
  id: string;
  number: number;
  tempNumber?: number | null;
  orderType: string;
  tableId?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  guestCount?: number | null;
  waiterName?: string | null;
  customerName?: string | null;
  ticketNote?: string | null;
  boardingPass?: BoardingPass | null;
  openedAt: string;
  subtotal?: number;
  discountTotal?: number;
  promoTotal?: number;
  discount?: { amount: number } | null;
  treatTotal?: number;
  serviceChargeTotal?: number;
  total: number;
  paidTotal?: number;
  tipTotal?: number;
  pendingTotal?: number;
  localReceiptDeferred?: boolean;
  payments?: (LocalPayment & { status?: string })[];
}

/** Ücretli seçenek hesapta hep yazılır (sunucudaki `isHiddenOnBill`). */
const detail = (l: LocalLine, kit: PrintKit, slip: 'bill' | 'kitchen'): ReceiptDetail[] => l.children.map((c) => ({
  kind: c.kind, name: c.name, quantity: c.quantity, group: c.groupName,
  ...(c.optionId && kit.hiddenOptions?.[slip].includes(c.optionId) && !(slip === 'bill' && c.paid) ? { noPrint: true } : {}),
}));

export function channelOf(t: Pick<LocalTicket, 'orderType' | 'tableId'>): PrintChannel {
  if (t.tableId || t.orderType === 'DINE_IN') return 'DINE_IN';
  if (t.orderType === 'DELIVERY') return 'DELIVERY';
  if (t.orderType === 'PICKUP') return 'TAKEAWAY';
  return 'QUICK';
}

const values = (kit: PrintKit): PrintSettingsValues => ({ ...DEFAULT_PRINT_SETTINGS, ...kit.settings });
/** Kesikte verilen geçici numara fişte de görünür (Ç-3 → 3); sunucu numarası sonra verilir. */
const numberOf = (t: LocalTicket) => t.number || t.tempNumber || 0;
const jobId = (opId: string, printerId: string, tag: string, index = 0) => `${opId}:${printerId}:${tag}${index ? ':' + index : ''}`;

// Eski pakette tartılı ürün listesi yoksa tam kilo ile adedi ayıramayız.
// Çizici kimlik değil ad karşılaştırır. Aynı adı paylaşan farklı ürünleri ayrı tut.
function printGrouping(kit: PrintKit, lines: LocalLine[]) {
  const ids = Array.isArray(kit.weighedItemIds) ? new Set(kit.weighedItemIds) : null;
  const products = new Map<string, string | null>();
  for (const { name, menuItemId } of lines) {
    if (!products.has(name)) products.set(name, menuItemId);
    else if (products.get(name) !== menuItemId) products.set(name, null);
  }
  // Tanımsız marş veya KDV çiziciye gruplama için yeterli bilgi olmadığını bildirir.
  return (line: LocalLine) => {
    const id = products.get(line.name);
    // Marş açıkken eksik sıra bilinmiyor, açıkça null ise marşsız.
    const course = kit.settings?.coursesEnabled ? line.course : line.course ?? null;
    return id && ids ? { weighed: ids.has(id), course, taxRateBp: line.taxRateBp } : {};
  };
}

/** Adisyonun gelir merkezindeki hazırlık yerleri; merkezin kendi yeri yoksa genel yönlendirme. */
function routeAt(kit: PrintKit, tableId?: string | null): Pick<PrintKit, 'destinations' | 'fallback'> {
  const c = kit.centerRoutes;
  const own = c && (tableId && tableId in c.tables ? c.tables[tableId] : c.terminal);
  return (own && c?.routes[own]) || kit;
}

/** Mutfak fişleri: yazıcı başına bir iş (ayar tek fiş değilse ürün başına). */
export function kitchenJobs(kit: PrintKit, opId: string, t: LocalTicket, lines: LocalLine[], staffName: string, now = new Date()): TillJob[] {
  return kitchenPlan(kit, opId, t, lines, staffName, now).jobs;
}

export interface KitchenPlan {
  jobs: TillJob[];
  /** Yalnız yerel kayıt. Yazıcıya veya sunucuya ürün kimliği eklenmez. */
  routes?: Record<string, string[]>;
  /**
   * Yönlendirmenin istediği ama bu kasanın paketinde olmayan yazıcılar (ör.
   * başka kasaya USB ile bağlı): istasyon adıyla. Bunların fişi bağlantı
   * gelince sunucudan basılır.
   */
  missed: { printerId: string; station: string }[];
}

/**
 * `kitchenJobs` ile aynı yönlendirme; ayrıca basılamayan yazıcıları da verir.
 * `terminalName`: fişte görünen cihaz adı (ana kasa başka cihazın gönderimini
 * basarken asıl cihazın adı; verilmezse paketteki bu kasanın adı).
 */
export function kitchenPlan(kit: PrintKit, opId: string, t: LocalTicket, lines: LocalLine[], staffName: string, now = new Date(), o: { terminalName?: string | null } = {}): KitchenPlan {
  const v = values(kit);
  const channel = channelOf(t);
  if (!lines.length || (channel === 'QUICK' && !v.quickSaleKitchen)) return { jobs: [], missed: [] };
  const event: PrintEvent = channel === 'TAKEAWAY' ? 'TAKEAWAY' : 'ORDER';
  if (!(event === 'TAKEAWAY' ? v.printOnTakeaway : v.printOnOrder)) return { jobs: [], missed: [] };
  const rules = targetsFor(kit.rules, event, channel);
  const printers = new Map(kit.printers.map((p) => [p.id, p]));
  const stationName = new Map(kit.stations.map((s) => [s.id, s.name]));
  const grouping = printGrouping(kit, lines);
  const per = new Map<string, { lines: LocalLine[]; copies: number; stationId: string | null }>();
  const missed = new Map<string, string>();
  const route = routeAt(kit, t.tableId);
  const add = (printerId: string, line: LocalLine, copies: number, stationId: string | null) => {
    if (!printers.has(printerId)) {
      if (!missed.has(printerId)) missed.set(printerId, (stationId && stationName.get(stationId)) || 'Yazıcı');
      return;
    }
    const cur = per.get(printerId) ?? { lines: [], copies, stationId };
    if (!cur.lines.includes(line)) cur.lines.push(line);
    cur.copies = Math.max(cur.copies, copies);
    cur.stationId ??= stationId;
    per.set(printerId, cur);
  };
  for (const rule of rules) {
    const copies = rule.copies || 1;
    for (const line of lines) {
      if (rule.target === 'STATIONS') {
        for (const d of (line.menuItemId && route.destinations[line.menuItemId]) || route.fallback) for (const p of d.printerIds) add(p, line, copies, d.stationId);
      } else if (rule.target === 'PRINTER' && rule.printerId) add(rule.printerId, line, copies, null);
      else if (rule.target === 'BILL_PRINTER' && kit.billPrinterId) add(kit.billPrinterId, line, copies, null);
    }
  }
  const jobs: TillJob[] = [];
  for (const [printerId, g] of per) {
    const printer = printers.get(printerId)!;
    const stationId = g.stationId ?? printer.stationId ?? null;
    const parts = v.singleTicket ? [g.lines] : g.lines.map((l) => [l]);
    parts.forEach((items, index) => {
      const data: KitchenReceiptData = {
        kind: 'ORDER',
        businessName: kit.business.name,
        branchName: kit.branchName,
        stationName: stationId ? (stationName.get(stationId) ?? null) : null,
        ticketNumber: numberOf(t),
        callNumber: null,
        tableName: t.tableName ?? null,
        areaName: t.areaName ?? null,
        fromTableName: null,
        orderType: t.orderType,
        guestCount: t.guestCount ?? null,
        // Başka cihazın gönderimi (ana kasa basıyor): fişte asıl cihaz da görünsün
        // (mutfak şablonu cihaz adını basmaz; garson satırına eklenir).
        waiterName: o.terminalName ? `${t.waiterName || staffName} (${o.terminalName})` : t.waiterName ?? null,
        staffName,
        terminalName: o.terminalName || kit.terminalName,
        at: now.toISOString(),
        timezone: kit.timezone,
        course: null,
        courseName: null,
        ticketNote: t.ticketNote ?? null,
        reason: null,
        items: items.map((l) => ({
          name: l.name, quantity: l.quantity, detail: detail(l, kit, 'kitchen'), note: l.note,
          ...grouping(l),
          names: l.menuItemId ? kit.itemNames?.[l.menuItemId] : undefined,
        })),
      };
      const blocks = (stationId && kit.blocks.kitchenByStation[stationId]) || kit.blocks.kitchen;
      jobs.push({
        id: jobId(opId, printerId, 'KITCHEN', index),
        kind: 'KITCHEN',
        printer,
        document: renderReceipt('KITCHEN', blocks, data, printer.columns ?? 42, v),
        copies: Math.max(1, Math.min(30, g.copies * (printer.copies || 1))),
        qty: items.reduce((sum, l) => sum + l.quantity, 0),
        at: now.getTime(),
      });
    });
  }
  return {
    jobs,
    routes: Object.fromEntries([...per].map(([id, group]) => [id, group.lines.map(line => line.id)])),
    missed: [...missed].map(([printerId, station]) => ({ printerId, station })),
  };
}

export type LocalPayment = BillReceiptData['payments'][number] & {
  tip?: number;
  paymentCurrency?: string;
  foreign?: import('../../../lib/pos').TicketPayment['foreign'];
  printReceipt?: boolean;
  openDrawer?: boolean;
};

// Sunucudaki sıra: kalem netleri, kampanya, adisyon indirimi, oranlara göre servis ücreti.
export function localTaxes(t: LocalTicket, lines: LocalLine[]): BillReceiptData['taxes'] {
  const service = t.serviceChargeTotal ?? 0;
  // Eski adisyonda bileşenlerin oranı bilinmiyorsa fişe tahmini bir tablo basılmaz.
  if (lines.some(l => l.taxParts === null || (l.taxParts === undefined && l.children.some(c => c.kind === 'COMPONENT')))) return [];
  const rows = lines.flatMap(l => {
    const parts = l.taxParts ?? [{ gross: l.total, rate: l.taxRateBp }];
    const promo = Math.min(l.discount ?? 0, l.promoDiscount ?? 0);
    const discounts = allocate((l.discount ?? 0) - promo, parts.map(c => c.gross));
    const after = parts.map((c, i) => l.treat ? 0 : c.gross - discounts[i]);
    const promos = allocate(promo, after);
    return parts.map((c, i) => ({ taxRateBp: c.rate, net: after[i] - promos[i] }));
  });
  const net = rows.map(r => r.net);
  const adjustment = Math.max(0, net.reduce((sum, n) => sum + n, 0) - Math.max(0, t.total - service));
  const discount = Math.min(adjustment, t.discount?.amount ?? 0);
  const campaign = allocate(adjustment - discount, net);
  const after = net.map((n, i) => n - campaign[i]);
  const reduction = allocate(discount, after);
  const byRate = new Map<number, { gross: number; tax: number }>();
  rows.forEach((l, i) => {
    const amount = after[i] - reduction[i];
    const bucket = byRate.get(l.taxRateBp) ?? { gross: 0, tax: 0 };
    bucket.gross += amount;
    bucket.tax += vatOf(amount, l.taxRateBp);
    byRate.set(l.taxRateBp, bucket);
  });
  const rates = [...byRate.keys()];
  const fees = allocate(service, rates.map(r => byRate.get(r)!.gross));
  return rates.map((rateBp, i) => {
    const bucket = byRate.get(rateBp)!;
    const tax = bucket.tax + vatOf(fees[i], rateBp);
    return { rateBp, base: bucket.gross + fees[i] - tax, tax };
  }).filter(row => row.base + row.tax > 0).sort((a, b) => a.rateBp - b.rateBp);
}

/** Adisyon payı bahşişi içermez. İkisi de verilen nakitten düşülür. */
export function receiptChange(tendered: number | null | undefined, amount: number, tip = 0) {
  return Math.max(0, (tendered ?? 0) - amount - tip);
}

// Yalnız yeni tahsilat yazıcı ve çekmeceyi tetikler. Öncekiler sadece fişin içeriğidir.
function priorPayments(paid: number, rows: LocalPayment[], tipTotal?: number): LocalPayment[] {
  if (!paid) return [];
  const known = rows.reduce((n, p) => n + p.amount, 0);
  // İkinci kasaya önceki ödeme yöntemleri iletilmez. Toplamı kasadaki son yönteme yazma.
  if (known === paid) return rows;
  const kept = known > paid ? [] : rows;
  const tip = (tipTotal ?? 0) - kept.reduce((sum, p) => sum + (p.tip ?? 0), 0);
  return [{ name: 'Önceki ödemeler', amount: known > paid ? paid : paid - known,
    ...(Number.isSafeInteger(tip) && tip > 0 && { tip }) }, ...kept];
}

function billLogo(kit: PrintKit, columns: number) {
  const logo = kit.billLogoByColumns?.[columns];
  if (!logo || ![32, 42, 48].includes(columns)) return;
  const { stride, height, bits } = logo;
  if (!Number.isInteger(stride) || stride < 1 || stride > (columns === 32 ? 30 : 40) ||
      !Number.isInteger(height) || height < 1 || height > 160 ||
      typeof bits !== 'string' || bits.length !== 4 * Math.ceil(stride * height / 3)) return;
  try {
    const bytes = atob(bits);
    if (bytes.length !== stride * height) return;
    for (let i = 0; i < bytes.length; i++) if (bytes.charCodeAt(i)) return { stride, height, bits };
  } catch { /* Bozuk logo satış fişini engellemez. */ }
}

/** Kapanış fişi (ve nakitte çekmece). Fiş kapalıysa ama çekmece açılacaksa yalnız çekmece işi döner. */
export function receiptJobs(kit: PrintKit, opId: string, t: LocalTicket, lines: LocalLine[], payments: LocalPayment[], staffName: string, closes: boolean, now = new Date()): TillJob[] {
  return receiptPlan(kit, opId, t, lines, payments, staffName, closes, now).jobs;
}

export function receiptPlan(kit: PrintKit, opId: string, t: LocalTicket, lines: LocalLine[], payments: LocalPayment[], staffName: string, closes: boolean, now: Date, earlier: readonly OutboxEntry[] = []) {
  const v = values(kit);
  const channel = channelOf(t);
  const drawer = kit.paymentDrawer && payments.some((p) => p.openDrawer && p.amount > 0);
  const billPrinter = kit.printers.find((p) => p.id === kit.billPrinterId) ?? null;
  const jobs: TillJob[] = [];
  const on = closes && (channel === 'DINE_IN' ? v.printOnCloseTable : v.printOnCloseQuick) && payments.some((p) => p.printReceipt !== false);
  const paid = (t.paidTotal ?? 0) + payments.reduce((s, p) => s + p.amount, 0);
  // Yazıcı paketi menüden eski olabilir. Farklı birimleri tek fişte toplama.
  // Tutar tutmazsa önceki satırlar fişte özetlenir. Birimleri özetlemeden önce karşılaştır.
  const prior = t.paidTotal ? (t.payments ?? []).filter(p => (p.status == null || p.status === 'SUCCESS') && p.amount > 0) : [];
  const codes = new Set([...prior, ...payments].flatMap(p => p.paymentCurrency == null ? [] : [p.paymentCurrency]));
  if (t.currency != null) codes.add(t.currency);
  // Yerel adisyon görünümündeki eski ödeme satırları birim taşımayabilir.
  for (const e of earlier) {
    if (e.ticketId === t.id && e.cmd?.type === 'PAY' && e.paymentCurrency != null) codes.add(e.paymentCurrency);
  }
  const currency = recordedCurrency(codes.size ? [...codes][0] : kit.currency);
  const deferred = on && (!currency || codes.size > 1 || !!t.localReceiptDeferred || !!t.pendingTotal || (t.paidTotal != null && paid !== t.total));
  if (on && !deferred && currency) {
    const rows = [...priorPayments(t.paidTotal ?? 0, prior, t.tipTotal), ...payments];
    const grouping = printGrouping(kit, lines);
    const data: BillReceiptData = {
      kind: 'RECEIPT',
      business: kit.business,
      branchName: kit.branchName,
      ticketNumber: numberOf(t),
      callNumber: null,
      tableName: t.tableName ?? null,
      areaName: t.areaName ?? null,
      orderType: t.orderType,
      openedAt: t.openedAt,
      closedAt: now.toISOString(),
      printedAt: now.toISOString(),
      timezone: kit.timezone,
      staffName,
      waiterName: t.waiterName ?? null,
      customerName: t.customerName ?? null,
      customerLabel: null,
      flight: t.boardingPass ? flightText(t.boardingPass).replaceAll(' · ', ' ') : null,
      guestCount: t.guestCount ?? null,
      ticketNote: t.ticketNote ?? null,
      lines: lines.map((l) => ({
        name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total,
        detail: detail(l, kit, 'bill'), note: l.note, treat: !!l.treat, discount: l.discount ?? 0,
        ...grouping(l),
      })),
      subtotal: t.subtotal ?? lines.reduce((s, l) => s + l.total, 0),
      discountTotal: (t.discountTotal ?? 0) + (t.promoTotal ?? 0),
      serviceCharge: t.serviceChargeTotal ?? 0,
      treatTotal: t.treatTotal ?? 0,
      total: t.total,
      taxes: localTaxes(t, lines),
      payments: rows.map(p => ({
        name: p.name, amount: p.amount, tendered: p.tendered ?? null, change: p.change ?? 0,
        ...(p.tip ? { tip: p.tip } : {}),
        ...(p.foreign && { foreign: p.foreign }),
      })),
      paidTotal: paid,
      wifi: kit.wifi,
      qr: kit.qr,
      footer: kit.footer,
      currency,
    };
    const event: PrintEvent = channel === 'DINE_IN' ? 'CLOSE_TABLE' : 'CLOSE_QUICK';
    let drawerDone = false;
    for (const rule of targetsFor(kit.rules, event, channel)) {
      const printer = rule.target === 'PRINTER' && rule.printerId ? kit.printers.find((p) => p.id === rule.printerId) : billPrinter;
      if (!printer || jobs.some((j) => j.printer.id === printer.id)) continue;
      const columns = printer.columns ?? 42;
      const raster = v.logoOnReceipt && billLogo(kit, columns);
      const document = renderReceipt('BILL', kit.blocks.bill, raster
        ? { ...data, business: { ...data.business, logoUrl: 'local' } } : data, columns, { ...v, logoOnReceipt: !!raster });
      if (raster) for (const line of document.lines) {
        if (line.kind !== 'image') continue;
        delete line.value;
        line.raster = raster;
      }
      if (drawer && !drawerDone && printer.id === billPrinter?.id) {
        document.openDrawer = true;
        drawerDone = true;
      }
      jobs.push({ id: jobId(opId, printer.id, 'RECEIPT'), kind: 'RECEIPT', printer, document, copies: Math.max(1, Math.min(30, (rule.copies || 1) * (printer.copies || 1))), at: now.getTime() });
    }
    if (drawerDone || !drawer) return { jobs, deferred };
  }
  if (drawer && billPrinter) jobs.push({ id: `${opId}:DRAWER`, kind: 'DRAWER', printer: billPrinter, copies: 1, at: now.getTime() });
  return { jobs, deferred };
}

/** Kasanın bastıklarını sunucunun anlayacağı işaretlere çevirir (`localPrinted`). */
export function printedMarks(jobs: TillJob[], results: Record<string, { ok: boolean }>): string[] {
  const out = new Set<string>();
  // Aynı yazıcının parçalı fişlerinden biri bile basılamadıysa o yazıcı işaretlenmez: sunucu hepsini yeniden basar.
  const failed = new Set(jobs.filter((j) => !results[j.id]?.ok).map((j) => `${j.printer.id}:${j.kind}`));
  const qty = new Map<string, number>();
  for (const j of jobs) {
    if (!results[j.id]?.ok) continue;
    if (j.kind === 'DRAWER') out.add('DRAWER');
    else if (failed.has(`${j.printer.id}:${j.kind}`)) continue;
    else if (j.kind === 'KITCHEN') qty.set(j.printer.id, (qty.get(j.printer.id) ?? 0) + (j.qty ?? 0));
    else out.add(`${j.printer.id}:RECEIPT`);
    if (j.kind === 'RECEIPT' && j.document?.openDrawer) out.add('DRAWER');
  }
  // Adet sunucunun o yazıcıya göndereceği toplamla aynıysa sunucu fişi yeniden basmaz.
  for (const [printerId, n] of qty) out.add(`${printerId}:KITCHEN:${toMilli(n)}`);
  return [...out];
}

// ---- Kesikte mutfağa basılan adetler (aynı ürün ikinci kez basılmasın) ----

type SentMap = Record<string, Record<string, number>>;

// Mutfak işaretleri gibi binde bir birimle hesapla. 1 - 0,7 - 0,3
// gibi farklar sıfır miktarlı yeni bir fiş oluşturmamalı.
const addPrinted = (a: number, b: number) => (toMilli(a) + toMilli(b)) / QTY_SCALE;

const readSent = (store: Store): SentMap => {
  try {
    return (JSON.parse(store.getItem(SENT_KEY) ?? '{}') as SentMap) ?? {};
  } catch {
    return {};
  }
};

/** Kesikte eklenmiş ve henüz mutfağa basılmamış kalemler (artan adet kadar). */
export function unsentLines(ticketId: string, lines: LocalLine[], store: Store = localStorage, earlier: readonly OutboxEntry[] = []): LocalLine[] {
  const done = readSent(store)[ticketId] ?? {};
  // Başka bir payın baskısı sürüyor olabilir. Sadece o işin ayırdığı miktarı
  // düş. Sonuç gelmeden kalıcı olarak basıldı sayma.
  const printingUnits = new Map<string, number>();
  for (const entry of earlier) {
    if (entry.ticketId !== ticketId || entry.hubPrint?.state !== 'printing') continue;
    for (const l of entry.hubPrint.lines) printingUnits.set(l.id, (printingUnits.get(l.id) ?? 0) + toMilli(l.quantity));
  }
  return lines.flatMap((l) => {
    const left = toMilli(l.quantity) - toMilli(done[l.id] ?? 0) - (printingUnits.get(l.id) ?? 0);
    return left > 0 ? [{ ...l, quantity: left / QTY_SCALE }] : [];
  });
}

/** Yazıcı yanıtı ile kuyruk kaydı arasındaki kesinti için cihazdaki adetler de kanıttır. */
export function printedAtTill(ticketId: string, lineId?: string): boolean {
  try {
    const quantities = readSent(localStorage)[ticketId];
    if (!quantities) return false;
    return lineId ? quantities[lineId] > 0 : Object.values(quantities).some(q => q > 0);
  } catch {
    return false;
  }
}

export function markSent(ticketId: string, lines: LocalLine[], store: Store = localStorage) {
  const all = readSent(store);
  const done = (all[ticketId] ??= {});
  for (const l of lines) done[l.id] = addPrinted(done[l.id] ?? 0, l.quantity);
  try {
    store.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    /* yok say */
  }
}

/** Adisyon veya kalem numarası değişince yalnız taşınan kalemlerin basım adetlerini aktar. */
export function remapPrinted(from: string, to: string, lineIds?: Record<string, string>) {
  if (!lineIds && from === to) return;
  try {
    const all = readSent(localStorage);
    const source = all[from];
    if (!source) return;
    const target = (all[to] ??= {});
    const moves: [string, number][] = [];
    for (const [id, qty] of Object.entries(source)) {
      const next = lineIds ? lineIds[id] : id;
      if (typeof next !== 'string' || !next || (from === to && id === next)) continue;
      moves.push([next, qty]);
      delete source[id];
    }
    if (!moves.length) return;
    // Aynı gerçek satıra bağlanan birden fazla geçici kalemin miktarı kaybolmasın.
    for (const [id, qty] of moves) target[id] = addPrinted(target[id] ?? 0, qty);
    if (!Object.keys(source).length) delete all[from];
    localStorage.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    // Depo kapalıysa asıl basım kanıtı kuyruktaki SEND/PAY kaydında kalır.
  }
}

export function forgetSent(ticketId: string, store: Store = localStorage) {
  const all = readSent(store);
  if (!(ticketId in all)) return;
  delete all[ticketId];
  try {
    store.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    /* yok say */
  }
}

// ---- Ekrandaki adisyondan yerel basım ----

interface TaxPart { gross: number; rate: number }
interface PrintChild {
  kind: string; name: string; quantity: number; groupName: string | null;
  total?: number; taxRateBp?: number; children?: PrintChild[];
  optionId?: string | null; unitPrice?: number; priceDelta?: number;
}

function taxParts(l: ViewLike['lines'][number], gross: number): TaxPart[] | null {
  if (l.localTaxIncomplete || (l.kind === 'SET' && !l.children.length)) return null;
  const parts = [{ gross: l.total, rate: l.taxRateBp }];
  const visit = (c: PrintChild): boolean => {
    if (c.total == null || !Number.isSafeInteger(c.total) || c.total < 0) return false;
    if (c.total > 0) {
      if (c.taxRateBp == null || !Number.isSafeInteger(c.taxRateBp) || c.taxRateBp < 0) return false;
      parts.push({ gross: c.total, rate: c.taxRateBp });
    }
    return (c.children ?? []).every(visit);
  };
  if (!l.children.every(visit) || parts.reduce((n, p) => n + p.gross, 0) !== gross) return null;
  return parts;
}

/** Ana kasanın yayınından okunan kalem: ekranda seçenekler addadır (`of`), fişte ayrı satırdır. Seçim değişince ad da değişir ve geçersizleşir. */
export interface PrintAs extends Pick<LocalLine, 'name' | 'children'> { of: string }

interface ViewLike extends Omit<LocalTicket, 'ticketNote'> {
  ticketNote?: string | null;
  lines: {
    id: string; menuItemId: string | null; name: string; quantity: number; unitPrice: number; total: number; taxRateBp: number; note: string | null;
    displayUnitPrice?: number; displayTotal?: number; netTotal?: number; treat?: unknown; queued?: boolean; pending?: boolean; sent?: boolean;
    course?: number | null;
    kind?: string; localTaxIncomplete?: boolean; promo?: { amount: number } | null;
    children: PrintChild[];
    printAs?: PrintAs;
  }[];
}

export function toLocalLines(lines: ViewLike['lines']): LocalLine[] {
  return lines.map((l) => {
    const total = l.displayTotal ?? l.total;
    return {
      id: l.id, menuItemId: l.menuItemId, name: l.name, quantity: l.quantity, unitPrice: l.displayUnitPrice ?? l.unitPrice, total, taxRateBp: l.taxRateBp, note: l.note,
      ...(l.course !== undefined ? { course: l.course } : {}),
      treat: !!l.treat, discount: l.treat || l.netTotal === undefined ? 0 : Math.max(0, total - l.netTotal),
      ...(l.children.length || l.kind === 'SET' || l.localTaxIncomplete ? { taxParts: taxParts(l, total) } : {}),
      ...(l.promo?.amount ? { promoDiscount: l.promo.amount } : {}),
      children: l.children.map((c) => ({ kind: c.kind, name: c.name, quantity: c.quantity, groupName: c.groupName, ...(c.optionId ? { optionId: c.optionId, paid: !!(c.unitPrice || c.priceDelta) } : {}) })),
      ...(l.printAs?.of === l.name ? { name: l.printAs.name, children: l.printAs.children } : {}),
    };
  });
}

/** Kesikte yerel basım yapılabilir mi: kasa uygulaması açık ve yazdırma paketi alınmış. */
export function localPrintReady(store: Store = localStorage): boolean {
  return tillAlive(store) && !!loadKit(store);
}

/**
 * Kapanış ve çekmece aynı iş olabilir. Cihaz işi aldıktan sonra yanıt
 * kaybolduysa basıldı demeyiz. Tekrarı önleyen işaretleri ayrı izleriz.
 */
export function paymentPrintState(jobs: TillJob[], results: Record<string, TillResult>) {
  const pending: PendingPaymentPrint[] = [];
  // Tek mutfak yazıcısının parçaları aynı toplam işaretini paylaşır.
  // Sonucu gelmeyen parçayı yeniden bastırma, ancak kesin ret gelirse
  // sunucunun doğru yazıcıya işi gönderebilmesi için kimliğini sakla.
  const protectedResults = { ...results };
  for (const j of jobs) {
    if (uncertainPrint(results[j.id])) protectedResults[j.id] = { ok: true, at: j.at };
  }
  const marks = printedMarks(jobs, protectedResults);
  for (const j of jobs) {
    if (!uncertainPrint(results[j.id])) continue;
    const prevent = j.kind === 'KITCHEN'
      ? marks.filter(mark => mark.startsWith(j.printer.id + ':KITCHEN:'))
      : printedMarks([j], { [j.id]: { ok: true } });
    if (prevent.length) pending.push({ id: j.id, at: j.at, marks: prevent });
  }
  return { marks, pending };
}

export function uncertainPrint(result: TillResult | undefined): boolean {
  return !result?.ok && !notDelivered(result);
}

export interface LocalPrintOutcome {
  tillUnavailable?: boolean;
  pendingPayment?: PendingPaymentPrint[];
  receiptDeferred?: boolean;
  /** Bu cihazın yazdırma paketinde bulunmayan hedefler. */
  missingStations?: string[];
  unsure?: boolean;
  /** Sunucuya gidecek işaretler (`localPrinted`). */
  marks: string[];
  /** Basılamayan fişlerin ilk hata metni (hepsi basıldıysa null). */
  error: string | null;
  /** Mutfağa basılan kalemler (adetleriyle). */
  kitchen: LocalLine[];
  kitchenRoutes?: KitchenPlan['routes'];
  jobs: number;
}

const none: LocalPrintOutcome = { marks: [], error: null, kitchen: [], jobs: 0 };

/**
 * Kesikte yapılan gönderim ya da ödeme için fişleri kasadan basar.
 * `payment` yoksa yalnız mutfak fişi (mutfağa gönder); varsa önce mutfağa
 * gitmemiş ürünler, sonra (adisyon kapanıyorsa) kapanış fişi ve çekmece.
 */
export async function printLocally(
  opId: string,
  view: ViewLike,
  staffName: string,
  payment: { methodId: string; paymentCurrency?: string; amount: number; tendered?: number | null; tip?: number; closes: boolean } | null,
  o: TillOptions & { kitStore?: Store; earlier?: readonly OutboxEntry[]; beforePayment?: () => Promise<void>; beforeKitchen?: (marks: string[], lines: LocalLine[], routes?: KitchenPlan['routes']) => Promise<void> } = {},
): Promise<LocalPrintOutcome> {
  const store = (o.kitStore ?? o.store ?? localStorage) as Store;
  const kit = loadKit(store);
  if (!kit) return none;
  if (!tillAlive(o.store ?? store, o.now?.())) {
    if (!payment?.closes || kit.methods.find(m => m.id === payment.methodId)?.printReceipt === false) return none;
    const v = values(kit);
    const enabled = channelOf(view) === 'DINE_IN' ? v.printOnCloseTable : v.printOnCloseQuick;
    return enabled ? { ...none, tillUnavailable: true } : none;
  }
  const now = new Date(o.now?.() ?? Date.now());
  // Yeni sunucuda kesintiden hemen önceki taslak da fişe girer. Eski kayıtta
  // durum yoksa yalnız kuyruktaki ürünler güvenle basılabilir.
  const fresh = unsentLines(view.id, toLocalLines(view.lines.filter(l =>
    l.sent === false || (l.sent === undefined && (l.queued || l.pending)))), store, o.earlier);
  const { jobs, routes, missed } = kitchenPlan(kit, opId, view, fresh, staffName, now);
  const missingStations = [...new Set(missed.map(m => m.station))];
  let receiptDeferred = false;
  if (payment) {
    const m = kit.methods.find((x) => x.id === payment.methodId);
    const change = receiptChange(payment.tendered, payment.amount, payment.tip);
    const plan = receiptPlan(kit, opId, view, toLocalLines(view.lines), [{
      name: m?.name ?? 'Ödeme', amount: payment.amount, tip: payment.tip, paymentCurrency: payment.paymentCurrency, tendered: payment.tendered ?? null, change, printReceipt: m?.printReceipt ?? true, openDrawer: m?.openDrawer ?? false,
    }], staffName, payment.closes, now, o.earlier);
    receiptDeferred = plan.deferred;
    jobs.push(...plan.jobs);
  }
  const warnings = {
    ...(receiptDeferred ? { receiptDeferred } : {}),
    ...(missingStations.length ? { missingStations } : {}),
  };
  if (!jobs.length) return { ...none, ...warnings };
  if (payment) await o.beforePayment?.();
  if (!payment && o.beforeKitchen) {
    // Basım niyeti diske yazılmadan fiziksel yazıcıya tek satır gönderme.
    const planned = printedMarks(jobs, Object.fromEntries(jobs.map(j => [j.id, { ok: true }])));
    await o.beforeKitchen(planned, fresh, routes);
  }
  const results = await printOnTill(jobs, o);
  const unsure = jobs.some(j => j.kind === 'KITCHEN' && uncertainPrint(results[j.id]));
  const { marks, pending } = paymentPrintState(jobs, results);
  const kitchenOk = unsure || jobs.some(j => j.kind === 'KITCHEN' && results[j.id]?.ok);
  // Bir yazıcı bile bastıysa kalemler basıldı sayılır; basamayan yazıcının fişini bağlantı gelince sunucu basar.
  if (kitchenOk) markSent(view.id, fresh, store);
  const bad = jobs.find((j) => notDelivered(results[j.id]));
  return { marks, ...warnings, ...(payment && pending.length ? { pendingPayment: pending } : {}), ...(unsure ? { unsure } : {}), error: bad ? `${bad.printer.name}: ${results[bad.id]?.error ?? 'basılamadı'}` : null, kitchen: kitchenOk ? fresh : [], ...(payment && kitchenOk ? { kitchenRoutes: routes } : {}), jobs: jobs.length };
}
