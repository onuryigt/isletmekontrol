/**
 * POS-4 satış ekranı: adisyon işlemlerinin (ikram, iptal, zayi, indirim,
 * fiyat değiştirme, servis ücreti, adisyon iptali, masa taşıma/birleştirme,
 * ürün taşıma) tipleri ve saf yardımcıları. Kurallar sunucudaki
 * `apps/api/src/pos/ticket-ops.ts`, `ops-policy.ts` ve `pricing.ts` ile
 * aynıdır; ekran yalnız önizler, karar her zaman sunucunundur.
 *
 * Yüzdeler komutlarda on binde (1000 = %10), politikadaki izinli oranlar ve
 * rol limitleri tam yüzdedir; tutarlar kuruştur.
 */
import { COUPON_REASON_ENGLISH, OPS_ERROR_ENGLISH } from './opsErrorEnglish';
import { ApiError } from '../api/client';
import { fmtMoney } from './format';
import type { DiscountType, Ticket, TicketCommand, TicketLine } from './pos';
import type { PosSettingsValues } from './posFloor';
import { posPhrase } from './posPhrases';
import type { PromotionDef } from './posPricing/promotions';
import { currentLocale, t as translate, tx } from '../i18n';

// ---- Tipler (GET /pos/terminal/ops) ----

export const REASON_KINDS = ['VOID', 'WASTE', 'TREAT', 'CANCEL', 'DISCOUNT', 'PRICE'] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export const REASON_KIND_LABEL: Record<ReasonKind, string> = {
  VOID: tx('İptal'),
  WASTE: tx('Zayi'),
  TREAT: tx('İkram'),
  CANCEL: tx('Adisyon iptali'),
  DISCOUNT: tx('İndirim'),
  PRICE: tx('Fiyat değişikliği'),
};

export interface OpsReason {
  name: string;
  needsNote: boolean;
  /** POS-4b: kayıt kimliği (zayide stoktaki zayi nedeni). */
  id?: string | null;
}

export type DiscountScope = 'ANY' | 'LINE' | 'TICKET';

export interface OpsDiscount {
  staffRequired?: boolean;
  referenceRequired?: boolean;
  categoryRates?: { categoryId: string; value: number }[];
  nameI18n?: Record<string, string>;
  id: string;
  name: string;
  type: DiscountType;
  /** PERCENT: on binde; AMOUNT: kuruş. */
  value: number;
  scope: DiscountScope;
  // ---- POS-4b ----
  /** Yüzde indirimin en çok tutarı (kuruş). */
  maxAmount?: number | null;
  /** Seçilince açıklama zorunlu. */
  noteRequired?: boolean;
  /** Pasif tür (terminal paketinde normalde gelmez). */
  active?: boolean;
  archived?: boolean;
  /** Rolüne kapalı tür: seçilebilir ama yönetici onayına düşer (403, reasons 'ROLE'). */
  restricted?: boolean;
}

export interface OpsPolicy {
  serviceChargeType: 'NONE' | 'FIXED' | 'PERCENT' | 'PER_GUEST';
  /** FIXED/PER_GUEST: kuruş; PERCENT: on binde. */
  serviceChargeValue: number;
  serviceChargeAuto: boolean;
  serviceChargeOrderTypes: string[];
  /** Tam yüzde (10 = %10); boşsa serbest. */
  allowedDiscountRates: number[];
  onlyDefinedDiscounts: boolean;
}

export type ApprovalAction = 'LINE_VOID' | 'TICKET_CANCEL' | 'TREAT' | 'PRICE_DROP' | 'PRICE_INCREASE' | 'PAYMENT_DELETE' | 'PAYMENT_EDIT' | 'REOPEN' | 'WASTE' | 'DISCOUNT' | 'REFUND' | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES';

export interface OpsRoleLimit {
  maxDiscountPercent: number | null;
  maxDiscountAmount: number | null;
  maxTreatDaily: number | null;
  maxVoidCountDaily: number | null;
  maxVoidAmountDaily: number | null;
  maxPriceDropPercent: number | null;
}

