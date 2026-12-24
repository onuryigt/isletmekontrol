/**
 * Şubenin ürün talebinde sipariş kuralları (saf hesap, veritabanına
 * dokunmaz). Kural tedarik deposunundur: teslim günleri, son sipariş saati,
 * en düşük tutar ve koli katı. Gün ve saat talep eden şubenin saat
 * dilimindedir. `BLOCK` kipinde uymayan talep yazılmaz, `WARN` kipinde uyarı
 * talebin üstünde kalır.
 */
import { Prisma } from '@prisma/client';

import { addDays, formatHm, localClock, zonedInstant } from '../common/clock';
import { t, type Lang } from '../i18n/dictionary';
import { moneyUnit } from '../pos/printing/money-unit';
import { convertQuantity, Dec, formatQty, ZERO } from './stock';
import type { UnitRow } from './stock-common';

export const RULE_MODES = ['WARN', 'BLOCK'] as const;
export type RuleMode = (typeof RULE_MODES)[number];

export interface OrderRule {
  mode: RuleMode;
  /** 1 = Pazartesi … 7 = Pazar. Boş: her gün. */
  weekdays: number[];
  /** Son saat teslim gününden kaç gün önce. */
  leadDays: number;
  /** Son sipariş saati (gün başından dakika). Boş: o günün sonu. */
  cutoffMinute: number | null;
  /** Kuruş, KDV hariç. */
  minAmount: number | null;
}

export interface OrderLine {
  productId: string;
  productName: string;
  quantity: Dec;
  unit: UnitRow;
  stockUnit: UnitRow;
  /** Stok birimi başına kuruş; bilinmiyorsa boş. */
  cost: Dec | null;
  /** Koli miktarı (stok birimiyle); yoksa boş. */
  pack: Dec | null;
}

export type Violation = { blocking: boolean } & (
  | { code: 'DELIVERY_DAY'; neededDate: string; nextDate: string }
  | { code: 'CUTOFF'; neededDate: string; cutoffAt: string; cutoffLocal: string; nextDate: string }
  /** `amount` boş: maliyeti olmayan ürün var ya da okuyan maliyeti görmüyor. */
  | { code: 'MIN_AMOUNT'; minAmount: number; amount: number | null; unpricedCount: number; currency: string }
  | { code: 'PACK'; productId: string; productName: string; quantity: number; unit: string; packQuantity: number; packUnit: string; suggestedQuantity: number }
);

export const isoWeekday = (day: string): number => ((new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7) + 1;

const DAY_MINUTES = 1440;

/** Teslim gününün son sipariş anı (bu an ve sonrası geçtir). */
export const cutoffAt = (rule: OrderRule, day: string, tz: string): Date => zonedInstant(addDays(day, -rule.leadDays), rule.cutoffMinute ?? DAY_MINUTES, tz);

const delivers = (rule: OrderRule, day: string) => !rule.weekdays.length || rule.weekdays.includes(isoWeekday(day));

/** Şimdi verilecek siparişin yetişeceği ilk `count` teslim günü. */
export function deliveryDays(rule: OrderRule, now: Date, tz: string, count: number): { date: string; cutoffAt: string }[] {
  const out: { date: string; cutoffAt: string }[] = [];
  let day = localClock(now, tz).day;
  // Haftanın en az bir günü teslim günüdür: bu sınırdan önce hep dolar.
  for (let i = 0; i <= rule.leadDays + 7 * (count + 1) && out.length < count; i++, day = addDays(day, 1)) {
    if (!delivers(rule, day)) continue;
    const at = cutoffAt(rule, day, tz);
    if (now.getTime() < at.getTime()) out.push({ date: day, cutoffAt: at.toISOString() });
  }
  return out;
}

/** Kural bir takvim koyuyor mu? Koymuyorsa boş bırakılan gün boş kalır. */
export const hasCalendar = (rule: OrderRule) => rule.weekdays.length > 0 || rule.cutoffMinute !== null || rule.leadDays > 0;

export interface OrderCheck {
  /** Talebe yazılacak gün: verilen, yoksa takvimdeki ilk uygun gün. */
  neededDate: string | null;
  amount: number;
  unpricedCount: number;
  violations: Violation[];
}

/** Satırın koliye yuvarlanmış miktarı, satırın birimiyle (yukarı). */
function toPack(l: OrderLine, base: Dec): Dec {
  const up = base.div(l.pack!).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).mul(l.pack!);
  return convertQuantity(up, l.stockUnit, l.unit);
}

