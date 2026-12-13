/** Vardiya çakışma ve uyarıları için ortak metinler ve denetimler (saf mantık, 36. aşama). */
import { ApiError } from '../api/client';
import type { ShiftIssue, ShiftIssueKind } from '../api/types';

export const ISSUE_LABEL: Record<ShiftIssueKind, string> = {
  OVERLAP: 'Aynı saatte vardiya',
  LEAVE: 'Onaylı izin',
  REST: 'Kısa dinlenme',
  WEEKLY_HOURS: 'Haftalık süre',
  AVAILABILITY: 'Müsaitlik',
  CONSECUTIVE_DAYS: 'Ardışık gün',
  STAFFING: 'Kadro kuralı',
};

/** Ekranda gösterilen sorun: sunucu ayrıntı vermediyse yalnız önemi ve metni bilinir. */
export type ShownIssue = Pick<ShiftIssue, 'severity' | 'message'> & { kind?: ShiftIssueKind };

/** Türün kısa adı; tür bilinmiyorsa (ayrıntısız yanıt, yeni sunucu) null. */
export const issueLabel = (issue: ShownIssue): string | null => (issue.kind && ISSUE_LABEL[issue.kind]) || null;

export const blockingIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'BLOCK');
export const warningIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'WARN');

/** Süre yazısı: 480 → "8 saat", 510 → "8 saat 30 dk". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} dk`;
  return m ? `${h} saat ${m} dk` : `${h} saat`;
}

function issuesIn(details: unknown): ShiftIssue[] {
  const list = (details as { issues?: unknown } | null | undefined)?.issues;
  return Array.isArray(list) ? (list as ShiftIssue[]).filter((i) => i && typeof i.message === 'string') : [];
}

/**
 * Sunucu vardiyayı uyarı yüzünden geri çevirdiyse (409 `SHIFT_WARNING`)
 * onay penceresinde gösterilecek uyarılar; değilse null. Yönetici onaylarsa
 * istek `allowWarnings: true` ile yinelenir.
 */
export function shiftWarningConflict(err: unknown): ShownIssue[] | null {
  if (!(err instanceof ApiError) || err.code !== 'SHIFT_WARNING') return null;
  const warns = warningIssues(issuesIn(err.details));
  return warns.length ? warns : [{ severity: 'WARN', message: err.message }];
}

/** Sunucu vardiyayı engel yüzünden geri çevirdiyse (409 `SHIFT_CONFLICT`) engeller; değilse null. */
export function shiftBlockConflict(err: unknown): ShownIssue[] | null {
  if (!(err instanceof ApiError) || err.code !== 'SHIFT_CONFLICT') return null;
  const blocks = blockingIssues(issuesIn(err.details));
  return blocks.length ? blocks : [{ severity: 'BLOCK', message: err.message }];
}
