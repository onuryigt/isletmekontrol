/**
 * Satış ekranı promosyonları (POS-4, POS-4b) — panel: tipler, sorgular,
 * taslak ↔ istek gövdesi, istemci denetimi (sunucudaki promoData ile aynı
 * kurallar), özet metni ve hazır şablonlar. Tutarlar kuruş; yüzde on binde
 * (1000 = %10). Tarih ve saatler işletmenin saat diliminde girilir
 * (GG.AA.YYYY, SS:DD); bu cihazın saat diliminden bağımsızdır.
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { fmtMoney } from './format';
import { bpInput, bpOf, bpText, kurusInput, kurusOf, type OrderType, ORDER_TYPE_TEXT } from './posOps';
import { useSession } from './session';
import { dateFormat, t as translate, tx } from '../i18n';

export const PROMO_KINDS = { CAMPAIGN: tx('Kampanya'), HAPPY_HOUR: tx('Happy Hour'), TIMED: tx('Süreli indirim') };
export type PromoKind = keyof typeof PROMO_KINDS;
export type PromoEffect = 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE' | 'BUY_X_PAY_Y' | 'CONDITIONS' | 'FREE_ITEM';
export type PromoScope = 'LINE' | 'TICKET';
export type ApplyMode = 'AUTO' | 'MANUAL' | 'COUPON';
export type CouponKind = 'SHARED' | 'SINGLE';
export type PromoStatus = 'ACTIVE' | 'SCHEDULED' | 'ENDED' | 'INACTIVE' | 'ARCHIVED';
export type CondEffect = 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE';

export interface PromoSide {
  qty: number;
  itemIds: string[];
  categoryIds: string[];
}

export interface PromoCondition {
  title: string;
  primary: PromoSide;
  secondary: PromoSide;
  effectType: CondEffect;
  effectValue: number;
}

export interface ScheduleSlot {
  weekday: number;
  start: string;
  end: string;
}

export interface UsageStats {
  tickets: number;
  items: number;
  discount: number;
  revenue: number;
  avgTicket: number | null;
  avgBasketDiff: number | null;
}

/** Kampanyanın müşteri uygulamasındaki görünümü; kasadaki kuralı değiştirmez. */
export interface PromoApp {
  hidden: boolean;
  featured: boolean;
  pin: number | null;
  text: string | null;
  imageUrl: string | null;
}
export type PromoAppDraft = Omit<PromoApp, 'pin' | 'text' | 'imageUrl'> & { pin: string; text: string; imageUrl: string };
export const EMPTY_APP: PromoAppDraft = { hidden: false, featured: false, pin: '', text: '', imageUrl: '' };

export interface Promotion {
  /** Eski sunucuda yok. */
  app?: PromoApp;
  kind?: PromoKind;
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  priority: number;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: number;
  minSubtotal: number | null;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  /** Yalnız bu müşteri türlerinde; boş: tür koşulu yok. Eski sunucu dönmez. */
  customerTypeIds?: string[];
  /** Kişiye özel: yalnız bu sadakat üyelerinde; boş: üye koşulu yok. Eski sunucu dönmez. */
  memberIds?: string[];
  members?: { id: string; name: string }[];
  startsAt: string | null;
  endsAt: string | null;
  /** 1 = Pazartesi … 7 = Pazar; boş = her gün. */
  weekdays: number[];
  /** "HH:MM"; ikisi birlikte ya da hiç. Gece yarısını aşabilir. */
  dailyStart: string | null;
  dailyEnd: string | null;
  effectType: PromoEffect;
  effectValue: number;
  buyQty: number | null;
  payQty: number | null;
  scope: PromoScope;
  updatedByName: string | null;
  updatedAt: string | null;
  createdAt: string;
  archived: boolean;
  activeNow: boolean;
  // ---- POS-4b ----
  applyMode?: ApplyMode;
  couponCode?: string | null;
  /** SINGLE: toplu üretilen tek kullanımlık kodlar; ortak kod yoktur. */
  couponKind?: CouponKind;
  usageLimit?: number | null;
  customerLimit?: number | null;
  /** Boş: tek sefer; dolu: son N günde `customerLimit` kez. */
  customerLimitDays?: number | null;
  conditions?: PromoCondition[] | null;
  schedule?: ScheduleSlot[] | null;
  archivedAt?: string | null;
  status?: PromoStatus;
  statusLabel?: string;
  /** Zamanı gelmediyse başlamasına kalan dakika. */
  startsInMinutes?: number | null;
  /** Sunucunun tek biçimleyicisiyle (işletme saat dilimi) dönem, saatler ve günler. */
  display?: { period: string; hours: string; days: string };
  stats?: { last30: UsageStats; allTime: UsageStats };
  usage?: { used: number; limit: number | null; left: number | null };
  endSummary?: { tickets: number; items: number; discount: number; revenue: number } | null;
}

export interface PromotionsResponse {
  business: { id: string; name: string; timezone: string };
  promotions: Promotion[];
}

export const POS_PROMOS_INVALIDATE = ['pos-promotions'];

export function usePosPromotions(businessId: string | undefined, includeArchived = false) {
  const { api, accountId } = useSession();
  const path = `/pos/ops/promotions${financeQs({ businessId, includeArchived: includeArchived ? 'true' : undefined })}`;
  return useQuery({
    queryKey: ['pos-promotions', accountId, path],
    queryFn: () => api.get<PromotionsResponse>(path),
    enabled: !!accountId && !!businessId,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined),
  });
}

