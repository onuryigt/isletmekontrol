/**
 * Vardiya şablonu (32. aşama): saf mantık.
 *
 * Bir şablon satırı haftanın bir gününde (1 = Pazartesi … 7 = Pazar),
 * şubenin yerel saatiyle bir saat aralığı ve kaç kişi gerektiğini söyler.
 * Bitiş başlangıçtan küçük ya da eşitse vardiya ertesi gün biter
 * (22:00–06:00). Kişi belirtilmişse satır o kişiye yazılır ve tek kişiliktir;
 * belirtilmemişse her kişi için bir açık vardiya yayınlanır.
 */
import { tmsg } from '../i18n/msg';
import { zonedInstant } from '../common/clock';
import { addDays, formatClock, isoWeekday, parseClock, WEEKDAY_SHORT } from './availability';

export const MAX_HEADCOUNT = 20;
export const MAX_SLOTS = 200;
export const MAX_LABEL = 40;
/** Şablon bugünün haftasından en fazla bu kadar hafta sonrasına uygulanabilir. */
export const MAX_WEEKS_AHEAD = 8;

export interface SlotInput {
  weekday: number;
  start: string;
  end: string;
  headcount?: number;
  label?: string | null;
  membershipId?: string | null;
}

export interface TemplateSlot {
  weekday: number;
  startMinute: number;
  endMinute: number;
  headcount: number;
  label: string | null;
  membershipId: string | null;
}

/** Hatalı satırda kullanıcıya gösterilecek açıklamayla hata. */
export class SlotError extends Error {}

const slotName = (i: number, s: { weekday: number }) => `${i + 1}. satır (${WEEKDAY_SHORT[s.weekday] ?? '?'})`;

/** Satırları doğrular, dakikaya çevirir ve gün/saat sırasına dizer. */
export function normalizeSlots(input: SlotInput[]): TemplateSlot[] {
  if (input.length > MAX_SLOTS) throw new SlotError(tmsg('Bir şablonda en fazla {adet} satır olabilir.', { adet: MAX_SLOTS }));
  const out = input.map((s, i) => {
    if (!Number.isInteger(s.weekday) || s.weekday < 1 || s.weekday > 7) throw new SlotError(tmsg('{sira}. satır: gün geçersiz.', { sira: i + 1 }));
    const start = parseClock(s.start);
    const end = parseClock(s.end, { allowEndOfDay: true });
    if (start === null || end === null) throw new SlotError(tmsg('{satir}: saat SS:DD biçiminde olmalı.', { satir: slotName(i, s) }));
    if (start === end || (end === 1440 && start === 0)) throw new SlotError(tmsg('{satir}: başlangıç ve bitiş aynı olamaz.', { satir: slotName(i, s) }));
    const headcount = s.headcount ?? 1;
    if (!Number.isInteger(headcount) || headcount < 1 || headcount > MAX_HEADCOUNT) {
      throw new SlotError(tmsg('{satir}: kişi sayısı 1 ile {adet} arasında olmalı.', { satir: slotName(i, s), adet: MAX_HEADCOUNT }));
    }
    const membershipId = s.membershipId || null;
    if (membershipId && headcount !== 1) throw new SlotError(tmsg('{satir}: kişi seçilen satır tek kişilik olur.', { satir: slotName(i, s) }));
    const label = (s.label ?? '').trim() || null;
    if (label && label.length > MAX_LABEL) throw new SlotError(tmsg('{satir}: görev adı en fazla {adet} karakter olabilir.', { satir: slotName(i, s), adet: MAX_LABEL }));
    return { weekday: s.weekday, startMinute: start, endMinute: end, headcount, label, membershipId };
  });
  return out.sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute || a.endMinute - b.endMinute);
}

/** Satırın süresi (dakika); bitiş başlangıçtan küçük/eşitse ertesi gün biter. */
export const slotMinutes = (s: Pick<TemplateSlot, 'startMinute' | 'endMinute'>) =>
  s.endMinute > s.startMinute ? s.endMinute - s.startMinute : s.endMinute + 1440 - s.startMinute;

export const slotRangeText = (s: Pick<TemplateSlot, 'startMinute' | 'endMinute'>) =>
  `${formatClock(s.startMinute)}–${formatClock(s.endMinute)}${s.endMinute <= s.startMinute ? ' (ertesi gün)' : ''}`;

/** "YYYY-MM-DD" Pazartesi mi? */
export const isMonday = (day: string) => isoWeekday(day) === 1;

/** Verilen günün haftasının Pazartesisi. */
export const mondayOf = (day: string) => addDays(day, 1 - isoWeekday(day));