export interface OpsCan {
  addMember?: boolean;
  takePayment?: boolean;
  viewAllTickets?: boolean;
  viewClosedTickets?: boolean;
  viewPastTickets?: boolean;
  treat: boolean;
  void: boolean;
  waste: boolean;
  discount: boolean;
  priceOverride: boolean;
  moveTable: boolean;
  mergeTable: boolean;
  mergeAreas?: boolean;
  moveLines: boolean;
  approve: boolean;
  /** POS-4b: fiyat artırma (POS_PRICE_INCREASE); yoksa eski sunucu: fiyat değiştirme yetkisi geçer. */
  priceIncrease?: boolean;
  /** Adisyonun tamamını iptal (POS_TICKET_CANCEL). Yoksa "Adisyonu iptal et" görünmez. Eski sunucuda alan yok: kalem iptali yetkisine bakılır. */
  cancelTicket?: boolean;
  /** Hesap fişini yeniden yazdırma (POS_REPRINT). Yoksa "Son fişi bas" görünmez. */
  reprint?: boolean;
}

export interface DailyUsage {
  day: string;
  treatAmount: number;
  voidCount: number;
  voidAmount: number;
}

export interface TerminalOps {
  offlineOps?: { moveTable: boolean; soleTerminal: boolean; /** Kesintide garson değişikliği kuyruğa yazılabilir. */ setWaiter?: boolean; /** Kesintide indirim, ikram, iptal ve zayi kuyruğa yazılabilir. */ allowed?: boolean };
  discountRateCap?: boolean;
  restrictedPaymentMethodIds?: string[];
  /** Kişinin rolüne gösterilmeyen ödeme düğmelerinin adları. */
  closedPayButtons?: string[];
  /** Yalnız bu şubede geçerli otomatik kurallar. Alan yoksa koşullar bilinmiyor. */
  autoPromotions?: {
    serverNow?: string;
    timezone: string;
    items: (Omit<PromotionDef, 'startsAt' | 'endsAt'> & { startsAt: string | null; endsAt: string | null; used: number | null })[];
  };
  local?: Partial<Record<ApprovalAction, Approver[]>>;
  reasons: Partial<Record<ReasonKind, OpsReason[]>>;
  discounts: OpsDiscount[];
  policy: OpsPolicy;
  rules: { action: ApprovalAction; threshold: number }[];
  limit: OpsRoleLimit | null;
  usage?: DailyUsage;
  cashLimit?: { mode: 'WARN' | 'BLOCK'; limit: number };
  can: OpsCan;
  mergeUndoMinutes: number;
  // ---- POS-4b ----
  undo?: { removeSeconds: number; removeButtonSeconds: number; moveMinutes: number };
  serviceChargeNeedsGuestCount?: boolean;
}

export interface Approver {
  membershipId: string;
  name: string;
}

/** 403 POS_APPROVAL_REQUIRED gövdesi. */
export interface ApprovalRequest {
  action: ApprovalAction;
  actionLabel: string;
  amount: number;
  reasons: ('PERMISSION' | 'LIMIT' | 'RULE' | 'ROLE')[];
  details: string[];
  approvers: Approver[] | null;
  /** POS-4b: isteğin zamanı (ISO); onaylı yeniden gönderimde `approval.requestedAt` olarak geri gider. */
  requestedAt?: string;
}

export const APPROVAL_REASON_LABEL: Record<ApprovalRequest['reasons'][number], string> = {
  PERMISSION: tx('Yetki'),
  LIMIT: tx('Rol limiti'),
  RULE: tx('İşletme kuralı'),
  ROLE: tx('Rol kısıtı'),
};

// ---- Taslak kalem ----

/**
 * Taslak kalem: bu düzenleme oturumunda bu kişinin eklediği ve henüz kayda
 * geçmemiş kalem (sunucudaki `isDraft` ile aynı). Taslak kalem serbestçe
 * çıkarılır; kayda geçmiş kalem iptal ya da zayi ile çıkar. POS-4 alanlarını
 * taşımayan eski sunucuda (`sent` yok) her kalem taslak sayılır (eski davranış).
 */
