import { dateFormat } from '../../../i18n';
import type { CourierList, ProductList } from './ReportLists.types';

export interface Choice { id: string; name: string; approve?: boolean }
export interface OpenTicket extends Choice { hidden?: boolean; openedAt: string; total: number; unpaid: number; stale: boolean }
type TransferTill = { drawerId: string; name: string };
export interface Entry { transfer?: { from: TransferTill; to: TransferTill }; terminal?: string; note?: string; status?: string; errorCode?: string; id: string; actor: string; kind: string; amount: number; diff?: number; reason?: string; createdAt: string }
export interface Expense { id: string; description: string; categoryId: string; createdAt: string; createdByName: string; amount: number; source: string }
type ZStatus = 'OK' | 'PENDING' | 'ERROR';
export interface FiscalZ {
  status: ZStatus | 'NOT_CONFIGURED'; expected: number; amount?: number; difference?: number; message?: string;
  devices: { deviceId: string; name: string; status: ZStatus; expected: number; number?: string; amount?: number; difference?: number; message?: string }[];
}
export interface ForeignCount {
  code: string; counted: number | null; expected?: number; countedValue?: number; diff?: number | null; partial?: boolean;
}
export type SpotKind = 'CASH' | 'CARD' | 'MOBILE' | 'MEAL_CARD' | 'ONLINE' | 'OTHER';
export type SpotDecision = 'APPROVED' | 'REJECTED';
export interface SpotCount {
  counts?: { kind: SpotKind; counted: number | null; expected?: number; diff?: number | null }[];
  totalDiff?: number;
  approval?: { decision: SpotDecision; byName: string; at: string; note?: string | null };
  foreign?: ForeignCount[];
  id: string; createdAt: string; cash: number; actor?: string; note?: string;
  expected?: number; diff?: number; courierOutside?: number;
}
export interface TillStatus {
  id: string; name: string; countedToday: number;
  session: { id: string; cashier: string; openedAt: string; businessDate: string; overdue: boolean } | null;
}
export type MoneyShare = { total: number | null; currencyTotals: { currency: string; total: number }[] };
export interface State {
  part?: number;
  dayReopen?: { day: string; part: number; needsApproval: boolean; approvers: { membershipId: string; name: string }[] };
  foreignCurrencies?: string[];
  carriesOpenTickets?: boolean; carryOpenTicketDays?: string[];
  till?: { businessDate: string; acceptsUntil: string; expired: boolean } | null;
  acceptsRequestId?: boolean; acceptsSessionId?: boolean;
  // Alanların hiçbiri gelmiyorsa eski kasanın tek aşamalı kapanışını kullan.
  canCloseTill?: boolean; canFinalizeDay?: boolean;
  tills?: TillStatus[]; unfinishedDays?: string[]; canFinishDay?: boolean; finishBlock?: string | null;
  tillControl?: { pending: number; pendingVoid: number; couriers: number;
    /** Çok kasada bu kasanın ödeme ve farkları da gelir. */
    offline: Pick<OfflineDay, 'queues'> & Partial<OfflineDay>; lateOffline: { count: number; cash: number } };
  spotCountKinds?: SpotKind[]; spotCountsToDecide?: string[];
  canSpotCount?: boolean; spotCounts?: SpotCount[]; currency?: string;
  fiscalZ?: FiscalZ;
  unmatched?: { id: string; number: number; reason?: string }[];
  id: string; session: { id: string; opening: number; cashierId: string; cashier: string; previousCarryOver?: number | null; openingDifference?: number | null; overdue?: boolean; openedMinutes?: number } | null;
  closed: boolean; day: string; timezone: string; from: string; to: string; suggested: number | null;
  expectedCash?: number;
  cashLimit?: { over: boolean; cash?: number };
  canReport: boolean; canOpenDrawer: boolean; canApprove: boolean; people: Choice[]; terminals: Choice[];
  reportTicketStates?: import('./reportTicketState').ReportTicketState[];
  reportAreas?: Choice[]; reportPrinters?: (Choice & { isDefault?: boolean })[];
  control: { open: OpenTicket[]; pending: number; pendingVoid: number; approvals: number; couriers?: number; manual: number; issues: number; offline?: OfflineDay };
  expenses: Expense[]; categories: Choice[]; denominations: number[]; timeline: Entry[];
}
export interface PaymentBreakdown {
  currency: string;
  rows: { kind: string; name: string; gross: number; refunded: number }[];
}
export interface Count {
  foreign?: ForeignCount[];
  carriedTickets?: number;
  paymentBreakdown?: PaymentBreakdown | null;
  unassignedExpenses?: number; dayEnded?: boolean; currency?: string; businessDate?: string; share?: MoneyShare; dayDifference?: number | null;
  /** Başkasının kasasında sayım alanları yalnız rapor yetkisi olana gelir. */
  tills?: { name: string; cashier: string; sessionId: string; share: MoneyShare; cash?: number; totalDiff?: number;
    opening?: number; previousCarryOver?: number | null; openingDifference?: number | null }[];
  /** Gün başkasının sayımını da içeriyor: sayılan tutar ve fark gelmedi. */
  countHidden?: boolean;
  noTill?: { count: number; share: MoneyShare } | null;
  lateRefunds?: { count: number; amount: number | null; currencyTotals: MoneyShare['currencyTotals'] };
  receipts?: number;
  zNo?: string | null; fiscalZ?: FiscalZ;
  cash: number; card: number; mobile: number; banks: { name: string; amount: number }[];
  totalDiff: number; diff: { cash: number; card: number; mobile: number };
  system: { cash: number; card: number; mobile: number; courier: number; cashPayout: number; collections: number; expenses: number; flow: number; refund: number };
  note?: string;
}
export interface Issue { types: string[]; id: string; receipt: string; diff: number; note?: string }
export interface Group { name: string; quantity: number; total: number; percent: number }
export interface Stats {
  paymentBreakdown?: PaymentBreakdown | null;
  applied?: { scope: 'shift' | 'branch'; memberName: string | null; terminalName: string | null; areaName?: string | null; ticketState?: import('./reportTicketState').ReportTicketState };
  products?: ProductList;
  couriers?: CourierList;
  currency?: string | null;
  currencies?: string[];
  currencyTotals?: { currency: string; total: number }[];
  paymentCurrencies?: string[];
  voidCurrencies?: string[];
  openCurrency?: string;
  kg?: number;
  duplicateStaffNames?: boolean;
  staffDetail: { name: string; receipts: number; items: number; total: number; treat: number; discount: number; waste: number; average: number; perReceipt: number }[];
  coverHours: (Group & { average: number })[];
  seating: { name: string; minutes: number }[];
  tableMinutes: number | null;
  day: string; from: string; to: string; timezone: string; cards: { label: string; value: number; count?: boolean }[]; open: OpenTicket[]; average: number;
  categories: Group[]; methods: Group[]; staff: Group[]; hours: Group[]; platforms: Group[]; channels: Group[]; tables: Group[]; covers: Group[]; waste: Group[]; reasons: Group[];
  operations: { type: string; name: string; reason: string; quantity: number; staff: string; total: number; cost: number | null }[];
  payments: { ticket: { number: number }; takenByName: string; cashierIndex?: number; createdAt: string; amount: number; tip: number; bankName?: string; name: string }[];
}
export interface Rules { maxOpenHours?: number | null; noSaleLimit: number; treatPoints: number; deviation: number; resetStock: boolean }
export interface Pulse {
  currency?: string | null;
  currencies?: string[];
  openCurrency?: string;
  currencyTotals?: { currency: string; total: number }[];
  openTooLong?: number; tills?: { id: string; name: string; open: boolean; cashier: string | null; overdue: boolean }[];
  openTables?: number; untracked?: number;
  /** Kasada biriken nakit sınırı aşınca (docs/sozlesme/nakit-siniri.md). */
  tillCash?: { limit: number; cash: number; over: boolean; excess: number };
  timezone: string;
  branchId: string; name: string; day: string; open: OpenTicket[]; total: number; unpaid: number; channels: (Omit<Group, 'total' | 'percent'> & { total: number | null; percent: number | null })[];
  noSale: number; ratio: number; past: number; alerts: string[]; missing: number; issues: Issue[]; drawer?: Rules; staleMinutes: number;
  diff: number; closing?: string; z: { zNo: string | null; total: number }[];
}
export interface DayPart {
  businessDate: string; part: number; closedAt: string; closedBy: string; zNo?: string | null;
  reopenedAt?: string | null; reopenedBy?: string | null; reopenReason?: string | null;
}
export interface Panel {
  days?: DayPart[];
  spotCountsToDecide?: string[];
  stats: Stats; issues: Issue[]; manage: boolean; timeline: Entry[];
  /** `drawerName` yalnız çok kasalı şubede gelir (docs/sozlesme/cok-kasa.md). */
  sessions: { drawerName?: string | null; spotCounts?: SpotCount[]; overdue?: boolean; businessDate: string; id: string; openedBy: string; closedBy?: string; openedAt: string; closedAt?: string; opening: number; previousCarryOver?: number | null; openingDifference?: number | null; status?: string; snapshot?: Count }[];
}
export const localInput = (date: string, timeZone: string) => new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(date)).replace(' ', 'T');

