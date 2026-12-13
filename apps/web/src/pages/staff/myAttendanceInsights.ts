/** Personelin kendi giriş-çıkış kayıtlarından özet: çalışılan gün, net süre, mola, eksik çıkış. */
import type { AttendanceRecord } from '../../api/types';
import { startOfWeek } from '../../lib/format';

type RecordLike = Pick<AttendanceRecord, 'clockInAt' | 'clockOutAt' | 'netMinutes' | 'breakMinutes' | 'edited'> & { missingClockOut?: boolean };

const closed = (r: RecordLike) => !!r.clockOutAt && !r.missingClockOut;
const net = (r: RecordLike) => r.netMinutes ?? Math.round((new Date(r.clockOutAt!).getTime() - new Date(r.clockInAt).getTime()) / 60_000);

export interface MyAttendanceStats {
  days: number;
  netMinutes: number;
  avgMinutes: number;
  breakMinutes: number;
  thisWeekMinutes: number;
  lastWeekMinutes: number;
  missing: number;
  edited: number;
}

export function myAttendanceStats(records: RecordLike[], now = new Date()): MyAttendanceStats {
  const done = records.filter(closed);
  const days = new Set(done.map((r) => new Date(r.clockInAt).toDateString())).size;
  const netMinutes = done.reduce((a, r) => a + net(r), 0);
  const week = startOfWeek(now).getTime();
  const lastWeek = week - 7 * 86_400_000;
  const inRange = (r: RecordLike, from: number, to: number) => {
    const t = new Date(r.clockInAt).getTime();
    return t >= from && t < to;
  };
  return {
    days,
    netMinutes,
    avgMinutes: days ? Math.round(netMinutes / days) : 0,
    breakMinutes: done.reduce((a, r) => a + (r.breakMinutes ?? 0), 0),
    thisWeekMinutes: done.filter((r) => inRange(r, week, Infinity)).reduce((a, r) => a + net(r), 0),
    lastWeekMinutes: done.filter((r) => inRange(r, lastWeek, week)).reduce((a, r) => a + net(r), 0),
    missing: records.filter((r) => r.missingClockOut).length,
    edited: records.filter((r) => r.edited).length,
  };
}
