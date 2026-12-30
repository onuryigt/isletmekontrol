/**
 * Kural tabanlı vardiya önerisi (56. aşama, saf mantık).
 *
 * Seçilen şube ve hafta için taslak vardiyalar çıkarır. Yapay zekâ
 * kullanmaz; aynı girdiye her zaman aynı öneriyi verir. Sıra:
 *
 * 1. **Kadro açığı:** şubenin kadro kurallarında (en az N kişi) planlanmış
 *    vardiyalarla karşılanmayan her saat aralığı için, aralığı en iyi örten
 *    hazır vardiya (yoksa kuralın kendi saatleri) seçilir ve uygun kişiye
 *    yazılır.
 * 2. **Haftalık hedef:** kadro açığı kapandıktan sonra haftalık hedef süresi
 *    (kişi kartı ya da rol) dolmamış kişilere, çalışabildiği günlerde hazır
 *    vardiya eklenir.
 *
 * Bir kişi yalnızca şu koşullarla aday olur (hepsi kesin):
 *  - o gün onaylı izinde değil, aynı saatlerde başka vardiyası yok;
 *  - bildirdiği müsaitliğe aykırı değil;
 *  - çalışabildiği günlerden biri (kişi/rol sınırı);
 *  - en az dinlenme ve üst üste en fazla gün kuralına uyuyor (işletme kuralı,
 *    kişi/rol sınırıyla daraltılmış);
 *  - haftalık ve günlük en fazla süreyi aşmıyor.
 * Adaylar arasında: haftalık hedefine en uzak olan, ana istasyonu uyan, bu
 * hafta en az çalışan önce gelir (eşitlikte ada göre).
 */
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { labelText } from '../i18n/label-text';
import type { Vars } from '../i18n/msg';
import { zonedInstant } from '../common/clock';
import { addDays, checkAvailability, isoWeekday, localParts, SlotLike, WEEKDAY_LONG } from './availability';
import { EffectiveLimits, worksOnWeekday } from './planning-limits';
import { clockOf, consecutiveRun, headcountIn, StaffingRuleLike } from './planning-rules';

export interface SuggestSlot {
  /** Hazır vardiya kimliği; kural saatlerinden türetildiyse null. */
  quickShiftId: string | null;
  name: string;
  startMinute: number;
  /** Başlangıçtan küçükse ertesi gün biter. */
  endMinute: number;
  stationId: string | null;
}

export interface SuggestPerson {
  membershipId: string;
  name: string;
  limits: EffectiveLimits;
  /** Kişinin bütün şubelerdeki vardiyaları (haftanın ±8 günü). */
  shifts: { startsAt: Date; endsAt: Date }[];
  /** Onaylı izinler; saatlik izinde dakikalar dolu. */
  leaves: { startDate: Date; endDate: Date; startMinute?: number | null; endMinute?: number | null }[];
  availability: SlotLike[];
}

export interface SuggestInput {
  weekStart: string;
  timeZone: string;
  slots: SuggestSlot[];
  staffing: StaffingRuleLike[];
  people: SuggestPerson[];
  /** Şubenin bu haftaki vardiyaları (kadro sayımı için). */
  branchShifts: { membershipId: string; startsAt: Date; endsAt: Date }[];
  stationNames?: Map<string, string>;
  /** Haftalık hedefleri de doldur (varsayılan açık). */
  fillTargets?: boolean;
  /** Geçmişe vardiya önerilmez. */
  now?: Date;
}

export interface SuggestItem {
  key: string;
  membershipId: string;
  personName: string;
  day: string;
  weekday: number;
  startsAt: Date;
  endsAt: Date;
  minutes: number;
  quickShiftId: string | null;
  label: string;
  stationId: string | null;
  stationName: string | null;
  /** Neden bu öneri (kurallardan çıkan kısa gerekçeler). */
  reasons: string[];
  kind: 'STAFFING' | 'TARGET';
  ruleId: string | null;
}

export interface SuggestGap {
  ruleId: string;
  day: string;
  start: string;
  end: string;
  required: number;
  planned: number;
  message: string;
}

export interface SuggestPersonSummary {
  membershipId: string;
  personName: string;
  plannedMinutes: number;
  suggestedMinutes: number;
  targetMinutes: number | null;
  limitMinutes: number | null;
}

