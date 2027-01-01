/**
 * POS-5 panel: ödeme yöntemi bayrakları, işletme ödeme ayarları, panelden
 * adisyon düzeltme (ödeme ekle, kapat, kalem kaldır), personel puanı ve
 * ödeme raporları. Tutarlar kuruş; puanlar tam sayı. API: `/pos-admin/*`,
 * `/pos/ops`, `/me/staff-points`.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { fmtMoney } from './format';
import { PAYMENT_KIND_LABEL, TERMINAL_TYPE_INFO } from './pos';
import { parseTl } from './posHub';
import { useSession } from './session';
import { currentLocale, t as translate, tx } from '../i18n';

// ---- Ödeme türleri ve yöntem bayrakları ----

/** POS-5 ile ödeme türleri (satış ekranı `lib/pos.ts` güncellenene kadar burada da). */
export type PosPayKind = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'OTHER' | 'MOBILE' | 'ACCOUNT' | 'LOYALTY' | 'UNPAID' | 'STAFF_POINTS';

const KIND_FALLBACK: Record<PosPayKind, string> = {
  CASH: tx('Nakit'),
  CARD: tx('Kredi/banka kartı'),
  MEAL_CARD: tx('Yemek kartı'),
  ONLINE: tx('Online / paket platformu'),
  OTHER: tx('Diğer'),
  MOBILE: tx('Mobil ödeme'),
  ACCOUNT: tx('Cari hesap (veresiye)'),
  LOYALTY: tx('Sadakat puanı'),
  UNPAID: tx('Ödenmez'),
  STAFF_POINTS: tx('Personel puanı'),
};

/** Tür etiketleri: satış ekranının tablosu önceliklidir, eksik tür burada tamamlanır. */
export const PAY_KIND_TEXT: Record<PosPayKind, string> = { ...KIND_FALLBACK, ...(PAYMENT_KIND_LABEL as Partial<Record<PosPayKind, string>>) };
export const PAY_KINDS = Object.keys(KIND_FALLBACK) as PosPayKind[];
export const payKindText = (k: string) => PAY_KIND_TEXT[k as PosPayKind] ?? k;

/** Ciroya girmeyen, kuralı sunucuda olan türler: ad kilitli değil ama davranış türe bağlı. */
export const SPECIAL_KIND_HINT: Partial<Record<PosPayKind, string>> = {
  ACCOUNT: tx('Müşterinin cari hesabına yazılır. İşlem kurallarındaki "Cari hesap" ayarı açık olmalı ve müşteri kartında "POS cari hesabı" işaretli olmalı.'),
  LOYALTY: tx('Sadakat üyesinin puanıyla ödenir; ciroya sadakat indirimi olarak yansır.'),
  UNPAID: tx('Ödenmez: sebep zorunludur, ciroya girmez, ikram raporunda görünür. Yalnız "Ödenmez ödeme yapabilir" yetkisi olan görür.'),
  STAFF_POINTS: tx('Personel kendi puanıyla ürün alır (PIN ya da telefondan QR onayı). Ürün puanları "Personel ürün puanları" sayfasında.'),
};

/** Yemek kartı sağlayıcıları (serbest metin de olur). */
export const MEAL_PROVIDERS: { key: string; label: string }[] = [
  { key: 'MULTINET', label: tx('Multinet') },
  { key: 'PLUXEE', label: tx('Pluxee (Sodexo)') },
  { key: 'EDENRED', label: tx('Edenred (Ticket)') },
  { key: 'SETCARD', label: tx('Setcard') },
  { key: 'METROPOL', label: tx('Metropol') },
  { key: 'TOKENFLEX', label: tx('Tokenflex') },
];
export const providerText = (p: string | null | undefined) => (p ? translate(MEAL_PROVIDERS.find((x) => x.key === p)?.label ?? p) : null);


/** POS ödeme tipleri (BANK_QR POS-5 ile). Satış ekranı tablosu önceliklidir. */
const TERMINAL_FALLBACK: Record<string, { label: string; hint: string }> = {
  BANK_QR: { label: tx('Banka QR'), hint: tx('Cihaz ya da ekranda banka QR kodu gösterilir; müşteri telefonundan öder. 60 sn içinde onay gelmezse ödeme geçmez.') },
};
export const TERMINAL_TEXT: Record<string, { label: string; hint: string }> = { ...TERMINAL_FALLBACK, ...(TERMINAL_TYPE_INFO as Record<string, { label: string; hint: string }>) };
export const TERMINAL_KEYS = [...new Set([...Object.keys(TERMINAL_TYPE_INFO), 'BANK_QR'])];

/** POS-5 yöntem alanları (eski sunucuda yok). */
export interface MethodPos5 {
  provider?: string | null;
  fastPayment?: boolean;
  shortcutKey?: string | null;
  loyaltyAllowed?: boolean;
  allowTip?: boolean;
  tipMaxPercent?: number | null;
}

/** Kısayol işletmede tekil: aynı tuş başka açık yöntemdeyse onun adı. */
export function shortcutOwner(methods: readonly { id: string; name: string; archived: boolean; shortcut?: string | null; shortcutKey?: string | null }[], key: string | null, exceptId?: string | null): string | null {
  if (!key) return null;
  return methods.find((m) => !m.archived && m.id !== exceptId && (m.shortcutKey ?? m.shortcut) === key)?.name ?? null;
}

// ---- İşletme ödeme ayarları (PosOpsPolicy POS-5 alanları) ----

export type TipDistribution = 'TAKER' | 'WAITER' | 'POOL';
export const TIP_DISTRIBUTION_TEXT: Record<TipDistribution, { label: string; hint: string }> = {
  TAKER: { label: tx('Ödemeyi alan'), hint: tx('Bahşiş, ödemeyi satış ekranında alan kişiye yazılır.') },
  WAITER: { label: tx('Masanın garsonu'), hint: tx('Bahşiş, adisyonun garsonuna yazılır; garson yoksa ödemeyi alana.') },
  POOL: { label: tx('Ortak havuz'), hint: tx('Bahşişler şubede toplanır; raporda gün içinde çalışanlara bölüştürülmek üzere gösterilir.') },
};

export interface PaymentPolicy {
  accountsEnabled: boolean;
  tipDistribution: TipDistribution;
  branchStaffPoints: boolean;
  staffNoFreeExtras: boolean;
  excludeAccountFromAvg: boolean;
  excludeTreatFromAvg: boolean;
}