export function isDraftLine(
  line: Pick<TicketLine, 'sent' | 'addedByMembershipId' | 'createdAt'> & { pending?: boolean },
  ticket: Pick<Ticket, 'lock'> | null | undefined,
  membershipId: string,
): boolean {
  if (line.pending || line.sent === undefined) return true;
  if (line.sent) return false;
  const since = ticket?.lock?.since;
  if (!since || !line.createdAt || line.addedByMembershipId !== membershipId) return false;
  return Date.parse(line.createdAt) >= Date.parse(since);
}

// ---- Sebep ve açıklama ----

export const NOTE_SETTING: Record<ReasonKind, keyof Pick<PosSettingsValues, 'noteOnVoid' | 'noteOnWaste' | 'noteOnTreat' | 'noteOnCancel' | 'noteOnDiscount' | 'noteOnPriceChange'>> = {
  VOID: 'noteOnVoid',
  WASTE: 'noteOnWaste',
  TREAT: 'noteOnTreat',
  CANCEL: 'noteOnCancel',
  DISCOUNT: 'noteOnDiscount',
  PRICE: 'noteOnPriceChange',
};

/** d1c (Kardo kuralı, sunucudaki `TICKET_NOTE_COVERS`): adisyon notu bu işlemlerde ayarın açıklama zorunluluğunu karşılar. */
export const TICKET_NOTE_COVERS: readonly ReasonKind[] = ['TREAT', 'VOID', 'WASTE', 'CANCEL'];

/** Seçilen sebep kendisi açıklama istiyor mu ("Diğer" gibi). */
function reasonNeedsNote(reason: string | null, options: readonly OpsReason[]): boolean {
  if (!reason) return false;
  const key = reason.toLocaleLowerCase('tr-TR');
  return !!options.find((o) => o.name.toLocaleLowerCase('tr-TR') === key)?.needsNote;
}

/** Ayarın zorunluluğunu adisyon notu mu karşılıyor (açıklama alanında söylenir). */
export function coveredByTicketNote(kind: ReasonKind, reason: string | null, options: readonly OpsReason[], settings: Partial<PosSettingsValues> | undefined, ticketNote?: string | null): boolean {
  return !!ticketNote?.trim() && !!settings?.[NOTE_SETTING[kind]] && TICKET_NOTE_COVERS.includes(kind) && !reasonNeedsNote(reason, options);
}

/** Açıklama zorunlu mu: ayar ya da seçilen sebep ("Diğer" gibi) ister. d1c: adisyon notu ayarın zorunluluğunu karşılayabilir. */
export function noteRequired(kind: ReasonKind, reason: string | null, options: readonly OpsReason[], settings: Partial<PosSettingsValues> | undefined, ticketNote?: string | null): boolean {
  if (coveredByTicketNote(kind, reason, options, settings, ticketNote)) return false;
  if (settings?.[NOTE_SETTING[kind]]) return true;
  return reasonNeedsNote(reason, options);
}

// ---- Para önizlemeleri ----

const BP = 10_000;

/** İndirim tutarı (sunucudaki `discountAmount`): yüzde on binde ya da tutar; tabana sığacak şekilde kırpılır. */
export function discountAmount(base: number, type: DiscountType | null | undefined, value: number | null | undefined): number {
  if (!type || !value || value <= 0 || base <= 0) return 0;
  if (type === 'PERCENT') return Math.min(base, Math.round((base * Math.min(value, BP)) / BP));
  return Math.min(base, value);
}

/** İndirim önizlemesi: tutar ve indirim sonrası. */
export function discountPreview(base: number, type: DiscountType | null | undefined, value: number | null | undefined): { amount: number; after: number; percent: number } {
  const amount = discountAmount(base, type, value);
  return { amount, after: base - amount, percent: base > 0 ? (amount * 100) / base : 0 };
}

/** Kalemin `qty` adedinin payı (kısmi iptal/ikram/taşımanın tutarı; sunucuyla aynı yuvarlama). */
export function lineShare(line: Pick<TicketLine, 'quantity' | 'total' | 'displayTotal'>, qty: number): number {
  const gross = line.displayTotal ?? line.total;
  if (!line.quantity) return 0;
  return Math.round((gross * Math.min(qty, line.quantity)) / line.quantity);
}

/**
 * Adisyon indiriminin tabanı: kalem indirimi, ikram ve promosyonlar sonrası
 * kalemlerin toplamı (adisyon fiyatlamasında elle adisyon indirimi promosyondan sonra gelir).
 */
