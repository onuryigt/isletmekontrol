// Sunucudaki apps/api/src/pos/printing/print-types.ts dosyasının birebir kopyası. Elle değiştirmeyin:
// sunucudaki dosyayı değiştirip `node apps/web/scripts/sync-print-render.mjs` çalıştırın.
/**
 * POS-6: yazdırmanın ortak türleri (docs/pos-6.md). Mutfak (kitchen/),
 * kuyruk ve köprü (printing/print-queue*, bridge*), fiş şablonu ve ayarlar
 * (printing/receipt*, print-settings*) bu türler üzerinden konuşur.
 */

/** Fişin alt metni (şubenin ya da kioskun) en çok bu kadar karakterdir. */
export const MAX_FOOTER = 300;

/** Fiş/iş türü. */
export type ReceiptKind = 'BILL' | 'KITCHEN' | 'VOID' | 'MOVE' | 'REPORT' | 'LABEL';
export type PrintJobKind = ReceiptKind | 'RECEIPT' | 'TEST' | 'MESSAGE';

export type PrintJobStatus = 'PENDING' | 'DISPATCHED' | 'PRINTED' | 'FAILED' | 'CANCELLED';
export const PRINT_ERROR_CODES = ['DELIVERY_UNKNOWN', 'PAPER_OUT', 'OFFLINE', 'TIMEOUT', 'COVER_OPEN', 'NO_BRIDGE', 'NO_PRINTER', 'UNSUPPORTED', 'DRIVER_ERROR', 'EXPIRED'] as const;
export type PrintErrorCode = (typeof PRINT_ERROR_CODES)[number];

/** Basılacak belgenin bir satırı. Köprü ESC/POS'u bundan üretir; metin çıktı da bundan. */
export interface PrintLine {
  /** Ön izlemede yerel yazı ailesi. */
  family?: BlockFont;
  /** text (varsayılan), divider (ayraç), feed (boş satır), qr, barcode, image (logo), cut. */
  kind?: 'text' | 'divider' | 'feed' | 'qr' | 'barcode' | 'image' | 'cut';
  text?: string;
  /** qr/barcode/image içeriği (bağlantı, barkod numarası, görsel adresi). */
  value?: string;
  raster?: { stride: number; height: number; bits: string };
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  /** 1 normal, 2 iki kat, 3 üç kat (ESC/POS karakter büyütme). */
  size?: 1 | 2 | 3;
  /** Ters renk (siyah zemin beyaz yazı) bant. */
  invert?: boolean;
  /** Ayraç karakteri (divider): '-', '=', '*'. */
  char?: string;
  /** ESC/POS yazı tipi: A (normal), B (sık/küçük). Metin çıktıda görünmez. */
  font?: 'A' | 'B';
}

export interface PrintDocument {
  /** Satır genişliği (karakter): 32, 42, 48. */
  columns: number;
  lines: PrintLine[];
  /** Fiyat geçmişine yalnız tüm parçaların onayı geldikten sonra işlenir. */
  labelBatch?: { businessId: string; menuItemId: string; price: number; copies: number };
  /** Belge sonunda kağıt kes. */
  cut?: boolean;
  /** Baskıdan sonra çekmeceyi aç (ödeme yöntemi bayrağı). */
  openDrawer?: boolean;
  /** Mutfak fişinde uyarı sesi (yazıcının zili). */
  beep?: boolean;
}

/** Fiş verisindeki seçim/bileşen ayrıntısı. */
export interface ReceiptDetail {
  kind: string; // OPTION, PORTION, COMPONENT
  name: string;
  quantity?: number;
  group?: string | null;
  /** Seçeneğin fiş tercihi: kayıtta ve mutfak ekranında durur, kâğıda yazılmaz. */
  noPrint?: boolean;
}

