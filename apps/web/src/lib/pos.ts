/**
 * Satış ekranı (POS-1) yanıt tipleri ve yardımcıları. Tutarlar kuruş, KDV
 * dahil; KDV oranı on binde (1000 = %10). API: apps/api/src/pos/.
 */

export type PaymentKind = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'OTHER';

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = {
  CASH: 'Nakit',
  CARD: 'Kredi/banka kartı',
  MEAL_CARD: 'Yemek kartı',
  ONLINE: 'Online / paket platformu',
  OTHER: 'Diğer',
};

// ---- Panel: terminaller ----

export type TerminalStatus = 'PAIRED' | 'PAIRING' | 'NOT_PAIRED' | 'REVOKED';

export interface PosTerminal {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  status: TerminalStatus;
  tokenPrefix: string | null;
  pairingExpiresAt: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  lastStaffName: string | null;
  createdAt: string;
}

/** POST /pos/terminals ve POST /pos/terminals/:id/pairing-code. */
export interface PosPairingResponse {
  terminal: PosTerminal;
  pairingCode: string; // "ABCD-EFGH"
  pairingExpiresAt: string;
}

/** POST /pos/terminals/pair-here: bu tarayıcı terminal olur. */
export interface PosPairHereResponse {
  terminal: PosTerminal;
  deviceToken: string;
}

// ---- Panel: personel PIN'leri ----

export interface PosStaffRow {
  membershipId: string;
  name: string;
  initials: string;
  hasPin: boolean;
  locked: boolean;
  lockedUntil: string | null;
  setByName: string | null;
  pinSetAt: string | null;
  lastUsedAt: string | null;
}

export interface MyPinStatus {
  hasPin: boolean;
  pinSetAt: string | null;
  lastUsedAt: string | null;
  locked: boolean;
}

// ---- Panel: katalog ----

export interface MenuCategory {
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
  productCategoryId: string | null;
  archived: boolean;
  itemCount: number;
}

export interface MenuItemBranchPrice {
  branchId: string;
  /** null: işletmenin varsayılan fiyatı geçer. */
  price: number | null;
  available: boolean;
  marginBp: number | null;
}

export interface MenuItem {
  id: string;
  name: string;
  code: string | null;
  barcode: string | null;
  productKey: string;
  menuCategoryId: string | null;
  productCategoryId: string | null;
  price: number;
  taxRateBp: number;
  color: string | null;
  sortOrder: number;
  active: boolean;
  archived: boolean;
  updatedByName: string | null;
  updatedAt: string;
  /** Bağlı menü reçetesi ve son maliyeti (kuruş, KDV hariç). */
  recipe: { id: string; name: string; cost: number | null; incomplete: boolean } | null;
  /** Net fiyata göre kâr marjı, on binde (2500 = %25). */
  marginBp: number | null;
  branchPrices: MenuItemBranchPrice[];
}

/** GET /pos/menu?businessId= */
export interface MenuAdmin {
  business: { id: string; name: string; currency: string };
  canEditCatalog: boolean;
  branches: { id: string; name: string; editable: boolean }[];
  productCategories: { id: string; name: string }[];
  categories: MenuCategory[];
  items: MenuItem[];
}

/** GET /pos/menu/link-options?businessId= */
export interface MenuLinkOptions {
  recipes: { id: string; name: string; productKey: string; salePrice: number | null; category: string | null }[];
  soldProducts: { productKey: string; name: string; category: string | null; lastPrice: number; quantity: number; lastSoldAt: string }[];
}

// ---- Panel: ödeme yöntemleri ----

export interface PosPaymentMethodRow {
  id: string;
  kind: PaymentKind;
  kindLabel: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  closingLine: { id: string; name: string; kind: string } | null;
}

/** GET /pos/payment-methods?businessId= */
export interface PosPaymentMethodsResponse {
  methods: PosPaymentMethodRow[];
  /** 47. aşamanın gün sonu kasa kapanış kalemleri (Gider ve kasa). */
  closingLines: { id: string; name: string; kind: string; matchesAll: boolean }[];
}

// ---- Terminal (/satis) ----

