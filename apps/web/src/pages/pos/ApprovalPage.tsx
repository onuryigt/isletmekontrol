import { Alert, Box, Button, Chip, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { errorText } from '../../components/common';
import { useSession } from '../../lib/session';
import { actions, metrics, pushHandler, type RequestList, states } from './approvals';
import { ApprovalCard } from './ApprovalCard';
import { ApprovalSettings } from './ApprovalSettings';
import { connectLive } from './liveStream';

export function ApprovalPage() {
  const { api, token, accountId, fetchImpl, user } = useSession();
  const [params, setParams] = useSearchParams();
  const [settings, setSettings] = useState(false);
  const location = useLocation();
  const signature = useRef(new URLSearchParams(location.hash.slice(1)).get('sms'));
  const smsId = useRef(params.get('id'));
  const get = (key: string) => params.get(key) ?? '';
  const change = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'id') next.delete('id');
    setParams(next, { replace: true });
  };
  const { data, error, refetch, isLoading } = useQuery({
    queryKey: ['pos-approvals', accountId, user?.id], queryFn: () => api.get<RequestList>('/pos/approvals'), refetchInterval: 30000,
  });
  const refresh = useCallback(() => { void refetch(); }, [refetch]);
  useEffect(() => {
    if (!accountId || !token) return;
    return connectLive({ fetchImpl, path: '/pos/approvals/stream', headers: () => ({ Authorization: 'Bearer ' + token, 'X-Account-Id': accountId }),
      onEvent: e => { if (e.type === 'approval' || e.type === 'hello') refresh(); }, onStatus: () => undefined });
  }, [accountId, token, fetchImpl, refresh]);
  // Adres değişince üç saniyelik tekrar engeli sıfırlanmasın.
  const openPush = useRef((id: string) => { setParams({ id }); refresh(); });
  openPush.current = id => { setParams({ id }); refresh(); };
  useEffect(() => {
    if (!accountId) return;
    const handle = pushHandler(accountId, id => openPush.current(id));
    const onMessage = (e: MessageEvent) => handle(e.data);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [accountId]);

  const rows = data?.rows ?? [];
  const branch = data?.branches.find(b => b.id === get('sube'));
  const summary = metrics(rows.filter(r => !branch || r.branchId === branch.id));
  const selected = rows.find(r => r.id === get('id'));
  const history = selected ? selected.decision !== 'PENDING' : get('sekme') === 'gecmis';
  const filtered = rows.filter(r => {
    if (selected) return selected === r;
    if (history === (r.decision === 'PENDING')) return false;
    const date = new Date(r.createdAt!).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
    return (!branch || r.branchId === branch.id) && (!get('durum') || r.decision === get('durum') || r.result === get('durum')) &&
      (!get('islem') || r.action === get('islem')) && (!get('kisi') || r.requesterName?.toLocaleLowerCase('tr').includes(get('kisi').toLocaleLowerCase('tr'))) &&
      (!get('ilk') || date >= get('ilk')) && (!get('son') || date <= get('son'));
  });
  return <Stack spacing={2}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap">
      <Typography variant="h5" component="h1">Onay talepleri</Typography>
      <Button onClick={refresh}>Yenile</Button>
    </Stack>
    <Stack direction="row" gap={1} flexWrap="wrap">
      <Chip label={'Medyan karar süresi · ' + (summary.seconds == null ? '—' : summary.seconds + ' sn')} />
      <Chip label={'Süresi dolan · %' + summary.expired} />
    </Stack>
    <TextField select label="Şube" value={branch?.id ?? ''} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} onChange={e => { change('sube', e.target.value); setSettings(false); }}>
      <MenuItem value="">Tüm şubeler</MenuItem>
      {data?.branches.map(b => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
    </TextField>
    {branch?.manage && <Button variant="outlined" onClick={() => setSettings(!settings)}>Onaycılar ve kanallar</Button>}
    {settings && branch?.manage && <ApprovalSettings key={branch.id} branchId={branch.id} />}
    <Tabs value={history ? 1 : 0} onChange={(_, v) => setParams({ sekme: v ? 'gecmis' : '', sube: get('sube') })}>
      <Tab label="Bekleyenler" /><Tab label="Geçmiş" />
    </Tabs>
    <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px,100%),1fr))' }}>
      {([['durum', 'Durum', states], ['islem', 'İşlem', actions]] as const).map(([key, label, options]) =>
        <TextField select key={key} label={label} value={get(key)} onChange={e => {
          if (key === 'durum') {
            const p = new URLSearchParams(params);
            p.delete('id'); p.set(key, e.target.value); p.set('sekme', e.target.value && e.target.value !== 'PENDING' ? 'gecmis' : ''); setParams(p);
          } else change(key, e.target.value);
        }}><MenuItem value="">Tümü</MenuItem>{Object.entries(options).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>)}
      <TextField label="Talep eden" value={get('kisi')} onChange={e => change('kisi', e.target.value)} />
      {['ilk', 'son'].map(k => <TextField key={k} type="date" label={k === 'ilk' ? 'Başlangıç' : 'Bitiş'} InputLabelProps={{ shrink: true }} value={get(k)} onChange={e => change(k, e.target.value)} />)}
    </Box>
    {selected && <Button onClick={() => change('id', '')}>Listeye dön</Button>}
    {error && <Alert severity="error">{errorText(error)}</Alert>}
    {!filtered.length && <Typography role="status">{isLoading ? 'Talepler yükleniyor…' : 'Gösterilecek talep yok.'}</Typography>}
    {filtered.map(r => <ApprovalCard key={r.id} row={r} expanded={!!selected} onToggle={() => change('id', selected ? '' : r.id)}
      cancel={data?.branches.find(b => b.id === r.branchId)?.manage}
      decide={async (id, decision, note) => {
        await api.post('/pos/approvals/' + id + '/decision', { decision, note, signature: id === smsId.current ? signature.current ?? undefined : undefined,
          channel: window.innerWidth < 600 ? 'APP' : branch ? 'VENUE_PANEL' : 'PANEL' });
        await refetch();
      }} />)}
  </Stack>;
}