/** Mutfak (ve iptal/taşıma) fişinin verisi. */
export interface KitchenReceiptData {
  /** ORDER (yeni), RESEND (tekrar), VOID (iptal), WASTE (zayi), CHANGE (adet değişti), MOVE (masa taşındı), MERGE (birleşti). */
  kind: 'ORDER' | 'RESEND' | 'VOID' | 'WASTE' | 'CHANGE' | 'MOVE' | 'MERGE';
  businessName: string;
  branchName: string;
  stationName?: string | null;
  ticketNumber: number;
  callNumber?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  /** Taşımada eski masa. */
  fromTableName?: string | null;
  orderType: string;
  /** İşletmenin kendi sipariş türü; varsa hazır tür adının yerine yazılır. */
  typeName?: string | null;
  guestCount?: number | null;
  waiterName?: string | null;
  staffName: string;
  terminalName?: string | null;
  at: string; // ISO
  timezone: string;
  course?: number | null;
  courseName?: string | null;
  ticketNote?: string | null;
  reason?: string | null;
  items: {
    name: string;
    quantity: number;
    detail: ReceiptDetail[];
    note?: string | null;
    delta?: number | null;
    /** Menü ürünü tek satır (bileşenler yazılmaz). */
    printAsSingleLine?: boolean;
    /** Kalemin marşı (marşsızda null): farklı marşın kalemleri toplanmaz, alan yoksa kalem hiç toplanmaz. */
    course?: number | null;
    /** Tartılı ürün: tartımlar toplanmaz. */
    weighed?: boolean;
    /** Ürünün diğer dillerdeki adları (dil kodu → ad). */
    names?: Record<string, string>;
  }[];
}

/** Adisyon (hesap) fişinin verisi. */
export interface BillReceiptData {
  /** BILL: ön hesap; RECEIPT: kapanış fişi (ödemelerle). */
  kind: 'BILL' | 'RECEIPT';
  business: { name: string; legalName?: string | null; address?: string | null; phone?: string | null; taxOffice?: string | null; taxNumber?: string | null; logoUrl?: string | null };
  branchName: string;
  ticketNumber: number;
  callNumber?: string | null;
  tableName?: string | null;
  areaName?: string | null;
  orderType: string;
  /** İşletmenin kendi sipariş türü; varsa hazır tür adının yerine yazılır. */
  typeName?: string | null;
  /** Biniş kartından okunan uçuş: "TK2134 IST-AYT 12A". */
  flight?: string | null;
  openedAt: string;
  closedAt?: string | null;
  printedAt: string;
  timezone: string;
  staffName?: string | null;
  waiterName?: string | null;
  customerName?: string | null;
  customerLabel?: string | null;
  guestCount?: number | null;
  ticketNote?: string | null;
  /** `due`: kalemin ödenecek tutarı (indirim, kampanya ve ikram düşülmüş, servis ücreti hariç); fişe basılmaz. */
  lines: { name: string; quantity: number; unitPrice: number; total: number; due?: number; detail: ReceiptDetail[]; note?: string | null; treat?: boolean; discount?: number; /** Menü ürünü tek satır (bileşenler yazılmaz). */ printAsSingleLine?: boolean; /** M26: miktar birimi (konaklamada "gece"); boşsa adet. */ unit?: string; /** Alan yoksa satır toplanmaz. */ taxRateBp?: number; /** Tartılı ürün: tartımlar toplanmaz. */ weighed?: boolean; /** Mutfak fişi ön izlemesi için diğer dillerdeki adlar ve marş. */ names?: Record<string, string>; course?: number | null }[];
  subtotal: number;
  discountTotal: number;
  serviceCharge: number;
  treatTotal: number;
  total: number;
  taxes: { rateBp: number; base: number; tax: number }[];
  /** `tip`: tutarın dışında alınan bahşiş; `tendered` ikisini birden karşılar. */
  payments: { name: string; amount: number; tip?: number; tendered?: number | null; change?: number; foreign?: { code: string; amount: number; rate: number } }[];
  paidTotal: number;
  /** Yanıtı beklenen kart ödemesi var ya da sipariş internetten ödendi; `paidTotal` bunları saymaz. */
  paymentStarted?: boolean;
  wifi: { ssid: string; password?: string | null; label?: string | null }[];
  /** Boş değer yalnız önizlemede; alan yoksa kod bloğu basılmaz. */
  trackingUrl?: string;
  /** İşletmenin bahşiş yüzdeleri; yalnız öneri açıkken gelir. */
  tipRates?: number[];
  qr?: { url: string; caption?: string | null } | null;
  footer?: string | null;
  currency: string;
}

/**
 * Listenin para birimi. Birden çok birim varsa `currency` boştur, listedeki bütün
 * tutarlar null gelir (tek birimde satılan üründe de: satırın birimi yazılmaz) ve
 * `currencyTotals` her birimin toplamını ayrı verir. Tek birimde `currencyTotals` boştur.
 */