export interface SuggestResult {
  weekStart: string;
  items: SuggestItem[];
  /** Öneriden sonra da kapanmayan kadro açıkları. */
  uncovered: SuggestGap[];
  people: SuggestPersonSummary[];
  /** Adayın neden elendiğine dair sayılar (açıklama için). */
  skipped: Record<string, number>;
}

const MIN = 60_000;
const minutesOf = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / MIN);

/** Hazır vardiyanın o günkü an aralığı. */
export function slotInstant(slot: Pick<SuggestSlot, 'startMinute' | 'endMinute'>, day: string, timeZone: string): { startsAt: Date; endsAt: Date } {
  const startsAt = zonedInstant(day, slot.startMinute, timeZone);
  const endDay = slot.endMinute <= slot.startMinute ? addDays(day, 1) : day;
  return { startsAt, endsAt: zonedInstant(endDay, slot.endMinute, timeZone) };
}

/** Kural penceresini en iyi örten hazır vardiya: tam örten ve en kısa; yoksa en çok örten. */
export function bestSlot(slots: SuggestSlot[], window: { from: Date; to: Date }, day: string, timeZone: string): SuggestSlot | null {
  let best: { slot: SuggestSlot; full: boolean; overlap: number; length: number } | null = null;
  for (const slot of slots) {
    const { startsAt, endsAt } = slotInstant(slot, day, timeZone);
    const overlap = Math.max(0, Math.min(endsAt.getTime(), window.to.getTime()) - Math.max(startsAt.getTime(), window.from.getTime()));
    if (overlap <= 0) continue;
    const full = startsAt <= window.from && endsAt >= window.to;
    const length = endsAt.getTime() - startsAt.getTime();
    const better = !best || (full && !best.full) || (full === best.full && (full ? length < best.length : overlap > best.overlap || (overlap === best.overlap && length < best.length)));
    if (better) best = { slot, full, overlap, length };
  }
  return best?.slot ?? null;
}

/** Öneri kaydedilmez, her istekte hesaplanır: metinler isteğin dilinde yazılır. */
const say = (text: string, vars?: Vars) => t(currentLanguage(), text, vars);
const hoursText = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return say('{dk} dk', { dk: m });
  return m ? say('{h} saat {m} dk', { h, m }) : say('{h} saat', { h });
};

type Reject = 'LEAVE' | 'OVERLAP' | 'AVAILABILITY' | 'WORK_DAY' | 'REST' | 'CONSECUTIVE' | 'WEEKLY' | 'DAILY' | 'STATION';

export const REJECT_LABEL: Record<Reject, string> = {
  LEAVE: 'izinde',
  OVERLAP: 'aynı saatte başka vardiyası var',
  AVAILABILITY: 'uygun olmadığını bildirmiş',
  WORK_DAY: 'o gün çalışmıyor (planlama sınırı)',
  REST: 'dinlenme süresi yetmiyor',
  CONSECUTIVE: 'üst üste gün sınırını aşıyor',
  WEEKLY: 'haftalık sınırı aşıyor',
  DAILY: 'günlük sınırı aşıyor',
  STATION: 'istasyonu uymuyor',
};

interface PersonState {
  p: SuggestPerson;
  shifts: { startsAt: Date; endsAt: Date }[];
  plannedMinutes: number;
  suggestedMinutes: number;
}

function weekMinutes(shifts: { startsAt: Date; endsAt: Date }[], monday: string, timeZone: string): number {
  const sunday = addDays(monday, 6);
  let total = 0;
  for (const s of shifts) {
    const d = localParts(s.startsAt, timeZone).day;
    if (d >= monday && d <= sunday) total += minutesOf(s.startsAt, s.endsAt);
  }
  return total;
}