export interface PlannedSlot {
  /** Şablon satırının sırası ve aynı satırın kaçıncı kişisi. */
  slotIndex: number;
  copy: number;
  weekday: number;
  day: string;
  startsAt: Date;
  endsAt: Date;
  label: string | null;
  membershipId: string | null;
}

/** Şablonu bir haftaya yayar: her satır ve her kişi için bir kalem. */
export function expandTemplate(slots: TemplateSlot[], weekStart: string, timeZone: string): PlannedSlot[] {
  const out: PlannedSlot[] = [];
  slots.forEach((s, slotIndex) => {
    const day = addDays(weekStart, s.weekday - 1);
    const startsAt = zonedInstant(day, s.startMinute, timeZone);
    const endsAt = zonedInstant(day, s.startMinute + slotMinutes(s), timeZone);
    for (let copy = 0; copy < s.headcount; copy++) {
      out.push({ slotIndex, copy, weekday: s.weekday, day, startsAt, endsAt, label: s.label, membershipId: s.membershipId });
    }
  });
  return out;
}

/** Bir haftanın vardiyalarından şablon satırları çıkarır (aynı gün/saat/kişi tekrarları birleşir). */
export function slotsFromShifts(
  shifts: { membershipId: string; startsAt: Date; endsAt: Date; note: string | null }[],
  weekStart: string,
  timeZone: string,
  local: (instant: Date, tz: string) => { day: string; minute: number },
): TemplateSlot[] {
  const weekEnd = addDays(weekStart, 7);
  const seen = new Set<string>();
  const out: TemplateSlot[] = [];
  for (const s of shifts) {
    const a = local(s.startsAt, timeZone);
    if (a.day < weekStart || a.day >= weekEnd) continue;
    const minutes = Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
    // 24 saatlik vardiya şablona yazılamaz (başlangıç = bitiş).
    if (minutes <= 0 || minutes >= 1440) continue;
    const endRaw = a.minute + minutes;
    const slot: TemplateSlot = {
      weekday: isoWeekday(a.day),
      startMinute: a.minute,
      // Gece yarısında biten vardiya 24:00 olarak yazılır.
      endMinute: endRaw === 1440 ? 1440 : endRaw % 1440,
      headcount: 1,
      label: s.note ? s.note.slice(0, MAX_LABEL) : null,
      membershipId: s.membershipId,
    };
    const key = `${slot.weekday}|${slot.startMinute}|${slot.endMinute}|${slot.membershipId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(slot);
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute || a.endMinute - b.endMinute);
}

/** Geçmişten şablon çıkarırken bir satırın kaç haftada görüldüğü. */
export interface HistorySlot extends TemplateSlot {
  /** Bu kişi bu gün bu saatlerde kaç haftada çalıştı. */
  weeks: number;
}

/** Bir satırın şablona girmesi için görülmesi gereken en az hafta (yarısı, en az 2). */
export const historyThreshold = (weeks: number) => Math.max(2, Math.ceil(weeks / 2));

/**
 * Geçmiş haftalardan düzenli planı çıkarır: aynı kişinin aynı gün aynı
 * saatlerdeki vardiyası haftaların en az yarısında tekrarlanıyorsa şablona
 * girer. Kişi başına her güne tek satır kalır (en sık görülen; eşitse erken
 * başlayan). Etiket, o satırın en son haftadaki notundan alınır.
 */
export function slotsFromHistory(
  shifts: { membershipId: string; startsAt: Date; endsAt: Date; note: string | null }[],
  weekStarts: string[],
  timeZone: string,
  local: (instant: Date, tz: string) => { day: string; minute: number },
): HistorySlot[] {
  const counts = new Map<string, HistorySlot>();
  for (const week of [...weekStarts].sort()) {
    for (const slot of slotsFromShifts(shifts, week, timeZone, local)) {
      const key = `${slot.membershipId}|${slot.weekday}|${slot.startMinute}|${slot.endMinute}`;
      const seen = counts.get(key);
      if (seen) {
        seen.weeks += 1;
        if (slot.label) seen.label = slot.label;
      } else counts.set(key, { ...slot, weeks: 1 });
    }
  }
  const need = historyThreshold(weekStarts.length);
  const best = new Map<string, HistorySlot>();
  for (const s of counts.values()) {
    if (s.weeks < need) continue;
    const key = `${s.membershipId}|${s.weekday}`;
    const cur = best.get(key);
    if (!cur || s.weeks > cur.weeks || (s.weeks === cur.weeks && s.startMinute < cur.startMinute)) best.set(key, s);
  }
  return [...best.values()].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute || a.endMinute - b.endMinute);
}
