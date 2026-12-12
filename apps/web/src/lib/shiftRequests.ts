/** Vardiya talepleri için ortak metinler ve saat denetimi (saf mantık). Telefon uygulamasındaki `apps/mobile/src/lib/shiftRequests.ts` ile aynı; birini değiştirirken ötekini de değiştirin. */
import type { ShiftRequest } from '../api/types';
import { dayKey, fmtShiftRange, shiftTimes, timeOf } from './format';

export type Viewer = 'OUT' | 'IN' | 'MANAGER';

/** Talebin kısaca ne istediği; kimin baktığına göre "Sizin" ya da ad yazılır. */
export function requestSummary(r: ShiftRequest, viewer: Viewer): string {
  const own = fmtShiftRange(r.shift);
  switch (r.type) {
    case 'CHANGE': {
      const wanted = { startsAt: r.requestedStartsAt!, endsAt: r.requestedEndsAt! };
      const sameDay = dayKey(new Date(wanted.startsAt)) === dayKey(new Date(r.shift.startsAt));
      const to = sameDay ? `${timeOf(wanted.startsAt)}–${timeOf(wanted.endsAt)}` : fmtShiftRange(wanted);
      return viewer === 'MANAGER' ? `${r.requesterName}: ${own} → ${to}` : `${own} → ${to}`;
    }
    case 'SWAP': {
      const other = r.targetShift ? fmtShiftRange(r.targetShift) : '?';
      if (viewer === 'OUT') return `Sizin ${own} ↔ ${r.targetName}: ${other}`;
      if (viewer === 'IN') return `${r.requesterName}: ${own} ↔ Sizin ${other}`;
      return `${r.requesterName}: ${own} ↔ ${r.targetName}: ${other}`;
    }
    case 'HANDOVER':
      if (viewer === 'OUT') return `${own} → ${r.targetName}`;
      if (viewer === 'IN') return `${r.requesterName} · ${own} size geçer`;
      return `${r.requesterName} → ${r.targetName} · ${own}`;
  }
}

export const isOpen = (r: Pick<ShiftRequest, 'status'>) => r.status === 'PENDING' || r.status === 'PENDING_PEER';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Saat değişikliği: vardiyanın günündeki yeni başlangıç/bitiş. Bitiş
 * başlangıçtan önceyse ertesi güne sarkar. Hatalıysa kullanıcıya gösterilecek metin.
 */
export function changeTimes(
  shift: { startsAt: string; endsAt: string },
  start: string,
  end: string,
  now = new Date(),
): { startsAt?: string; endsAt?: string; error?: string } {
  if (!TIME.test(start.trim()) || !TIME.test(end.trim())) return { error: 'Saatleri SS:DD biçiminde yazın (ör. 09:00).' };
  const t = shiftTimes(dayKey(new Date(shift.startsAt)), start.trim(), end.trim());
  if (t.endsAt.getTime() - t.startsAt.getTime() > 24 * 3_600_000) return { error: 'Bir vardiya en fazla 24 saat olabilir.' };
  if (t.startsAt <= now) return { error: 'Yeni başlangıç ileri bir saat olmalı.' };
  if (t.startsAt.getTime() === new Date(shift.startsAt).getTime() && t.endsAt.getTime() === new Date(shift.endsAt).getTime()) {
    return { error: 'Yeni saatler şimdikiyle aynı.' };
  }
  return { startsAt: t.startsAt.toISOString(), endsAt: t.endsAt.toISOString() };
}

/** Web'e özgü: onay bekleyen ve bu kişinin karar verebileceği talep sayısı (menü rozeti, plan uyarısı). */
export const waitingCount = (list: ShiftRequest[] | undefined) => (list ?? []).filter((r) => r.status === 'PENDING' && r.canDecide).length;
