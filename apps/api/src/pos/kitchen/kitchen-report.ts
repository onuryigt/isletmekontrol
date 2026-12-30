import { BadRequestException } from '@nestjs/common';
import { addDays, recordedDayShift, zonedInstant } from '../../common/clock';
import { t, type Lang } from '../../i18n/dictionary';
import { tmsg } from '../../i18n/msg';
import { buildXlsx, type XlsxCell } from '../../timesheet/xlsx';

/** Panelden gün seçilince en uzun dönem. */
export const KITCHEN_REPORT_MAX_DAYS = 92;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_MS = 7 * 24 * 3600_000;

export interface ReportBranch {
  timezone: string | null;
  dayCutoffHour: number | null;
  salesTarget: { openHour: number; closeHour: number } | null;
  business: { timezone: string };
}
export const REPORT_BRANCH = { timezone: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } }, business: { select: { timezone: true } } } as const;

const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_RANGE_INVALID', message });

/**
 * Yalnız gün verilince (`2026-12-24`) uçlar dahil şubenin iş günleri okunur:
 * kesim saati 04.00 olan şubede gece 01.00'de hazır olan kalem önceki gündedir.
 * Saatli an ya da boş değer eskisi gibi olduğu gibi kullanılır.
 */
export function kitchenRange(q: { from?: string; to?: string }, b?: ReportBranch, now = new Date()): { from: Date; to: Date } {
  if (b && q.from && q.to && DAY.test(q.from) && DAY.test(q.to)) {
    if (q.from > q.to) throw bad(tmsg('Tarih aralığı geçersiz.'));
    if (addDays(q.from, KITCHEN_REPORT_MAX_DAYS - 1) < q.to) throw bad(tmsg('Rapor aralığı en fazla {gun} gün olabilir.', { gun: KITCHEN_REPORT_MAX_DAYS }));
    const tz = b.timezone ?? b.business.timezone;
    const shift = recordedDayShift(b.dayCutoffHour, b.salesTarget);
    return { from: zonedInstant(q.from, shift, tz), to: new Date(zonedInstant(addDays(q.to, 1), shift, tz).getTime() - 1) };
  }
  const to = q.to ? new Date(q.to) : now;
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - WEEK_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw bad(tmsg('Tarih aralığı geçersiz.'));
  return { from, to };
}

interface PrepRow { name: string; count: number; avgPrepSec: number; maxPrepSec: number; late: number; targetMinutes?: number | null }
interface CallRow { label?: string; count: number; answered: number; avgResponseMs: number | null }

/** Ekrandaki üç tablo, üç sayfalı tek Excel dosyası. */
export function kitchenReportXlsx(prep: { products: PrepRow[]; stations: PrepRow[] }, calls: { total: CallRow; byKind: CallRow[] }, lang: Lang): Buffer {
  const head = (keys: string[]) => keys.map((k) => t(lang, k));
  const sheet = (name: string, rows: XlsxCell[][]) => ({ name: t(lang, name), rows, widths: rows[0].map((h, i) => (i ? Math.max(12, String(h).length + 4) : 32)) });
  const prepSheet = (name: string, list: PrepRow[]) =>
    sheet(name, [
      head(['Ad', 'Kalem', 'Ort. hazırlama (sn)', 'En uzun (sn)', 'Hedef (dk)', 'Geciken']),
      ...list.map((r) => [r.name, r.count, r.avgPrepSec, r.maxPrepSec, r.targetMinutes ?? '', r.late]),
    ]);
  return buildXlsx([
    prepSheet('Ürünler', prep.products),
    prepSheet('İstasyonlar', prep.stations),
    sheet('Garson çağrıları', [
      head(['İstek türü', 'Çağrı', 'Yanıtlanan', 'Ort. yanıt (sn)']),
      ...[...calls.byKind, { ...calls.total, label: t(lang, 'Toplam') }].map((r) => [r.label ?? '', r.count, r.answered, r.avgResponseMs === null ? '' : Math.round(r.avgResponseMs / 1000)]),
    ]),
  ]);
}