function check(st: PersonState, day: string, startsAt: Date, endsAt: Date, stationId: string | null, input: SuggestInput): Reject | null {
  const { p } = st;
  const tz = input.timeZone;
  const lim = p.limits;
  const weekday = isoWeekday(day);
  const dayDate = new Date(`${day}T00:00:00.000Z`);
  for (const l of p.leaves) {
    if (l.startDate > dayDate || l.endDate < dayDate) continue;
    if (l.startMinute === null || l.startMinute === undefined || l.endMinute === null || l.endMinute === undefined) return 'LEAVE';
    if (startsAt < zonedInstant(day, l.endMinute, tz) && endsAt > zonedInstant(day, l.startMinute, tz)) return 'LEAVE';
  }
  if (st.shifts.some((s) => s.startsAt < endsAt && s.endsAt > startsAt)) return 'OVERLAP';
  const av = checkAvailability(p.availability, startsAt, endsAt, tz);
  if (av.status === 'UNAVAILABLE' || av.status === 'OUTSIDE') return 'AVAILABILITY';
  if (!worksOnWeekday(lim, weekday)) return 'WORK_DAY';
  if (stationId && lim.stationIds.value.length && !lim.stationIds.value.includes(stationId)) return 'STATION';
  const rest = lim.rules.minRestHours * 60;
  if (rest > 0) {
    for (const s of st.shifts) {
      if (localParts(s.startsAt, tz).day === day) continue;
      const gap = s.endsAt <= startsAt ? minutesOf(s.endsAt, startsAt) : s.startsAt >= endsAt ? minutesOf(endsAt, s.startsAt) : -1;
      if (gap >= 0 && gap < rest) return 'REST';
    }
  }
  if (lim.rules.maxConsecutiveDays !== null) {
    const run = consecutiveRun(
      st.shifts.map((s) => localParts(s.startsAt, tz).day),
      day,
    );
    if (run > lim.rules.maxConsecutiveDays) return 'CONSECUTIVE';
  }
  const length = minutesOf(startsAt, endsAt);
  const weekly = lim.weeklyMaxMinutes.value;
  if (weekly !== null && st.plannedMinutes + st.suggestedMinutes + length > weekly) return 'WEEKLY';
  const daily = lim.dailyMaxMinutes.value;
  if (daily !== null) {
    const sameDay = st.shifts.filter((s) => localParts(s.startsAt, tz).day === day).reduce((a, s) => a + minutesOf(s.startsAt, s.endsAt), 0);
    if (sameDay + length > daily) return 'DAILY';
  }
  return null;
}

/** Adaylar arasında sıralama: hedef açığı büyük, ana istasyonu uyan, az çalışan önce. */
function rank(a: PersonState, b: PersonState, stationId: string | null): number {
  const gap = (s: PersonState) => (s.p.limits.weeklyTargetMinutes.value ?? 0) - s.plannedMinutes - s.suggestedMinutes;
  const primary = (s: PersonState) => (stationId && s.p.limits.stationIds.value[0] === stationId ? 1 : 0);
  return gap(b) - gap(a) || primary(b) - primary(a) || a.plannedMinutes + a.suggestedMinutes - (b.plannedMinutes + b.suggestedMinutes) || a.p.name.localeCompare(b.p.name, 'tr');
}