export const PAYMENT_POLICY_DEFAULTS: PaymentPolicy = {
  accountsEnabled: false,
  tipDistribution: 'TAKER',
  branchStaffPoints: false,
  staffNoFreeExtras: false,
  excludeAccountFromAvg: false,
  excludeTreatFromAvg: false,
};

export const PAYMENT_POLICY_SWITCHES: { key: Exclude<keyof PaymentPolicy, 'tipDistribution'>; label: string; hint: string }[] = [
  { key: 'accountsEnabled', label: tx('Cari hesap (veresiye) açık'), hint: tx('Satış ekranında "Cari hesap" ödemesi alınabilir. Müşteri kartında "POS cari hesabı" işaretli olmalı; limit kartta tanımlanır.') },
  { key: 'branchStaffPoints', label: tx('Şube personel puanı'), hint: tx('Ürünün personel puanı şubede ayrıca tanımlanabilir (şube fiyatı gibi). Kapalıyken işletme puanı her şubede geçerlidir.') },
  { key: 'staffNoFreeExtras', label: tx('Personel ek ücretli seçeneği puanla alamaz'), hint: tx('Personel puanıyla alınan üründe ek ücretli seçeneklerin payı puanla ödenmez; yalnız ana ürün karşılanır.') },
  { key: 'excludeAccountFromAvg', label: tx('Ortalamadan cariyi hariç tut'), hint: tx('Raporlardaki adisyon ortalamasında cari hesaba yazılan satışlar sayılmaz.') },
  { key: 'excludeTreatFromAvg', label: tx('Ortalamadan ikramı hariç tut'), hint: tx('Raporlardaki adisyon ortalamasında tamamı ikram ya da ödenmez olan adisyonlar sayılmaz.') },
];

/** Politika yanıtındaki POS-5 alanları (eski sunucuda yoksa varsayılan). */
export function paymentPolicyOf(p: object | null | undefined): PaymentPolicy {
  const src = (p ?? {}) as Partial<PaymentPolicy>;
  const out = { ...PAYMENT_POLICY_DEFAULTS };
  for (const k of Object.keys(out) as (keyof PaymentPolicy)[]) if (src[k] !== undefined && src[k] !== null) (out as Record<string, unknown>)[k] = src[k];
  return out;
}

/** Politikada POS-5 alanları var mı (sunucu güncel mi). */
export const policyHasPayment = (p: object | null | undefined) => !!p && 'accountsEnabled' in p;

// ---- Panelden adisyon (D·P14) ----

export type AdminTicketStatus = 'OPEN' | 'PAID' | 'CANCELLED' | 'MERGED';
export type AdminPaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'VOIDED' | 'PENDING_DEVICE_VOID' | 'RETURNED';

export interface AdminTicketLine {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  netTotal?: number;
  displayTotal?: number;
  addedByName?: string | null;
  createdAt?: string;
  paidQuantity?: number;
  paidAmount?: number;
  unpaidNet?: number;
  refundedQuantity?: number;
  treat?: unknown;
}

export interface AdminTicketPayment {
  paymentMethodId?: string | null;
  foreign?: { code: string; rate: number; amount: number };
  tendered?: number | null;
  change?: number;
  id: string;
  kind: string;
  name: string;
  amount: number;
  tip?: number;
  status?: AdminPaymentStatus;
  mode?: string | null;
  provider?: string | null;
  source?: string | null;
  bankName?: string | null;
  authCode?: string | null;
  cardLast4?: string | null;
  failureMessage?: string | null;
  partyName?: string | null;
  staffName?: string | null;
  note?: string | null;
  reason?: string | null;
  voidedAt?: string | null;
  voidedByName?: string | null;
  voidReason?: string | null;
  refundedAmount?: number;
  /** Kasası sayıldı: silinemez, açık kasadan iade edilir. */
  returnable?: boolean;
  edited?: boolean;
  takenByName?: string | null;
  createdAt?: string;
  /** POS-10b: çevrimdışı alındı (cihaz saati `clientAt`). */
  offline?: boolean;
  clientAt?: string | null;
  /** POS-10b: kart "sonra eşle" durumu. */
  matchStatus?: string | null;
}

export interface AdminRefund {
  id: string;
  seq?: number;
  kind?: string;
  amount: number;
  reason?: string | null;
  byName?: string | null;
  createdAt: string;
  lines?: { lineId: string; name: string; quantity: number; amount: number }[];
}

export interface AdminTicketEvent {
  id: string;
  type: string;
  label?: string | null;
  at?: string;
  createdAt?: string;
  actorName?: string | null;
  terminalName?: string | null;
  amount?: number | null;
  approverName?: string | null;
  /** Panelden yapılan işlem. */
  panel?: boolean;
  payload?: Record<string, unknown> | null;
}

/** Ticket görünümündeki iptal/zayi ile çıkarılmış kalemler (`ticket.removed`). */
export interface AdminRemovedLine {
  id: string;
  name: string;
  quantity: number;
  total: number;
  kind?: string | null;
  reason?: string | null;
  note?: string | null;
  byName?: string | null;
  at?: string | null;
}

export interface AdminTicket {
  id: string;
  number: number;
  status: AdminTicketStatus;
  /** POS-10a: çevrimdışı açıldı. */
  offline?: boolean;
  version?: number;
  openedAt?: string;
  closedAt?: string | null;
  businessDate?: string | null;
  total: number;
  paidTotal: number;
  pendingTotal?: number;
  remaining?: number;
  tipTotal?: number;
  refundedTotal?: number;
  reopenCount?: number;
  partyName?: string | null;
  canClose?: boolean;
  lines: AdminTicketLine[];
  payments: AdminTicketPayment[];
  removed?: AdminRemovedLine[];
}

/** Panel düzeltme durumu (by-sale yanıtındaki `panel`). */
export interface AdminPanelState {
  closingLocked: boolean;
  closingApprovedByName?: string | null;
  editWindowDays: number;
  /** Kapanmış adisyonda kalem kaldırma/geri almanın son anı. */
  editUntil?: string | null;
  editable: boolean;
  /** Geri alınabilir kalem kimlikleri. */
  restorable: string[];
  can: { addPayment: boolean; close: boolean; removeLine: boolean; reopen: boolean; voidPayment: boolean; returnPayment?: boolean; changeProduct?: boolean };
  printable?: boolean;
  /** Kapanmış adisyonu tek adımda iptal. Eski sunucuda alan yok; yetki ya da süre yoksa null. */
  cancel?: { allowed: boolean; reason: string | null; reasons: { name: string; needsNote: boolean }[] } | null;
}

