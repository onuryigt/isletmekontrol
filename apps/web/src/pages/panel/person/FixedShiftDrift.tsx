/**
 * Sabit programı gerçeğe uymayan satırlar: son haftalarda kişi hep başka
 * saatte çalıştıysa ya da o gün gelmediyse söyler, programı onayla yerinde
 * düzeltir (docs/sozlesme/sabit-mesai-gercegi.md). Söylenecek bir şey yoksa ya
 * da sunucu eskiyse görünmez.
 */
import { Alert, Box, Button, Collapse, Link, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { FIXED_SHIFT_INVALIDATE, type FixedShiftUpdated, lostText } from '../../../lib/fixedShifts';
import { fmtDate, fmtDuration } from '../../../lib/format';
import { WEEKDAYS } from '../../../lib/purchasing';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';

export interface DriftItem {
  fixedShiftId: string;
  membershipId: string;
  personName: string;
  branchId: string;
  branchName: string;
  weekday: number;
  start: string;
  end: string;
  kind: 'HOURS' | 'ABSENT';
  weeks: number;
  offWeeks: number;
  /** `weekday`: başlangıç gece yarısını aştıysa öteki gün. */
  suggest: { weekday?: number; start: string; end: string; minutesDelta: number } | null;
  hasTask: boolean;
  canManage: boolean;
  /** En yeni hafta başta; saatler şubenin yerel saatiyle. */
  facts: { day: string; kind: 'WORKED' | 'MOVED' | 'ABSENT' | 'KEPT'; from: string | null; to: string | null }[];
}

const FIRST = 3;
const dayName = (n: number) => t(WEEKDAYS.find((d) => d.n === n)?.label ?? '');
const planned = (i: DriftItem) => `${dayName(i.weekday)} ${i.start}–${i.end}`;
const moves = (i: DriftItem) => i.suggest?.weekday !== undefined && i.suggest.weekday !== i.weekday;
const suggested = (i: DriftItem) => (i.suggest ? `${moves(i) ? `${dayName(i.suggest.weekday!)} ` : ''}${i.suggest.start}–${i.suggest.end}` : '');

const says = (i: DriftItem) =>
  i.suggest
    ? t('{toplam} haftanın {n} tanesinde başka saatte çalıştı; alıştığı saat {saat}.', { toplam: i.weeks, n: i.offWeeks, saat: suggested(i) })
    : t('{toplam} haftanın {n} tanesinde gelmedi ya da vardiyası silindi.', { toplam: i.weeks, n: i.offWeeks });

function factText(f: DriftItem['facts'][number]): string {
  if (f.kind === 'ABSENT') return t('gelmedi ya da vardiyası silindi');
  if (f.kind === 'KEPT') return t('giriş çıkış kaydı yok, vardiya değişmemiş');
  if (f.kind === 'MOVED') return t('vardiya elle değişti: {saat}', { saat: `${f.from}–${f.to}` });
  return f.to ? t('giriş {giris}, çıkış {cikis}', { giris: f.from!, cikis: f.to }) : t('giriş {giris}, çıkış yok', { giris: f.from! });
}

function bodyOf(i: DriftItem) {
  return { ...(i.suggest ? { ...(moves(i) ? { weekday: i.suggest.weekday } : {}), start: i.suggest.start, end: i.suggest.end } : { paused: true }), expectedWeekday: i.weekday, expectedStart: i.start, expectedEnd: i.end, applyToUpcoming: true };
}

function confirmText(i: DriftItem, lost: string): string {
  if (!i.suggest) return [t('{gun} programı durur, yeni vardiya yazılmaz. Başlamamış ve elle değiştirilmemiş vardiyaları kaldırılır.', { gun: planned(i) }), i.hasTask ? t('Bu programın açtığı görev de durur.') : '', t('Kişinin sayfasından yeniden sürdürebilirsiniz.')].filter(Boolean).join(' ');
  const d = i.suggest.minutesDelta;
  return [
    t('{eski} yerine {yeni} yazılır. Başlamamış ve elle değiştirilmemiş vardiyalar da yeni saate geçer.', { eski: planned(i), yeni: suggested(i) }),
    d ? t(d > 0 ? 'Haftalık süre {sure} artar.' : 'Haftalık süre {sure} azalır.', { sure: fmtDuration(Math.abs(d)) }) : '',
    lost,
  ].filter(Boolean).join(' ');
}

function Row({ i, withName, onFix }: { i: DriftItem; withName: boolean; onFix(): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const about = `${i.personName}, ${planned(i)}`;
  // Geç gelmeyi programa yazmak gecikmeyi görünmez yapar.
  const late = !!i.suggest && i.suggest.minutesDelta < 0;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      {withName && <Link component={RouterLink} to={`/panel/kisiler/${i.membershipId}?sekme=vardiyalar`} variant="body2" sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>{i.personName}</Link>}
      <Typography variant="body2" fontWeight={withName ? undefined : 600}>{planned(i)}</Typography>
      <Typography variant="body2" color="text.secondary">{says(i)}</Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 0.5 }}>
        {i.canManage && <Button size="small" variant="outlined" onClick={onFix} aria-label={i.suggest ? t('{kim}: programı {saat} yap', { kim: about, saat: suggested(i) }) : t('{kim}: programı durdur', { kim: about })} sx={{ minHeight: 44 }}>{i.suggest ? t('Programı {saat} yap', { saat: suggested(i) }) : t('Programı durdur')}</Button>}
        <Button size="small" color="inherit" aria-expanded={open} aria-controls={id} aria-label={t('Ayrıntı: {is}', { is: about })} onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>{open ? t('Ayrıntıyı gizle') : t('Ayrıntı')}</Button>
      </Stack>
      <Collapse in={open} id={id} unmountOnExit>
        <Stack spacing={0.5} sx={{ typography: 'body2', color: 'text.secondary', pt: 0.5 }}>
          {late && <span>{t('Kişi geç geliyor ya da erken çıkıyorsa programı değiştirmeden önce konuşun.')}</span>}
          {i.facts.map((f) => <span key={f.day}>{fmtDate(f.day)}: {factText(f)}</span>)}
        </Stack>
      </Collapse>
    </Box>
  );
}

