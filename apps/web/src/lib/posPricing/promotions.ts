// Kaynak apps/api/src/pos/promotions.ts. Güncellemek için node apps/web/scripts/sync-pricing.mjs
/**
 * POS-4: tek promosyon motoru (saf mantık). Kampanya, happy hour ve süreli
 * indirim aynı modelin şablonlarıdır: koşul (kapsam, tetik, sepet tutarı,
 * sipariş türü, şube, müşteri) + zaman (tarih aralığı, haftanın günleri,
 * gece yarısını aşabilen günlük saat aralığı; şubenin saat diliminde) +
 * etki (yüzde, tutar, sabit fiyat, X al Y öde, ücretsiz ürün; kaleme ya da adisyona) +
 * öncelik ve birleştirilebilirlik.
 *
 * Kurallar:
 * - Promosyonlar önceliğe göre (büyük önce, eşitse ada göre) denenir.
 * - Elle indirimli ya da ikram kalem promosyon almaz (çifte indirim yok).
 * - Birleştirilemeyen promosyon, başka promosyon almış kaleme uygulanmaz;
 *   birleştirilemeyen bir promosyon almış kaleme de ikinci promosyon gelmez.
 * - Kalemin zamanı sipariş anıdır (`createdAt`): 18:55'te verilen içecek
 *   happy hour fiyatını korur. Adisyon kapsamlı promosyon şimdiki zamanla.
 * - Her promosyon için "neden uygulandı / neden uygulanmadı" açıklaması
 *   döner; adisyonda gösterilir.
 * - Otomatik promosyon onay kuralına düşmez (Kardo'daki gibi).
 *
 * POS-4b:
 * - Uygulama biçimi: AUTO (otomatik), MANUAL (personel adisyonda seçer),
 *   COUPON (kupon koduyla seçilir). MANUAL/COUPON yalnız seçildiyse
 *   değerlendirilir; seçili olup koşulu tutmayan da nedeniyle not alır.
 * - Kullanım sınırı: hakkı tutan adisyon sayısı sınıra ulaştıysa uygulanmaz.
 *   Müşteri başına sınır aynı sayımı müşterinin adisyonlarında yapar.
 * - Kampanya koşulları (Kardo "n birincil → m ikincil"): `effectType`
 *   CONDITIONS iken `conditions` dizisindeki her koşul ayrı değerlendirilir;
 *   her n birincil adet m ikincil adede (en ucuzdan) indirim kazandırır.
 * - Haftalık program (`schedule`): gün başına saat aralığı; doluysa
 *   weekdays/dailyStart/dailyEnd yerine geçer.
 */
import { allocate, lineTotal, moneyText } from './money';

export interface PromotionDef {
  id: string;
  name: string;
  active: boolean;
  priority: number;
  stackable: boolean;
  itemIds: string[];
  categoryIds: string[];
  triggerItemIds: string[];
  triggerCategoryIds: string[];
  triggerQty: number;
  minSubtotal: number | null;
  orderTypes: string[];
  branchIds: string[];
  requireCustomer: boolean;
  /** Yalnız bu müşteri türlerinde; boş: tür koşulu yok. */
  customerTypeIds?: string[];
  /** Yalnız bu sadakat üyelerinde (kişiye özel indirim); boş: üye koşulu yok. */
  memberIds?: string[];
  startsAt: Date | null;
  endsAt: Date | null;
  weekdays: number[];
  dailyStart: string | null;
  dailyEnd: string | null;
  effectType: string;
  effectValue: number;
  buyQty: number | null;
  payQty: number | null;
  scope: string;
  /** POS-4b: AUTO (varsayılan), MANUAL, COUPON. */
  applyMode?: string;
  /** POS-4b: toplam kullanım (ödenmiş adisyon) sınırı; boş: sınırsız. */
  usageLimit?: number | null;
  /** Müşteri başına sınır; gün boşsa tek sefer, doluysa son N günde. */
  customerLimit?: number | null;
  customerLimitDays?: number | null;
  /** POS-4b: kampanya koşulları (JSON; bkz. `PromoCondition`). */
  conditions?: unknown;
  /** POS-4b: haftalık program (JSON; bkz. `ScheduleSlot`). */
  schedule?: unknown;
  /** Kampanyanın açıldığı an. Otomatik kampanya, açılmadan önce verilmiş siparişe uygulanmaz. */
  createdAt?: Date | string | null;
}

