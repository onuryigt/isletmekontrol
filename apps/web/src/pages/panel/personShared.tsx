/** Kişiler listesi ve personel kartının ortak parçaları. */
import type { MemberNow } from '../../api/types';
import { StatusBadge } from '../../components/ui';
import { fmtDuration, LEAVE_TYPE_LABEL, timeOf } from '../../lib/format';
import { t } from '../../i18n';

/** "112 sa" ya da "7 sa 40 dk"; sıfırsa "0 sa". */
export function hoursText(minutes: number): string {
  if (minutes === 0) return t('{n} sa', { n: 0 });
  if (minutes >= 600) return t('{n} sa', { n: Math.round(minutes / 60) });
  return fmtDuration(minutes);
}

/** Şu anki durum rozeti. */
export function NowBadge({ now }: { now: MemberNow | null | undefined }) {
  if (!now || now.state === 'OFF') return null;
  if (now.state === 'ON_LEAVE') return <StatusBadge status="info" label={now.leaveType ? t(LEAVE_TYPE_LABEL[now.leaveType]) : t('İzinde')} />;
  const where = now.branchName ? ` · ${now.branchName}` : '';
  if (now.state === 'ON_BREAK') return <StatusBadge status="behind" label={t('Molada') + where + (now.since ? ' · ' + t('{saat} başladı', { saat: timeOf(now.since) }) : '')} />;
  return <StatusBadge status="ahead" label={t('İşte') + where + (now.since ? ' · ' + t('giriş {saat}', { saat: timeOf(now.since) }) : '')} />;
}
