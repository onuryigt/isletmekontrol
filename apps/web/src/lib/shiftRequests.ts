/** Vardiya talepleri için ortak metinler ve saat denetimi (saf mantık). Telefon uygulamasındaki `apps/mobile/src/lib/shiftRequests.ts` ile aynı; birini değiştirirken ötekini de değiştirin. */
import type { ShiftRequest } from '../api/types';
import { dayKey, fmtDateTime, fmtShiftRange, shiftTimes, timeOf } from './format';
import { t as translate } from '../i18n';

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
      // Şubeler arası takasta her vardiyanın şubesi yazılır.
      const at = (name: string | null | undefined) => (r.crossBranch && name ? ` (${name})` : '');
      const mineAt = `${own}${at(r.branchName)}`;
      const other = `${r.targetShift ? fmtShiftRange(r.targetShift) : '?'}${at(r.targetBranchName)}`;
      if (viewer === 'OUT') return translate('Sizin {sizin} ↔ {ad}: {onun}', { sizin: mineAt, ad: r.targetName ?? '', onun: other });
      if (viewer === 'IN') return translate('{ad}: {onun} ↔ Sizin {sizin}', { ad: r.requesterName, onun: mineAt, sizin: other });
      return `${r.requesterName}: ${mineAt} ↔ ${r.targetName}: ${other}`;
    }
    case 'HANDOVER': {
      const place = r.crossBranch ? ` (${r.branchName})` : '';
      if (viewer === 'OUT') return `${own}${place} → ${r.targetName}`;
      if (viewer === 'IN') return translate('{requesterName} · {own}{place} size geçer', { requesterName: r.requesterName, own, place });
      return `${r.requesterName} → ${r.targetName} · ${own}`;
    }
  }
}

/** Şubeler arası talep: "Merkez ↔ Kadıköy" ve hangi şubenin onayı beklendiği. Tek şubelik talepte null. */
export function crossBranchText(r: ShiftRequest): string | null {
  if (!r.crossBranch) return null;
  const pair = translate('Şubeler arası: {sube} ↔ {hedef}', { sube: r.branchName, hedef: r.targetBranchName ?? '' });
  if (r.status !== 'PENDING') return pair;
  const waiting = (r.awaitingBranches ?? []).map((b) => b.name);
  if (waiting.length === 0) return pair;
  if (waiting.length === 2) return translate('{pair} · iki şubenin de onayı gerekiyor', { pair });
  return translate('{pair} · {waiting} şubesinin onayı bekleniyor', { pair, waiting: waiting[0] });
}

/** Açık talep: ne zaman kendiliğinden kapanacağı; kapanmış talep: nedeni. */
export function expiryText(r: ShiftRequest): string | null {
  if (r.status === 'EXPIRED') return r.expiredReasonText ? translate('Kendiliğinden kapandı: {expiredReasonText}.', { expiredReasonText: r.expiredReasonText }) : translate('Kendiliğinden kapandı.');
  if (!isOpen(r) || !r.expiresAt) return null;
  const when = fmtDateTime(r.expiresAt);
  if (r.expiresReason === 'SHIFT_STARTED') return translate('Vardiya başlayınca ({when}) sonuçlanmamışsa kapanır.', { when });
  if (r.expiresReason === 'PEER_TIMEOUT') return translate('İş arkadaşı {when} saatine kadar yanıt vermezse kapanır.', { when });
  return translate('{when} saatine kadar karar verilmezse kapanır.', { when });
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
  if (!TIME.test(start.trim()) || !TIME.test(end.trim())) return { error: translate('Saatleri SS:DD biçiminde yazın (ör. 09:00).') };
  const t = shiftTimes(dayKey(new Date(shift.startsAt)), start.trim(), end.trim());
  if (t.endsAt.getTime() - t.startsAt.getTime() > 24 * 3_600_000) return { error: translate('Bir vardiya en fazla 24 saat olabilir.') };
  if (t.startsAt <= now) return { error: translate('Yeni başlangıç ileri bir saat olmalı.') };
  if (t.startsAt.getTime() === new Date(shift.startsAt).getTime() && t.endsAt.getTime() === new Date(shift.endsAt).getTime()) {
    return { error: translate('Yeni saatler şimdikiyle aynı.') };
  }
  return { startsAt: t.startsAt.toISOString(), endsAt: t.endsAt.toISOString() };
}

/** Web'e özgü: onay bekleyen ve bu kişinin karar verebileceği talep sayısı (menü rozeti, plan uyarısı). */
export const waitingCount = (list: ShiftRequest[] | undefined) => (list ?? []).filter((r) => r.status === 'PENDING' && r.canDecide).length;