interface ReportCurrency {
  currency: string | null;
  currencies: string[];
}

/** Ürün satış listesinin bir ürünü. Adetler en çok 3 ondalıklı, tutarlar kuruştur. */
export interface ReportProduct {
  name: string;
  unit: 'PIECE' | 'KG' | 'LODGING';
  /** Satılan adet: ikram dahil, iade düşülmemiş. */
  quantity: number;
  treatQuantity: number;
  /** Ücretli seçenekler dahil, indirim düşülmüş tutar. */
  total: number | null;
  returnedQuantity: number;
  returnedTotal: number | null;
  net: number | null;
  options: { group: string | null; name: string; quantity: number; total: number | null }[];
}

/** Ciroya geçiş: items - returned + service - nonRevenue + difference = revenue. */
export interface ReportReconcile { items: number; returned: number; service: number; nonRevenue: number; revenue: number; difference: number }

export interface ReportProductList extends ReportCurrency {
  pieces: number;
  kg: number;
  categories: { name: string; pieces: number; kg: number; total: number | null; returnedTotal: number | null; net: number | null; products: ReportProduct[] }[];
  reconcile: { [K in keyof ReportReconcile]: number | null };
  /** `net`: ürün satışı - iade. */
  currencyTotals: ({ currency: string; net: number } & ReportReconcile)[];
}

interface CourierTotals {
  delivered: number;
  total: number | null;
  cash: number | null;
  card: number | null;
  online: number | null;
  returnedTotal: number | null;
  failed: number;
  active: number;
  /** Kurye üye değilse ya da terminal süzgeci varsa boştur. */
  cashOnHand: number | null;
  cashHandedOver: number | null;
}

/** Bir para biriminin kurye tutarları. */
export interface ReportCourierMoney {
  currency: string;
  total: number;
  cash: number;
  card: number;
  online: number;
  returnedTotal: number;
  /** Terminal süzgeci varsa boştur. */
  cashOnHand: number | null;
  cashHandedOver: number | null;
}

export interface ReportCourierList extends ReportCurrency {
  rows: ({ kind: 'MEMBER' | 'CARRIER' | 'PLATFORM' | 'UNASSIGNED'; index: number; name: string; averageMinutes: number | null } & CourierTotals)[];
  totals: CourierTotals & { currencyTotals: ReportCourierMoney[] };
}

