/** Müsaitlik ve açık vardiyalar için ortak metinler ve denetimler (saf mantık, 25. aşama). */
import { ApiError } from '../api/client';
import type { AvailabilityCheck, AvailabilityKind, AvailabilitySlot, OpenShiftApplicationStatus, StaffOpenShift } from '../api/types';

/** 1 = Pazartesi … 7 = Pazar (sunucuyla aynı). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WEEKDAY_LONG = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

export const KIND_LABEL: Record<AvailabilityKind, string> = {
  AVAILABLE: 'Uygunum',
  UNAVAILABLE: 'Uygun değilim',
};

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "SS:DD" → dakika; "24:00" yalnız bitiş için. Hatalıysa null. */
export function clockMinutes(value: string, end = false): number | null {
  if (end && value === '24:00') return 24 * 60;
  const m = CLOCK.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export const isWholeDay = (s: Pick<AvailabilitySlot, 'start' | 'end'>) => s.start === '00:00' && s.end === '24:00';

/** Saat aralığı yazısı: "09:00–17:00", gece yarısına kadarsa "18:00–24:00". */
export const rangeText = (s: Pick<AvailabilitySlot, 'start' | 'end'>) => (isWholeDay(s) ? 'Tüm gün' : `${s.start}–${s.end}`);

/** Bir kaydın kısa yazısı: "Uygun değil · tüm gün", "Uygun · 09:00–17:00". */
export function slotText(s: Pick<AvailabilitySlot, 'start' | 'end' | 'kind'>): string {
  const what = s.kind === 'AVAILABLE' ? 'Uygun' : 'Uygun değil';
  return isWholeDay(s) ? `${what} · tüm gün` : `${what} · ${s.start}–${s.end}`;
}

/**
 * Bir günün kayıtları: saat girilmiş haftalık düzenleyici satırlarının
 * denetimi. Hatalıysa kullanıcıya gösterilecek metin, değilse null.
 */
export function dayRowsError(weekday: number, rows: { start: string; end: string }[]): string | null {
  const day = WEEKDAY_LONG[weekday];
  const ranges: [number, number][] = [];
  for (const r of rows) {
    const a = clockMinutes(r.start);
    const b = clockMinutes(r.end, true);
    if (a === null || b === null) return `${day}: saatleri SS:DD biçiminde yazın.`;
    if (b <= a) return `${day}: bitiş saati başlangıçtan sonra olmalı.`;
    ranges.push([a, b]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) return `${day} günündeki saatler birbiriyle çakışıyor.`;
  }
  return null;
}

/** Saat kutusu "24:00" gösteremez: gece yarısı bitişi kutuda "00:00", gönderirken "24:00". */
export const endForInput = (end: string) => (end === '24:00' ? '00:00' : end);
export const endForApi = (end: string) => (end === '00:00' ? '24:00' : end);

/** Uyarı gerektiren müsaitlik sonucu: kişi uygun değil ya da uygun saatlerinin dışında. */
export const availabilityWarning = (a: AvailabilityCheck | null | undefined): string | null =>
  a && (a.status === 'UNAVAILABLE' || a.status === 'OUTSIDE') ? (a.message ?? 'Bu saatler bildirilen müsaitliğin dışında.') : null;

/**
 * Yönetici, kişinin uygun olmadığını bildirdiği saate vardiya yazınca sunucu
 * 409 ve `code: 'AVAILABILITY'` döner. Öyleyse onay penceresinde gösterilecek metin.
 */
export function availabilityConflict(err: unknown): string | null {
  return err instanceof ApiError && err.code === 'AVAILABILITY' ? err.message : null;
}

export const APPLICATION_STATUS: Record<OpenShiftApplicationStatus, { label: string; color: 'info' | 'success' | 'default' }> = {
  APPLIED: { label: 'Başvurdu', color: 'info' },
  SELECTED: { label: 'Seçildi', color: 'success' },
  NOT_SELECTED: { label: 'Seçilmedi', color: 'default' },
  WITHDRAWN: { label: 'Geri çekti', color: 'default' },
};

/** Personelin gördüğü açık vardiyanın durumu; başvuruya açık ve başvurmamışsa null. */
export function staffOpenShiftStatus(o: StaffOpenShift): { label: string; color: 'info' | 'success' | 'default' | 'warning' } | null {
  if (o.filledByMe || o.myApplication?.status === 'SELECTED') return { label: 'Size verildi', color: 'success' };
  if (o.status === 'CANCELLED') return { label: 'Kaldırıldı', color: 'default' };
  if (o.status === 'FILLED') return { label: 'Başka birine verildi', color: 'default' };
  if (o.state === 'PAST') return { label: 'Süresi geçti', color: 'default' };
  if (o.myApplication?.status === 'APPLIED') return { label: 'Başvurdunuz', color: 'info' };
  return null;
}

/** Personelin şu an başvurabileceği açık vardiya sayısı (ana ekran ve Vardiyam'daki bağlantı). */
export const openShiftCount = (list: StaffOpenShift[] | undefined) => (list ?? []).filter((o) => o.state === 'OPEN' && o.canApply).length;