// ---- Satılmış kalemin ürününü değiştirme ----

/** GET /pos-admin/tickets/:id/lines/:lineId/products */
export interface ChangeCandidate {
  menuItemId: string;
  name: string;
  code?: string | null;
  categoryName?: string | null;
  /** Şube ve kanal fiyatıyla bir adedin tutarı (kuruş). */
  unitPrice: number;
  /** Boy ya da menü bileşeni seçimi istiyor: panelden seçilemez. */
  needsSelection: boolean;
}
export interface ChangeCandidates {
  items: ChangeCandidate[];
  current: { unitPrice: number; quantity: number };
}

export type ChangeOutcome = 'OPEN' | 'STAYS_CLOSED' | 'REOPENS' | 'BLOCKED';

/** POST .../change-product/preview */
export interface ChangePreview {
  lineId: string;
  quantity: number;
  keepPrice: boolean;
  from: { menuItemId: string | null; name: string; unitPrice: number; amount: number };
  to: { menuItemId: string; name: string; unitPrice: number; listUnitPrice: number; amount: number };
  lineDiff: number;
  ticket: { status: AdminTicketStatus; totalBefore: number; totalAfter: number; diff: number; paid: number; pending: number; balanceAfter: number; outcome: ChangeOutcome };
  stock: { saleDeduction: boolean; fromRecipe: boolean; toRecipe: boolean };
  needsIncrease: boolean;
  /** Kullanıcı bu değişimi yapabilir mi (fiyat artışı yetkisi). */
  allowed: boolean;
}

export const CHANGE_REASONS = [tx('Hatalı giriş'), tx('Yanlış ürün verildi'), tx('Müşteri değiştirdi'), tx('Diğer')];

/** "Ürünü değiştir" neden pasif; yapılabiliyorsa null. */
export function lineChangeBlocker(l: AdminTicketLine, status: AdminTicketStatus, panel: AdminPanelState | undefined): string | null {
  if (!panel) return translate('Sunucu düzeltme durumunu bildirmedi.');
  if (!panel.can.changeProduct) return translate('Ürün değiştirmek için kalem iptali ve fiyat değiştirme yetkisi gerekir.');
  if (panel.closingLocked) return translate('Günün kasa kapanışı onaylı.');
  if (!panel.editable) return translate('Kapanıştan sonra {editWindowDays} gün geçti; kalem değiştirilemez.', { editWindowDays: panel.editWindowDays });
  if (status !== 'OPEN' && status !== 'PAID') return translate('Adisyon iptal edilmiş ya da birleştirilmiş.');
  if ((l.paidQuantity ?? 0) > 0) return translate('Kaleme ürün bazlı ödeme alınmış; önce ödemeyi silin ya da iade edin.');
  if ((l.refundedQuantity ?? 0) > 0) return translate('Kalemde iade var; ürünü değiştirilemez.');
  return null;
}

/** Önizlemenin ödeme sonucu cümlesi ve uyarı düzeyi. */
export function changeOutcomeText(p: ChangePreview, currency?: string | null): { severity: 'success' | 'info' | 'warning' | 'error'; text: string } {
  const t = p.ticket;
  if (t.outcome === 'BLOCKED') return { severity: 'error', text: translate('Yeni toplam ({moneyText}) alınan ödemenin ({moneyText2}) altına düşer. "Tutarı koru"yu seçin ya da önce iade yapın.', { moneyText: fmtMoney(t.totalAfter, currency), moneyText2: fmtMoney(t.paid + t.pending, currency) }) };
  if (t.outcome === 'STAYS_CLOSED') return { severity: 'success', text: translate('Adisyon toplamı ödemeyle tutuyor; adisyon kapalı kalır.') };
  if (t.outcome === 'REOPENS') return { severity: 'warning', text: translate('Adisyon {moneyText} kalanla açık kalır; kalan ödenince kapatın.', { moneyText: fmtMoney(t.balanceAfter, currency) }) };
  return t.balanceAfter > 0 ? { severity: 'info', text: translate('Açık adisyon; değişimden sonra kalan {moneyText}.', { moneyText: fmtMoney(t.balanceAfter, currency) }) } : { severity: 'success', text: translate('Açık adisyon; ödemeler yeni toplamı tutuyor.') };
}

/** Stok etkisinin açıklaması. */
export function changeStockText(p: ChangePreview): string {
  if (!p.stock.saleDeduction) return translate('Satıştan stok düşümü kapalı; stok değişmez.');
  const back = p.stock.fromRecipe ? translate('{name} reçetesinin düşümü geri alınır', { name: p.from.name }) : translate('{name} reçetesiz; geri alınacak düşüm yok', { name: p.from.name });
  const out = p.stock.toRecipe ? translate('{name} reçetesi {n} adet için düşülür', { name: p.to.name, n: p.quantity.toLocaleString(currentLocale()) }) : translate('{name} reçetesiz; stok düşülmez', { name: p.to.name });
  return translate('{back}; {out}. Düşüm fiş başına uzlaştırılır, çift düşüm olmaz.', { back, out });
}

/** GET /pos-admin/tickets/by-sale/:saleId */
export interface AdminTicketResponse {
  /** İade fişinden açılsa da asıl satışın para birimi. Eski sunucuda yok. */
  currency?: string;
  ticket: AdminTicket;
  events?: AdminTicketEvent[];
  refunds?: AdminRefund[];
  panel?: AdminPanelState;
  /** Kalemi kim, ne zaman, kaçıncı siparişte girdi; `deviceTime`: kesintide girildi, saat cihazın. Eski sunucuda yok. */
  entries?: { lineId: string; byName: string; at: string; round: number | null; deviceTime: boolean }[];
  /** Panelden ödeme eklenebilecek yöntemler (sunucu verirse; yoksa işletmenin yöntemleri okunur). */
  paymentMethods?: { id: string; name: string; kind: string; archived?: boolean }[];
}

/** Panelden doğrudan alınabilen türler (cari, sadakat, personel puanı ve ödenmez satış ekranında). */
export const PANEL_PAY_KINDS = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER', 'MOBILE'];

export const EDIT_WINDOW_DAYS = 14;

