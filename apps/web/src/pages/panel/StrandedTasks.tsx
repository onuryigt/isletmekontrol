/**
 * Sahibi bugün burada olmayan görevler: neden ve o an kime devredilebileceği
 * (docs/sozlesme/sahibi-olmayan-gorevler.md). Böyle görev yoksa ya da sunucu
 * eskiyse hiç görünmez. Devredilen görev aynı yerden geri alınır.
 */
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ApiError } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { t } from '../../i18n';
import { isOldServer } from '../../lib/accountCollection';
import { fmtDate, fmtDateTime, timeOf } from '../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../lib/queries';

/** İlk bakışta gösterilen görev sayısı. */
const FIRST = 3;

type AwayReason = { kind: 'LEAVE'; until: string } | { kind: 'NO_SHOW'; startsAt: string } | { kind: 'OUT'; at: string } | { kind: 'OFF' };
interface Takeover { membershipId: string; personName: string; presence: 'HERE' | 'COMING'; startsAt: string | null; openTasks: number }
export interface StrandedTask {
  id: string;
  title: string;
  urgent: boolean;
  dueAt: string;
  branchId: string;
  branchName: string;
  owner: { membershipId: string; personName: string };
  reason: AwayReason;
  takeovers: Takeover[];
}

function reasonText(kisi: string, r: AwayReason): string {
  switch (r.kind) {
    case 'LEAVE':
      return t('{kisi} izinli, son izin günü {gun}.', { kisi, gun: fmtDate(r.until) });
    case 'NO_SHOW':
      return t('{kisi} saat {saat} vardiyasına gelmedi.', { kisi, saat: timeOf(r.startsAt) });
    case 'OUT':
      return t('{kisi} çıkış yaptı: {saat}.', { kisi, saat: timeOf(r.at) });
    case 'OFF':
      return t('{kisi} bugün vardiyalı değil.', { kisi });
  }
}

export function StrandedTasks({ branchId, showBranch, onEdit }: { branchId?: string; showBranch: boolean; onEdit(id: string): void }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const [moved, setMoved] = useState<{ task: StrandedTask; to: Takeover } | null>(null);
  const { data, error, refetch } = useAccountQuery<{ items: StrandedTask[] }>('tasks-stranded', `/tasks/stranded${branchId ? `?branchId=${branchId}` : ''}`, true, [branchId ?? '']);
  const give = useAccountMutation(
    (api, x: { id: string; from: string; to: string }) => api.patch(`/tasks/${x.id}`, { assigneeId: x.to, fromAssigneeId: x.from }),
    ['tasks', 'tasks-stranded'],
  );
  // Eski sunucu adresi görev kimliği sanıp 400 de dönebilir.
  if (error) return isOldServer(error) || (error instanceof ApiError && error.status === 400) ? null : <ErrorAlert error={error} />;
  const items = data?.items ?? [];
  if (!items.length && !moved) return null;
  const hand = (task: StrandedTask, to: Takeover) =>
    give.mutate({ id: task.id, from: task.owner.membershipId, to: to.membershipId }, { onSuccess: () => setMoved({ task, to }), onError: () => void refetch() });
  const undo = (m: NonNullable<typeof moved>) =>
    give.mutate({ id: m.task.id, from: m.to.membershipId, to: m.task.owner.membershipId }, { onSuccess: () => setMoved(null), onError: () => setMoved(null) });

  return (
    <Card component="section" aria-labelledby={id} variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>
        {items.length ? t('Sahibi bugün burada olmayan {n} görev', { n: items.length }) : t('Sahibi olmayan görev kalmadı')}
      </Typography>
      {moved && (
        <Alert severity="success" sx={{ mt: 1 }} action={<Button color="inherit" disabled={give.isPending} onClick={() => undo(moved)} sx={{ minHeight: 44 }}>{t('Geri al')}</Button>}>
          {t('"{gorev}" devredildi: {kisi}.', { gorev: moved.task.title, kisi: moved.to.personName })}
        </Alert>
      )}
      <ErrorAlert error={give.error} />
      <Stack component="ul" spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: items.length ? 1.5 : 0 }}>
        {(all ? items : items.slice(0, FIRST)).map((i) => {
          const late = Date.parse(i.dueAt) < Date.now();
          return (
            <Stack component="li" key={i.id} direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
              <Box sx={{ minWidth: 0 }}>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                  <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}><bdi>{i.title}</bdi></Typography>
                  {i.urgent && <StatusBadge status="critical" label={t('Acil')} />}
                  {late && <StatusBadge status="behind" label={t('Gecikti')} />}
                </Stack>
                <Typography variant="body2">{reasonText(i.owner.personName, i.reason)}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {t('Son zaman: {zaman}', { zaman: fmtDateTime(i.dueAt) })}
                  {showBranch && <> · <bdi>{i.branchName}</bdi></>}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent={{ md: 'flex-end' }} sx={{ flexShrink: 0, maxWidth: { md: '55%' } }}>
                {i.takeovers.map((p, n) => (
                  <Button key={p.membershipId} variant={n ? 'outlined' : 'contained'} disabled={give.isPending} onClick={() => hand(i, p)} aria-label={t('"{gorev}" görevini devret: {kisi}', { gorev: i.title, kisi: p.personName })} sx={{ minHeight: 44 }}>
                    {p.presence === 'HERE' ? t('Devret: {kisi}', { kisi: p.personName }) : t('Devret: {kisi}, {saat} geliyor', { kisi: p.personName, saat: timeOf(p.startsAt!) })}
                  </Button>
                ))}
                {!i.takeovers.length && <Typography variant="body2" color="text.secondary">{t('Şu an içeride devredilecek kimse yok.')}</Typography>}
                <Button onClick={() => onEdit(i.id)} aria-label={t('"{gorev}" için başka kişi seç', { gorev: i.title })} sx={{ minHeight: 44 }}>{t('Başka kişi')}</Button>
              </Stack>
            </Stack>
          );
        })}
      </Stack>
      {items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ mt: 1, minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
    </Card>
  );
}
