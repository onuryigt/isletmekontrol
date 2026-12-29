/** Vardiya çakışma ve uyarıları için ortak metinler ve denetimler (saf mantık, 36. aşama). */
import { ApiError } from '../api/client';
import type { ShiftIssue, ShiftIssueKind } from '../api/types';
import { t, tx } from '../i18n';

export const ISSUE_LABEL: Record<ShiftIssueKind, string> = {
  OVERLAP: tx('Aynı saatte vardiya'),
  LEAVE: tx('Onaylı izin'),
  REST: tx('Kısa dinlenme'),
  WEEKLY_HOURS: tx('Haftalık süre'),
  AVAILABILITY: tx('Müsaitlik'),
  CONSECUTIVE_DAYS: tx('Ardışık gün'),
  STAFFING: tx('Kadro kuralı'),
  STATION: tx('İstasyon dışı'),
};

/** Ekranda gösterilen sorun: sunucu ayrıntı vermediyse yalnız önemi ve metni bilinir. */
export type ShownIssue = Pick<ShiftIssue, 'severity' | 'message'> & { kind?: ShiftIssueKind };

/** Türün kısa adı; tür bilinmiyorsa (ayrıntısız yanıt, yeni sunucu) null. */
export const issueLabel = (issue: ShownIssue): string | null => (issue.kind && ISSUE_LABEL[issue.kind] ? t(ISSUE_LABEL[issue.kind]) : null);

export const blockingIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'BLOCK');
export const warningIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'WARN');

/** Süre yazısı: 480 → "8 saat", 510 → "8 saat 30 dk". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return t('{n} dk', { n: m });
  return m ? t('{h} saat {m} dk', { h, m }) : t('{n} saat', { n: h });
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