export const TICKET_STATUS_TEXT: Record<AdminTicketStatus, { label: string; status: 'info' | 'ahead' | 'critical' | 'locked' }> = {
  OPEN: { label: tx('Açık'), status: 'info' },
  PAID: { label: tx('Kapandı'), status: 'ahead' },
  CANCELLED: { label: tx('İptal|durum'), status: 'critical' },
  MERGED: { label: tx('Birleştirildi'), status: 'locked' },
};

export const PAYMENT_STATUS_TEXT: Record<AdminPaymentStatus, { label: string; status: 'ahead' | 'behind' | 'critical' | 'locked' }> = {
  SUCCESS: { label: tx('Başarılı'), status: 'ahead' },
  PENDING: { label: tx('Bekliyor'), status: 'behind' },
  FAILED: { label: tx('Geçmedi'), status: 'critical' },
  VOIDED: { label: tx('Silindi'), status: 'locked' },
  PENDING_DEVICE_VOID: { label: tx('Cihazda iptal bekliyor'), status: 'behind' },
  RETURNED: { label: tx('İade edildi'), status: 'locked' },
};

export const PAYMENT_SOURCE_TEXT: Record<string, string> = {
  POS: tx('Satış ekranı|kaynak'),
  TERMINAL: tx('Kart cihazı'),
  MANUAL: tx('Elle onay'),
  QR: 'QR',
  PANEL: tx('Panel'),
  STAFF_QR: tx('Personel QR'),
};

/** Kalan: sunucu vermediyse toplam − ödenen − bekleyen (≥ 0). */
export const remainingOf = (t: Pick<AdminTicket, 'total' | 'paidTotal' | 'pendingTotal' | 'remaining'>) => t.remaining ?? Math.max(0, t.total - t.paidTotal - (t.pendingTotal ?? 0));

/** "Adisyonu kapat" neden pasif; kapatılabiliyorsa null. */
export function closeBlocker(t: AdminTicket, currency?: string | null): string | null {
  if (t.status !== 'OPEN') return translate('Adisyon açık değil.');
  if ((t.pendingTotal ?? 0) > 0) return translate('Bekleyen kart ödemesi var; sonuçlanınca kapatılabilir.');
  const rest = remainingOf(t);
  if (rest > 0) return translate('Kalan {moneyText} ödenmeden adisyon kapatılamaz.', { moneyText: fmtMoney(rest, currency) });
  if (t.paidTotal > t.total) return translate('Ödenen, adisyon toplamından fazla; önce fazla ödemeyi silin ya da iade edin.');
  if (t.canClose === false) return translate('Adisyon şu an kapatılamıyor.');
  return null;
}

/** Kalem panelden kaldırılabilir mi (14 gün, ödenmemiş adet); değilse neden. */
export function lineRemoveBlocker(l: AdminTicketLine, status: AdminTicketStatus, panel: AdminPanelState | undefined): string | null {
  if (!panel) return translate('Sunucu düzeltme durumunu bildirmedi.');
  if (!panel.can.removeLine) return translate('Kalem iptali yetkiniz yok.');
  if (panel.closingLocked) return translate('Günün kasa kapanışı onaylı.');
  if (!panel.editable) return translate('Kapanıştan sonra {editWindowDays} gün geçti; kalem değiştirilemez.', { editWindowDays: panel.editWindowDays });
  if (status !== 'OPEN' && status !== 'PAID') return translate('Adisyon iptal edilmiş ya da birleştirilmiş.');
  if (status === 'OPEN' && (l.paidQuantity ?? 0) >= l.quantity) return translate('Kalemin tamamı ödenmiş; önce ödemeyi silin ya da iade edin.');
  return null;
}

/** Olay günlüğündeki tür adları (sunucu `label` verirse o kullanılır). */
export const EVENT_TEXT: Record<string, string> = {
  OPEN: tx('Adisyon açıldı'),
  ADD_LINE: tx('Kalem eklendi'),
  ADD_LINES: tx('Kalem eklendi'),
  REMOVE_LINE: tx('Kalem kaldırıldı'),
  RESTORE_LINE: tx('Kalem geri alındı'),
  VOID_LINE: tx('Kalem iptal'),
  WASTE_LINE: tx('Zayi'),
  TREAT: tx('İkram'),
  DISCOUNT: tx('İndirim'),
  PRICE_OVERRIDE: tx('Fiyat değişti'),
  SET_QUANTITY: tx('Adet değişti'),
  PAY: tx('Ödeme alındı'),
  PAYMENT_ADD: tx('Panelden ödeme eklendi'),
  PAYMENT_VOID: tx('Ödeme silindi'),
  PAYMENT_RESTORE: tx('Silinen ödeme geri alındı'),
  PAYMENT_RETURN: tx('Ödeme iade edildi'),
  PAYMENT_EDIT: tx('Ödeme düzenlendi'),
  PAYMENT_FAILED: tx('Ödeme geçmedi'),
  PAYMENT_PENDING: tx('Ödeme bekliyor'),
  SET_SPLIT: tx('Hesap bölündü'),
  CLOSE: tx('Adisyon kapandı'),
  CLOSED: tx('Adisyon kapandı'),
  REOPEN: tx('Yeniden açıldı'),
  REFUND: tx('İade'),
  CANCEL_TICKET: tx('Adisyon iptal'),
  MOVE_TABLE: tx('Masa taşındı'),
  MERGE: tx('Birleştirildi'),
  MOVE_LINES: tx('Kalem taşındı'),
  SET_CUSTOMER: tx('Müşteri bağlandı'),
  UNPAID: tx('Ödenmez'),
};
export const eventText = (e: Pick<AdminTicketEvent, 'type' | 'label'>) => e.label || (EVENT_TEXT[e.type] ? translate(EVENT_TEXT[e.type]) : e.type);
export const eventAt = (e: Pick<AdminTicketEvent, 'at' | 'createdAt'>) => e.at ?? e.createdAt ?? '';

/** Panel hata kodlarının açıklaması (sunucu mesajı yoksa). */
export const ADMIN_ERROR_TEXT: Record<string, string> = {
  CLOSING_LOCKED: tx('O günün kasa kapanışı onaylanmış; bu adisyona ödeme eklenemez. Önce kasa kapanışının onayını kaldırın.'),
  TICKET_UNBALANCED: tx('Ödenen tutar adisyon toplamını tutmuyor; kalan ödenmeden adisyon kapanmaz.'),
  PAYMENT_PENDING: tx('Bekleyen kart ödemesi var.'),
  POS_EDIT_WINDOW: tx('14 günden eski adisyon değiştirilemez.'),
  LINE_PAID: tx('Kalemin ödenmiş adedi kaldırılamaz; önce ödemeyi silin ya da iade edin.'),
  PAYMENT_EXCEEDS_REMAINING: tx('Tutar kalandan fazla olamaz.'),
  TICKET_OVERPAID: tx('Ödenen tutar toplamı aşıyor; önce ödemeyi silin ya da iade edin.'),
};