export type ApplyMode = 'AUTO' | 'MANUAL' | 'COUPON';
export const APPLY_MODES: ApplyMode[] = ['AUTO', 'MANUAL', 'COUPON'];

/** Koşulun bir yanı: ürün ve/veya kategori ve adet. */
export interface PromoSide {
  qty: number;
  itemIds: string[];
  categoryIds: string[];
}
/** Kardo "kampanya koşulu": n birincil alana m ikincil indirimli. */
export interface PromoCondition {
  title: string;
  primary: PromoSide;
  secondary: PromoSide;
  effectType: 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE';
  effectValue: number;
}
/** Haftalık programın bir satırı: gün (1 = Pazartesi) ve saat aralığı; başı ve sonu aynıysa tüm gün. */
export interface ScheduleSlot {
  weekday: number;
  start: string;
  end: string;
}

/** Promosyon değerlendirmesinde kalem (üst kalem; alt ağacın brüt tutarıyla). */
export interface PromoLine {
  id: string;
  menuItemId: string | null;
  categoryId: string | null;
  quantity: number;
  /** Bir adedin (seçimleriyle) brüt fiyatı. */
  unitGross: number;
  /** Alt ağacın brüt tutarı. */
  gross: number;
  /** Sipariş anı. */
  at: Date;
  /** Elle indirim ya da ikram var: promosyon almaz. */
  excluded: boolean;
}

export interface PromoContext {
  /** Notlardaki tutarların para birimi; boşsa lira. */
  currency?: string;
  now: Date;
  timezone: string;
  orderType: string;
  branchId: string;
  hasCustomer: boolean;
  /** Müşterinin tanımlı türü; bilinmiyorsa türe bağlı kampanya uygulanmaz. */
  customerTypeId?: string | null;
  /** Müşterinin sadakat üyeliği; bilinmiyorsa kişiye özel kampanya uygulanmaz. */
  memberId?: string | null;
  /** POS-4b: adisyonda seçili (elle/kupon) promosyonlar. */
  selectedIds?: string[];
  /** POS-4b: promosyon → hakkı tutan adisyon sayısı (sınırlı olanlar için). */
  usage?: Map<string, number>;
  /** Promosyon → bu müşterinin kullanımı (müşteri başına sınırı olanlar için). */
  customerUsage?: Map<string, number>;
  /** Seçili kuponlardan kodu artık bu adisyonda olmayanlar. */
  lostCoupons?: string[];
  /** Kesintide yapılan işlem: hakkı doğrulanamayan otomatik promosyon uygulanmaz. */
  offline?: boolean;
  /** POS-4b: her promosyon için neden yaz (simülatör); yoksa otomatikte kapsam dışı sessizdir. */
  explainAll?: boolean;
}

export interface PromoNote {
  promotionId: string;
  name: string;
  applied: boolean;
  amount: number;
  /** Kullanıcıya açıklama ("Happy hour: 3 kalemde %20", "Saat dışında"). */
  text: string;
  /** POS-4b: uygulama biçimi ve adisyonda seçili mi. */
  scope?: string;
  mode?: ApplyMode;
  selected?: boolean;
  /** POS-4b: indirim alan adet (kullanım sayacı). */
  quantity?: number;
  /** Ücretsiz ürün kuponu: ikram raporunda da görünür. */
  free?: true;
  /** Yalnız kesinti yüzünden uygulanmadı. */
  offline?: true;
}

export interface PromoResult {
  /** Üst kalem → promosyon indirimi. */
  lines: Map<string, { amount: number; promotionId: string; name: string }>;
  /** Adisyon kapsamlı promosyon indirimi (kapsamdaki kalemlerin netinden). */
  ticket: { amount: number; promotionIds: string[]; names: string[] };
  notes: PromoNote[];
}

/** Yalnız belli müşterilere açık promosyon (tür ya da üye). */
export const isPersonal = (p: Pick<PromotionDef, 'customerTypeIds' | 'memberIds'>) => !!p.customerTypeIds?.length || !!p.memberIds?.length;
/** Hakkı ya da müşterisi yalnız sunucuda doğrulanan promosyon. */
export const isLimited = (p: Pick<PromotionDef, 'usageLimit' | 'customerLimit' | 'customerTypeIds' | 'memberIds'>) => p.usageLimit != null || p.customerLimit != null || isPersonal(p);
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHhmm(v: string | null | undefined): boolean {
  return !v || HHMM.test(v);
}

