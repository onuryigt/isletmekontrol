/** Tutar kuruştur. Para birimleri karıştığında bilinmeyen tutar sıfır sayılmaz. */
export type MoneyValue = number | null;
type Unit = { currency?: string | null; currencies?: string[] };
type Sales = Unit & { total: MoneyValue; returnedTotal: MoneyValue; net: MoneyValue };
type Quantity = { pieces: number; kg: number };
export type ProductRow = Sales & {
  name: string;
  unit: 'PIECE' | 'KG' | 'LODGING';
  quantity: number;
  returnedQuantity: number;
  treatQuantity: number;
  options: (Unit & { group: string | null; name: string; quantity: number; total: MoneyValue })[];
};
export type Reconciliation = Record<'items' | 'returned' | 'service' | 'nonRevenue' | 'revenue' | 'difference', MoneyValue>;
export type ProductList = Unit & Quantity & {
  categories: (Sales & Quantity & { name: string; products: ProductRow[] })[];
  reconcile: Reconciliation;
  currencyTotals?: (Reconciliation & { currency: string; net: MoneyValue })[];
};
export type CourierTotals = Unit & {
  delivered: number;
  failed: number;
  active: number;
  total: MoneyValue;
  cash: MoneyValue;
  card: MoneyValue;
  online: MoneyValue;
  returnedTotal: MoneyValue;
  cashOnHand: MoneyValue;
  cashHandedOver: MoneyValue;
};
type CourierAmounts = Pick<CourierTotals, 'total' | 'cash' | 'card' | 'online' | 'returnedTotal' | 'cashOnHand' | 'cashHandedOver'>;
export type CourierList = Unit & {
  totals: CourierTotals & { currencyTotals?: (CourierAmounts & { currency: string })[] };
  rows: (CourierTotals & {
    kind: 'MEMBER' | 'CARRIER' | 'PLATFORM' | 'UNASSIGNED';
    name: string;
    index: number;
    averageMinutes: number | null;
  })[];
};
export type ReportQuery = {
  scope: 'shift' | 'branch';
  from?: string;
  to?: string;
  memberId?: string;
  terminalId?: string;
  areaId?: string;
  ticketState?: import('./reportTicketState').ReportTicketState;
};
export type ReportSection = 'SUMMARY' | 'PRODUCTS' | 'COURIERS';
export type Selection = { categories: string[]; options: boolean };
export type Translate = (tr: string, en: string) => string;