// ---- Personel puanı ----

export interface StaffPointItem {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  price: number;
  active?: boolean;
  staffAllowed: boolean;
  staffPoints: number | null;
  /** Şube verilirse şubenin puanı. */
  branchPoints?: number | null;
  effectivePoints?: number | null;
}

/** GET /pos-admin/staff-points/items */
export interface StaffPointItems {
  items: StaffPointItem[];
  categories?: { id: string; name: string }[];
  branchStaffPoints?: boolean;
  staffNoFreeExtras?: boolean;
}

/** GET /pos-admin/staff-points/logs → `items` */
export interface StaffPointLog {
  id: string;
  createdAt: string;
  byName: string | null;
  itemName: string | null;
  branchName?: string | null;
  fromPoints: number | null;
  toPoints: number | null;
  fromAllowed: boolean | null;
  toAllowed: boolean | null;
}

/** GET /pos-admin/staff-points/wallets → `items` */
export interface StaffWallet {
  drinkItemId?: string | null;
  drinkUsed?: boolean;
  freeItemLimit?: number;
  freeItemLeft?: number;
  membershipId: string;
  name: string;
  /** Biriken (yüklenen) puan. */
  balance: number;
  dailyPoints: number;
  usedToday: number;
  dailyLeft?: number;
  available?: number;
  updatedByName?: string | null;
  updatedAt?: string | null;
  /** u-rapor-isletme: aylık personel indirimi limiti (kuruş; null: sınır yok) ve bu ayki kullanım. */
  monthlyLimit?: number | null;
  monthUsed?: number;
  monthLeft?: number | null;
  monthPct?: number | null;
  monthLevel?: 'NONE' | 'OK' | 'NEAR' | 'FULL';
}

/** POST apply-category (önizleme ya da uygulama) yanıtı. */
export interface ApplyPreview {
  categoryName?: string;
  count: number;
  total?: number;
  items?: { id: string; name: string; fromAllowed?: boolean; toAllowed?: boolean; fromPoints?: number | null; toPoints?: number | null }[];
  updated?: number;
}

/** Personel telefonu: GET /me/staff-points */
export interface MyStaffPoints {
  drinkItemId?: string | null;
  drinkUsed?: boolean;
  freeItemLimit?: number;
  freeItemLeft?: number;
  business: { id: string; name: string } | null;
  businesses?: { id: string; name: string }[];
  balance: number;
  dailyPoints: number;
  dailyUsed: number;
  dailyLeft: number;
  available: number;
  items: { menuItemId: string; name: string; categoryName?: string | null; price?: number; points: number; affordable?: boolean; missing?: number }[];
  transactions: { id: string; kind: string; points: number; dailyPoints?: number; ticketNumber?: number | null; items?: unknown; amount?: number | null; note?: string | null; byName?: string | null; reversed?: boolean; createdAt: string }[];
}

/** GET /me/staff-points/purchases/:token */
export interface StaffPurchase {
  drinkSaving?: number;
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED' | string;
  businessName?: string;
  branchName?: string | null;
  ticketNumber?: number | null;
  items: { name: string; quantity: number; pointsEach?: number; points: number }[];
  required: number;
  short: number;
  wallet: { balance: number; dailyLeft: number; available: number };
  expiresAt?: string | null;
  mine?: boolean;
}

/** Bugün kalan günlük puan (sunucu verdiyse o). */
export const dailyLeft = (w: { dailyPoints: number; usedToday?: number; dailyUsed?: number; dailyLeft?: number }) => w.dailyLeft ?? Math.max(0, w.dailyPoints - (w.usedToday ?? w.dailyUsed ?? 0));
/** Harcanabilir puan: günlük kalan + biriken. */
export const spendable = (w: { balance: number; dailyPoints: number; usedToday?: number; dailyUsed?: number; dailyLeft?: number; available?: number }) => w.available ?? dailyLeft(w) + Math.max(0, w.balance);

export const STAFF_TX_TEXT: Record<string, string> = {
  GRANT: tx('Puan yüklendi'),
  USE: tx('Ürün alımı'),
  DAILY: tx('Günlük puan'),
  SPEND: tx('Harcama'),
  PURCHASE: tx('Ürün alımı'),
  REVERSE: tx('Geri alındı'),
  REFUND: tx('İade'),
  ADJUST: tx('Düzeltme'),
};

/** Puan girişi: boş → null (puanla alınmaz), 0–100000 tam sayı; geçersizse undefined. */
export function pointsOf(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d{1,6}$/.test(t)) return undefined;
  const v = Number(t);
  return v <= 100_000 ? v : undefined;
}

// ---- Raporlar ----

export type ReportTab = 'loyalty-cards' | 'loyalty-activity' | 'loyalty-tickets' | 'payments' | 'tips' | 'refunds' | 'unpaid' | 'pending' | 'cash-diffs' | 'point-sales' | 'loyalty-point-sales' | 'staff-consumption' | 'loyalty-products' | 'accounts' | 'daily-methods' | 'sold-lines' | 'mismatch-count';

export const REPORT_TABS: { value: ReportTab; slug: string; label: string }[] = [
  { value: 'payments', slug: 'odemeler', label: tx('Ödemeler') },
  { value: 'daily-methods', slug: 'gunluk-hesap', label: tx('Günlük hesap') },
  { value: 'sold-lines', slug: 'satilan-urunler', label: tx('Satılan ürünler') },
  { value: 'mismatch-count', slug: 'tutar-hatali', label: tx('Tutar hatalı') },
  { value: 'tips', slug: 'bahsis', label: tx('Bahşiş') },
  { value: 'refunds', slug: 'iadeler', label: tx('İadeler') },
  { value: 'unpaid', slug: 'odenmez', label: tx('Ödenmez') },
  { value: 'pending', slug: 'bekleyen', label: tx('Bekleyen') },
  { value: 'cash-diffs', slug: 'kasa-farki', label: tx('Kasa farkı') },
  { value: 'point-sales', slug: 'puanla', label: tx('Personel puanıyla satışlar') },
  { value: 'loyalty-point-sales', slug: 'sadakat-puaniyla', label: tx('Sadakat puanıyla satışlar') },
  { value: 'loyalty-cards', slug: 'sadakat-kartlari', label: tx('Sadakat kartları') },
  { value: 'loyalty-activity', slug: 'sadakat-hareketleri', label: tx('Sadakat hareketleri') },
  { value: 'loyalty-tickets', slug: 'sadakat-adisyonlari', label: tx('Sadakat adisyonları') },
  { value: 'staff-consumption', slug: 'personel', label: tx('Personel tüketimi') },
  { value: 'loyalty-products', slug: 'sadakat-urunleri', label: tx('Loyalty ürünleri') },
  { value: 'accounts', slug: 'cari', label: tx('Cari bakiyeleri') },
];