export function suggestWeek(input: SuggestInput): SuggestResult {
  const tz = input.timeZone;
  const now = input.now ?? new Date(0);
  const days = Array.from({ length: 7 }, (_, i) => addDays(input.weekStart, i));
  const states = input.people.map<PersonState>((p) => ({
    p,
    shifts: [...p.shifts],
    plannedMinutes: weekMinutes(p.shifts, input.weekStart, tz),
    suggestedMinutes: 0,
  }));
  const branchShifts = [...input.branchShifts];
  const items: SuggestItem[] = [];
  const uncovered: SuggestGap[] = [];
  const skipped: Record<string, number> = {};
  const stationName = (id: string | null) => (id ? (input.stationNames?.get(id) ?? null) : null);

  const assign = (day: string, slot: SuggestSlot, kind: SuggestItem['kind'], ruleId: string | null, why: string[]): boolean => {
    const { startsAt, endsAt } = slotInstant(slot, day, tz);
    if (startsAt <= now) return false;
    const candidates: PersonState[] = [];
    for (const st of states) {
      const r = check(st, day, startsAt, endsAt, slot.stationId, input);
      if (r) skipped[r] = (skipped[r] ?? 0) + 1;
      else candidates.push(st);
    }
    if (!candidates.length) return false;
    candidates.sort((a, b) => rank(a, b, slot.stationId));
    const st = candidates[0];
    const minutes = minutesOf(startsAt, endsAt);
    const target = st.p.limits.weeklyTargetMinutes.value;
    const reasons = [...why];
    if (target !== null) reasons.push(say('Haftalık hedefi {hedef}; bu öneriyle {sure} oluyor.', { hedef: hoursText(target), sure: hoursText(st.plannedMinutes + st.suggestedMinutes + minutes) }));
    else reasons.push(say('Bu hafta {sure} planlı; adaylar arasında en az çalışanlardan.', { sure: hoursText(st.plannedMinutes + st.suggestedMinutes) }));
    if (slot.stationId && st.p.limits.stationIds.value[0] === slot.stationId) reasons.push(say('Ana istasyonu: {istasyon}.', { istasyon: stationName(slot.stationId) ?? say('istasyon') }));
    st.shifts.push({ startsAt, endsAt });
    st.suggestedMinutes += minutes;
    branchShifts.push({ membershipId: st.p.membershipId, startsAt, endsAt });
    items.push({
      key: `${st.p.membershipId}|${startsAt.toISOString()}`,
      membershipId: st.p.membershipId,
      personName: st.p.name,
      day,
      weekday: isoWeekday(day),
      startsAt,
      endsAt,
      minutes,
      quickShiftId: slot.quickShiftId,
      label: slot.name,
      stationId: slot.stationId,
      stationName: stationName(slot.stationId),
      reasons,
      kind,
      ruleId,
    });
    return true;
  };

  // 1. Kadro açıkları.
  const rules = [...input.staffing].filter((r) => r.minPeople > 0).sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  for (const day of days) {
    const weekday = isoWeekday(day);
    for (const rule of rules) {
      if (rule.weekday !== null && rule.weekday !== weekday) continue;
      const from = zonedInstant(day, rule.startMinute, tz);
      const to = zonedInstant(day, rule.endMinute, tz);
      if (to <= now) continue;
      const span = `${clockOf(rule.startMinute)}–${clockOf(rule.endMinute)}`;
      // Pencereyi tamamen örten hazır vardiya yoksa kuralın kendi saatleri önerilir.
      const best = bestSlot(input.slots, { from, to }, day, tz);
      const full = best && (() => {
        const x = slotInstant(best, day, tz);
        return x.startsAt <= from && x.endsAt >= to;
      })();
      // Ad, vardiyanın notu olarak kaydedilebilir: Türkçe kalır, ekran çevirip gösterir.
      const slot = full && best ? best : { quickShiftId: null, name: `${span} (kadro kuralı)`, startMinute: rule.startMinute, endMinute: rule.endMinute, stationId: null };
      let guard = rule.minPeople + 2;
      let planned = headcountIn(branchShifts, from, to).min;
      while (planned < rule.minPeople && guard-- > 0) {
        const why = [say('{gun} {aralik} için en az {n} kişi gerekli; önerilmeden önce {planli} kişi planlı.', { gun: labelText(WEEKDAY_LONG[weekday]), aralik: span, n: rule.minPeople, planli: planned })];
        if (!assign(day, slot, 'STAFFING', rule.id, why)) break;
        const next = headcountIn(branchShifts, from, to).min;
        if (next <= planned) break;
        planned = next;
      }
      if (planned < rule.minPeople) {
        uncovered.push({
          ruleId: rule.id,
          day,
          start: clockOf(rule.startMinute),
          end: clockOf(rule.endMinute),
          required: rule.minPeople,
          planned,
          message: say('{gun} {aralik}: en az {n} kişi gerekli, öneriyle {planli} kişi. Uygun kişi kalmadı.', { gun: labelText(WEEKDAY_LONG[weekday]), aralik: span, n: rule.minPeople, planli: planned }),
        });
      }
    }
  }

  // 2. Haftalık hedefler.
  if (input.fillTargets !== false && input.slots.length) {
    const sorted = [...states].sort((a, b) => a.p.name.localeCompare(b.p.name, 'tr'));
    for (const st of sorted) {
      const target = st.p.limits.weeklyTargetMinutes.value;
      if (!target) continue;
      const primary = st.p.limits.stationIds.value[0] ?? null;
      const slots = [...input.slots].sort((a, b) => Number(b.stationId === primary) - Number(a.stationId === primary) || a.startMinute - b.startMinute);
      for (const day of days) {
        const remaining = target - st.plannedMinutes - st.suggestedMinutes;
        if (remaining <= 0) break;
        if (st.shifts.some((s) => localParts(s.startsAt, tz).day === day)) continue;
        for (const slot of slots) {
          const { startsAt, endsAt } = slotInstant(slot, day, tz);
          const length = minutesOf(startsAt, endsAt);
          // Hedefi yarım vardiyadan fazla aşacaksa ekleme.
          if (length - remaining > length / 2) continue;
          if (startsAt <= now) continue;
          const r = check(st, day, startsAt, endsAt, slot.stationId, input);
          if (r) {
            skipped[r] = (skipped[r] ?? 0) + 1;
            continue;
          }
          st.shifts.push({ startsAt, endsAt });
          st.suggestedMinutes += length;
          branchShifts.push({ membershipId: st.p.membershipId, startsAt, endsAt });
          const reasons = [
            say('Haftalık hedefi {hedef}; önerilmeden önce {sure} planlıydı.', { hedef: hoursText(target), sure: hoursText(st.plannedMinutes + st.suggestedMinutes - length) }),
            ...(slot.stationId && slot.stationId === primary ? [say('Ana istasyonu: {istasyon}.', { istasyon: stationName(slot.stationId) ?? say('istasyon') })] : []),
          ];
          items.push({
            key: `${st.p.membershipId}|${startsAt.toISOString()}`,
            membershipId: st.p.membershipId,
            personName: st.p.name,
            day,
            weekday: isoWeekday(day),
            startsAt,
            endsAt,
            minutes: length,
            quickShiftId: slot.quickShiftId,
            label: slot.name,
            stationId: slot.stationId,
            stationName: stationName(slot.stationId),
            reasons,
            kind: 'TARGET',
            ruleId: null,
          });
          break;
        }
      }
    }
  }

  items.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.personName.localeCompare(b.personName, 'tr'));
  return {
    weekStart: input.weekStart,
    items,
    uncovered,
    people: states
      .map((st) => ({
        membershipId: st.p.membershipId,
        personName: st.p.name,
        plannedMinutes: st.plannedMinutes,
        suggestedMinutes: st.suggestedMinutes,
        targetMinutes: st.p.limits.weeklyTargetMinutes.value,
        limitMinutes: st.p.limits.weeklyMaxMinutes.value,
      }))
      .sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
    skipped,
  };
}

