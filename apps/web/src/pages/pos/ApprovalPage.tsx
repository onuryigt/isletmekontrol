import { Alert, Autocomplete, Box, Button, Chip, MenuItem, Skeleton, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { DateRangeField } from '../../components/table/DateRangeField';
import { isDay, parseDay, presetRange, type DayRange } from '../../lib/dateRange';
import { errorText } from '../../components/common';
import { t } from '../../i18n';
import { fmtPct } from '../../lib/format';
import { useSession } from '../../lib/session';
import { actions, approvalQuery, metrics, pushHandler, recentMonths, type RequestList, sortRequests, states, waitingForVoid } from './approvals';
import { ApprovalCard } from './ApprovalCard';
import { ApprovalNotices } from './ApprovalNotices';
import { ApprovalSettings } from './ApprovalSettings';
import { RequesterTable } from './RequesterTable';
import { connectLive } from './liveStream';
import { searchKey } from '../../lib/searchKey';

export function ApprovalPage() {
  const { api, token, accountId, fetchImpl, user } = useSession();
  const [params, setParams] = useSearchParams();
  const [settings, setSettings] = useState(false);
  const location = useLocation();
  const signature = useRef(new URLSearchParams(location.hash.slice(1)).get('sms'));
  const smsId = useRef(params.get('id'));
  const get = (key: string) => params.get(key) ?? '';
  const change = (k: string, v: string): void => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'id') next.delete('id');
    if (k === 'sube') { next.delete('uye'); next.delete('kisi'); }
    if (k === 'id' && !v) {
      next.delete('hesap');
      if (history) next.set('sekme', 'gecmis');
      if (get('durum') === 'PENDING' && history) next.delete('durum');
    }
    setParams(next, { replace: true });
  };
  // Tarih aralığı ve talep eden sunucuda da süzülür (bekleyenler her zaman gelir).
  const today0 = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  const range0 = isDay(get('ilk')) && isDay(get('son')) ? { from: get('ilk'), to: get('son') } : presetRange('last30', parseDay(today0));
  const serverQuery = approvalQuery(range0, get('uye'));
  const { data, error, refetch, isLoading } = useQuery({
    queryKey: ['pos-approvals', accountId, user?.id, serverQuery], queryFn: () => api.get<RequestList>('/pos/approvals' + serverQuery), refetchInterval: 30000,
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
    const onMessage = (e: MessageEvent) => {
      if (e.data?.kind === 'POS_APPROVAL' && e.data.accountId === accountId && e.data.refreshOnly) refresh();
      else handle(e.data);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [accountId, refresh]);

  const start = useRef<number | null>(null);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const rows = data?.rows ?? [];
  const branch = data?.branches.find(b => b.id === get('sube'));
  const requesters = branch ? branch.requesters : data?.requesters;
  const branchRows = rows.filter(r => !branch || r.branchId === branch.id);
  const summary = metrics(branchRows);
  const selected = !get('hesap') || get('hesap') === accountId ? rows.find(r => r.id === get('id')) : undefined;
  const people = new Map(rows.filter(r => r.requesterName && (!branch || r.branchId === branch.id))
    .map(r => [r.requesterId ?? r.requesterName!, r.requesterName!]));
  const person = get('uye');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  const now = parseDay(today);
  const last30 = presetRange('last30', now);
  const range = isDay(get('ilk')) && isDay(get('son')) ? { from: get('ilk'), to: get('son') } : last30;
  const setRange = (value: DayRange) => {
    const next = new URLSearchParams(params);
    next.delete('id');
    next.set('ilk', value.from);
    next.set('son', value.to);
    setParams(next, { replace: true });
  };
  const history = selected ? selected.decision !== 'PENDING' : get('sekme') === 'gecmis';
  const filtered = rows.filter(r => {
    if (get('id')) return selected === r;
    if (person && (r.requesterId ?? r.requesterName) !== person) return false;
    if (history === (r.decision === 'PENDING')) return false;
    const date = new Date(r.createdAt!).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
    return (!branch || r.branchId === branch.id) && (!get('durum') || r.decision === get('durum') || r.result === get('durum') ||
      (get('durum') === 'WAITING_POS' && waitingForVoid(r))) &&
      (!get('islem') || r.action === get('islem')) && (!get('kisi') || searchKey(r.requesterName ?? '').includes(searchKey(get('kisi')))) &&
      date >= range.from && date <= range.to;
  });
  // u-pano: bekleyenler sekmesinde varsayılan sıra en uzun bekleyenden başlar (süresi dolanlar sona).
  const ascending = get('sira') ? get('sira') === 'artan' : !history;
  sortRequests(filtered, ascending, Date.now());
  return <Stack spacing={2}
    onTouchStart={e => {
      const scroll = e.currentTarget.closest('main');
      start.current = !window.scrollY && !scroll?.scrollTop && e.touches.length === 1 ? e.touches[0].clientY : null;
    }}
    onTouchEnd={e => {
      if (start.current != null && e.changedTouches[0]?.clientY - start.current >= 80) refresh();
      start.current = null;
    }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap">
      <Typography variant="h5" component="h1">{t('Onay talepleri')}</Typography>
      <Button onClick={refresh}>{t('Yenile')}</Button>
    </Stack>
    {!get('id') && <>
      <Stack direction="row" gap={1} flexWrap="wrap" data-tour="f-onay-talep-olcum">
        <Chip label={t('Medyan karar süresi') + ' · ' + (summary.seconds == null ? '—' : t('{n} sn', { n: summary.seconds }))} />
        <Chip label={t('Süresi dolan|durum') + ' · ' + fmtPct(summary.expired)} />
        {accountId && user?.id && <ApprovalNotices key={accountId + user.id} accountId={accountId} userId={user.id} />}
      </Stack>
      <TextField select label={t('Şube')} value={branch?.id ?? ''} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} onChange={e => { change('sube', e.target.value); setSettings(false); }}>
        <MenuItem value="">{t('Tüm şubeler')}</MenuItem>
        {data?.branches.map(b => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
      </TextField>
      {branch?.manage && <Button variant="outlined" data-tour="f-onay-talep-onaycilar" onClick={() => setSettings(!settings)}>{t('Onaycılar ve kanallar')}</Button>}
      {settings && branch?.manage && <ApprovalSettings key={branch.id} branchId={branch.id} />}
    </>}
    <Tabs value={history ? 1 : 0} onChange={(_, v) => {
      const next = new URLSearchParams(params);
      for (const key of ['id', 'hesap', 'durum']) next.delete(key);
      next.set('sekme', v ? 'gecmis' : '');
      setParams(next);
    }}>
      <Tab label={t('Bekleyenler')} /><Tab label={t('Geçmiş')} />
    </Tabs>
    {!get('id') && <>
      <Box data-tour="f-onay-talep-suzgec" sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px,100%),1fr))' }}>
        {([['durum', t('Durum'), states], ['islem', t('İşlem'), actions]] as const).map(([key, label, options]) =>
          <TextField select key={key} label={label} value={get(key)} onChange={e => {
            if (key === 'durum') {
              const p = new URLSearchParams(params);
              p.delete('id'); p.set(key, e.target.value); p.set('sekme', e.target.value && e.target.value !== 'PENDING' ? 'gecmis' : ''); setParams(p);
            } else change(key, e.target.value);
          }}><MenuItem value="">{t('Tümü')}</MenuItem>{Object.entries(options).map(([k, v]) => <MenuItem key={k} value={k}>{t(v)}</MenuItem>)}</TextField>)}
        <Autocomplete freeSolo options={[...people.keys()]} value={person || null}
          getOptionLabel={id => people.get(id) ?? id}
          inputValue={people.get(person) ?? get('kisi')}
          onInputChange={(_, value, reason) => {
            if (reason !== 'input' && reason !== 'clear') return;
            const next = new URLSearchParams(params);
            next.delete('uye');
            next.set('kisi', value);
            setParams(next, { replace: true });
          }}
          onChange={(_, id, reason) => {
            if (reason !== 'selectOption' || !id) return;
            const next = new URLSearchParams(params);
            next.delete('kisi');
            next.set('uye', id);
            setParams(next, { replace: true });
          }}
          renderInput={props => <TextField {...props} label={t('Talep eden')} />} />
        <TextField select label={t('Tarih sırası')} value={ascending ? 'artan' : 'azalan'} onChange={e => change('sira', e.target.value)}>
          <MenuItem value="azalan">{t('Önce en yeni')}</MenuItem><MenuItem value="artan">{history ? t('Önce en eski') : t('Önce en uzun bekleyen')}</MenuItem>
        </TextField>
      </Box>
      <Stack direction="row" gap={1} flexWrap="wrap">
        <DateRangeField now={now} value={range} onChange={setRange} presets={['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth']} />
        {[2, 3, 6].map(n => <Button key={n} size="small" onClick={() => setRange(recentMonths(today, n))}>{t('Son {n} ay', { n })}</Button>)}
        <Button size="small" onClick={() => setParams(history ? { sekme: 'gecmis' } : {})}>{t('Süzgeçleri temizle')}</Button>
      </Stack>
    </>}
    {!get('id') && history && !!requesters?.length && <RequesterTable requests={branchRows} rows={requesters} selected={person}
      onSelect={id => { const next = new URLSearchParams(params); next.delete('kisi'); if (id) next.set('uye', id); else next.delete('uye'); setParams(next, { replace: true }); }} />}
    {get('id') && <Button onClick={() => change('id', '')}>{t('Listeye dön')}</Button>}
    {error && <Alert severity="error">{errorText(error)}</Alert>}
    {isLoading && <Stack role="status" aria-label={t('Talepler yükleniyor')} spacing={1}>
      {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} variant="rounded" height={64} />)}
    </Stack>}
    {!isLoading && !error && !filtered.length && <Typography role="status">{get('id') ? t('Talep bulunamadı veya bu hesapta erişiminiz yok.') :
      history && range.from === last30.from && range.to === today ? t('Son 30 günde gösterilecek talep yok.') : t('Gösterilecek talep yok.')}</Typography>}
    {filtered.map(r => <ApprovalCard key={r.id} row={r} expanded={!!selected} onToggle={() => change('id', selected ? '' : r.id)}
      cancel={data?.branches.find(b => b.id === r.branchId)?.manage}
      decide={async (id, decision, note) => {
        await api.post('/pos/approvals/' + id + '/decision', { decision, note, signature: id === smsId.current ? signature.current ?? undefined : undefined,
          channel: window.matchMedia?.('(display-mode: standalone)').matches ? 'APP' : branch ? 'VENUE_PANEL' : 'PANEL' });
        await refetch();
      }} />)}
  </Stack>;
}
