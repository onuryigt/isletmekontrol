/**
 * POS-4: tek promosyon motoru (saf mantık). Kampanya, happy hour ve süreli
 * indirim aynı modelin şablonlarıdır: koşul (kapsam, tetik, sepet tutarı,
 * sipariş türü, şube, müşteri) + zaman (tarih aralığı, haftanın günleri,
 * gece yarısını aşabilen günlük saat aralığı; şubenin saat diliminde) +
 * etki (yüzde, tutar, sabit fiyat, X al Y öde; kaleme ya da adisyona) +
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
 */
import { lineTotal } from './money';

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
  now: Date;
  timezone: string;
  orderType: string;
  branchId: string;
  hasCustomer: boolean;
}

export interface PromoNote {
  promotionId: string;
  name: string;
  applied: boolean;
  amount: number;
  /** Kullanıcıya açıklama ("Happy hour: 3 kalemde %20", "Saat dışında"). */
  text: string;
}

export interface PromoResult {
  /** Üst kalem → promosyon indirimi. */
  lines: Map<string, { amount: number; promotionId: string; name: string }>;
  /** Adisyon kapsamlı promosyon indirimi (kapsamdaki kalemlerin netinden). */
  ticket: { amount: number; promotionIds: string[]; names: string[] };
  notes: PromoNote[];
}

const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHhmm(v: string | null | undefined): boolean {
  return !v || HHMM.test(v);
}

/** Şubenin saat diliminde gün (1 = Pazartesi … 7 = Pazar) ve dakika. */
export function localClock(at: Date, timezone: string): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const map: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return { weekday: map[wd] ?? 1, minutes: h * 60 + m };
}

const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

/**
 * Promosyon bu anda geçerli mi. Gece yarısını aşan aralıkta (22:00–02:00)
 * gece yarısından sonraki saatler önceki günün programına aittir.
 */
export function activeAt(p: Pick<PromotionDef, 'startsAt' | 'endsAt' | 'weekdays' | 'dailyStart' | 'dailyEnd'>, at: Date, timezone: string): boolean {
  if (p.startsAt && at < p.startsAt) return false;
  if (p.endsAt && at > p.endsAt) return false;
  const { weekday, minutes } = localClock(at, timezone);
  const prevDay = weekday === 1 ? 7 : weekday - 1;
  const dayOk = (d: number) => !p.weekdays.length || p.weekdays.includes(d);
  if (!p.dailyStart || !p.dailyEnd) return dayOk(weekday);
  const s = toMin(p.dailyStart);
  const e = toMin(p.dailyEnd);
  if (s === e) return dayOk(weekday);
  if (s < e) return dayOk(weekday) && minutes >= s && minutes < e;
  // Gece yarısını aşan aralık.
  if (minutes >= s) return dayOk(weekday);
  if (minutes < e) return dayOk(prevDay);
  return false;
}

const matches = (l: PromoLine, itemIds: string[], categoryIds: string[]) =>
  (!itemIds.length && !categoryIds.length) || (!!l.menuItemId && itemIds.includes(l.menuItemId)) || (!!l.categoryId && categoryIds.includes(l.categoryId));