/** Ekranda okunan tarih ve saat; kasada da açılan parça dili `useSharedLocale` ile verir.
 * `localInput` yalnız tarih alanlarının değeridir. */
export const localTime = (date: string, timeZone: string, locale?: string) => dateFormat({
  timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}, locale).format(new Date(date));

export function kurus(text: string) {
  if (!/^-?\d+([,.]\d{0,2})?$/.test(text)) throw new Error('Tutarı en fazla iki ondalıkla girin.');
  const [units, cents = ''] = text.replace('-', '').split(/[,.]/);
  return (Number(units) * 100 + Number(cents.padEnd(2, '0'))) * (text.startsWith('-') ? -1 : 1);
}
export const decimal = (n: number) => (n / 100).toFixed(2).replace('.', ',');

/** POS-10b: gün sonunda çevrimdışı ödemeler (eski sunucuda yok). */
export interface OfflineDay {
  queues: { terminalId: string; name: string; payments: number; amount: number; reportedAt: string | null }[];
  payments: { count: number; amount: number };
  unmatched: { count: number; amount: number };
  diffs: { count: number; kept: number; refunded: number };
}

// null toplanamaz, boş kod ise eski raporda birimin kaydedilmediğini gösterir.
// Bir listenin kendi birimi, raporun geneliyle aynı olmak zorunda değildir.
export function reportCurrency(
  { currency, currencies }: { currency?: string | null; currencies?: string[] },
  totals?: { currency: string }[],
  fallback: string | null = '',
): string | null {
  if (currency === null || (currencies?.length ?? 0) > 1 || (totals?.length ?? 0) > 1) return null;
  const codes = new Set([currency, currencies?.[0], totals?.[0]?.currency].filter(Boolean));
  if (codes.size > 1) return null;
  return currency || currencies?.[0] || totals?.[0]?.currency || fallback;
}

export const salesCurrency = (s: Stats) => reportCurrency(s, s.currencyTotals);
export const mixedStats = (s: Stats) => salesCurrency(s) === null;
export const paymentCurrency = (s: Stats) => mixedStats(s) ? null
  : reportCurrency({ currencies: s.paymentCurrencies }, undefined, salesCurrency(s));