export function checkOrder(rule: OrderRule | null, input: { neededDate: string | null; now: Date; tz: string; currency: string; lines: readonly OrderLine[] }): OrderCheck {
  const bases = input.lines.map((l) => convertQuantity(l.quantity, l.unit, l.stockUnit));
  const amount = Number(input.lines.reduce((s, l, i) => s.plus(l.cost ? bases[i].mul(l.cost) : ZERO), ZERO).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));
  const unpricedCount = input.lines.filter((l) => !l.cost).length;
  if (!rule) return { neededDate: input.neededDate, amount, unpricedCount, violations: [] };
  const blocking = rule.mode === 'BLOCK';
  const violations: Violation[] = [];
  let neededDate = input.neededDate;
  if (hasCalendar(rule)) {
    const next = deliveryDays(rule, input.now, input.tz, 1)[0].date;
    if (!neededDate) neededDate = next;
    else {
      if (!delivers(rule, neededDate)) violations.push({ code: 'DELIVERY_DAY', blocking, neededDate, nextDate: next });
      const at = cutoffAt(rule, neededDate, input.tz);
      if (input.now.getTime() >= at.getTime()) {
        const cutoffLocal = `${addDays(neededDate, -rule.leadDays)} ${rule.cutoffMinute === null ? '24:00' : formatHm(rule.cutoffMinute)}`;
        violations.push({ code: 'CUTOFF', blocking, neededDate, cutoffAt: at.toISOString(), cutoffLocal, nextDate: next });
      }
    }
  }
  // Maliyeti bilinmeyen ürün varken tutarın gerçekten düşük olduğu söylenemez: uyarılır, engellenmez.
  if (rule.minAmount !== null && amount < rule.minAmount) violations.push({ code: 'MIN_AMOUNT', blocking: blocking && !unpricedCount, minAmount: rule.minAmount, amount: unpricedCount ? null : amount, unpricedCount, currency: input.currency });
  input.lines.forEach((l, i) => {
    if (!l.pack || bases[i].mod(l.pack).isZero()) return;
    violations.push({
      code: 'PACK', blocking, productId: l.productId, productName: l.productName, quantity: Number(l.quantity), unit: l.unit.abbreviation,
      packQuantity: Number(l.pack), packUnit: l.stockUnit.abbreviation, suggestedQuantity: Number(toPack(l, bases[i])),
    });
  });
  return { neededDate, amount, unpricedCount, violations };
}

const trDay = (day: string) => day.split('-').reverse().join('.');
const money = (minor: number, currency: string) => `${(minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneyUnit(currency)}`;

export function violationText(lang: Lang, v: Violation): string {
  switch (v.code) {
    case 'DELIVERY_DAY':
      return t(lang, '{gun} teslim günü değil. İlk uygun teslim günü: {sonraki}.', { gun: trDay(v.neededDate), sonraki: trDay(v.nextDate) });
    case 'CUTOFF': {
      const [day, hour] = v.cutoffLocal.split(' ');
      return t(lang, '{gun} teslimi için son sipariş saati ({kesim}) geçti. İlk uygun teslim günü: {sonraki}.', { gun: trDay(v.neededDate), kesim: `${trDay(day)} ${hour}`, sonraki: trDay(v.nextDate) });
    }
    case 'MIN_AMOUNT':
      if (v.amount !== null) return t(lang, 'Talebin tutarı {tutar}; en düşük tutar {enaz}.', { tutar: money(v.amount, v.currency), enaz: money(v.minAmount, v.currency) });
      if (v.unpricedCount) return t(lang, 'Talebin tutarı en düşük tutarın ({enaz}) altında olabilir: {sayi} ürünün maliyeti bilinmiyor.', { enaz: money(v.minAmount, v.currency), sayi: v.unpricedCount });
      return t(lang, 'Talebin tutarı en düşük tutarın ({enaz}) altında.', { enaz: money(v.minAmount, v.currency) });
    case 'PACK':
      return t(lang, '{urun}: {miktar} {birim} koli katı değil (koli {koli} {kolibirim}). En yakın uygun miktar: {oneri} {birim}.', {
        urun: v.productName, miktar: formatQty(v.quantity), birim: v.unit, koli: formatQty(v.packQuantity), kolibirim: v.packUnit, oneri: formatQty(v.suggestedQuantity),
      });
  }
}

/** Yanıttaki uyarı: okuyanın dilinde cümlesiyle; maliyeti görmeyene tutarsız. */
export function violationView(lang: Lang, v: Violation, seesCost: boolean) {
  const shown: Violation = v.code === 'MIN_AMOUNT' && !seesCost ? { ...v, amount: null } : v;
  return { ...shown, message: violationText(lang, shown) };
}