export function FixedShiftDrift({ branchId, membershipId }: { branchId?: string; membershipId?: string }) {
  const id = useId();
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  // Plan ekranında asıl iş haftadır: orada tek satır durur, istenince açılır.
  const [shown, setShown] = useState(!!membershipId);
  const [chosen, setChosen] = useState<DriftItem | null>(null);
  const [notice, setNotice] = useState<{ text: string; lost: boolean } | null>(null);
  const q = useAccountQuery<{ weeks: number; items: DriftItem[] }>('fixed-shift-drift', `/fixed-shifts/drift?${membershipId ? `membershipId=${membershipId}` : `branchId=${branchId}`}`, true, [membershipId ?? '', branchId ?? '']);
  const save = useAccountMutation(
    (api, i: DriftItem) => api.patch<FixedShiftUpdated>(`/fixed-shifts/${i.fixedShiftId}`, bodyOf(i)),
    FIXED_SHIFT_INVALIDATE,
  );
  // Yeni saat bir kurala takılırsa vardiya kalkıp yazılmaz: onaydan önce sorulur. Yanıt gelmezse kayıttan sonra söylenir.
  const trial = useAccountMutation((api, i: DriftItem) => api.post<Pick<FixedShiftUpdated, 'lost'>>(`/fixed-shifts/${i.fixedShiftId}/preview`, bodyOf(i)), []);
  const close = () => {
    save.reset();
    setChosen(null);
  };
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!items.length && !notice && !chosen) return null;
  return (
    <Box component="section" aria-labelledby={id} sx={{ mb: 2, '@media print': { display: 'none' } }}>
      <Typography id={id} variant="subtitle1" component="h2" fontWeight={600}>{t('Sabit program gerçekle uyuşuyor mu?')}</Typography>
      {notice && <Alert severity={notice.lost ? 'warning' : 'success'} onClose={() => setNotice(null)} sx={{ my: 1 }}>{notice.text}</Alert>}
      {q.data && items.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('Son {n} haftanın giriş çıkışına ve elle değişen vardiyalara göre {adet} gün uymuyor.', { n: q.data.weeks, adet: items.length })}</Typography>}
      {!membershipId && items.length > 0 && <Button size="small" onClick={() => setShown(!shown)} aria-expanded={shown} sx={{ minHeight: 44, marginInlineStart: -0.625 }}>{shown ? t('Gizle') : t('Göster')}</Button>}
      {shown && <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {(all ? items : items.slice(0, FIRST)).map((i) => <Row key={i.fixedShiftId} i={i} withName={!membershipId} onFix={() => { setNotice(null); trial.reset(); if (i.suggest) trial.mutate(i); setChosen(i); }} />)}
      </Box>}
      {shown && items.length > FIRST && <Button size="small" onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
      {chosen && (
        <ConfirmDialog
          open
          title={chosen.suggest ? t('{ad} programı değişsin mi?', { ad: chosen.personName }) : t('{ad} programı dursun mu?', { ad: chosen.personName })}
          text={confirmText(chosen, lostText(trial.data?.lost, true))}
          confirmLabel={chosen.suggest ? t('Programı değiştir') : t('Programı durdur')}
          busy={save.isPending || trial.isPending}
          error={save.error}
          onConfirm={() =>
            save.mutate(chosen, {
              onSuccess: (r) => {
                const text = [chosen.suggest ? t('{ad} programı güncellendi.', { ad: chosen.personName }) : t('{ad} programı durduruldu.', { ad: chosen.personName }), r.kept ? t('{n} hafta elle değiştirildiği ya da başladığı için olduğu gibi kaldı.', { n: r.kept }) : '', lostText(r.lost)].filter(Boolean).join(' ');
                setNotice({ text, lost: !!r.lost?.length });
                setChosen(null);
              },
              onError: () => FIXED_SHIFT_INVALIDATE.forEach((k) => void qc.invalidateQueries({ queryKey: [k] })),
            })
          }
          onClose={close}
        />
      )}
    </Box>
  );
}
