/** Ayrılış ve pasife almadan önce kişinin açık işleri. Başka şubedeki işin saati ve nakdi bilinmez, gösterilmez. */
import { Alert, Button } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

export interface DepartureCheck {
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

/** Kişinin bitmemiş işi var mı? PIN'in durması iş sayılmaz. */
export const hasOpenWork = (w: DepartureCheck) => !!(w.openAttendance || w.openDrawers.length || w.openTickets || w.openTicketsElsewhere || w.openCourierShifts?.length);

/** Toplu işlemde aynı anda en çok bu kadar kişi sorulur. */
const CHECKS_AT_ONCE = 4;

/** Birden çok kişinin açık işi. Yanıt gelmeyen kişi `failed` kalır; hiçbir zaman "işi yok" sayılmaz. */
export function useDepartureChecks(ids: string[]) {
  const { api } = useSession();
  const [results, setResults] = useState<Record<string, DepartureCheck | 'failed'>>({});
  const wanted = useRef(ids);
  const alive = useRef(true);
  const run = useCallback(async (list: string[]) => {
    const queue = [...list];
    setResults((r) => Object.fromEntries(Object.entries(r).filter(([id]) => !list.includes(id))));
    const worker = async () => {
      for (let id = queue.shift(); id && alive.current; id = queue.shift()) {
        const key = id;
        const out = await api.get<DepartureCheck>('/personnel/people/' + key + '/departure-check').catch(() => 'failed' as const);
        if (alive.current) setResults((r) => ({ ...r, [key]: out }));
      }
    };
    await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, worker));
  }, [api]);
  useEffect(() => {
    alive.current = true;
    void run(wanted.current);
    return () => {
      alive.current = false;
    };
  }, [run]);
  const failed = wanted.current.filter((id) => results[id] === 'failed');
  const done = wanted.current.filter((id) => results[id]).length;
  return { results, failed, done, total: wanted.current.length, pending: done < wanted.current.length, retry: () => void run(failed) };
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
  return (
    <Alert severity={hasOpenWork(work) ? 'warning' : 'info'}>
      <OpenWorkLines work={work} />
      <div>{leaving ? t('Ayrılıştan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.') : t('Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.')}</div>
      {work.hasPin && <div>{leaving ? t('Ayrılış kaydedilince PIN kaldırılır.') : t("Satış ekranı PIN'i durur; kişi yeniden etkinleşince geçerli olur.")}</div>}
    </Alert>
  );
}

export function OpenWorkLines({ work }: { work: DepartureCheck }) {
  const shifts = work.openCourierShifts ?? [];
  return (
    <>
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
    </>
  );
}
