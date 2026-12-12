/** Müsaitlik ve açık vardiyalar için ortak metinler ve denetimler (saf mantık, 25. aşama). */
import type { AvailabilityCheck, AvailabilityKind, AvailabilitySlot, AvailableOpenShift, ManagedOpenShift, OpenShiftApplicationStatus } from '../api/types';

/** 1 = Pazartesi … 7 = Pazar (sunucuyla aynı). */
export const WEEKDAYS: { day: number; label: string }[] = [
  { day: 1, label: 'Pazartesi' },
  { day: 2, label: 'Salı' },
  { day: 3, label: 'Çarşamba' },
  { day: 4, label: 'Perşembe' },
  { day: 5, label: 'Cuma' },
  { day: 6, label: 'Cumartesi' },
  { day: 7, label: 'Pazar' },
];

export const KIND_LABEL: Record<AvailabilityKind, string> = {
  AVAILABLE: 'Uygunum',
  UNAVAILABLE: 'Uygun değilim',
};

/** Ekrandaki düzenlenebilir aralık. */
export interface RangeDraft {
  kind: AvailabilityKind;
  start: string;
  end: string;
  note: string;
}

export type WeekDraft = Record<number, RangeDraft[]>;

export const WHOLE_DAY_UNAVAILABLE: RangeDraft = { kind: 'UNAVAILABLE', start: '00:00', end: '24:00', note: '' };
export const NEW_RANGE: RangeDraft = { kind: 'AVAILABLE', start: '09:00', end: '17:00', note: '' };

/** Sunucudan gelen haftalık kayıtları günlere böler. */
export function weekDraftFrom(slots: AvailabilitySlot[]): WeekDraft {
  const out: WeekDraft = {};
  for (const w of WEEKDAYS) out[w.day] = [];
  for (const s of slots) {
    if (s.weekday === null || !out[s.weekday]) continue;
    out[s.weekday].push({ kind: s.kind, start: s.start, end: s.end, note: s.note ?? '' });
  }
  for (const w of WEEKDAYS) out[w.day].sort((a, b) => a.start.localeCompare(b.start));
  return out;
}

/**
 * "9:00", "09.30", "0900" gibi yazımları "09:00" biçimine getirir.
 * Bitiş için "24:00" (gün sonu) kabul edilir. Geçersizse null.
 */
export function normalizeClock(raw: string, opts: { allowEndOfDay?: boolean } = {}): string | null {
  const s = raw.trim();
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (opts.allowEndOfDay && h === 24 && min === 0) return '24:00';
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const toMinutes = (clock: string) => {
  const [h, m] = clock.split(':').map(Number);
  return h * 60 + m;
};

/** Tek aralığı denetler; hatalıysa kullanıcıya gösterilecek metin. */
export function checkRange(start: string, end: string): { start?: string; end?: string; error?: string } {
  const s = normalizeClock(start);
  const e = normalizeClock(end, { allowEndOfDay: true });
  if (!s || !e) return { error: 'Saatleri SS:DD biçiminde yazın (ör. 09:00; gün sonu için 24:00).' };
  if (toMinutes(e) <= toMinutes(s)) return { error: 'Bitiş saati başlangıçtan sonra olmalı (gece yarısına kadar için 24:00).' };
  return { start: s, end: e };
}

export interface WeeklySlotBody {
  weekday: number;
  start: string;
  end: string;
  kind: AvailabilityKind;
  note?: string;
}

/** Haftalık taslağı sunucuya gidecek listeye çevirir; saat hatası ya da çakışma varsa metin döner. */
export function weeklySlotsFrom(draft: WeekDraft): { slots?: WeeklySlotBody[]; error?: string } {
  const slots: WeeklySlotBody[] = [];
  for (const w of WEEKDAYS) {
    const day: WeeklySlotBody[] = [];
    for (const r of draft[w.day] ?? []) {
      const t = checkRange(r.start, r.end);
      if (t.error) return { error: `${w.label}: ${t.error}` };
      day.push({ weekday: w.day, start: t.start!, end: t.end!, kind: r.kind, ...(r.note.trim() ? { note: r.note.trim() } : {}) });
    }
    const sorted = [...day].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 1; i < sorted.length; i++) {
      if (toMinutes(sorted[i].start) < toMinutes(sorted[i - 1].end)) return { error: `${w.label} günündeki saatler birbiriyle çakışıyor.` };
    }
    slots.push(...day);
  }
  return { slots };
}