export interface PromoDaySummary {
  business: { id: string; name: string; timezone: string };
  promotion: Promotion;
  windowDays: number;
  days: { date: string; tickets: number; items: number; discount: number; revenue: number }[];
  /** Yalnız kişiye özel kampanyada; ilk hafta dolana kadar `readyOn`. Eski sunucuda yoktur. */
  memberEffect?: MemberEffect | { readyOn: string } | null;
}

/** Seçilen üyelerin kampanyadan önceki ve sonraki eşit dönemde gelişi ve harcaması. */
export interface MemberEffect {
  from: string; to: string; prevFrom: string; prevTo: string; days: number;
  /** Kıyaslanan üye; `fresh`: önceki dönem başladıktan sonra üye olan, kıyasa girmez. */
  members: number; fresh: number;
  came: number; cameBefore: number; visits: number; visitsBefore: number;
  /** Kuruş; birden çok para biriminde null. */
  spend: number | null; spendBefore: number | null; discount: number;
  others: { members: number; visits: number; visitsBefore: number } | null;
}

export function usePromoSummary(id: string | null, days = 30) {
  const { api, accountId } = useSession();
  const path = `/pos/ops/promotions/${id}/summary?days=${days}`;
  return useQuery({ queryKey: ['pos-promotions', accountId, path], queryFn: () => api.get<PromoDaySummary>(path), enabled: !!accountId && !!id });
}

// ---- Tek kullanımlık kodlar ----

export const COUPON_STATUS = { AVAILABLE: tx('Kullanılmadı'), RESERVED: tx('Adisyonda'), USED: tx('Kullanıldı'), CANCELLED: tx('İptal edildi') };
export type CouponStatus = keyof typeof COUPON_STATUS;

export interface CouponRow {
  id: string;
  code: string;
  status: CouponStatus;
  batchId: string;
  /** Son işlem: iptal, adisyona girilme ya da üretim. */
  at: string;
  createdAt?: string;
  usedAt?: string | null;
  ticketNumber: number | null;
  cashier: string | null;
  /** Müşterinin kodu uygulamasına eklediği an. */
  claimedAt?: string | null;
}

export interface CouponList {
  rows: CouponRow[];
  counts: Record<CouponStatus, number>;
  total: number;
  page: number;
  pageSize: number;
  batches: { id: string; count: number; createdAt: string; createdByName: string | null }[];
  /** Sunucu `…/coupons/result` ucunu tanıyor. */
  results?: boolean;
}

/** Kodların sonucu (kuruş, iade payı düşülmüş). `first`: daha önce hiç gelmemiş üye; `back`: sonraki bir gün yeniden gelen. */
export interface CouponResult { made: number; claimed: number; used: number; sales: number; discount: number; currency?: string; members: number; first: number; back: number }

export interface CouponFilter {
  status?: CouponStatus;
  /** "YYYY-MM-DD", işletmenin saatinde. */
  from?: string;
  to?: string;
  ticket?: string;
  cashier?: string;
  batchId?: string;
  /** Kodun bir bölümü; büyük-küçük harf, boşluk ve tire önemsizdir. */
  q?: string;
  sort?: 'at' | 'createdAt' | 'usedAt' | 'code';
  dir?: 'asc' | 'desc';
}

/** Kod listesinin sıraları; ilki sunucunun varsayılanıdır ve gönderilmez. */
export const COUPON_SORTS = [
  { key: '', label: tx('Son işlem, önce yeni') },
  { key: 'createdAt:desc', label: tx('Oluşturulma tarihi, önce yeni') },
  { key: 'createdAt:asc', label: tx('Oluşturulma tarihi, önce eski') },
  { key: 'usedAt:desc', label: tx('Kullanılma tarihi, önce yeni') },
  { key: 'usedAt:asc', label: tx('Kullanılma tarihi, önce eski') },
  { key: 'code:asc', label: tx('Koda göre') },
] as const;

/** Kodun başına gelen kısa ad: sunucudaki gibi büyük harfe çevrilir, boşluk ve tire atılır. */
export const couponPrefix = (typed: string) => typed.toUpperCase().replace(/İ/g, 'I').replace(/[\s-]/g, '');
export const COUPON_PREFIX = /^[A-Z0-9]{0,8}$/;

export const couponPath = (promotionId: string, suffix: string, f: CouponFilter & { page?: number; format?: 'csv' | 'xlsx' }) =>
  `/pos/ops/promotions/${promotionId}/coupons${suffix}${financeQs({ ...f, page: f.page ? String(f.page) : undefined })}`;

export function useCoupons(promotionId: string, filter: CouponFilter, page: number) {
  const { api, accountId } = useSession();
  const path = couponPath(promotionId, '', { ...filter, page });
  return useQuery({
    queryKey: ['pos-promotions', accountId, path],
    queryFn: () => api.get<CouponList>(path),
    enabled: !!accountId,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined),
  });
}

export function useCouponResult(promotionId: string, batchId: string, enabled: boolean) {
  const { api, accountId } = useSession();
  const path = couponPath(promotionId, '/result', { batchId: batchId || undefined });
  return useQuery({ queryKey: ['pos-promotions', accountId, path], queryFn: () => api.get<CouponResult>(path), enabled: enabled && !!accountId });
}

// ---- Simülatör ----

export interface SimulateResult {
  at: string;
  timezone: string;
  orderType: OrderType;
  lines: { index: number; itemId: string; name: string; quantity: number; unitPrice: number; gross: number; promo: number; net: number; promotionName: string | null; excluded: boolean }[];
  totals: { subtotal: number; promoTotal: number; ticketPromo: number; total: number; taxTotal: number };
  promotions: { promotionId: string | null; name: string; applied: boolean; amount: number; text: string; draft: boolean; mode?: ApplyMode }[];
  coupons: ({ code: string; valid: true; promotionId: string; name: string } | { code: string; valid: false; reason: string; message: string })[];
}