const fmts = new Map<string, Intl.DateTimeFormat>();
/** Saat dilimi başına önbellekli biçimleyici (sık çağrılıyor). */
function fmt(timezone: string, key: string, opts: Intl.DateTimeFormatOptions, locale = 'en-GB'): Intl.DateTimeFormat {
  const k = `${timezone}|${key}|${locale}`;
  let f = fmts.get(k);
  if (!f) fmts.set(k, (f = new Intl.DateTimeFormat(locale, { timeZone: timezone, ...opts })));
  return f;
}

/** Şubenin saat diliminde gün (1 = Pazartesi … 7 = Pazar) ve dakika. */
export function localClock(at: Date, timezone: string): { weekday: number; minutes: number } {
  const parts = fmt(timezone, 'clock', { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const map: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return { weekday: map[wd] ?? 1, minutes: h * 60 + m };
}

const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

/** JSON'dan haftalık program (bozuk satırlar atlanır). */
export function scheduleOf(p: { schedule?: unknown }): ScheduleSlot[] {
  if (!Array.isArray(p.schedule)) return [];
  return (p.schedule as ScheduleSlot[]).filter((s) => s && Number.isInteger(s.weekday) && s.weekday >= 1 && s.weekday <= 7 && HHMM.test(s.start) && HHMM.test(s.end));
}

/** JSON'dan kampanya koşulları (bozuk satırlar atlanır). */
export function conditionsOf(p: { conditions?: unknown }): PromoCondition[] {
  if (!Array.isArray(p.conditions)) return [];
  const side = (x: PromoSide | undefined) => !!x && Number.isInteger(x.qty) && x.qty >= 1 && Array.isArray(x.itemIds) && Array.isArray(x.categoryIds);
  return (p.conditions as PromoCondition[]).filter((c) => c && side(c.primary) && side(c.secondary) && typeof c.effectValue === 'number');
}

type TimeDef = Pick<PromotionDef, 'startsAt' | 'endsAt' | 'weekdays' | 'dailyStart' | 'dailyEnd'> & { schedule?: unknown };

/** Bir günün aralığı içinde mi; gece yarısını aşan aralıkta sabahki saatler önceki güne aittir. */
function inSlot(dayOk: (d: number) => boolean, weekday: number, minutes: number, start: string, end: string): boolean {
  const prevDay = weekday === 1 ? 7 : weekday - 1;
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return dayOk(weekday);
  if (s < e) return dayOk(weekday) && minutes >= s && minutes < e;
  if (minutes >= s) return dayOk(weekday);
  if (minutes < e) return dayOk(prevDay);
  return false;
}

/**
 * Promosyon bu anda geçerli mi. Gece yarısını aşan aralıkta (22:00–02:00)
 * gece yarısından sonraki saatler önceki günün programına aittir. POS-4b:
 * haftalık program doluysa gün ve günlük saat yerine geçer.
 */
export function activeAt(p: TimeDef, at: Date, timezone: string): boolean {
  if (p.startsAt && at < p.startsAt) return false;
  if (p.endsAt && at > p.endsAt) return false;
  const { weekday, minutes } = localClock(at, timezone);
  const slots = scheduleOf(p);
  if (slots.length) return slots.some((sl) => inSlot((d) => d === sl.weekday, weekday, minutes, sl.start, sl.end));
  const dayOk = (d: number) => !p.weekdays.length || p.weekdays.includes(d);
  if (!p.dailyStart || !p.dailyEnd) return dayOk(weekday);
  return inSlot(dayOk, weekday, minutes, p.dailyStart, p.dailyEnd);
}

// ---- POS-4b: yerel tarih/saat yardımcıları ----

/** Saat diliminin bu andaki UTC farkı (ms; İstanbul için +3 saat). */
function tzOffset(at: Date, timezone: string): number {
  const parts = fmt(timezone, 'full', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Yerel tarih + saat ("2026-12-14", "17:00") → UTC an. */
export function localToUtc(date: string, hhmm: string, timezone: string, extraMs = 0): Date {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))) + extraMs;
  let t = wall - tzOffset(new Date(wall), timezone);
  t = wall - tzOffset(new Date(t), timezone);
  return new Date(t);
}

/** Andaki yerel tarih ("YYYY-MM-DD"). */
export function localDate(at: Date, timezone: string): string {
  return fmt(timezone, 'date', { year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA').format(at);
}

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * POS-4b: tarih aralığı. Yalnız tarih ("2026-12-14") verilirse başlangıç o
 * günün başı, bitiş o günün sonu (şubenin saat diliminde): aynı gün başlayıp
 * biten aralık geçerlidir (Kardo bunu reddediyor). Saatli değer olduğu gibi.
 */
export function localDateRange(startsAt: string | null | undefined, endsAt: string | null | undefined, timezone: string): { startsAt: Date | null; endsAt: Date | null } {
  return {
    startsAt: !startsAt ? null : DATE_ONLY.test(startsAt) ? localToUtc(startsAt, '00:00', timezone) : new Date(startsAt),
    endsAt: !endsAt ? null : DATE_ONLY.test(endsAt) ? localToUtc(endsAt, '00:00', timezone, 86_400_000 - 1) : new Date(endsAt),
  };
}

/** Şu andan (dahil) sonraki ilk geçerli an (8 gün içinde; yoksa null). */
export function nextStart(p: TimeDef, now: Date, timezone: string): Date | null {
  if (p.endsAt && now > p.endsAt) return null;
  const base = p.startsAt && p.startsAt > now ? p.startsAt : now;
  if (activeAt(p, base, timezone)) return base;
  const slots = scheduleOf(p);
  const starts = slots.length ? slots.map((s) => s.start) : p.dailyStart ? [p.dailyStart] : ['00:00'];
  const day0 = localDate(base, timezone);
  const cands: Date[] = [];
  for (let i = 0; i <= 8; i++) for (const s of new Set(starts)) cands.push(localToUtc(addDays(day0, i), s, timezone));
  cands.sort((a, b) => a.getTime() - b.getTime());
  return cands.find((c) => c >= base && activeAt(p, c, timezone)) ?? null;
}

export type PromoStatus = 'ACTIVE' | 'SCHEDULED' | 'ENDED' | 'INACTIVE' | 'ARCHIVED';
export const PROMO_STATUS_LABEL: Record<PromoStatus, string> = { ACTIVE: 'Etkin', SCHEDULED: 'Zamanı gelmedi', ENDED: 'Bitti', INACTIVE: 'Pasif', ARCHIVED: 'Arşivde' };

/** POS-4b: liste durumu ve (zamanı gelmediyse) başlamasına kalan dakika. */
export function promoStatus(p: TimeDef & { active: boolean; archivedAt: Date | null }, now: Date, timezone: string): { status: PromoStatus; startsInMinutes: number | null } {
  if (p.archivedAt) return { status: 'ARCHIVED', startsInMinutes: null };
  if (!p.active) return { status: 'INACTIVE', startsInMinutes: null };
  if (p.endsAt && now > p.endsAt) return { status: 'ENDED', startsInMinutes: null };
  if (activeAt(p, now, timezone)) return { status: 'ACTIVE', startsInMinutes: null };
  const next = nextStart(p, now, timezone);
  if (!next && p.endsAt) return { status: 'ENDED', startsInMinutes: null };
  return { status: 'SCHEDULED', startsInMinutes: next ? Math.ceil((next.getTime() - now.getTime()) / 60_000) : null };
}

const DAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

/**
 * POS-4b: liste ve detayın ortak biçimleyicisi (şubenin/işletmenin saat
 * diliminde). Kardo'da liste 00:30, detay 00:00 gösteriyordu; bizde tek yer.
 */
export function formatPromoWindow(p: TimeDef, timezone: string): { period: string; hours: string; days: string } {
  const f = fmt(timezone, 'display', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'tr-TR');
  const one = (d: Date) => {
    const parts = f.formatToParts(d);
    const v = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    return `${v('day')} ${v('month')} ${v('year')} ${v('hour')}:${v('minute')}`;
  };
  const period = !p.startsAt && !p.endsAt ? 'Süresiz' : `${p.startsAt ? one(p.startsAt) : 'Hemen'} → ${p.endsAt ? one(p.endsAt) : 'Süresiz'}`;
  const slots = scheduleOf(p).sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  const range = (s: string, e: string) => (s === e ? 'tüm gün' : `${s}–${e}`);
  if (slots.length) return { period, hours: slots.map((s) => `${DAY_SHORT[s.weekday]} ${range(s.start, s.end)}`).join(' · '), days: [...new Set(slots.map((s) => DAY_SHORT[s.weekday]))].join(', ') };
  return { period, hours: p.dailyStart && p.dailyEnd ? range(p.dailyStart, p.dailyEnd) : 'Tüm gün', days: p.weekdays.length ? [...p.weekdays].sort().map((d) => DAY_SHORT[d]).join(', ') : 'Her gün' };
}

const matches = (l: PromoLine, itemIds: string[], categoryIds: string[]) =>
  (!itemIds.length && !categoryIds.length) || (!!l.menuItemId && itemIds.includes(l.menuItemId)) || (!!l.categoryId && categoryIds.includes(l.categoryId));
/** Koşul yanı: boş liste "hepsi" değildir (Kardo: en az bir ürün/kategori). */
const sideMatches = (l: PromoLine, s: PromoSide) => (!!l.menuItemId && s.itemIds.includes(l.menuItemId)) || (!!l.categoryId && s.categoryIds.includes(l.categoryId));

const ORDER_TYPE_LABEL: Record<string, string> = { DINE_IN: 'masa', TAKEAWAY: 'gel-al', DELIVERY: 'paket servis' };

/** Promosyon bu kaleme (ya da kapsamına) değiyor mu: elle kampanya seçimi için. */
export function promoTouches(p: PromotionDef, l: Pick<PromoLine, 'menuItemId' | 'categoryId'>): boolean {
  const line = { ...l } as PromoLine;
  const conds = p.effectType === 'CONDITIONS' ? conditionsOf(p) : [];
  if (conds.length) return conds.some((c) => sideMatches(line, c.primary) || sideMatches(line, c.secondary));
  const scoped = !!(p.itemIds.length || p.categoryIds.length) && matches(line, p.itemIds, p.categoryIds);
  const trig = !!(p.triggerItemIds.length || p.triggerCategoryIds.length) && matches(line, p.triggerItemIds, p.triggerCategoryIds);
  return scoped || trig || (!p.itemIds.length && !p.categoryIds.length);
}

interface Unit {
  key: string;
  lineId: string;
  price: number;
}
const unitsOf = (ls: PromoLine[]): Unit[] => ls.flatMap((l) => Array.from({ length: Math.max(0, Math.floor(l.quantity)) }, (_, i) => ({ key: `${l.id}#${i}`, lineId: l.id, price: l.unitGross })));

/**
 * Koşulu adisyona uygular: her turda en ucuz m ikincil adet ve (bunlardan
 * ayrı) n birincil adet ayrılır; yetmeyince durur. Birincil olarak önce
 * ikincil olmayan, sonra pahalı adetler kullanılır.
 */
function runCondition(c: PromoCondition, all: PromoLine[], free: PromoLine[], usedSecondary: Set<string>): Unit[] {
  const sec = unitsOf(free.filter((l) => sideMatches(l, c.secondary))).filter((u) => !usedSecondary.has(u.key)).sort((a, b) => a.price - b.price);
  const secKeys = new Set(unitsOf(all.filter((l) => sideMatches(l, c.secondary))).map((u) => u.key));
  const pri = unitsOf(all.filter((l) => sideMatches(l, c.primary))).sort((a, b) => Number(secKeys.has(a.key)) - Number(secKeys.has(b.key)) || b.price - a.price);
  const taken = new Set<string>();
  const out: Unit[] = [];
  for (;;) {
    const s = sec.filter((u) => !taken.has(u.key)).slice(0, c.secondary.qty);
    if (s.length < c.secondary.qty) break;
    const sk = new Set(s.map((u) => u.key));
    const p = pri.filter((u) => !taken.has(u.key) && !sk.has(u.key)).slice(0, c.primary.qty);
    if (p.length < c.primary.qty) break;
    for (const u of [...s, ...p]) taken.add(u.key);
    out.push(...s);
  }
  return out;
}

function unitDiscount(price: number, type: string, value: number): number {
  if (type === 'PERCENT') return Math.round((price * Math.min(value, 10_000)) / 10_000);
  if (type === 'AMOUNT') return Math.min(price, value);
  if (type === 'FIXED_PRICE') return Math.max(0, price - value);
  return 0;
}

export function applyPromotions(promos: PromotionDef[], lines: PromoLine[], ctx: PromoContext): PromoResult {
  const tl = (k: number) => moneyText(k, ctx.currency);
  const out: PromoResult = { lines: new Map(), ticket: { amount: 0, promotionIds: [], names: [] }, notes: [] };
  const taken = new Map<string, { stackable: boolean }>();
  let ticketLocked = false;
  // Birleşen kampanyalar aynı kuruşu iki kez kullanamaz.
  const ticketShares = new Map<string, number>();
  const remaining = (l: PromoLine) => l.gross - (out.lines.get(l.id)?.amount ?? 0) - (ticketShares.get(l.id) ?? 0);
  const available = (l: PromoLine, p: PromotionDef) => !l.excluded && (!taken.has(l.id) || (p.stackable && taken.get(l.id)!.stackable));
  const subtotal = lines.reduce((a, l) => a + l.gross, 0);
  const selected = new Set(ctx.selectedIds ?? []);
  const sorted = [...promos].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name, 'tr'));
  const qtyOf = (ids: Iterable<string>) => [...ids].reduce((a, id) => a + (lines.find((l) => l.id === id)?.quantity ?? 0), 0);
  for (const p of sorted) {
    const mode = (APPLY_MODES as string[]).includes(p.applyMode ?? '') ? (p.applyMode as ApplyMode) : 'AUTO';
    const isSelected = selected.has(p.id);
    if (mode !== 'AUTO' && !isSelected) continue;
    // Kesintide alınan sipariş kampanyadan önceyse kasa onu bilmeden tutar gösterip nakit aldı; sonradan
    // indirim yazılırsa adisyon o nakitle tutmaz. Elle ve kuponla uygulanan kampanyayı personel seçer.
    const live = (at: Date) => (mode !== 'AUTO' || !p.createdAt || at.getTime() >= new Date(p.createdAt).getTime()) && activeAt(p, at, ctx.timezone);
    // Seçili promosyon ve simülatör her durumda neden yazar; otomatikte kapsam dışı sessizdir.
    const loud = isSelected || !!ctx.explainAll;
    const note = (applied: boolean, amount: number, text: string, quantity = 0) =>
      out.notes.push({ promotionId: p.id, name: p.name, applied, amount, text, scope: p.scope, mode, selected: isSelected, ...(applied ? { quantity, ...(p.effectType === 'FREE_ITEM' ? { free: true as const } : {}) } : {}) });
    if (!p.active) {
      if (loud) note(false, 0, 'Promosyon kapalı (pasif ya da arşivde).');
      continue;
    }
    if (p.branchIds.length && !p.branchIds.includes(ctx.branchId)) {
      if (loud) note(false, 0, 'Bu şubede geçerli değil.');
      continue;
    }
    if (p.orderTypes.length && !p.orderTypes.includes(ctx.orderType)) {
      if (loud) note(false, 0, `Bu sipariş türünde geçerli değil (yalnız ${p.orderTypes.map((o) => ORDER_TYPE_LABEL[o] ?? o).join(', ')}).`);
      continue;
    }
    const conds = p.effectType === 'CONDITIONS' ? conditionsOf(p) : [];
    const scoped = conds.length ? lines.filter((l) => conds.some((c) => sideMatches(l, c.primary) || sideMatches(l, c.secondary))) : lines.filter((l) => matches(l, p.itemIds, p.categoryIds));
    if (!scoped.length) {
      if (loud) note(false, 0, 'Adisyonda kapsamdaki ürün yok.');
      continue;
    }
    const stranger = !!p.memberIds?.length && !p.memberIds.includes(ctx.memberId ?? '');
    // Başkasına tanımlı kampanyanın adı her adisyonda görünmez.
    if (stranger && !loud) continue;
    if (ctx.offline && mode === 'AUTO' && isLimited(p)) {
      out.notes.push({ promotionId: p.id, name: p.name, applied: false, amount: 0, text: 'Bağlantı yokken uygulanmaz: kullanım hakkı doğrulanamıyor.', scope: p.scope, mode, selected: false, offline: true });
      continue;
    }
    if (ctx.lostCoupons?.includes(p.id)) {
      note(false, 0, 'Kupon kodunun süresi doldu; başka adisyonda kullanıldı ya da iptal edildi.');
      continue;
    }
    const used = ctx.usage?.get(p.id) ?? 0;
    if (p.usageLimit != null && used >= p.usageLimit) {
      note(false, 0, `Kullanım sınırı doldu (${used}/${p.usageLimit}).`);
      continue;
    }
    if ((p.requireCustomer || isPersonal(p)) && !ctx.hasCustomer) {
      note(false, 0, 'Müşteri (sadakat) tanımlı adisyonda geçerli.');
      continue;
    }
    if (p.customerTypeIds?.length && !p.customerTypeIds.includes(ctx.customerTypeId ?? '')) {
      note(false, 0, 'Bu müşteri türünde geçerli değil.');
      continue;
    }
    if (stranger) {
      note(false, 0, 'Bu müşteriye tanımlı değil.');
      continue;
    }
    if (p.customerLimit != null) {
      const mine = ctx.customerUsage?.get(p.id) ?? 0;
      if (!ctx.hasCustomer || mine >= p.customerLimit) {
        note(false, 0, !ctx.hasCustomer
          ? 'Müşteri başına sınırlı: adisyona müşteri ekleyin.'
          : `Bu müşteri ${p.customerLimitDays ? `son ${p.customerLimitDays} günde ` : ''}hakkını kullandı (${mine}/${p.customerLimit}).`);
        continue;
      }
    }
    if (p.minSubtotal && subtotal < p.minSubtotal) {
      note(false, 0, `Sepet ${tl(p.minSubtotal)} ve üstünde geçerli (şu an ${tl(subtotal)}).`);
      continue;
    }
    if (!conds.length && (p.triggerItemIds.length || p.triggerCategoryIds.length)) {
      const trig = lines.filter((l) => matches(l, p.triggerItemIds, p.triggerCategoryIds)).reduce((a, l) => a + l.quantity, 0);
      if (trig < Math.max(1, p.triggerQty)) {
        note(false, 0, `Tetikleyen üründen en az ${Math.max(1, p.triggerQty)} adet gerekir.`);
        continue;
      }
    }
    if (p.scope === 'TICKET' && !conds.length) {
      if (!live(ctx.now)) {
        note(false, 0, 'Geçerli saat ya da gün dışında.');
        continue;
      }
      if (ticketLocked || (!p.stackable && out.ticket.amount > 0)) {
        note(false, 0, 'Birleştirilemez: adisyonda daha öncelikli bir promosyon uygulandı.');
        continue;
      }
      const baseLines = scoped.filter((l) => available(l, p) && remaining(l) > 0);
      const base = baseLines.reduce((a, l) => a + remaining(l), 0);
      const amount = p.effectType === 'PERCENT' ? Math.round((base * Math.min(p.effectValue, 10_000)) / 10_000) : p.effectType === 'AMOUNT' ? Math.min(base, p.effectValue) : 0;
      if (amount <= 0) {
        note(false, 0, 'Uygulanacak tutar yok (kalemler indirimli ya da ikram).');
        continue;
      }
      const shares = allocate(amount, baseLines.map(remaining));
      baseLines.forEach((l, i) => {
        if (!shares[i]) return;
        ticketShares.set(l.id, (ticketShares.get(l.id) ?? 0) + shares[i]);
        taken.set(l.id, { stackable: p.stackable });
      });
      out.ticket.amount += amount;
      out.ticket.promotionIds.push(p.id);
      out.ticket.names.push(p.name);
      if (!p.stackable) ticketLocked = true;
      note(true, amount, `Adisyona ${tl(amount)} indirim.`, qtyOf(baseLines.map((l) => l.id)));
      continue;
    }
    // Kalem kapsamlı: sipariş anında geçerli, elle indirimsiz, birleştirme kuralına uyan kalemler.
    const targets = conds.length ? scoped.filter(l => conds.some(c => sideMatches(l, c.secondary))) : scoped;
    if (!targets.length) {
      note(false, 0, 'İndirim uygulanacak ürün adisyonda yok.');
      continue;
    }
    const timed = targets.filter(l => live(l.at));
    if (!timed.length) {
      note(false, 0, 'Kalemlerin sipariş saati geçerli saat ya da gün dışında.');
      continue;
    }
    const free = timed.filter((l) => available(l, p) && remaining(l) > 0);
    if (!free.length) {
      note(false, 0, timed.every((l) => l.excluded) ? 'Kalemlerde elle indirim ya da ikram var.' : 'Birleştirilemez: kalemlere daha öncelikli bir promosyon uygulandı.');
      continue;
    }
    const amounts = new Map<string, number>();
    let units = 0;
    if (conds.length) {
      // Kampanya koşulları: her koşul ayrı; bir adet tek koşulda indirim alır.
      const usedSecondary = new Set<string>();
      const missing: string[] = [];
      for (const c of conds) {
        const won = runCondition(c, lines, free, usedSecondary);
        if (!won.length) missing.push(`"${c.title}" için en az ${c.primary.qty} birincil ve ${c.secondary.qty} ikincil ürün gerekir`);
        for (const u of won) {
          usedSecondary.add(u.key);
          const a = unitDiscount(u.price, c.effectType, c.effectValue);
          if (a > 0) {
            amounts.set(u.lineId, (amounts.get(u.lineId) ?? 0) + a);
            units++;
          }
        }
      }
      if (!amounts.size) {
        note(false, 0, `${missing.join('; ') || 'Koşul sağlanmadı'}.`);
        continue;
      }
    } else if (p.effectType === 'BUY_X_PAY_Y') {
      const buy = p.buyQty ?? 0;
      const pay = p.payQty ?? 0;
      if (buy < 2 || pay < 1 || pay >= buy) continue;
      // Adetler birim fiyata göre sıralanır; her "buy" adette en ucuz (buy − pay) adet bedava.
      const all: { id: string; price: number }[] = [];
      for (const l of free) for (let i = 0; i < Math.floor(l.quantity); i++) all.push({ id: l.id, price: l.unitGross });
      const freeCount = Math.floor(all.length / buy) * (buy - pay);
      all.sort((a, b) => a.price - b.price);
      for (const u of all.slice(0, freeCount)) amounts.set(u.id, (amounts.get(u.id) ?? 0) + u.price);
      if (!freeCount) {
        note(false, 0, `${buy} al ${pay} öde için en az ${buy} adet gerekir.`);
        continue;
      }
      units = freeCount;
    } else if (p.effectType === 'FREE_ITEM') {
      // Kapsamdaki en ucuz tek adet ücretsiz.
      const [unit] = unitsOf(free).sort((a, b) => a.price - b.price);
      if (!unit) {
        note(false, 0, 'Ücretsiz ürün için en az 1 adet gerekir.');
        continue;
      }
      amounts.set(unit.lineId, unit.price);
      units = 1;
    } else {
      for (const l of free) {
        const base = remaining(l);
        let a = 0;
        if (p.effectType === 'PERCENT') a = Math.round((base * Math.min(p.effectValue, 10_000)) / 10_000);
        else if (p.effectType === 'AMOUNT') a = Math.min(base, Math.round(p.effectValue * l.quantity));
        else if (p.effectType === 'FIXED_PRICE') a = Math.max(0, base - lineTotal(p.effectValue, l.quantity));
        if (a > 0) amounts.set(l.id, a);
      }
      units = qtyOf(amounts.keys());
    }
    let total = 0;
    for (const l of free) {
      const id = l.id;
      const a = Math.min(amounts.get(id) ?? 0, remaining(l));
      if (a <= 0) continue;
      const prev = out.lines.get(id);
      // İkram raporu bedava ürünü satırın kimliğinden tanır: birleşen kampanya onu değiştirmez.
      const freeItem = prev && promos.some((x) => x.id === prev.promotionId && x.effectType === 'FREE_ITEM');
      out.lines.set(id, { amount: (prev?.amount ?? 0) + a, promotionId: freeItem ? prev.promotionId : p.id, name: prev ? `${prev.name} + ${p.name}` : p.name });
      taken.set(id, { stackable: p.stackable && (taken.get(id)?.stackable ?? true) });
      total += a;
    }
    if (total > 0) note(true, total, `${amounts.size} kalemde ${tl(total)} indirim.`, units);
    else note(false, 0, 'Uygulanacak tutar yok.');
  }
  return out;
}
