import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Radio, RadioGroup, Stack, Switch, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { Branch, BranchQuietHours } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { describeRange, QuietModeField, QuietRangeFields } from '../../components/QuietHours';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { t } from '../../i18n';

type Form = Pick<BranchQuietHours, 'enabled' | 'useOpenHours' | 'start' | 'end' | 'mode'>;

/** Şubenin sessiz saatleri: bu şubeyle ilgili bildirimler o saatlerde telefona ve e-postaya gitmez. */
export function BranchQuietDialog({ branch, onClose }: { branch: Branch; onClose(): void }) {
  const { api, accountId } = useSession();
  const path = `/notifications/branch-quiet-hours/${branch.id}`;
  const q = useQuery({ queryKey: ['branch-quiet-hours', accountId, branch.id], queryFn: () => api.get<BranchQuietHours>(path), enabled: !!accountId });
  const [f, setF] = useState<Form | null>(null);
  useEffect(() => {
    if (q.data && !f) setF({ enabled: q.data.enabled, useOpenHours: q.data.useOpenHours, start: q.data.start, end: q.data.end, mode: q.data.mode });
  }, [q.data, f]);
  const save = useAccountMutation<Form, BranchQuietHours>((a, body) => a.put(path, body), ['branch-quiet-hours']);

  const data = q.data;
  const noOpenHours = !!f?.useOpenHours && !data?.openHours;
  const error = f?.enabled && !f.useOpenHours && f.start === f.end ? t('Başlangıç ve bitiş saati aynı olamaz.') : null;

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('{sube} · sessiz saatler', { sube: branch.name })}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={q.error} />
        <ErrorAlert error={save.error} />
        {!data || !f ? (
          <Loading />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Bu şubeyle ilgili bildirimler sessiz saatlerde telefona ve e-postaya gitmez, uygulamada yine görünür. Saatler şubenin saat diliminde ({saatDilimi}).', { saatDilimi: data.timeZone })}
            </Typography>
            <FormControlLabel control={<Switch checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />} label={t('Şubede sessiz saatler')} />
            {f.enabled && (
              <>
                <RadioGroup
                  value={f.useOpenHours ? 'open' : 'fixed'}
                  onChange={(e) => setF({ ...f, useOpenHours: e.target.value === 'open' })}
                  aria-label={t('Sessiz saatlerin kaynağı')}
                >
                  <FormControlLabel
                    value="open"
                    control={<Radio size="small" />}
                    label={data.openHours ? t('Şube kapalıyken (çalışma saatleri {describeRange})', { describeRange: describeRange(data.openHours.open, data.openHours.close) }) : t('Şube kapalıyken')}
                  />
                  <FormControlLabel value="fixed" control={<Radio size="small" />} label={t('Belirli saatlerde')} />
                </RadioGroup>
                {noOpenHours && (
                  <Alert severity="warning">{t('Bu şubenin çalışma saatleri girilmemiş. Önce Satışlar sayfasındaki ciro hedefinde açılış ve kapanış saatini girin.')}</Alert>
                )}
                {f.useOpenHours ? (
                  <QuietModeField mode={f.mode} onChange={(mode) => setF({ ...f, mode })} />
                ) : (
                  <QuietRangeFields start={f.start} end={f.end} mode={f.mode} onChange={(v) => setF({ ...f, ...v })} />
                )}
                {f.useOpenHours && data.closedWindow && (
                  <Typography variant="body2">{t('Sessiz: {aralik}', { aralik: describeRange(data.closedWindow.start, data.closedWindow.end) })}</Typography>
                )}
                {error && <Alert severity="error">{error}</Alert>}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!f || !!error || noOpenHours || save.isPending} onClick={() => f && save.mutate(f, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