// ---- Etiketler ----

export const WEEKDAYS: { n: number; short: string; long: string }[] = [
  { n: 1, short: tx('Pzt'), long: tx('Pazartesi') },
  { n: 2, short: tx('Sal'), long: tx('Salı') },
  { n: 3, short: tx('Çar'), long: tx('Çarşamba') },
  { n: 4, short: tx('Per'), long: tx('Perşembe') },
  { n: 5, short: tx('Cum'), long: tx('Cuma') },
  { n: 6, short: tx('Cmt'), long: tx('Cumartesi') },
  { n: 7, short: tx('Paz'), long: tx('Pazar') },
];

export const EFFECT_LABEL: Record<PromoEffect, string> = {
  PERCENT: tx('Yüzde indirim'),
  AMOUNT: tx('Tutar indirimi'),
  FIXED_PRICE: tx('Sabit fiyat'),
  BUY_X_PAY_Y: tx('X al Y öde'),
  CONDITIONS: tx('Kampanya koşulları (kural kurucu)'),
  FREE_ITEM: tx('Ücretsiz ürün'),
};

export const COND_EFFECT_LABEL: Record<CondEffect, string> = { PERCENT: tx('Yüzde'), AMOUNT: tx('Tutar indirimi'), FIXED_PRICE: tx('Sabit fiyat') };

export const SCOPE_LABEL: Record<PromoScope, string> = {
  LINE: tx('Kalemlere (ürün başına)'),
  TICKET: tx('Adisyonun toplamına'),
};

export const APPLY_MODE_LABEL: Record<ApplyMode, string> = { AUTO: tx('Otomatik'), MANUAL: tx('Elle seçilir'), COUPON: tx('Kupon kodu') };
export const APPLY_MODE_HINT: Record<ApplyMode, string> = {
  AUTO: tx('Koşullar tutunca satış ekranında kendiliğinden uygulanır.'),
  MANUAL: tx('Kasiyer adisyonda "Kampanyalar"dan seçince uygulanır; ürün eklerken uygun kampanya önerilir.'),
  COUPON: tx('Müşteri kodu söyleyince kasiyer kodu girer; kod doğruysa uygulanır.'),
};

// ---- Tarih ve saat (işletmenin saat diliminde) ----

const pad = (n: number) => String(n).padStart(2, '0');

function zoneParts(ms: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), h: Number(parts.hour) % 24, mi: Number(parts.minute), s: Number(parts.second) };
}

/** Saat diliminin o andaki farkı (ms). */
function offsetAt(ms: number, tz: string): number {
  const p = zoneParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** "YYYY-MM-DD" + "HH:MM" (saat diliminde) → ISO. */
export function zonedIso(date: string, time: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offsetAt(guess, tz);
  const o2 = offsetAt(t, tz);
  if (guess - o2 !== t) t = guess - o2;
  return new Date(t).toISOString();
}

/** ISO → saat dilimindeki gün ("YYYY-MM-DD"), saat ("HH:MM") ve saniye. */
export function zonedOf(iso: string, tz: string): { date: string; time: string; second: number } {
  const p = zoneParts(new Date(iso).getTime(), tz);
  return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: `${pad(p.h)}:${pad(p.mi)}`, second: p.s };
}

/** "YYYY-MM-DD" → "GG.AA.YYYY". */
export const trDate = (ymd: string) => (ymd ? `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}` : '');