/** Öneriyle birlikte de haftalık hedefine ulaşamayan kişi sayısı. */
export const unmetTargets = (r: SuggestResult): number => r.people.filter((p) => p.targetMinutes !== null && p.plannedMinutes + p.suggestedMinutes < p.targetMinutes).length;

/** Önerinin okunur özeti ("neden bu öneri" metninin kural tabanlı hali). `slots`: tanımlı hazır vardiya sayısı. */
export function suggestionSummary(r: SuggestResult, slots: number): string {
  const unmet = unmetTargets(r);
  if (!r.items.length && !r.uncovered.length && unmet) {
    // Haftalık hedef yalnız hazır vardiyalarla doldurulur.
    return slots ? say('Bu hafta için vardiya önerilemedi. Haftalık hedefi dolmayan kişi: {n}.', { n: unmet }) : say('Hazır vardiya olmadığı için öneri yapılamadı. Önce hazır vardiya ekleyin.');
  }
  if (!r.items.length && !r.uncovered.length) return say('Bu hafta için önerilecek vardiya yok: kadro kuralları karşılanmış ve haftalık hedefler dolu (ya da tanımlı değil).');
  const staffing = r.items.filter((i) => i.kind === 'STAFFING').length;
  const target = r.items.length - staffing;
  const parts = [
    staffing && target
      ? say('Kadro kurallarındaki açıkları kapatmak için {kadro} vardiya ve haftalık hedefi dolmamış kişiler için {hedef} vardiya önerildi.', { kadro: staffing, hedef: target })
      : staffing
        ? say('Kadro kurallarındaki açıkları kapatmak için {n} vardiya önerildi.', { n: staffing })
        : target
          ? say('Haftalık hedefi dolmamış kişiler için {n} vardiya önerildi.', { n: target })
          : say('Yeni vardiya önerilemedi.'),
  ];
  if (r.uncovered.length) parts.push(say('{n} saat aralığında uygun kişi kalmadığı için açık kapanmadı.', { n: r.uncovered.length }));
  const reasons = Object.entries(r.skipped)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, n]) => say('{n} kez {neden}', { n, neden: labelText(REJECT_LABEL[k as Reject]) }));
  if (reasons.length) parts.push(say('Elenen adaylar: {liste}.', { liste: reasons.join(', ') }));
  return parts.join(' ');
}
