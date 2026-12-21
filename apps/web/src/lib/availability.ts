/** Müsaitlik ve açık vardiyalar için ortak metinler ve denetimler (saf mantık, 25. aşama). */
import { ApiError } from '../api/client';
import type { AvailabilityCheck, AvailabilityKind, AvailabilitySlot, OpenShiftApplicationStatus, StaffOpenShift } from '../api/types';
import { t, tx } from '../i18n';

/** 1 = Pazartesi … 7 = Pazar (sunucuyla aynı). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WEEKDAY_LONG = ['', tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];

export const KIND_LABEL: Record<AvailabilityKind, string> = {
  AVAILABLE: tx('Uygunum'),
  UNAVAILABLE: tx('Uygun değilim'),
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
export const rangeText = (s: Pick<AvailabilitySlot, 'start' | 'end'>) => (isWholeDay(s) ? t('Tüm gün') : `${s.start}–${s.end}`);

/** Bir kaydın kısa yazısı: "Uygun değil · tüm gün", "Uygun · 09:00–17:00". */
export function slotText(s: Pick<AvailabilitySlot, 'start' | 'end' | 'kind'>): string {
  const what = s.kind === 'AVAILABLE' ? t('Uygun|müsait') : t('Uygun değil');
  return isWholeDay(s) ? t('{what} · tüm gün', { what }) : `${what} · ${s.start}–${s.end}`;
}

/**
 * Bir günün kayıtları: saat girilmiş haftalık düzenleyici satırlarının
 * denetimi. Hatalıysa kullanıcıya gösterilecek metin, değilse null.
 */
export function dayRowsError(weekday: number, rows: { start: string; end: string }[]): string | null {
  const day = t(WEEKDAY_LONG[weekday]);
  const ranges: [number, number][] = [];
  for (const r of rows) {
    const a = clockMinutes(r.start);
    const b = clockMinutes(r.end, true);
    if (a === null || b === null) return t('{day}: saatleri SS:DD biçiminde yazın.', { day });
    if (b <= a) return t('{day}: bitiş saati başlangıçtan sonra olmalı.', { day });
    ranges.push([a, b]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) return t('{day} günündeki saatler birbiriyle çakışıyor.', { day });
  }
  return null;
}

/** Saat kutusu "24:00" gösteremez: gece yarısı bitişi kutuda "00:00", gönderirken "24:00". */
export const endForInput = (end: string) => (end === '24:00' ? '00:00' : end);
export const endForApi = (end: string) => (end === '00:00' ? '24:00' : end);

/** Uyarı gerektiren müsaitlik sonucu: kişi uygun değil ya da uygun saatlerinin dışında. */
export const availabilityWarning = (a: AvailabilityCheck | null | undefined): string | null =>
  a && (a.status === 'UNAVAILABLE' || a.status === 'OUTSIDE') ? (a.message ?? t('Bu saatler bildirilen müsaitliğin dışında.')) : null;

/**
 * Yönetici, kişinin uygun olmadığını bildirdiği saate vardiya yazınca sunucu
 * 409 ve `code: 'AVAILABILITY'` döner. Öyleyse onay penceresinde gösterilecek metin.
 */
export function availabilityConflict(err: unknown): string | null {
  return err instanceof ApiError && err.code === 'AVAILABILITY' ? err.message : null;
}

export const APPLICATION_STATUS: Record<OpenShiftApplicationStatus, { label: string; color: 'info' | 'success' | 'default' }> = {
  APPLIED: { label: tx('Başvurdu'), color: 'info' },
  SELECTED: { label: tx('Seçildi'), color: 'success' },
  NOT_SELECTED: { label: tx('Seçilmedi'), color: 'default' },
  WITHDRAWN: { label: tx('Geri çekti'), color: 'default' },
};

/** Personelin gördüğü açık vardiyanın durumu; başvuruya açık ve başvurmamışsa null. */
export function staffOpenShiftStatus(o: StaffOpenShift): { label: string; color: 'info' | 'success' | 'default' | 'warning' } | null {
  if (o.filledByMe || o.myApplication?.status === 'SELECTED') return { label: t('Size verildi'), color: 'success' };
  if (o.status === 'CANCELLED') return { label: t('Kaldırıldı'), color: 'default' };
  if (o.status === 'FILLED') return { label: t('Başka birine verildi'), color: 'default' };
  if (o.state === 'PAST') return { label: t('Süresi geçti'), color: 'default' };
  if (o.myApplication?.status === 'APPLIED') return { label: t('Başvurdunuz'), color: 'info' };
  return null;
}

/** Personelin şu an başvurabileceği açık vardiya sayısı (ana ekran ve Vardiyam'daki bağlantı). */
export const openShiftCount = (list: StaffOpenShift[] | undefined) => (list ?? []).filter((o) => o.state === 'OPEN' && o.canApply).length;