export const REPORT_SECTIONS = ['SUMMARY', 'PRODUCTS', 'COURIERS'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** Rapor (X/Z) fişinin verisi (POS-8 de kullanır). */
export interface ReportReceiptData {
  title: string;
  businessName: string;
  branchName: string;
  from: string;
  to: string;
  printedAt: string;
  timezone: string;
  /** Birden çok para biriminde tutarlar boştur, adetler basılır. */
  categories: { name: string; quantity: number; total: number | null }[];
  /** Ödeme türlerinin iade öncesi (brüt) tutarı. */
  payments: { name: string; quantity?: number; total: number | null }[];
  /** Türlere göre başarılı iadeler; iade yoksa verilmez, net satırı da basılmaz. */
  refunds?: { name: string; total: number }[];
  /** Brüt listede olup tahsil edilmeyen tutar (ödenmez, puan); netten düşülür. */
  uncollected?: number;
  summary: { label: string; value: string }[];
  /** Dönemde köprünün başarıyla onayladığı satışsız açılış sayısı. */
  noSaleOpened?: number;
  /** Boşsa bugünkü X ve Z fişi basılır; aşağıdaki alanlar yalnız bu doluyken okunur. */
  sections?: ReportSection[];
  /** Başlığın altındaki kapsam satırları (vardiya, personel, terminal, baskı saati). */
  scopeLines?: string[];
  products?: ReportProductList;
  /** Ürünler kategori seçilerek daraltıldı. */
  selected?: boolean;
  /** Yalnız açık adisyonlar: tutar henüz satış değildir, "Ciro" yazılmaz. */
  openTickets?: boolean;
  couriers?: ReportCourierList;
  withOptions?: boolean;
  /** Ürün ve kurye bölümlerinin başlık dili. */
  language?: string;
  footer?: string | null;
  /** Özetin birimi; birden çok birim varsa boştur. */
  currency: string | null;
  /** Ödeme türlerinin birimi; birden çok birim varsa boştur, verilmezse `currency` geçerlidir. */
  paymentCurrency?: string | null;
  /** Farklı birimler yüzünden basılmayan tutar var; not yazılır. */
  mixed?: boolean;
  /** Bölüm başlıklarına birim yazılır (işletme ve satışlar lira ise yazılmaz). */
  showUnit?: boolean;
}

/** Ürün/raf etiketi verisi (etiket yazıcısı şablonu; A4/60×40 PDF ayrıca `labels.ts`). */
export interface LabelReceiptData {
  name: string;
  /** Satış fiyatı (kuruş, KDV dahil); KG ürününde 1 kg fiyatı. */
  price: number;
  /** PIECE ya da KG. */
  saleUnit: string;
  /** Birim fiyat (kuruş / kg); Fiyat Etiketi Yönetmeliği. Boşsa basılmaz. */
  unitPrice?: number | null;
  barcode?: string | null;
  code?: string | null;
  printedAt: string;
  timezone: string;
  currency: string;
}

/** Şablon bloğunun ortak ayarları (tasarımcı; Kardo `KK yeni-panel/10:61-69`). */
export type BlockAlign = 'left' | 'center' | 'right';
/** Tasarımcıdaki 4 yazı tipi (Kardo: Roboto, Roboto Mono, Open Sans, Merriweather) → A–D. Yazıcıda B sık yazıdır. */
export type BlockFont = 'A' | 'B' | 'C' | 'D' | 'Roboto' | 'Roboto Mono' | 'Open Sans' | 'Merriweather';
/** Alt boşluk: Yok / Az / Orta / Çok. */
export type BlockSpace = 'NONE' | 'SMALL' | 'MEDIUM' | 'LARGE';

export interface ReceiptBlock {
  /** Blok türü (türün kataloğunda: `receipt-blocks.ts`). */
  type: string;
  enabled: boolean;
  align: BlockAlign;
  bold: boolean;
  /** Ters renkli başlık/bant. */
  invert: boolean;
  font: BlockFont;
  /** Tasarımcı punto (12–60 px); yazıcıda 1–3 kat (`escposSize`). */
  size: number;
  /** Altına ayraç. */
  divider: boolean;
  spaceAfter: BlockSpace;
  /** Bloğa özgü seçenekler (alanlar, satırlar, QR bağlantısı …). */
  options: Record<string, unknown>;
}

/** Yazdırma olayları (kural tablosunun satırları). */
export const PRINT_EVENTS = ['ORDER', 'VOID', 'MOVE_TABLE', 'MERGE', 'CLOSE_TABLE', 'CLOSE_QUICK', 'BILL', 'DELIVERY_CONFIRM', 'TAKEAWAY', 'NEW_COVER'] as const;
export type PrintEvent = (typeof PRINT_EVENTS)[number];
/** Kanal: masalı satış, hızlı satış (masasız), gel-al, paket. */
export const PRINT_CHANNELS = ['DINE_IN', 'QUICK', 'TAKEAWAY', 'DELIVERY'] as const;
export type PrintChannel = (typeof PRINT_CHANNELS)[number];
/** Hedef: kalemlerin istasyon yazıcıları, terminalin/şubenin adisyon yazıcısı ya da belirli yazıcı. */
export type PrintTarget = 'STATIONS' | 'BILL_PRINTER' | 'PRINTER';

export interface PrintRule {
  id: string;
  event: PrintEvent;
  /** Boş: bütün kanallar. */
  channels: PrintChannel[];
  target: PrintTarget;
  printerId?: string | null;
  copies: number;
  enabled: boolean;
}

/** Kuyruğa iş açma girdisi (işlemin içinde; dispatch işlem kaydedilince). */
export interface EnqueueInput {
  accountId: string;
  branchId: string;
  printerId: string;
  kind: PrintJobKind;
  document: PrintDocument;
  /** Metin çıktı; verilmezse belgeden üretilir. */
  content?: string;
  copies?: number;
  ticketId?: string | null;
  kitchenOrderId?: string | null;
  templateId?: string | null;
  templateVersion?: number | null;
  /** Aynı anahtarla ikinci iş açılmaz (idempotent). */
  dedupeKey?: string | null;
  createdByName?: string | null;
  createdTerminalId?: string | null;
  /** Bağlantı yokken kasa bu fişi kendisi bastı: iş basılmış olarak yazılır, yazıcıya gönderilmez. */
  printedLocally?: boolean;
}
