import { BadRequestException } from '@nestjs/common';
import type { NotificationPreference } from '@prisma/client';

import { localParts, nextRunAt, periodFor } from '../report-delivery/digest';
import type { briefBranches } from './assistant-brief';

export const MONTHLY_KIND = 'AI_REPLY_MONTHLY';
/** Ayın ilk günü bu saatte; şubenin iş günü daha geç kapanıyorsa kapanınca. */
const SEND_HOUR = 9;

export interface MonthlyInput {
  enabled: boolean;
  branchId?: string | null;
  /** Yapay zekâ yorumu; kredi harcar. */
  comment: boolean;
}
type Branch = Pick<Awaited<ReturnType<typeof briefBranches>>[number], 'id' | 'timezone' | 'cutoffHour'>;
type MonthlyPref = Pick<NotificationPreference, 'assistantMonthlyBranchId' | 'assistantMonthlyComment' | 'assistantMonthlyNextAt' | 'assistantMonthlyLast'>;

const schedule = (b: Branch) => ({ frequency: 'MONTHLY' as const, weekday: null, monthDay: 1, sendHour: Math.max(SEND_HOUR, b.cutoffHour), timeZone: b.timezone });

export const nextMonthly = (branch: Branch, now: Date) => nextRunAt(schedule(branch), now);

/** Son kapanan ay; daha önce gönderildiyse ya da gönderim saati gelmediyse null. */
export function dueMonth(branch: Branch, pref: Pick<MonthlyPref, 'assistantMonthlyLast'>, now: Date) {
  const s = schedule(branch);
  const local = localParts(now, s.timeZone);
  if (local.d === 1 && local.h < s.sendHour) return null;
  const month = periodFor(s, now);
  return pref.assistantMonthlyLast && month.from <= pref.assistantMonthlyLast.toISOString().slice(0, 10) ? null : month;
}

export function monthlyView(pref: MonthlyPref | null, branches: Branch[], now: Date) {
  const branchId = branches.find((b) => b.id === pref?.assistantMonthlyBranchId)?.id ?? null;
  return {
    assistantMonthly: { enabled: !!branchId, branchId, comment: pref?.assistantMonthlyComment ?? false },
    assistantMonthlyNextAt: branchId ? pref?.assistantMonthlyNextAt?.toISOString() ?? null : null,
    /** Hemen öneri alınabilecek aylar; şube başına, YYYY-AA. */
    assistantMonthlyChoices: branches.map((b) => ({ branchId: b.id, ...closedMonths(b, now) })),
  };
}

export function monthlyUpdate(input: MonthlyInput, branches: Branch[], previous: MonthlyPref | null, now: Date) {
  const branch = input.enabled ? branches.find((b) => b.id === input.branchId) : undefined;
  if (input.enabled && !branch) throw new BadRequestException('Aylık öneri için erişebildiğiniz bir şube seçin.');
  // Şube aynıysa zamana dokunulmaz: ayarı yeniden kaydetmek zamanı gelmiş ya da hazırlanan öneriyi düşürmez.
  const kept = !!branch && previous?.assistantMonthlyBranchId === branch.id && !!previous.assistantMonthlyNextAt;
  return { assistantMonthlyBranchId: branch?.id ?? null, assistantMonthlyComment: input.comment, ...(kept ? {} : { assistantMonthlyNextAt: branch ? nextMonthly(branch, now) : null }) };
}

/** Kişinin seçebileceği en eski ay: iki yıl öncesi. */
const CHOICE_MONTHS = 24;
const shift = (y: number, m: number, by: number) => new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);

/** Şubede kapanmış son ay ve geriye doğru iki yıl (YYYY-AA). Ayın ilk günü iş günü kapanana kadar önceki ay sürer. */
export function closedMonths(branch: Omit<Branch, 'id'>, now: Date) {
  const { y, m } = localParts(new Date(now.getTime() - branch.cutoffHour * 3_600_000), branch.timezone);
  return { from: shift(y, m, -CHOICE_MONTHS), to: shift(y, m, -1) };
}
