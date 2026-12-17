import { Alert, Button, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ConfirmDialog, Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import type { PosUnitBranch } from '../../../lib/posPanel';
import { useAccess, useSession } from '../../../lib/session';

type Grant = { active: boolean; expiresAt: string | null };
const details = 'Platform yöneticisi ve müşteri operasyonları ekibi yalnızca telefon siparişi, kurye atama, kabul sonrası çıktı, hazırlama süresi sorusu ve ileri tarihli sipariş seçeneklerini açıp kapatabilir.';
const durations = [15, 30, 60];

export function DeliveryGrant({ branch }: { branch: PosUnitBranch }) {
  const { data: access } = useAccess();
  const { accountId, view } = useSession();
  if (!accountId || view || !can(access, 'POS_MANAGE')) return null;
  const writable = access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL';
  return <PermissionCard key={accountId + ':' + branch.id} branch={branch} writable={writable} />;
}

function PermissionCard({ branch, writable }: { branch: PosUnitBranch; writable: boolean }) {
  const { api, accountId } = useSession();
  const cache = useQueryClient();
  const [minutes, setMinutes] = useState(15);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const path = '/pos/onboarding/' + encodeURIComponent(branch.id) + '/delivery-grant';
  const queryKey = ['delivery-grant', accountId, branch.id];
  const query = useQuery({
    queryKey, queryFn: () => api.get<Grant>(path),
    retry: false, refetchOnWindowFocus: 'always', refetchInterval: 60000, staleTime: 0,
  });
  const active = query.data?.active === true;
  const expiry = query.data?.expiresAt ? Date.parse(query.data.expiresAt) : NaN;
  const { refetch } = query;
  useEffect(() => {
    if (active || query.isError) setDialog(false);
    if (!active || !Number.isFinite(expiry)) return;
    // Confirm expiry against server time. Do not hide the revoke action on a device with a fast clock.
    const delay = expiry - Date.now();
    if (delay < 0 || delay > 3600000) return;
    const timer = window.setTimeout(() => void refetch(), delay + 250);
    return () => window.clearTimeout(timer);
  }, [active, expiry, query.isError, refetch]);

  async function update(grant: boolean) {
    if (busy || !query.data || query.isError || active === grant || (grant && (!writable || !dialog))) return;
    setBusy(true);
    setError(false);
    try {
      await cache.cancelQueries({ queryKey });
      const next = grant ? await api.post<Grant>(path, { minutes }) : await api.delete<Grant>(path);
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, next);
    } catch {
      setError(true);
      void refetch();
    } finally {
      setDialog(false);
      setBusy(false);
    }
  }

  return <Card component="section" aria-label="Uzaktan teslimat ayarları" sx={{ p: { xs: 2, sm: 3 } }}>
    <Stack spacing={1.5}>
      <Typography component="h3" variant="h6">Uzaktan teslimat ayarları</Typography>
      <Typography variant="body2">{details}</Typography>
      <Typography variant="body2" color="text.secondary">
        Bu izin bilgisayara erişim veya sipariş yönetimi sağlamaz. İzin bittiğinde yapılan ayarlar korunur.
      </Typography>
      {query.isPending ? <Loading /> : query.isError ?
        <Alert severity="warning" action={<Button disabled={query.isFetching} onClick={() => void refetch()}>Yeniden dene</Button>}>
          Uzaktan ayar izni doğrulanamadı.
        </Alert> : <>
          {error && <Alert severity="warning">İşlem doğrulanamadı. Güncel izin durumunu kontrol edin.</Alert>}
          <Typography role="status" fontWeight={600}>{branch.businessName} · {branch.name} · {active
            ? 'İzin açık' + (Number.isFinite(expiry) ? ' · Bitiş ' + fmtDateTime(new Date(expiry)) + ' (cihaz saati)' : '')
            : 'İzin kapalı'}</Typography>
          {active ? <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} color="error" variant="outlined"
            disabled={busy} onClick={() => void update(false)}>İzni şimdi kaldır</Button> : writable &&
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
              <TextField select size="small" label="İzin süresi" sx={{ minWidth: 150 }} value={minutes}
                disabled={busy} onChange={e => setMinutes(Number(e.target.value))}>
                {durations.map(value => <MenuItem key={value} value={value}>{value} dakika</MenuItem>)}
              </TextField>
              <Button variant="outlined" disabled={busy || query.isFetching} sx={{ minHeight: 44 }}
                onClick={() => setDialog(true)}>Geçici izin ver</Button>
            </Stack>}
        </>}
    </Stack>
    <ConfirmDialog open={dialog} title={branch.businessName + ' · ' + branch.name}
      text={minutes + ' dakika boyunca bu şubenin teslimat ayarları uzaktan değiştirilebilir. ' + details + ' İzni istediğiniz an kaldırabilirsiniz.'}
      busy={busy} confirmLabel={minutes + ' dakika izin ver'} onClose={() => { if (!busy) setDialog(false); }} onConfirm={() => void update(true)} />
  </Card>;
}