export function ticketDiscountBase(ticket: Pick<Ticket, 'lines' | 'promoTotal'>): number {
  const lines = ticket.lines.reduce((a, l) => a + (l.netTotal ?? l.displayTotal ?? l.total), 0);
  const ticketPromo = Math.max(0, (ticket.promoTotal ?? 0) - ticket.lines.reduce((a, l) => a + (l.promo?.amount ?? 0), 0));
  return Math.max(0, lines - ticketPromo);
}

/** "%10", "%12,5" (on binde değerden). */
export const percentText = (bp: number) => `%${(bp / 100).toLocaleString(currentLocale(), { maximumFractionDigits: 2 })}`;

/** İndirim etiketi: "-%10", "-₺15,00". */
export function discountLabel(d: { type: DiscountType | string; value: number }, currency?: string): string {
  return d.type === 'PERCENT' ? `-${percentText(d.value)}` : `-${fmtMoney(d.value, currency)}`;
}

/** Yüzde girişi: "10", "12,5", "%7.5" → on binde (1250). 0 < yüzde ≤ 100, en çok 2 ondalık. */
export function parsePercentInput(text: string): number | null {
  const t = text.replace(/[%\s]/g, '').replace(',', '.');
  if (!t || !/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp > 0 && bp <= BP ? bp : null;
}

/** Servis ücreti tanımı: "%10", "₺50,00 sabit", "kişi başı ₺20,00". */
export function serviceChargeText(p: { serviceChargeType: string; serviceChargeValue: number } | { type: string; value: number }, currency?: string): string {
  const type = 'type' in p ? p.type : p.serviceChargeType;
  const value = 'value' in p ? p.value : p.serviceChargeValue;
  if (type === 'PERCENT') return percentText(value);
  if (type === 'PER_GUEST') return translate('kişi başı {tutar}', { tutar: fmtMoney(value, currency) });
  if (type === 'FIXED') return `${fmtMoney(value, currency)} sabit`;
  return '';
}

/** Tanımlı indirimlerden kapsama uyanlar (kalem ya da adisyon). */
export function definedDiscountsFor(ops: Pick<TerminalOps, 'discounts'> | null | undefined, scope: 'LINE' | 'TICKET'): OpsDiscount[] {
  return (ops?.discounts ?? []).filter((d) => d.scope === 'ANY' || d.scope === scope);
}

// ---- Onay ipucu (önceden) ----

/** Komutun yetki bayrağı. */
export const ACTION_CAN: Record<Exclude<ApprovalAction, 'PAYMENT_DELETE' | 'PAYMENT_EDIT' | 'REOPEN' | 'REFUND'>, keyof OpsCan> = {
  LINE_VOID: 'void',
  TICKET_CANCEL: 'void',
  TREAT: 'treat',
  PRICE_DROP: 'priceOverride',
  PRICE_INCREASE: 'priceIncrease',
  WASTE: 'waste',
  DISCOUNT: 'discount',
  MOVE_TABLE: 'moveTable',
  MERGE: 'mergeTable',
  MOVE_LINES: 'moveLines',
};

/**
 * İşlem büyük olasılıkla yönetici onayı isteyecek mi (ekrandaki ipucu)?
 * Yetki yoksa, işletme kuralı eşiği aşılıyorsa ya da rol limiti (indirim
 * yüzdesi/tutarı, fiyat düşüş yüzdesi) aşılıyorsa açıklamayı döner. Günlük
 * limitler sunucuda bugünkü toplamla tartılır; burada bilinmez.
 */
export function approvalHint(ops: TerminalOps | null | undefined, action: keyof typeof ACTION_CAN, amount = 0, percent?: number, currency?: string, say?: (tr: string, english: string, vars?: Record<string, string | number>) => string): string | null {
  if (!ops) return null;
  if (!ops.can[ACTION_CAN[action]]) return say ? say('Yetkiniz yok: yönetici onayı gerekir.', 'You are not authorised: manager approval is required.') : translate('Yetkiniz yok: yönetici onayı gerekir.');
  // Onaycı kendi işleminde kural ve limitlerden muaftır.
  if (ops.can.approve) return null;
  const rule = ops.rules.find((r) => r.action === action);
  if (say && rule && amount > 0 && amount >= rule.threshold) return rule.threshold > 0 ? say('{tutar} ve üstü yönetici onayı ister.', '{tutar} or more requires manager approval.', { tutar: fmtMoney(rule.threshold, currency) }) : say('Bu işlem her zaman yönetici onayı ister.', 'This action always requires manager approval.');
  if (rule && amount > 0 && amount >= rule.threshold) return rule.threshold > 0 ? translate('{tutar} ve üstü yönetici onayı ister.', { tutar: fmtMoney(rule.threshold, currency) }) : translate('Bu işlem her zaman yönetici onayı ister.');
  const l = ops.limit;
  if (l && action === 'DISCOUNT') {
    if (l.maxDiscountPercent !== null && percent !== undefined && percent > l.maxDiscountPercent) return say ? say('Rol limitiniz en çok %{n}: yönetici onayı gerekir.', 'Your role limit is {n}%: manager approval is required.', { n: l.maxDiscountPercent }) : translate('Rol limitiniz en çok %{maxDiscountPercent}: yönetici onayı gerekir.', { maxDiscountPercent: l.maxDiscountPercent });
    if (l.maxDiscountAmount !== null && amount > l.maxDiscountAmount) return say ? say('Rol limitiniz en çok {tutar}: yönetici onayı gerekir.', 'Your role limit is {tutar}: manager approval is required.', { tutar: fmtMoney(l.maxDiscountAmount, currency) }) : translate('Rol limitiniz en çok {tutar}: yönetici onayı gerekir.', { tutar: fmtMoney(l.maxDiscountAmount, currency) });
  }
  if (l && action === 'PRICE_DROP' && l.maxPriceDropPercent !== null && percent !== undefined && percent > l.maxPriceDropPercent) {
    return say ? say('Fiyat en çok %{n} düşürülebilir: yönetici onayı gerekir.', 'The price can be lowered by at most {n}%: manager approval is required.', { n: l.maxPriceDropPercent }) : translate('Fiyat en çok %{maxPriceDropPercent} düşürülebilir: yönetici onayı gerekir.', { maxPriceDropPercent: l.maxPriceDropPercent });
  }
  return null;
}

// ---- Hatalar ----

const detailsOf = (err: unknown) => (err instanceof ApiError && err.details && typeof err.details === 'object' ? (err.details as Record<string, unknown>) : {});

export const errorCode = (err: unknown): string | undefined => (err instanceof ApiError ? err.code : undefined);

/** 403 POS_APPROVAL_REQUIRED ise onay isteği. */
export function approvalRequest(err: unknown): ApprovalRequest | null {
  if (errorCode(err) !== 'POS_APPROVAL_REQUIRED') return null;
  const d = detailsOf(err);
  return {
    action: (d.action as ApprovalAction) ?? 'DISCOUNT',
    actionLabel: typeof d.actionLabel === 'string' ? d.actionLabel : translate('Bu işlem'),
    amount: typeof d.amount === 'number' ? d.amount : 0,
    reasons: Array.isArray(d.reasons) ? (d.reasons as ApprovalRequest['reasons']) : [],
    details: Array.isArray(d.details) ? (d.details as string[]).filter((x) => typeof x === 'string') : [],
    approvers: Array.isArray(d.approvers) ? (d.approvers as Approver[]) : null,
    ...(typeof d.requestedAt === 'string' ? { requestedAt: d.requestedAt } : {}),
  };
}

/** 400 POS_REASON_REQUIRED / POS_REASON_INVALID: sunucunun güncel sebep listesi. */
export function reasonError(err: unknown): { kind: ReasonKind; options: OpsReason[] } | null {
  const code = errorCode(err);
  if (code !== 'POS_REASON_REQUIRED' && code !== 'POS_REASON_INVALID') return null;
  const d = detailsOf(err);
  const options = Array.isArray(d.options) ? (d.options as { name: string; needsNote?: boolean }[]).map((o) => ({ name: o.name, needsNote: !!o.needsNote })) : [];
  return { kind: (d.kind as ReasonKind) ?? 'VOID', options };
}

/** 409 yanıtındaki adisyon listesi (TABLE_OCCUPIED, POS_TARGET_AMBIGUOUS). */
export function conflictTickets(err: unknown): { id: string; number: number; total?: number; customerName?: string | null }[] {
  const t = detailsOf(err).tickets;
  return Array.isArray(t) ? (t as { id: string; number: number; hidden?: boolean }[]).filter((x) => x && !x.hidden && typeof x.id === 'string' && x.id.length > 0) : [];
}

export const isNetworkError = (err: unknown) => (err instanceof ApiError ? err.status === 0 : err instanceof TypeError);

const FIXED: Record<string, string> = {
  POS_APPROVER_INVALID: tx('Seçilen kişi bu işlemi onaylayamaz. Başka bir yönetici seçin.'),
  POS_APPROVER_SELF: tx('Kendi işleminizi onaylayamazsınız; başka bir yetkili PIN girmeli.'),
  POS_REASON_REQUIRED: tx('Sebep seçin.'),
  POS_REASON_INVALID: tx('Seçilen sebep artık listede yok; sebep listesi güncellendi, yeniden seçin.'),
  POS_LINE_SENT: tx('Bu kalem kayda geçti; çıkarmak için iptal ya da zayi seçin.'),
  POS_PRICE_REQUIRED: tx('Açık fiyatlı ürün: satış fiyatını girin.'),
  POS_TARGET_AMBIGUOUS: tx('Hedef masada birden çok adisyon var; adisyonu seçin.'),
  POS_MERGE_DISCOUNT: tx('Bu adisyonda indirim var. Birleştirmeden önce indirimi kaldırın; birleşen adisyonda hedefin indirimi geçerli olur.'),
  POS_UNDO_STALE: tx('Birleştirmeden sonra ürünler taşındığı için geri alınamıyor.'),
  POS_UNDO_INVALID: tx('Bu birleştirme zaten geri alınmış.'),
  POS_TICKET_PAID: tx('Ödemesi alınmış adisyon iptal edilemez ya da birleştirilemez; iade ile geri alınır.'),
  TICKET_CLOSED: tx('Adisyon kapanmış (ödendi, iptal edildi ya da birleştirildi). Güncel hali yüklendi.'),
  TICKET_VERSION: tx('Adisyon başka bir terminalde değişti; güncel hali yüklendi. İşlemi yeniden deneyin.'),
  POS_DISCOUNT_DEFINED_ONLY: tx('Yalnız tanımlı indirimler uygulanabilir.'),
  POS_DISCOUNT_INVALID: tx('İndirim tutarı geçersiz.'),
  POS_DISCOUNT_NOT_FOUND: tx('İndirim türü bulunamadı; liste güncellendi.'),
  POS_LINE_TREAT: tx('İkram edilen kaleme indirim yapılamaz; önce ikramı kaldırın.'),
  POS_ALREADY_TREAT: tx('Bu kalem zaten ikram.'),
  POS_NOT_TREAT: tx('Bu kalem ikram değil.'),
  POS_TREAT_NOT_ALLOWED: tx('İkramı kaldırma yetkiniz yok.'),
  POS_PRICE_SAME: tx('Yeni fiyat eskisiyle aynı.'),
  POS_PRICE_SET: tx('Menü ürününün fiyatı değiştirilemez; bileşenlerin fiyatı menüden gelir.'),
  POS_SERVICE_CHARGE_OFF: tx('İşletmede servis ücreti tanımlı değil.'),
  POS_NO_SERVICE_CHARGE: tx('Adisyonda servis ücreti yok.'),
  POS_NO_DISCOUNT: tx('Kaldırılacak indirim yok.'),
  POS_TABLE_SAME: tx('Adisyon zaten bu masada.'),
  POS_TABLE_SALES_OFF: tx('Bu terminalde masalı satış kapalı.'),
  POS_TABLE_NOT_FOUND: tx('Masa bulunamadı; masa planı güncellendi.'),
  POS_TARGET_SAME: tx('Hedef aynı adisyon.'),
  POS_QUANTITY_INVALID: tx('Adet geçersiz.'),
  POS_LINE_NOT_FOUND: tx('Kalem bulunamadı; adisyon güncellendi.'),
  POS_LINE_CHILD: tx('Seçenek satırı ayrıca değiştirilemez; kalemi seçin.'),
  // ---- POS-4b ----
  POS_NO_APPROVER: tx('Bu işlem yönetici onayı istiyor, ancak bu şubede onay verebilecek kimse yok (satış ekranı PIN\'i ve onay yetkisi olan). Yöneticinize başvurun.'),
  POS_PROMO_NOT_FOUND: tx('Promosyon bulunamadı; liste güncellendi.'),
  POS_PROMO_NOT_MANUAL: tx('Bu promosyon otomatik uygulanır; seçmeye gerek yok.'),
  POS_PROMO_ALREADY_SELECTED: tx('Bu promosyon adisyonda zaten seçili.'),
  POS_PROMO_NOT_SELECTED: tx('Bu promosyon adisyonda seçili değil.'),
  POS_UNDO_NOT_YOURS: tx('Yalnız işlemi yapan kişi geri alabilir.'),
  POS_GUEST_COUNT_REQUIRED: tx('Kişi başı servis ücreti için kişi sayısını girin.'),
  POS_DISCOUNT_INACTIVE: tx('Bu indirim türü pasif; liste güncellendi.'),
  POS_DISCOUNT_ROLE: tx('Bu indirim türünü rolünüz kullanamaz; bu türe yetkili biri uygulamalı.'),
  POS_PRICE_INCREASE_NOT_ALLOWED: tx('Fiyat artırma yetkiniz yok.'),
};

/** POS-4b: 400 POS_COUPON_INVALID / POS_PROMO_UNAVAILABLE `reason` → Türkçe. */
export const COUPON_REASON_TEXT: Record<string, string> = {
  NOT_FOUND: tx('Bu kodla bir kupon yok. Kodu kontrol edin.'),
  CODE_REQUIRED: tx('Bu kampanya kupon koduyla uygulanır; kodu girin.'),
  ARCHIVED: tx('Kupon artık geçerli değil.'),
  INACTIVE: tx('Kupon şu an kapalı.'),
  EXPIRED: tx('Kuponun süresi dolmuş.'),
  NOT_STARTED: tx('Kupon henüz başlamadı.'),
  WRONG_BRANCH: tx('Kupon bu şubede geçerli değil.'),
  LIMIT_REACHED: tx('Kuponun kullanım sınırı doldu.'),
};

/** POS-4 işlem hatasının Türkçe metni (koddan; bilinmiyorsa sunucunun mesajı). `t`: kasada terminalin dili, panelde verilmez. */
/** Kasada (`t` verilince) cihazın kendi ürettiği ileti de terminalin dilinde. */
export function opsErrorText(err: unknown, t?: (tr: string, english: string, vars?: Record<string, string | number>) => string): string {
  const text = opsErrorBase(err, t);
  return t ? posPhrase(text, t) : text;
}

function opsErrorBase(err: unknown, t?: (tr: string, english: string, vars?: Record<string, string | number>) => string): string {
  const say = (tr: string, english: string, vars?: Record<string, string | number>) => (t ? t(tr, english, vars) : translate(tr, vars));
  const fixed = (code: string) => (t ? t(FIXED[code], OPS_ERROR_ENGLISH[code]) : FIXED[code]);
  if (isNetworkError(err)) return say('Bağlantı yok: işlem gönderilemedi. Bağlantı gelince yeniden deneyin.', 'No connection: the action was not sent. Try again when the connection is back.');
  if (!(err instanceof ApiError)) return say('Bir sorun oluştu. Lütfen tekrar deneyin.', 'Something went wrong. Please try again.');
  const d = detailsOf(err);
  switch (err.code) {
    case 'POS_APPROVAL_REQUIRED':
      return typeof d.actionLabel === 'string' ? say('{islem} için yönetici onayı gerekli.', 'Manager approval is required: {islem}.', { islem: d.actionLabel }) : say('Bu işlem için yönetici onayı gerekli.', 'This action needs manager approval.');
    case 'POS_APPROVER_PIN_INVALID':
      return typeof d.attemptsLeft === 'number' ? say('Onay PIN\'i hatalı. {attemptsLeft} deneme hakkı kaldı.', 'Wrong approval PIN. Attempts left: {attemptsLeft}.', { attemptsLeft: d.attemptsLeft }) : say('Onay PIN\'i hatalı.', 'Wrong approval PIN.');
    case 'POS_PIN_LOCKED': {
      const until = typeof d.lockedUntil === 'string' ? new Date(d.lockedUntil) : null;
      const at = until && !Number.isNaN(until.getTime()) ? until.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' }) : '';
      return at
        ? say('Çok fazla hatalı deneme: bu yöneticinin PIN\'i {saat}\'e kadar kilitli. Başka bir yönetici seçin.', 'Too many wrong attempts: this manager’s PIN is locked until {saat}. Choose another manager.', { saat: at })
        : say('Çok fazla hatalı deneme: bu yöneticinin PIN\'i kilitli. Başka bir yönetici seçin.', 'Too many wrong attempts: this manager’s PIN is locked. Choose another manager.');
    }
    case 'NOTE_REQUIRED':
      return err.message && err.message !== 'Bilgileri kontrol edin.' ? err.message : say('Bu işlemde açıklama zorunlu.', 'A note is required for this action.');
    case 'POS_UNDO_EXPIRED':
      return err.message && err.message !== 'Bilgileri kontrol edin.' ? err.message : say('Geri alma süresi doldu.', 'The time to undo has passed.');
    case 'POS_UNDO_STALE':
    case 'POS_DISCOUNT_ROLE':
      // Sunucu nedenini söyler (kalem değişti, taşındı, masa doldu…).
      return err.message && !/^(Bilgileri kontrol edin\.|Bu işlem için yetkiniz yok\.)$/.test(err.message) ? err.message : fixed(err.code);
    case 'POS_NO_APPROVER':
      return err.message && err.message !== 'Bilgileri kontrol edin.' ? err.message : fixed('POS_NO_APPROVER');
    case 'POS_COUPON_INVALID':
    case 'POS_PROMO_UNAVAILABLE': {
      // Sunucu metni tarih/sayı ayrıntısı taşır ("… 14 Haziran'da bitti"); yoksa nedene göre.
      const r = typeof d.reason === 'string' && COUPON_REASON_TEXT[d.reason] ? say(COUPON_REASON_TEXT[d.reason], COUPON_REASON_ENGLISH[d.reason]) : undefined;
      return err.message && err.message !== 'Bilgileri kontrol edin.' ? err.message : (r ?? say('Kupon uygulanamadı.', 'The coupon could not be applied.'));
    }
    case 'TABLE_OCCUPIED':
    case 'TICKET_LOCKED':
    case 'POS_DISCOUNT_RATE_NOT_ALLOWED':
    case 'POS_DISCOUNT_SCOPE':
    case 'TERMINAL_ROLE':
      return err.message;
  }
  if (err.code && FIXED[err.code]) return fixed(err.code);
  return err.message || say('Bir sorun oluştu. Lütfen tekrar deneyin.', 'Something went wrong. Please try again.');
}

// ---- Komut ve işlem adları ----

/** Sebep türü → onay işlemi (ipucu için). */
export const REASON_ACTION: Record<ReasonKind, keyof typeof ACTION_CAN> = {
  VOID: 'LINE_VOID',
  WASTE: 'WASTE',
  TREAT: 'TREAT',
  CANCEL: 'TICKET_CANCEL',
  DISCOUNT: 'DISCOUNT',
  PRICE: 'PRICE_DROP',
};

/** Sunucu kararı isteyen (kuyruğa alınmayan, çevrimiçi gönderilen) POS-4 komutları. */
export const ONLINE_COMMANDS = new Set<TicketCommand['type']>(['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT', 'REMOVE_DISCOUNT', 'SERVICE_CHARGE', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'MOVE_TABLE', 'MERGE', 'UNDO_MERGE', 'MOVE_LINES', 'APPLY_PROMOTION', 'REMOVE_PROMOTION', 'UNDO_REMOVE', 'UNDO_MOVE']);

/** Kalemin adedi tam sayı mı (kısmi adet seçilebilir mi). */
export const wholeQuantity = (q: number) => Number.isInteger(q) && q > 1;

/** Geri alma penceresinde kalan dakika (yukarı yuvarlanmış; bittiyse 0). */
export function minutesLeft(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 60_000));
}
