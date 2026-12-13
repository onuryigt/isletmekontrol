/** Kişiler listesi ve personel kartının ortak parçaları. */
import type { MemberNow } from '../../api/types';
import { StatusBadge } from '../../components/ui';
import { fmtDuration, LEAVE_TYPE_LABEL, timeOf } from '../../lib/format';

/** "112 sa" ya da "7 sa 40 dk"; sıfırsa "0 sa". */
export function hoursText(minutes: number): string {
  if (minutes === 0) return '0 sa';
  if (minutes >= 600) return `${Math.round(minutes / 60)} sa`;
  return fmtDuration(minutes);
}

/** Şu anki durum rozeti. */
export function NowBadge({ now }: { now: MemberNow | null | undefined }) {
  if (!now || now.state === 'OFF') return null;
  if (now.state === 'ON_LEAVE') return <StatusBadge status="info" label={now.leaveType ? LEAVE_TYPE_LABEL[now.leaveType] : 'İzinde'} />;
  const where = now.branchName ? ` · ${now.branchName}` : '';
  if (now.state === 'ON_BREAK') return <StatusBadge status="behind" label={`Molada${now.since ? ` · ${timeOf(now.since)} başladı` : ''}`} />;
  return <StatusBadge status="ahead" label={`İşte${where}${now.since ? ` · giriş ${timeOf(now.since)}` : ''}`} />;
}
