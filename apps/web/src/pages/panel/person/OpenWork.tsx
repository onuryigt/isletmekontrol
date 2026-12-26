/** Ayrılış ve pasife almadan önce kişinin açık işleri. Başka şubedeki işin saati ve nakdi bilinmez, gösterilmez. */
import { Alert, Button } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

interface DepartureCheck {
  openAttendance: { branchName: string; clockInAt: string; elsewhere?: boolean } | null;
  openDrawers: { branchName: string; terminalName: string; openedAt: string; elsewhere?: boolean }[];
  openTickets: number;
  openTicketsElsewhere?: boolean;
  openCourierShifts?: { branchName: string; openedAt: string; hasCash: boolean | null; packages: number | null; elsewhere?: boolean }[];
  /** `null`: kişinin PIN'ini yönetemeyene söylenmez. */
  hasPin: boolean | null;
}

export function useDepartureCheck(id: string, enabled = true) {
  const { accountId, api, user } = useSession();
  return useQuery({
    queryKey: ['departure-check', accountId, user?.id, id],
    queryFn: () => api.get<DepartureCheck>('/personnel/people/' + id + '/departure-check'),
    enabled, retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false,
  });
}

export function OpenWork({ check, busy, leaving }: { check: ReturnType<typeof useDepartureCheck>; busy: boolean; /** Ayrılış mı, yalnız pasife alma mı? */ leaving: boolean }) {
  if (check.isFetching) return <Loading rows={1} />;
  if (check.isError) {
    return (
      <Alert severity="warning" action={<Button disabled={busy} onClick={() => void check.refetch()}>{t('Tekrar dene')}</Button>}>
        {leaving ? t('Açık işler kontrol edilemedi. Ayrılışı kaydetmeden önce kasayı ve mesaiyi kontrol edin.') : t('Açık işler kontrol edilemedi. Pasife almadan önce kasayı ve mesaiyi kontrol edin.')}
      </Alert>
    );
  }
  const work = check.data;
  if (!work) return null;
  const shifts = work.openCourierShifts ?? [];
  const open = work.openAttendance || work.openDrawers.length || work.openTickets || work.openTicketsElsewhere || shifts.length;
  return (
    <Alert severity={open ? 'warning' : 'info'}>
      <strong>{t('Açık adisyon sayısı')} · {work.openTickets}</strong>
      {work.openTicketsElsewhere && <div>{t('Başka bir şubede de açık adisyonu var.')}</div>}
      {work.openAttendance && <div>{[t('Açık mesai'), work.openAttendance.branchName, !work.openAttendance.elsewhere && fmtDateTime(work.openAttendance.clockInAt)].filter(Boolean).join(' · ')}</div>}
      {work.openDrawers.map((d, i) => <div key={i}>{[t('Açık kasa'), d.branchName, ...(d.elsewhere ? [] : [d.terminalName, fmtDateTime(d.openedAt)])].join(' · ')}</div>)}
      {shifts.map((s, i) => (
        <div key={i}>
          {[t('Açık kurye vardiyası'), s.branchName, ...(s.elsewhere ? [] : [fmtDateTime(s.openedAt), s.hasCash && t('Üzerinde nakit var'), !!s.packages && t('Paket: {n}', { n: s.packages })])].filter(Boolean).join(' · ')}
        </div>
      ))}
      {shifts.some((s) => s.elsewhere || s.hasCash || s.packages) && <div>{t('Kuryede nakit ya da paket varsa önce satış ekranında paketleri sonuçlandırın, nakdi teslim alıp vardiyayı kapatın.')}</div>}
      <div>{leaving ? t('Ayrılıştan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.') : t('Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.')}</div>
      {work.hasPin && <div>{leaving ? t('Ayrılış kaydedilince PIN kaldırılır.') : t("Satış ekranı PIN'i durur; kişi yeniden etkinleşince geçerli olur.")}</div>}
    </Alert>
  );
}