export function applyPromotions(promos: PromotionDef[], lines: PromoLine[], ctx: PromoContext): PromoResult {
  const out: PromoResult = { lines: new Map(), ticket: { amount: 0, promotionIds: [], names: [] }, notes: [] };
  const taken = new Map<string, { stackable: boolean }>();
  let ticketLocked = false;
  const subtotal = lines.reduce((a, l) => a + l.gross, 0);
  const sorted = [...promos].filter((p) => p.active).sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name, 'tr'));
  for (const p of sorted) {
    const note = (applied: boolean, amount: number, text: string) => out.notes.push({ promotionId: p.id, name: p.name, applied, amount, text });
    if (p.branchIds.length && !p.branchIds.includes(ctx.branchId)) continue;
    if (p.orderTypes.length && !p.orderTypes.includes(ctx.orderType)) continue;
    const scoped = lines.filter((l) => matches(l, p.itemIds, p.categoryIds));
    if (!scoped.length) continue;
    if (p.requireCustomer && !ctx.hasCustomer) {
      note(false, 0, 'Müşteri (sadakat) tanımlı adisyonda geçerli.');
      continue;
    }
    if (p.minSubtotal && subtotal < p.minSubtotal) {
      note(false, 0, `Sepet ${tl(p.minSubtotal)} ve üstünde geçerli (şu an ${tl(subtotal)}).`);
      continue;
    }
    if (p.triggerItemIds.length || p.triggerCategoryIds.length) {
      const trig = lines.filter((l) => matches(l, p.triggerItemIds, p.triggerCategoryIds)).reduce((a, l) => a + l.quantity, 0);
      if (trig < Math.max(1, p.triggerQty)) {
        note(false, 0, `Tetikleyen üründen en az ${Math.max(1, p.triggerQty)} adet gerekir.`);
        continue;
      }
    }
    if (p.scope === 'TICKET') {
      if (!activeAt(p, ctx.now, ctx.timezone)) {
        note(false, 0, 'Geçerli saat ya da gün dışında.');
        continue;
      }
      if (ticketLocked || (!p.stackable && out.ticket.amount > 0)) {
        note(false, 0, 'Birleştirilemez: adisyonda daha öncelikli bir promosyon uygulandı.');
        continue;
      }
      const base = scoped.filter((l) => !l.excluded && !out.lines.has(l.id)).reduce((a, l) => a + l.gross, 0);
      const amount = p.effectType === 'PERCENT' ? Math.round((base * Math.min(p.effectValue, 10_000)) / 10_000) : p.effectType === 'AMOUNT' ? Math.min(base, p.effectValue) : 0;
      if (amount <= 0) {
        note(false, 0, 'Uygulanacak tutar yok (kalemler indirimli ya da ikram).');
        continue;
      }
      out.ticket.amount += amount;
      out.ticket.promotionIds.push(p.id);
      out.ticket.names.push(p.name);
      if (!p.stackable) ticketLocked = true;
      note(true, amount, `Adisyona ${tl(amount)} indirim.`);
      continue;
    }
    // Kalem kapsamlı: sipariş anında geçerli, elle indirimsiz, birleştirme kuralına uyan kalemler.
    const timed = scoped.filter((l) => activeAt(p, l.at, ctx.timezone));
    if (!timed.length) {
      note(false, 0, 'Kalemlerin sipariş saati geçerli saat ya da gün dışında.');
      continue;
    }
    const free = timed.filter((l) => !l.excluded && (!taken.has(l.id) || (p.stackable && taken.get(l.id)!.stackable)));
    if (!free.length) {
      note(false, 0, timed.every((l) => l.excluded) ? 'Kalemlerde elle indirim ya da ikram var.' : 'Birleştirilemez: kalemlere daha öncelikli bir promosyon uygulandı.');
      continue;
    }
    const amounts = new Map<string, number>();
    if (p.effectType === 'BUY_X_PAY_Y') {
      const buy = p.buyQty ?? 0;
      const pay = p.payQty ?? 0;
      if (buy < 2 || pay < 1 || pay >= buy) continue;
      // Adetler birim fiyata göre sıralanır; her "buy" adette en ucuz (buy − pay) adet bedava.
      const units: { id: string; price: number }[] = [];
      for (const l of free) for (let i = 0; i < Math.floor(l.quantity); i++) units.push({ id: l.id, price: l.unitGross });
      const freeCount = Math.floor(units.length / buy) * (buy - pay);
      units.sort((a, b) => a.price - b.price);
      for (const u of units.slice(0, freeCount)) amounts.set(u.id, (amounts.get(u.id) ?? 0) + u.price);
      if (!freeCount) {
        note(false, 0, `${buy} al ${pay} öde için en az ${buy} adet gerekir.`);
        continue;
      }
    } else {
      for (const l of free) {
        const prior = out.lines.get(l.id)?.amount ?? 0;
        const base = l.gross - prior;
        let a = 0;
        if (p.effectType === 'PERCENT') a = Math.round((base * Math.min(p.effectValue, 10_000)) / 10_000);
        else if (p.effectType === 'AMOUNT') a = Math.min(base, Math.round(p.effectValue * l.quantity));
        else if (p.effectType === 'FIXED_PRICE') a = Math.max(0, base - lineTotal(p.effectValue, l.quantity));
        if (a > 0) amounts.set(l.id, a);
      }
    }
    let total = 0;
    for (const [id, a] of amounts) {
      const prev = out.lines.get(id);
      out.lines.set(id, { amount: (prev?.amount ?? 0) + a, promotionId: p.id, name: prev ? `${prev.name} + ${p.name}` : p.name });
      taken.set(id, { stackable: p.stackable && (taken.get(id)?.stackable ?? true) });
      total += a;
    }
    if (total > 0) note(true, total, `${amounts.size} kalemde ${tl(total)} indirim.`);
    else note(false, 0, 'Uygulanacak tutar yok.');
  }
  return out;
}