export interface TerminalInfo {
  id: string;
  name: string;
  branchName: string;
  businessName: string;
  timezone: string;
  currency: string;
}

/** GET /pos/terminal (cihaz anahtarıyla). */
export interface TerminalHome {
  terminal: TerminalInfo;
  staff: { membershipId: string; name: string; initials: string; locked: boolean }[];
}

/** POST /pos/session {membershipId, pin}. */
export interface StaffSession {
  sessionToken: string;
  expiresAt: string;
  staff: { membershipId: string; name: string; initials: string };
}

export interface SaleCategory {
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
}

export interface SaleItem {
  id: string;
  categoryId: string | null;
  name: string;
  code: string | null;
  barcode: string | null;
  price: number;
  taxRateBp: number;
  color: string | null;
  sortOrder: number;
}

/** GET /pos/menu/terminal (ETag'li satış paketi). */
export interface SalePackage {
  version: string;
  terminal: TerminalInfo;
  categories: SaleCategory[];
  items: SaleItem[];
  paymentMethods: { id: string; kind: PaymentKind; name: string }[];
}

export type TicketStatus = 'OPEN' | 'PAID' | 'CANCELLED';

export interface TicketLine {
  id: string;
  menuItemId: string | null;
  name: string;
  code: string | null;
  categoryName: string | null;
  unitPrice: number;
  quantity: number;
  total: number;
  taxRateBp: number;
  addedByName: string;
}

export interface TicketPayment {
  id: string;
  kind: PaymentKind;
  name: string;
  amount: number;
  tendered: number | null;
  change: number;
  takenByName: string;
  createdAt: string;
}

export interface Ticket {
  id: string;
  number: number;
  status: TicketStatus;
  version: number;
  orderType: string;
  openedAt: string;
  openedByName: string;
  closedAt: string | null;
  closedByName: string | null;
  terminalName: string | null;
  businessDate: string | null;
  total: number;
  taxTotal: number;
  paidTotal: number;
  changeGiven: number;
  itemCount: number;
  customerLabel: string | null;
  hasSale: boolean;
  lines: TicketLine[];
  payments: TicketPayment[];
}

/** POST /pos/tickets ve POST /pos/tickets/:id/commands yanıtı. */
export interface TicketResult {
  ticket: Ticket;
  duplicate: boolean;
}

/**
 * Komutlar. Her komut `clientOpId` (UUID) ve istemcinin bildiği `version` ile
 * gönderilir. Sürüm tutmazsa 409 `TICKET_VERSION` (gövdede `ticket`), kapanmış
 * adisyonda 409 `TICKET_CLOSED`.
 */
export type TicketCommand =
  | { type: 'ADD_ITEM'; menuItemId?: string; barcode?: string; quantity?: number }
  | { type: 'SET_QUANTITY'; lineId: string; quantity: number }
  | { type: 'REMOVE_LINE'; lineId: string }
  | { type: 'SET_CUSTOMER'; customer: string | null }
  | { type: 'PAY'; paymentMethodId: string; amount?: number; tendered?: number }
  | { type: 'DISCARD' };

// ---- Ortak hesaplar (sunucudaki pos/money.ts ile aynı kurallar) ----

/** Adet × birim fiyat, yarım kuruş yukarı. */
export function lineTotal(unitPrice: number, quantity: number): number {
  const milli = Math.round(quantity * 1000);
  return Math.floor((unitPrice * milli + 500) / 1000);
}

/** Hızlı nakit düğmeleri: tam tutar ve onu karşılayan yuvarlak tutarlar. */
export function cashSuggestions(due: number, max = 4): number[] {
  if (due <= 0) return [];
  const out = new Set<number>([due]);
  for (const step of [500, 1000, 2000, 5000, 10_000, 20_000]) {
    const v = Math.ceil(due / step) * step;
    if (v > due) out.add(v);
    if (out.size >= max) break;
  }
  return [...out].sort((a, b) => a - b).slice(0, max);
}

/** "%10" */
export const taxLabel = (rateBp: number) => `%${(rateBp / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`;

/** Net fiyata göre marj metni: "%32" ya da "—". */
export const marginText = (bp: number | null) => (bp === null ? '—' : `%${Math.round(bp / 100)}`);