export interface ReportFilters {
  q?: string;
  verified?: string;
  campaign?: string;
  tab: ReportTab;
  branchId: string;
  from: string;
  to: string;
  page: number;
  state: string;
  method: string;
  bank: string;
  source: string;
  removed: string;
  /** Personel tüketimi kırılımı: STAFF (kişi), ITEM (ürün), DAY (gün). */
  groupBy: string;
  categoryId: string;
  /** Cari bakiyeleri: yalnız vadesi geçmiş. */
  overdue: boolean;
  /** POS-10b ödemeler: çevrimdışı alınanlar ('only' | 'exclude' | ''). */
  offline: string;
  /** POS-10b ödemeler: kart "sonra eşle" durumu (UNMATCHED, MATCHED, NOT_FOUND). */
  match: string;
  /** Tutar hatalı: 'over' (fazla) | 'under' (eksik) | ''. */
  side: string;
  /** Tutar hatalı: yok sayılan fark (kuruş, metin). */
  tolerance: string;
  /** Tutar hatalı: işaret süzgeci ('' bekleyenler — işaretliler gizli, 'marked' işaretliler, 'all' hepsi). */
  review: string;
  /** Satılan ürünler: evet/hayır süzgeçleri ('yes' | 'no' | ''). */
  treat: string;
  voided: string;
  waste: string;
  discounted: string;
  /** Satılan ürünler: ekleyen / silen personel. */
  staff: string;
  removedBy: string;
}

/** Satılan ürünlerde evet/hayır süzgeçleri: adres adı ve etiket. */
export const LINE_FLAG_FILTERS: { key: 'treat' | 'voided' | 'waste' | 'discounted'; param: string; label: string }[] = [
  { key: 'treat', param: 'ikram', label: tx('İkram') },
  { key: 'voided', param: 'iptal', label: tx('İptal edildi') },
  { key: 'waste', param: 'atik', label: tx('Atık') },
  { key: 'discounted', param: 'indirimli', label: tx('İndirim yapıldı') },
];

/** Satılan ürünler: kalem durumu rozeti. */
export const LINE_STATE_TEXT: Record<string, { label: string; status: 'ontrack' | 'info' | 'critical' | 'behind' }> = {
  SOLD: { label: tx('Satıldı'), status: 'ontrack' },
  TREAT: { label: tx('İkram'), status: 'info' },
  VOID: { label: tx('İptal edildi'), status: 'critical' },
  WASTE: { label: tx('Atık'), status: 'behind' },
};

/** Tutar hatalı: yok sayılan fark seçenekleri (kuruş). */
export const MISMATCH_TOLERANCES: { value: string; label: string }[] = [
  { value: '', label: tx('Her kuruş') },
  { value: '20', label: tx('0,20 TL üstü') },
  { value: '100', label: tx('1 TL üstü') },
  { value: '1000', label: tx('10 TL üstü') },
];