export const isWholeDay = (s: Pick<AvailabilitySlot, 'start' | 'end'>) => s.start === '00:00' && s.end === '24:00';

/** "Tüm gün" ya da "09:00–17:00". */
export const rangeText = (s: Pick<AvailabilitySlot, 'start' | 'end'>) => (isWholeDay(s) ? 'Tüm gün' : `${s.start}–${s.end}`);

/** Uyarı gerektiren uygunluk sonucu (uygun değil ya da uygun saatlerin dışında). */
export const availabilityWarning = (a: AvailabilityCheck | null | undefined): string | null =>
  a && (a.status === 'UNAVAILABLE' || a.status === 'OUTSIDE')
    ? (a.message ?? (a.status === 'UNAVAILABLE' ? 'Bu saatlerde uygun olmadığı bildirilmiş.' : 'Bildirilen uygun saatlerin dışında.'))
    : null;

/** Sunucu kişinin kendisi için "Siz … bildirdi" yazar; ikinci çoğul kişiye çevrilir. */
export function ownWarning(a: AvailabilityCheck | null | undefined): string | null {
  const w = availabilityWarning(a);
  if (!w || !w.startsWith('Siz ')) return w;
  return w.replace('uygun olmadığını bildirdi', 'uygun olmadığınızı bildirdiniz').replace('uygun olduğunu bildirdi', 'uygun olduğunuzu bildirdiniz');
}

type Tone = 'warning' | 'success' | 'error' | 'default' | 'primary';

/** Personelin gördüğü durum etiketi. */
export function openShiftLabel(r: Pick<AvailableOpenShift, 'state' | 'filledByMe' | 'myApplication'>): { label: string; color: Tone } {
  const app = r.myApplication?.status;
  if (r.filledByMe || app === 'SELECTED') return { label: 'Size verildi', color: 'success' };
  if (r.state === 'CANCELLED') return { label: 'Kaldırıldı', color: 'default' };
  if (r.state === 'FILLED') return { label: 'Başka birine verildi', color: 'error' };
  if (r.state === 'PAST') return { label: 'Süresi geçti', color: 'default' };
  if (app === 'APPLIED') return { label: 'Başvurdunuz', color: 'warning' };
  if (app === 'WITHDRAWN') return { label: 'Başvurunuzu geri çektiniz', color: 'default' };
  return { label: 'Başvuruya açık', color: 'primary' };
}

/** Yöneticinin gördüğü açık vardiya durumu. */
export function managedOpenShiftLabel(r: Pick<ManagedOpenShift, 'state' | 'filledName'>): { label: string; color: Tone } {
  switch (r.state) {
    case 'OPEN':
      return { label: 'Açık', color: 'primary' };
    case 'FILLED':
      return { label: r.filledName ? `Verildi: ${r.filledName}` : 'Verildi', color: 'success' };
    case 'CANCELLED':
      return { label: 'Kaldırıldı', color: 'default' };
    case 'PAST':
      return { label: 'Süresi geçti', color: 'default' };
  }
}

export const APPLICATION_LABEL: Record<OpenShiftApplicationStatus, { label: string; color: Tone }> = {
  APPLIED: { label: 'Başvurdu', color: 'warning' },
  SELECTED: { label: 'Seçildi', color: 'success' },
  NOT_SELECTED: { label: 'Seçilmedi', color: 'default' },
  WITHDRAWN: { label: 'Geri çekti', color: 'default' },
};

/** Bekleyen başvurusu olan açık vardiya sayısı (ana ekrandaki rozet). */
export const waitingOpenShifts = (list: ManagedOpenShift[]) =>
  list.filter((r) => r.state === 'OPEN' && r.applications.some((a) => a.status === 'APPLIED')).length;