/** "GG.AA.YYYY" → "YYYY-MM-DD"; geçersizse null. */
export function ymdOf(tr: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(tr.trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (dt.getUTCFullYear() !== Number(y) || dt.getUTCMonth() !== Number(mo) - 1 || dt.getUTCDate() !== Number(d)) return null;
  return `${y}-${mo}-${d}`;
}

/** Yazarken biçim: rakamlardan "GG.AA.YYYY". */
export function maskDate(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('.');
}

/** Yazarken biçim: rakamlardan "SS:DD". */
export function maskTime(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}

// ---- Taslak ----

export interface SideDraft {
  qty: string;
  itemIds: string[];
  categoryIds: string[];
}

export interface CondDraft {
  title: string;
  primary: SideDraft;
  secondary: SideDraft;
  effectType: CondEffect;
  effectValue: string;
}

export interface DayDraft {
  on: boolean;
  /** "SS:DD"; ikisi boşsa o gün tüm gün. */
  start: string;
  end: string;
}

export interface PromoDraft {
  /** Yalnız sunucu biliyorsa dolar; doluysa kaydederken gönderilir. */
  app?: PromoAppDraft;
  kind: PromoKind;
  requiresPair?: boolean;
  name: string;
  description: string;
  active: boolean;
  priority: string;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: string;
  minSubtotal: string;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  customerTypeIds?: string[];
  members?: { id: string; name: string; code?: string }[];
  /** "GG.AA.YYYY" ve isteğe bağlı "SS:DD", işletmenin saat diliminde. */
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  weekdays: number[];
  dailyStart: string;
  dailyEnd: string;
  effectType: PromoEffect;
  effectValue: string;
  buyQty: string;
  payQty: string;
  scope: PromoScope;
  applyMode: ApplyMode;
  couponKind: CouponKind;
  couponCode: string;
  usageLimit: string;
  /** Müşteri başına: '' yok, 'ONCE' tek sefer, 'DAYS' N günde M kez. */
  customerLimitMode: '' | 'ONCE' | 'DAYS';
  customerLimit: string;
  customerLimitDays: string;
  conditions: CondDraft[];
  /** "simple": günler + tek saat aralığı; "days": her gün ayrı saat (haftalık program). */
  scheduleMode: 'simple' | 'days';
  days: DayDraft[];
}

export const EMPTY_SIDE: SideDraft = { qty: '1', itemIds: [], categoryIds: [] };
export const emptyCondition = (n = 1): CondDraft => ({ title: translate('Koşul {n}', { n }), primary: { ...EMPTY_SIDE }, secondary: { ...EMPTY_SIDE }, effectType: 'PERCENT', effectValue: '' });
export const EMPTY_DAYS: DayDraft[] = WEEKDAYS.map(() => ({ on: true, start: '', end: '' }));

export const EMPTY_DRAFT: PromoDraft = {
  kind: 'CAMPAIGN',
  name: '',
  description: '',
  active: true,
  priority: '0',
  stackable: false,
  itemIds: [],
  categoryIds: [],
  triggerItemIds: [],
  triggerCategoryIds: [],
  triggerQty: '1',
  minSubtotal: '',
  orderTypes: [],
  branchIds: [],
  requireCustomer: false,
  startDate: '',
  startTime: '',
  endDate: '',
  endTime: '',
  weekdays: [],
  dailyStart: '',
  dailyEnd: '',
  effectType: 'PERCENT',
  effectValue: '',
  buyQty: '',
  payQty: '',
  scope: 'LINE',
  applyMode: 'AUTO',
  couponKind: 'SHARED',
  couponCode: '',
  usageLimit: '',
  customerLimitMode: '',
  customerLimit: '1',
  customerLimitDays: '30',
  conditions: [],
  scheduleMode: 'simple',
  days: EMPTY_DAYS,
};

export const DEFAULT_TZ = 'Europe/Istanbul';

const condValueInput = (t: CondEffect, v: number) => (t === 'PERCENT' ? bpInput(v) : kurusInput(v));

export function draftOf(p: Promotion, tz = DEFAULT_TZ): PromoDraft {
  const start = p.startsAt ? zonedOf(p.startsAt, tz) : null;
  const end = p.endsAt ? zonedOf(p.endsAt, tz) : null;
  const slots = p.schedule ?? [];
  const days: DayDraft[] = slots.length
    ? WEEKDAYS.map((w) => {
        const s = slots.find((x) => x.weekday === w.n);
        return s ? { on: true, start: s.start === s.end ? '' : s.start, end: s.start === s.end ? '' : s.end } : { on: false, start: '', end: '' };
      })
    : WEEKDAYS.map((w) => ({ on: !p.weekdays.length || p.weekdays.includes(w.n), start: p.dailyStart ?? '', end: p.dailyEnd ?? '' }));
  return {
    kind: p.kind ?? 'CAMPAIGN',
    name: p.name,
    description: p.description ?? '',
    active: p.active,
    priority: String(p.priority),
    stackable: p.stackable,
    itemIds: p.itemIds,
    categoryIds: p.categoryIds,
    triggerItemIds: p.triggerItemIds,
    triggerCategoryIds: p.triggerCategoryIds,
    triggerQty: String(p.triggerQty || 1),
    minSubtotal: p.minSubtotal ? kurusInput(p.minSubtotal) : '',
    orderTypes: p.orderTypes,
    branchIds: p.branchIds,
    requireCustomer: p.requireCustomer,
    ...(p.app ? { app: { ...p.app, pin: p.app.pin ? String(p.app.pin) : '', text: p.app.text ?? '', imageUrl: p.app.imageUrl ?? '' } } : {}),
    ...(p.customerTypeIds ? { customerTypeIds: p.customerTypeIds } : {}),
    ...(p.memberIds ? { members: p.memberIds.map((id) => p.members?.find((m) => m.id === id) ?? { id, name: '…' }) } : {}),
    startDate: start ? trDate(start.date) : '',
    startTime: start && start.time !== '00:00' ? start.time : '',
    endDate: end ? trDate(end.date) : '',
    // Gün sonu (23:59:59) "yalnız tarih" demektir.
    endTime: end && !(end.time === '23:59' && end.second === 59) ? end.time : '',
    weekdays: [...p.weekdays].sort((a, b) => a - b),
    dailyStart: p.dailyStart ?? '',
    dailyEnd: p.dailyEnd ?? '',
    effectType: p.effectType,
    effectValue: p.effectType === 'PERCENT' ? bpInput(p.effectValue) : p.effectType === 'BUY_X_PAY_Y' || p.effectType === 'CONDITIONS' || p.effectType === 'FREE_ITEM' ? '' : kurusInput(p.effectValue),
    buyQty: p.buyQty ? String(p.buyQty) : '',
    payQty: p.payQty ? String(p.payQty) : '',
    scope: p.scope,
    applyMode: p.applyMode ?? 'AUTO',
    couponKind: p.couponKind ?? 'SHARED',
    couponCode: p.couponCode ?? '',
    usageLimit: p.usageLimit ? String(p.usageLimit) : '',
    customerLimitMode: !p.customerLimit ? '' : p.customerLimitDays ? 'DAYS' : 'ONCE',
    customerLimit: String(p.customerLimit ?? 1),
    customerLimitDays: String(p.customerLimitDays ?? 30),
    conditions: (p.conditions ?? []).map((c) => ({
      title: c.title,
      primary: { qty: String(c.primary.qty), itemIds: c.primary.itemIds ?? [], categoryIds: c.primary.categoryIds ?? [] },
      secondary: { qty: String(c.secondary.qty), itemIds: c.secondary.itemIds ?? [], categoryIds: c.secondary.categoryIds ?? [] },
      effectType: c.effectType,
      effectValue: condValueInput(c.effectType, c.effectValue),
    })),
    scheduleMode: slots.length ? 'days' : 'simple',
    days,
  };
}

export interface PromoBody {
  app?: PromoApp;
  kind: PromoKind;
  name: string;
  description: string | null;
  active: boolean;
  priority: number;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: number;
  minSubtotal: number | null;
  orderTypes: OrderType[];
  branchIds: string[];
  requireCustomer: boolean;
  customerTypeIds?: string[];
  memberIds?: string[];
  /** "YYYY-MM-DD" (yalnız gün: sunucu işletmenin saat diliminde gün başı/sonu sayar) ya da ISO. */
  startsAt: string | null;
  endsAt: string | null;
  weekdays: number[];
  dailyStart: string | null;
  dailyEnd: string | null;
  effectType: PromoEffect;
  effectValue: number;
  buyQty: number | null;
  payQty: number | null;
  scope: PromoScope;
  applyMode: ApplyMode;
  couponCode: string | null;
  couponKind?: CouponKind;
  usageLimit: number | null;
  customerLimit: number | null;
  customerLimitDays: number | null;
  conditions: PromoCondition[] | null;
  schedule: ScheduleSlot[] | null;
}

const intOf = (t: string, min: number, max: number): number | null => {
  const s = t.trim();
  if (!/^-?\d{1,7}$/.test(s)) return null;
  const v = Number(s);
  return v >= min && v <= max ? v : null;
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const COUPON = /^[A-Za-z0-9_-]{3,32}$/;

/** Taslağın sorunu (sunucuyla aynı kurallar) ya da istek gövdesi. */
export function promoBody(d: PromoDraft, tz = DEFAULT_TZ): { body: PromoBody; problem: null } | { body: null; problem: string } {
  const fail = (problem: string) => ({ body: null, problem }) as const;
  if (!d.name.trim()) return fail(translate('Promosyonun adını yazın.'));
  if (d.requiresPair && d.effectType !== 'CONDITIONS' &&
      ((!d.triggerItemIds.length && !d.triggerCategoryIds.length) || (!d.itemIds.length && !d.categoryIds.length))) {
    return fail(translate('Tetikleyen ve indirim uygulanacak ürünleri veya kategorileri seçin.'));
  }
  const priority = intOf(d.priority || '0', -1000, 1000);
  if (priority === null) return fail(translate('Öncelik -1000 ile 1000 arasında tam sayı olmalı.'));
  const appPin = d.app?.pin ? intOf(d.app.pin, 1, 99) : null;
  if (d.app?.pin && appPin === null) return fail(translate('Uygulamadaki sıra 1 ile 99 arasında olmalı (boş: sabit değil).'));
  // Uygulama biçimi
  const code = d.couponCode.trim();
  const single = d.applyMode === 'COUPON' && d.couponKind === 'SINGLE';
  const shared = d.applyMode === 'COUPON' && !single;
  if (shared && !code) return fail(translate('Kupon kodunu girin.'));
  if (shared && !COUPON.test(code)) return fail(translate('Kupon kodu 3–32 karakter olmalı (harf, rakam, - ve _).'));
  let usageLimit: number | null = null;
  if (d.usageLimit.trim()) {
    usageLimit = intOf(d.usageLimit, 1, 1_000_000);
    if (usageLimit === null) return fail(translate('Kullanım sınırı 1 ile 1.000.000 arasında tam sayı olmalı (boş: sınırsız).'));
  }
  let customerLimit: number | null = null;
  let customerLimitDays: number | null = null;
  if (d.customerLimitMode === 'ONCE') customerLimit = 1;
  if (d.customerLimitMode === 'DAYS') {
    customerLimit = intOf(d.customerLimit, 1, 1000);
    customerLimitDays = intOf(d.customerLimitDays, 1, 3650);
    if (customerLimit === null || customerLimitDays === null) return fail(translate('Müşteri başına sınır için kaç günde kaç kez kullanılacağını yazın.'));
  }
  const conditional = d.effectType === 'CONDITIONS';
  const triggered = !conditional && (d.triggerItemIds.length > 0 || d.triggerCategoryIds.length > 0);
  const triggerQty = triggered ? intOf(d.triggerQty || '1', 1, 999) : 1;
  if (triggerQty === null) return fail(translate('Tetikleyen ürün adedi 1 ile 999 arasında olmalı.'));
  let minSubtotal: number | null = null;
  if (d.minSubtotal.trim()) {
    minSubtotal = kurusOf(d.minSubtotal);
    if (!minSubtotal) return fail(translate('En az sepet tutarını TL olarak yazın (ör. 500).'));
  }
  // Zaman
  let schedule: ScheduleSlot[] | null = null;
  if (d.scheduleMode === 'days') {
    const on = d.days.map((x, i) => ({ ...x, weekday: i + 1 })).filter((x) => x.on);
    if (!on.length) return fail(translate('Programda en az bir gün seçin.'));
    for (const x of on) {
      const name = translate(WEEKDAYS[x.weekday - 1].long);
      if ((x.start && !HHMM.test(x.start)) || (x.end && !HHMM.test(x.end))) return fail(translate('{name}: saatleri SS:DD olarak girin.', { name }));
      if (!!x.start !== !!x.end) return fail(translate('{name}: saat aralığının iki ucunu da girin (tüm gün için ikisini de boş bırakın).', { name }));
      if (x.start && x.start === x.end) return fail(translate('{name}: saat aralığının başı ve sonu aynı olamaz (tüm gün için ikisini de boş bırakın).', { name }));
    }
    schedule = on.map((x) => ({ weekday: x.weekday, start: x.start || '00:00', end: x.end || '00:00' }));
  } else {
    if ((d.dailyStart && !HHMM.test(d.dailyStart)) || (d.dailyEnd && !HHMM.test(d.dailyEnd))) return fail('Saatleri SS:DD olarak girin.');
    if (!!d.dailyStart !== !!d.dailyEnd) return fail(translate('Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).'));
    if (d.dailyStart && d.dailyStart === d.dailyEnd) return fail(translate('Günlük saat aralığının başı ve sonu aynı olamaz.'));
  }
  const edge = (date: string, time: string, which: 'start' | 'end'): { ok: false } | { ok: true; value: string | null; at: number | null } => {
    if (!date.trim()) return time.trim() ? { ok: false } : { ok: true, value: null, at: null };
    const ymd = ymdOf(date);
    if (!ymd || (time && !HHMM.test(time))) return { ok: false };
    if (!time) {
      const at = new Date(zonedIso(ymd, '00:00', tz)).getTime() + (which === 'end' ? 86_400_000 - 1 : 0);
      return { ok: true, value: ymd, at };
    }
    const iso = zonedIso(ymd, time, tz);
    return { ok: true, value: iso, at: new Date(iso).getTime() };
  };
  const s = edge(d.startDate, d.startTime, 'start');
  const e = edge(d.endDate, d.endTime, 'end');
  if (!s.ok || !e.ok) return fail(translate('Tarihleri GG.AA.YYYY, saatleri SS:DD olarak girin (saat isteğe bağlı).'));
  if (s.at !== null && e.at !== null && s.at >= e.at) return fail(translate('Bitiş tarihi başlangıçtan sonra olmalı.'));
  // Etki
  let effectValue = 0;
  let buyQty: number | null = null;
  let payQty: number | null = null;
  let conditions: PromoCondition[] | null = null;
  if (d.effectType === 'PERCENT') {
    const v = bpOf(d.effectValue);
    if (v === null) return fail(translate('İndirim yüzdesini yazın (0 ile 100 arası, ör. 20).'));
    effectValue = v;
  } else if (d.effectType === 'AMOUNT' || d.effectType === 'FIXED_PRICE') {
    const v = kurusOf(d.effectValue);
    if (v === null || (d.effectType === 'AMOUNT' && v < 1)) return fail(d.effectType === 'AMOUNT' ? translate('İndirim tutarını TL olarak yazın (ör. 10).') : translate('Sabit fiyatı TL olarak yazın (ör. 50).'));
    effectValue = v;
  } else if (d.effectType === 'BUY_X_PAY_Y') {
    buyQty = intOf(d.buyQty, 2, 99);
    payQty = intOf(d.payQty, 1, 98);
    if (buyQty === null || payQty === null || payQty >= buyQty) return fail(translate('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).'));
  } else if (d.effectType === 'FREE_ITEM') {
    if (d.applyMode !== 'COUPON') return fail(translate('Ücretsiz ürün yalnız kupon koduyla verilir.'));
    if (!d.itemIds.length && !d.categoryIds.length) return fail(translate('Ücretsiz verilecek ürünü seçin.'));
  } else {
    if (!d.conditions.length) return fail(translate('Kampanyaya en az bir koşul ekleyin.'));
    if (d.conditions.length > 20) return fail(translate('En çok 20 koşul eklenebilir.'));
    conditions = [];
    for (const [i, c] of d.conditions.entries()) {
      const title = c.title.trim() || translate('Koşul {deger}', { deger: i + 1 });
      const side = (x: SideDraft, label: string): PromoSide | string => {
        const qty = intOf(x.qty, 1, 99);
        if (qty === null) return translate('"{title}": {label} adet 1 ile 99 arasında olmalı.', { title, label });
        if (!x.itemIds.length && !x.categoryIds.length) return translate('"{title}": {label} ürün için en az bir ürün ya da kategori seçin.', { title, label });
        return { qty, itemIds: x.itemIds, categoryIds: x.categoryIds };
      };
      const primary = side(c.primary, translate('Birincil'));
      if (typeof primary === 'string') return fail(primary);
      const secondary = side(c.secondary, translate('İkincil'));
      if (typeof secondary === 'string') return fail(secondary);
      let value: number | null;
      if (c.effectType === 'PERCENT') value = bpOf(c.effectValue);
      else value = kurusOf(c.effectValue);
      if (value === null || (c.effectType === 'PERCENT' && value < 1)) return fail(`"${title}": ${c.effectType === 'PERCENT' ? translate('yüzde 0 ile 100 arasında olmalı') : c.effectType === 'AMOUNT' ? translate('indirim tutarını girin') : translate('sabit fiyatı girin')}.`);
      if (c.effectType === 'AMOUNT' && value < 1) return fail(translate('"{title}": indirim tutarını girin (0 olamaz).', { title }));
      conditions.push({ title, primary, secondary, effectType: c.effectType, effectValue: value });
    }
  }
  const scope: PromoScope = conditional ? 'LINE' : d.scope;
  if (scope === 'TICKET' && d.effectType !== 'PERCENT' && d.effectType !== 'AMOUNT') return fail(translate('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.'));
  return {
    problem: null,
    body: {
      kind: d.kind,
      name: d.name.trim(),
      description: d.description.trim() || null,
      active: d.active,
      priority,
      stackable: d.stackable,
      itemIds: conditional ? [] : d.itemIds,
      categoryIds: conditional ? [] : d.categoryIds,
      triggerItemIds: conditional ? [] : d.triggerItemIds,
      triggerCategoryIds: conditional ? [] : d.triggerCategoryIds,
      triggerQty,
      minSubtotal,
      orderTypes: d.orderTypes,
      branchIds: d.branchIds,
      requireCustomer: d.requireCustomer,
      ...(d.app ? { app: { hidden: d.app.hidden, featured: d.app.featured, pin: appPin, text: d.app.text.trim() || null, imageUrl: d.app.imageUrl.trim() || null } } : {}),
      ...(d.customerTypeIds ? { customerTypeIds: d.customerTypeIds } : {}),
      ...(d.members ? { memberIds: d.members.map((m) => m.id) } : {}),
      startsAt: s.value,
      endsAt: e.value,
      weekdays: schedule ? [] : [...new Set(d.weekdays)].sort((a, b) => a - b),
      dailyStart: schedule ? null : d.dailyStart || null,
      dailyEnd: schedule ? null : d.dailyEnd || null,
      effectType: d.effectType,
      effectValue,
      buyQty,
      payQty,
      scope,
      applyMode: d.applyMode,
      couponCode: shared ? code.toUpperCase() : null,
      ...(single ? { couponKind: 'SINGLE' as const } : {}),
      usageLimit,
      customerLimit,
      customerLimitDays,
      conditions,
      schedule,
    },
  };
}

// ---- Özet ----

/** "Hafta içi", "Hafta sonu", "Her gün", "Pzt, Çar, Cum". */
export function weekdaysText(days: number[]): string {
  const s = [...new Set(days)].sort((a, b) => a - b);
  if (!s.length || s.length === 7) return translate('Her gün');
  if (s.join() === '1,2,3,4,5') return translate('Hafta içi');
  if (s.join() === '6,7') return translate('Hafta sonu');
  return s.map((n) => (WEEKDAYS[n - 1] ? translate(WEEKDAYS[n - 1].short) : String(n))).join(', ');
}

export function effectText(p: Pick<Promotion, 'effectType' | 'effectValue' | 'buyQty' | 'payQty' | 'scope' | 'conditions'>): string {
  switch (p.effectType) {
    case 'PERCENT':
      return `${bpText(p.effectValue)}${p.scope === 'TICKET' ? ' adisyona' : ''}`;
    case 'AMOUNT':
      return p.scope === 'TICKET' ? translate('adisyona {tutar} indirim', { tutar: fmtMoney(p.effectValue) }) : translate('adet başı {tutar} indirim', { tutar: fmtMoney(p.effectValue) });
    case 'FIXED_PRICE':
      return translate('{tutar} sabit fiyat', { tutar: fmtMoney(p.effectValue) });
    case 'BUY_X_PAY_Y':
      return translate('{buyQty} al {payQty} öde', { buyQty: p.buyQty ?? '', payQty: p.payQty ?? '' });
    case 'CONDITIONS':
      return translate('{n} kampanya koşulu', { n: (p.conditions ?? []).length });
    case 'FREE_ITEM':
      return translate('1 adet ücretsiz');
  }
}

const listNames = (ids: string[], names: Map<string, string>, max = 2): string => {
  const n = ids.map((id) => names.get(id)).filter((x): x is string => !!x);
  if (!n.length) return '';
  return n.length > max ? `${n.slice(0, max).join(', ')} +${n.length - max}` : n.join(', ');
};

const dayFmt = { format: (d: Date | number) => dateFormat({ day: 'numeric', month: 'short' }).format(d) };

/** Koşul satırı: "2 Burger → 1 İçecekler %50". */
export function conditionText(c: PromoCondition, names: Map<string, string>): string {
  const side = (s: PromoSide) => `${s.qty} ${[listNames(s.categoryIds, names), listNames(s.itemIds, names)].filter(Boolean).join(', ') || translate('ürün')}`;
  const eff = c.effectType === 'PERCENT' ? bpText(c.effectValue) : c.effectType === 'AMOUNT' ? translate('{tutar} indirim', { tutar: fmtMoney(c.effectValue) }) : translate('{tutar} sabit fiyat', { tutar: fmtMoney(c.effectValue) });
  return `${side(c.primary)} → ${side(c.secondary)} ${eff}`;
}

/**
 * Tek satır özet: "Hafta içi 17:00–19:00, İçecekler %20".
 * `names`: ürün ve kategori kimliği → ad. Sunucu `display` verdiyse gün,
 * saat ve dönem onun tek biçimleyicisinden alınır.
 */
export function promoSummary(p: Promotion, names: Map<string, string>): string {
  const disp = p.display;
  const when = disp
    ? [disp.days, (p.schedule ?? []).length ? '' : disp.hours === 'Tüm gün' ? '' : disp.hours].filter(Boolean).join(' ') // i18n-ignore: sunucunun gönderdiği metinle karşılaştırma
    : [weekdaysText(p.weekdays), p.dailyStart && p.dailyEnd ? `${p.dailyStart}–${p.dailyEnd}` : ''].filter(Boolean).join(' ');
  const target =
    p.effectType === 'CONDITIONS' ? '' : [listNames(p.categoryIds, names), listNames(p.itemIds, names)].filter(Boolean).join(', ') || (p.scope === 'TICKET' ? '' : translate('bütün ürünler'));
  const what = [target, effectText(p)].filter(Boolean).join(' ');
  const extra: string[] = [];
  if (p.effectType !== 'CONDITIONS' && (p.triggerItemIds.length || p.triggerCategoryIds.length)) {
    const ad = [listNames(p.triggerCategoryIds, names), listNames(p.triggerItemIds, names)].filter(Boolean).join(', ');
    extra.push(p.triggerQty > 1 ? translate('{n} adet {ad} alana', { n: p.triggerQty, ad }) : translate('{ad} alana', { ad }));
  }
  if (p.minSubtotal) extra.push(translate('sepet {tutar} ve üstü', { tutar: fmtMoney(p.minSubtotal) }));
  if (p.orderTypes.length && p.orderTypes.length < 3) extra.push(p.orderTypes.map((o) => translate(ORDER_TYPE_TEXT[o])).join('/'));
  if (p.requireCustomer) extra.push(translate('müşteri tanımlı adisyonda'));
  if (p.customerTypeIds?.length) extra.push(translate('seçili müşteri türlerinde'));
  if (p.memberIds?.length) extra.push(translate('kişiye özel, seçili üye: {n}', { n: p.memberIds.length }));
  if (p.customerLimit) extra.push(p.customerLimitDays ? translate('müşteri başına {gun} günde {n} kez', { gun: p.customerLimitDays, n: p.customerLimit }) : translate('müşteri başına tek sefer'));
  if (disp) {
    if (p.startsAt || p.endsAt) extra.push(disp.period);
  } else if (p.startsAt || p.endsAt) extra.push(`${p.startsAt ? dayFmt.format(new Date(p.startsAt)) : '…'}–${p.endsAt ? dayFmt.format(new Date(p.endsAt)) : '…'}`);
  return `${when}, ${what}${extra.length ? ` · ${extra.join(' · ')}` : ''}`;
}

/** "Başlamasına 45 dk", "Başlamasına 3 sa 20 dk", "Başlamasına 2 gün". */
export function startsInText(min: number | null | undefined): string | null {
  if (min === null || min === undefined) return null;
  if (min < 60) return translate('Başlamasına {min} dk', { min });
  if (min < 48 * 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? translate('Başlamasına {h} sa {m} dk', { h, m }) : translate('Başlamasına {h} sa', { h });
  }
  return translate('Başlamasına {n} gün', { n: Math.round(min / 1440) });
}

// ---- Şablonlar ----

export interface PromoTemplate {
  key: string;
  label: string;
  hint: string;
  draft(now?: Date, timezone?: string): PromoDraft;
}

export const PROMO_TEMPLATES: PromoTemplate[] = [
  {
    key: 'happy-hour',
    label: tx('Happy hour'),
    hint: tx('Hafta içi 17:00–19:00 arası seçtiğiniz ürünlerde %20.'),
    draft: () => ({ ...EMPTY_DRAFT, kind: 'HAPPY_HOUR', name: translate('Happy hour'), weekdays: [1, 2, 3, 4, 5], dailyStart: '17:00', dailyEnd: '19:00', effectType: 'PERCENT', effectValue: '20' }),
  },
  {
    key: 'timed',
    label: tx('Süreli indirim'),
    hint: tx('Bugünden başlayıp bir hafta süren %10 indirim.'),
    draft: (now = new Date(), timezone = DEFAULT_TZ) => {
      const start = zonedOf(now.toISOString(), timezone).date;
      const end = new Date(Date.parse(start) + 6 * 86_400_000).toISOString().slice(0, 10);
      return { ...EMPTY_DRAFT, kind: 'TIMED', name: translate('Süreli indirim'), startDate: trDate(start), endDate: trDate(end), effectType: 'PERCENT', effectValue: '10' };
    },
  },
  {
    key: 'campaign',
    label: tx('Kampanya (X alana Y indirimli)'),
    hint: tx('Tetikleyen ürünü (ör. burger) alana seçtiğiniz üründe (ör. içecek) %50.'),
    draft: () => ({ ...EMPTY_DRAFT, requiresPair: true, name: translate('Kampanya'), triggerQty: '1', effectType: 'PERCENT', effectValue: '50' }),
  },
  {
    key: 'buy3pay2',
    label: tx('3 al 2 öde'),
    hint: tx('Seçilen ürünlerden her 3 adette en ucuzu bedava.'),
    draft: () => ({ ...EMPTY_DRAFT, name: translate('3 al 2 öde'), effectType: 'BUY_X_PAY_Y', buyQty: '3', payQty: '2' }),
  },
  {
    key: 'manual',
    label: tx('Elle kampanya'),
    hint: tx('Kasiyerin adisyonda seçtiği kampanya: ör. 1 burger alana 1 içecek %50 (kural kurucuyla).'),
    draft: () => ({ ...EMPTY_DRAFT, name: translate('Menü kampanyası'), applyMode: 'MANUAL', effectType: 'CONDITIONS', conditions: [{ ...emptyCondition(1), title: translate('Burger alana içecek'), effectValue: '50' }] }),
  },
  {
    key: 'coupon',
    label: tx('Kupon'),
    hint: tx('Kodla uygulanan %10 indirim; 100 kullanımla sınırlı.'),
    draft: () => ({ ...EMPTY_DRAFT, name: translate('Hoş geldin kuponu'), applyMode: 'COUPON', couponCode: 'HOSGELDIN', usageLimit: '100', effectType: 'PERCENT', effectValue: '10' }),
  },
];