/** POS-10b: kart "sonra eşle" durumları. */
export const MATCH_TEXT: Record<string, { label: string; status: 'behind' | 'ontrack' | 'critical' }> = {
  UNMATCHED: { label: tx('Eşlenecek'), status: 'behind' },
  MATCHED: { label: tx('Eşlendi'), status: 'ontrack' },
  NOT_FOUND: { label: tx('Cihazda bulunamadı'), status: 'critical' },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Adresten süzgeç: sekme, sube, bas, bit, sayfa, durum, yontem, banka, kaynak, silinen, tur, kategori, ara. */
export function parseReportFilters(p: URLSearchParams, now = new Date()): ReportFilters {
  const tab = REPORT_TABS.find((t) => t.slug === p.get('sekme'))?.value ?? 'payments';
  const week = new Date(now);
  week.setDate(week.getDate() - 6);
  const from = DAY.test(p.get('bas') ?? '') ? p.get('bas')! : iso(week);
  const to = DAY.test(p.get('bit') ?? '') ? p.get('bit')! : iso(now);
  const page = Math.max(1, Number.parseInt(p.get('sayfa') ?? '1', 10) || 1);
  const pick = (k: string, allowed?: readonly string[]) => {
    const v = (p.get(k) ?? '').trim();
    return allowed && !allowed.includes(v) ? '' : v;
  };
  return {
    tab,
    branchId: pick('sube'),
    from,
    to,
    page,
    state: pick('durum', ['SUCCESS', 'PENDING', 'FAILED', 'VOIDED', 'PENDING_DEVICE_VOID', 'RETURNED']),
    method: pick('yontem'),
    bank: pick('banka'),
    source: pick('kaynak'),
    removed: pick('silinen', ['only', 'include']),
    q: p.get('ara') ?? '',
    verified: pick('dogrulama', ['yes','no','unknown']),
    campaign: pick('izin', ['yes','no','unknown']),
    groupBy: pick('kirilim', ['STAFF', 'ITEM', 'DAY']),
    categoryId: pick('kategori'),
    overdue: p.get('vade') === 'gecmis',
    offline: pick('cevrimdisi', ['only', 'exclude']),
    match: pick('esleme', ['UNMATCHED', 'MATCHED', 'NOT_FOUND']),
    side: pick('taraf', ['over', 'under']),
    tolerance: pick('tolerans', MISMATCH_TOLERANCES.map((t) => t.value)),
    review: pick('isaret', ['marked', 'all']),
    treat: pick('ikram', ['yes', 'no']),
    voided: pick('iptal', ['yes', 'no']),
    waste: pick('atik', ['yes', 'no']),
    discounted: pick('indirimli', ['yes', 'no']),
    staff: pick('ekleyen'),
    removedBy: pick('silen'),
  };
}

const PARAM_OF: Record<Exclude<keyof ReportFilters, 'tab' | 'page' | 'overdue'>, string> = {
  branchId: 'sube',
  from: 'bas',
  to: 'bit',
  state: 'durum',
  method: 'yontem',
  bank: 'banka',
  source: 'kaynak',
  removed: 'silinen',
  q: 'ara',
  verified: 'dogrulama',
  campaign: 'izin',
  groupBy: 'kirilim',
  categoryId: 'kategori',
  offline: 'cevrimdisi',
  match: 'esleme',
  side: 'taraf',
  tolerance: 'tolerans',
  review: 'isaret',
  treat: 'ikram',
  voided: 'iptal',
  waste: 'atik',
  discounted: 'indirimli',
  staff: 'ekleyen',
  removedBy: 'silen',
};

export function reportSearch(f: ReportFilters): URLSearchParams {
  const out = new URLSearchParams();
  const slug = REPORT_TABS.find((t) => t.value === f.tab)!.slug;
  if (slug !== 'odemeler') out.set('sekme', slug);
  for (const [k, param] of Object.entries(PARAM_OF) as [keyof typeof PARAM_OF, string][]) if (f[k]) out.set(param, String(f[k]));
  if (f.overdue) out.set('vade', 'gecmis');
  if (f.page > 1) out.set('sayfa', String(f.page));
  return out;
}

export const REPORT_PAGE_SIZE = 50;

/** Sayfalı ve sunucuda CSV veren raporlar (`payment-reports`); ötekiler tek seferde döner, CSV tarayıcıda. */
export const PAGED_REPORTS: readonly ReportTab[] = ['payments', 'tips', 'refunds', 'unpaid', 'pending', 'cash-diffs', 'sold-lines', 'mismatch-count'];
export const isPaged = (t: ReportTab) => PAGED_REPORTS.includes(t);

/**
 * Sunucu yolu: `/pos-admin/reports/<tab>?businessId&branchId&from&to&…`.
 * Sunucu bilinmeyen sorgu alanını reddeder: her rapora yalnız kendi alanları gider.
 */
export function reportPath(f: ReportFilters, businessId: string | undefined, extra: Record<string, string> = {}, paged = true): string {
  const tabFilters: Record<string, string | boolean | undefined> =
    f.tab === 'payments'
      ? { status: f.state, methodId: f.method, bank: f.bank, source: f.source, deleted: f.removed === 'only' ? 'only' : f.removed === 'include' ? 'include' : 'exclude', offline: f.offline || undefined, match: f.match || undefined }
      : f.tab === 'tips'
        ? { methodId: f.method }
        : f.tab === 'staff-consumption'
          ? { groupBy: f.groupBy || undefined }
          : f.tab === 'loyalty-products' || f.tab === 'loyalty-point-sales'
            ? { categoryId: f.categoryId }
            : f.tab === 'accounts'
              ? { overdue: f.overdue ? 'true' : undefined }
              : f.tab === 'sold-lines'
                ? { q: f.q, treat: f.treat, voided: f.voided, waste: f.waste, discounted: f.discounted, staff: f.staff, removedBy: f.removedBy }
                : f.tab === 'mismatch-count'
                  ? { side: f.side, tolerance: f.tolerance, review: f.review || 'open' }
                  : {};
  const dated = f.tab !== 'loyalty-cards' && f.tab !== 'pending' && f.tab !== 'accounts';
  return `/pos-admin/reports/${f.tab}${financeQs({
    businessId,
    branchId: f.tab === 'accounts' ? undefined : f.branchId,
    ...(dated ? { from: f.from, to: f.to } : {}),
    ...(paged && isPaged(f.tab) ? { limit: REPORT_PAGE_SIZE, offset: (f.page - 1) * REPORT_PAGE_SIZE } : {}),
    ...(f.tab === 'loyalty-cards' ? { verified:f.verified, campaign:f.campaign } : {}),
    ...(f.tab === 'loyalty-activity' ? { q: f.q, status: f.state } : {}),
    ...(f.tab === 'loyalty-tickets' ? { q: f.q } : {}),
    ...tabFilters,
    ...extra,
  })}`;
}

/** Sunucu CSV'si (sayfalı raporlar): aynı süzgeçler, sayfasız. */
export function reportCsvPath(f: ReportFilters, businessId: string | undefined): string {
  return reportPath(f, businessId, { format: 'csv' }, false);
}

/** Tarayıcıda CSV (Türkçe Excel uyumlu: noktalı virgül, BOM). */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const t = v === null || v === undefined ? '' : String(v);
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}`;
}

export interface ReportPage {
  scopeLabel?: string;
  rows?: Record<string, unknown>[];
  items?: Record<string, unknown>[];
  count?: number;
  total?: number;
  totals?: Record<string, unknown>;
  /** Ödemeler: süzgeç seçenekleri. */
  options?: {
    statuses?: { key: string; label: string }[];
    methods?: { id: string | null; name: string; kind: string }[];
    banks?: string[];
    sources?: { key: string; label: string }[];
    /** Satılan ürünler: ekleyen ve silen personel. */
    staff?: string[];
    removers?: string[];
  };
  /** Günlük hesap: dönemin ödeme yöntemi sütunları. */
  methods?: DailyMethodColumn[];
  /** Günlük hesap: şu an açık adisyon sayısı. */
  openTickets?: number;
  /** Tutar hatalı: denetlenen kapanmış adisyon ve yok sayılan fark. */
  checked?: number;
  tolerance?: number;
  /** Tutar hatalı: işaret özeti ve kullanıcının işaretleyip işaretleyemeyeceği. */
  reviews?: MismatchReviewSummary;
  canReview?: boolean;
  /** Bahşiş: kişi toplamları ve dağıtım kuralı. */
  byStaff?: { staffName: string; tip: number; cashPayout: number }[];
  rules?: { businessId: string; rule: string; label: string }[];
  /** Bahşiş: kasada önerilen oranların sonucu; birkaç işletme birlikteyken ya da bahşiş alınabilen ödeme yokken boş. */
  rates?: { offered: number; tipped: number; tip: number; base: number; presets: { rate: number; count: number }[]; typed: number; /** Nakitte üstü alınmayan. */ left: number; add: { rate: number; count: number } | null; unused: number[] } | null;
  /** Açıklama (ör. maliyet hesaplanamadı). */
  note?: string | null;
}

export interface DailyMethodColumn {
  key: string;
  methodId: string | null;
  name: string;
  kind: string;
  amount: number;
  count: number;
  /** Tahsilattaki payı (yüzde); ödenmezde 0. */
  share: number;
  unpaid: boolean;
}

/** Günlük hesapta yöntem hücresinin indiği ödemeler listesi (o gün, o yöntem). */
export function paymentsDrillSearch(day: string, methodId: string | null, branchId: string): string {
  const f: Record<string, string> = { bas: day, bit: day };
  if (methodId) f.yontem = methodId;
  if (branchId) f.sube = branchId;
  return `?${new URLSearchParams(f).toString()}`;
}

/** Günlük hesapta silinen ve atık hücrelerinin indiği kalem listesi (o gün, o tür). */
export function linesDrillSearch(day: string, kind: 'voided' | 'waste', branchId: string): string {
  const f: Record<string, string> = { sekme: 'satilan-urunler', bas: day, bit: day, [kind === 'voided' ? 'iptal' : 'atik']: 'yes' };
  if (branchId) f.sube = branchId;
  return `?${new URLSearchParams(f).toString()}`;
}

export const reportRows = (d: ReportPage | undefined) => d?.rows ?? d?.items ?? [];

export function useReport(path: string, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos-report', accountId, path], queryFn: () => api.get<ReportPage>(path), enabled: !!accountId && enabled });
}

// ---- Ortak ----

/** "₺12,50" (kuruş). */
export function moneyText(kurus: number): string {
  return new Intl.NumberFormat(currentLocale(), { style: 'currency', currency: 'TRY' }).format(kurus / 100);
}

/** TL girişi → kuruş (> 0); geçersizse null. */
export function positiveKurus(text: string): number | null {
  const tl = parseTl(text);
  if (tl === null || tl <= 0) return null;
  return Math.round(tl * 100);
}

/** Kuruş → giriş metni: 2500 → "25", 1250 → "12,50". */
export function kurusText(kurus: number): string {
  const whole = Math.trunc(kurus / 100);
  const rest = Math.abs(kurus % 100);
  return `${whole}${rest ? `,${String(rest).padStart(2, '0')}` : ''}`;
}

export const POS_ADMIN_TICKET_INVALIDATE = ['pos-admin-ticket', 'sale-detail', 'sales-list', 'pos-report'];
export const STAFF_POINTS_INVALIDATE = ['pos-staff-points', 'pos-staff-points-log', 'pos-staff-wallets'];
export const MY_STAFF_POINTS_INVALIDATE = ['my-staff-points', 'my-staff-purchase'];

export function useAdminTicket(saleId: string, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['pos-admin-ticket', accountId, saleId],
    queryFn: () => api.get<AdminTicketResponse>(`/pos-admin/tickets/by-sale/${saleId}`),
    enabled: !!accountId && enabled && !!saleId,
    retry: false,
  });
}

function useSimple<T>(name: string, path: string, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: !!accountId && enabled, placeholderData: keepPreviousData });
}

export const useStaffPointItems = (businessId: string | undefined, categoryId: string, q: string, branchId?: string) =>
  useSimple<StaffPointItems>('pos-staff-points', `/pos-admin/staff-points/items${financeQs({ businessId, categoryId, q: q.trim(), branchId })}`, !!businessId);
export const useStaffPointLogs = (businessId: string | undefined, enabled: boolean) =>
  useSimple<{ items: StaffPointLog[] }>('pos-staff-points-log', `/pos-admin/staff-points/logs${financeQs({ businessId })}`, !!businessId && enabled);
export const useStaffWallets = (businessId: string | undefined) =>
  useSimple<{ today?: string; items: StaffWallet[] }>('pos-staff-wallets', `/pos-admin/staff-points/wallets${financeQs({ businessId })}`, !!businessId);
export const useMyStaffPoints = () => useSimple<MyStaffPoints>('my-staff-points', '/me/staff-points', true);
export const useStaffPurchase = (token: string) => useSimple<StaffPurchase>('my-staff-purchase', `/me/staff-points/purchases/${encodeURIComponent(token)}`, !!token);

/** POS cari hareketleri (parti detayı): GET /pos-admin/reports/accounts?partyId= */
export interface PosAccountEntry {
  id: string;
  at: string;
  kind: string;
  amount: number;
  balanceAfter?: number | null;
  saleId?: string | null;
  ticketNumber?: number | string | null;
  branchName?: string | null;
  byName?: string | null;
  note?: string | null;
  reversed?: boolean;
}

export const ACCOUNT_ENTRY_TEXT: Record<string, string> = {
  SPEND: tx('POS harcaması'),
  CHARGE: tx('POS harcaması'),
  PAYMENT: tx('Tahsilat'),
  COLLECTION: tx('Tahsilat'),
  REVERSAL: tx('Geri alındı'),
  REFUND: tx('İade'),
  ADJUST: tx('Düzeltme'),
};

export const COLLECTION_METHOD_TEXT: Record<string, string> = { CASH: tx('Nakit'), CARD: tx('Kart'), EFT: tx('Havale/EFT'), PAID_TO_ACCOUNT: tx('Hesaba ödendi'), OTHER: tx('Diğer') };

/** Tutar hatalı adisyon: inceleme işareti. */
export type MismatchReviewStatus = 'REVIEWED' | 'RECONCILED';
export const MISMATCH_REVIEW_TEXT: Record<MismatchReviewStatus, { label: string; hint: string }> = {
  REVIEWED: { label: tx('İncelendi'), hint: tx('Fark görüldü; açıklaması biliniyor ya da takipte.') },
  RECONCILED: { label: tx('Uzlaştırıldı'), hint: tx('Fark kapatıldı ya da kayıt altına alındı (not zorunlu).') },
};
export interface MismatchReview {
  status: MismatchReviewStatus;
  statusLabel: string;
  note: string | null;
  byName: string;
  at: string;
  /** İşaretten sonra toplam ya da ödenen değişti: işaret geçerli değil. */
  stale: boolean;
}
export interface MismatchReviewSummary {
  marked: number;
  reviewed: number;
  reconciled: number;
  stale: number;
  open: number;
}
export const mismatchReviewPath = (ticketId: string) => `/pos-admin/reports/mismatch-count/${ticketId}/review`;
/** Günlük hesap PDF'inin adresi (süzgeçler aynı). */
export function reportPdfPath(f: ReportFilters, businessId: string | undefined): string {
  return reportPath(f, businessId, { format: 'pdf' }, false);
}
