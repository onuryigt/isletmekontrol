import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import { ProductStudio } from './ProductStudio';
import ExtensionOutlined from '@mui/icons-material/ExtensionOutlined';
import HubOutlined from '@mui/icons-material/HubOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  InputAdornment, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { useDs } from '../../design/ds';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { labels, searchKey } from '../panel/market/catalog';
import { MarketBilling } from './MarketBilling';
import { marketPath, parsePrice, reviewDraft, startDraft, tiers, type Draft, type MarketPricing } from './marketPricing';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

export function PlatformMarketPage() {
  const me = usePlatformMe();
  const role = me.data?.isPlatformAdmin ? me.data.role : null;
  const allowed = role === 'ADMIN' || role === 'OPERATIONS';
  const catalog = usePlatformQuery<MarketPricing>(['market'], marketPath, allowed);
  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorAlert error={me.error} />;
  if (!allowed) return <Alert severity="warning">Bu sayfa için yetkiniz yok.</Alert>;
  if (!catalog.data) return catalog.isError ? <ErrorAlert error={catalog.error} /> : <Loading />;
  return <>
    <ErrorAlert error={catalog.error} />
    <MarketEditor key={role} current={catalog.data} editable={role === 'ADMIN'} loading={catalog.isFetching}
      refresh={() => void catalog.refetch()} />
  </>;
}

const filters = { all: 'Tümü', module: 'Modüller', integration: 'Entegrasyonlar', closed: 'Kapalı', invalid: 'Hatalı fiyatlar' };

function MarketEditor({ current, editable, refresh, loading }: {
  current: MarketPricing; editable: boolean; refresh(): void; loading: boolean;
}) {
  const ds = useDs();
  const [studio,setStudio] = useState<string | null>(null);
  const item = current.items.find(i=>i.key===studio);
  const studioList = usePlatformQuery<{items:Array<{key:string;revision:number;publishedRevision:number|null;
    lastRun:null|{createdAt:string;ok:boolean;stale:boolean;revision:number}}>}>(
      ['product-studio',current.revision],'/platform/product-studio',editable);
  const states = new Map(studioList.data?.items.map(i=>[i.key,i]));
  const client = usePlatform();
  const cache = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [dialog, setDialog] = useState<'review' | 'discard' | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const state = draft ?? startDraft(current);
  const { source, prices, open, yearlyFreeMonths } = state;
  const { changes, invalid, body } = reviewDraft(state);
  const dirty = invalid.size > 0 || changes.length > 0;

  function clear() {
    setDraft(null);
    setReason('');
    setDialog(null);
    if (filter === 'invalid') setFilter('all');
  }

  const save = useMutation({
    retry: false,
    mutationFn: () => client.put<MarketPricing>(marketPath, { ...body, reason: reason.trim() }),
    onSuccess: async data => {
      await cache.cancelQueries({ queryKey: ['platform', 'market'] });
      cache.setQueryData(['platform', 'market'], data);
      for (const key of ['module-market', 'modules', 'quote', 'plans', 'discount-quote']) {
        void cache.invalidateQueries({ queryKey: [key] });
      }
      clear();
      setNotice('Market güncellendi. Yayındaki sürüm • ' + data.revision);
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) {
        setDialog(null);
        refresh();
      }
    },
  });
  const stale = source.revision !== current.revision || (save.error instanceof ApiError && save.error.status === 409);
  const ready = editable && !invalid.size && !!changes.length && !stale && !save.isPending;
  const validReason = reason.trim().length >= 12 && reason.trim().length <= 300;
  const update = (patch: Partial<Draft>) => {
    setNotice('');
    setDraft({ ...state, ...patch });
  };
  function price(key: string, label: string, before: number) {
    if (!editable) return <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography fontWeight={650}>{fmtMoney(before)}</Typography>
    </Box>;
    return <TextField key={key} size="small" label={label} value={prices[key]} error={invalid.has(key)}
      sx={{ width: '100%' }} onChange={e => update({ prices: { ...prices, [key]: e.target.value } })}
      helperText={invalid.has(key) ? '0,01–100.000 TL girin. Binlik ayırıcı kullanmayın.'
        : before !== parsePrice(prices[key]) ? 'Yayında • ' + fmtMoney(before) : undefined}
      slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 10 }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }} />;
  }
  const counts = {
    all: source.items.length,
    module: source.items.filter(i => i.kind === 'module').length,
    integration: source.items.filter(i => i.kind === 'integration').length,
    closed: source.items.filter(i => !open[i.key] || i.status === 'unverified').length,
    invalid: source.items.filter(i => invalid.has(i.key)).length,
  };
  const visible = source.items.filter(i => (filter === 'all' || filter === i.kind ||
    (filter === 'closed' && (!open[i.key] || i.status === 'unverified')) || (filter === 'invalid' && invalid.has(i.key))) &&
    searchKey([i.label, i.description, i.key, i.category].join(' ')).includes(searchKey(term.trim())));
  return <>
    {editable && item && <ProductStudio key={item.key} item={item} onClose={()=>setStudio(null)}
      onChange={()=>void studioList.refetch()} />}
    <PageHeader title="Market ve fiyatlar" subtitle={'Sürüm ' + current.revision + (current.updatedAt ? ' • ' + fmtDateTime(current.updatedAt) : ' • Başlangıç tarifesi')}
      action={<Button onClick={()=>{refresh(); if(editable) void studioList.refetch();}} disabled={loading || save.isPending} startIcon={<RefreshOutlined />}>Yenile</Button>} />
    <Stack gap={2}>
      {editable && <MarketBilling />}
      {!editable && <Alert severity="info">Fiyatları ve satış durumunu yalnızca yöneticiler değiştirebilir.</Alert>}
      <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
        <Typography component="h2" variant="h6">Standart abonelik</Typography>
        <Typography variant="body2" color="text.secondary">Tüm fiyatlar şube başına aylık tutardır. %{source.vatPercent} KDV ayrıca eklenir.</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))', xl: 'repeat(4,minmax(0,1fr))' }, gap: 2, mt: 2.5 }}>
          {tiers(source.multiBranchUpTo).map(([key, label]) => <Box key={key}>{price(key, label, source[key])}</Box>)}
          <TextField select size="small" label="Yıllık ödemede ücretsiz süre" disabled={!editable}
            slotProps={{ select: { native: true } }} value={yearlyFreeMonths} onChange={e => update({ yearlyFreeMonths: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, n) => <option key={n} value={n}>{n ? n + ' ay' : 'İndirim yok'}</option>)}
          </TextField>
        </Box>
      </Card>

      <Card variant="outlined">
        <Stack gap={1.75} sx={{ p: { xs: 2, md: 2.5 } }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
            <Box>
              <Typography component="h2" variant="h6">Ürün kataloğu</Typography>
              <Typography variant="body2" color="text.secondary">Açma ve kapatma yeni satış ve kurulumları etkiler.</Typography>
            </Box>
            <TextField type="search" size="small" label="Ürün veya kategori ara" value={term} onChange={e => setTerm(e.target.value)}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchOutlined /></InputAdornment> } }} />
          </Stack>
          <Stack direction="row" gap={0.75} flexWrap="wrap" role="group" aria-label="Ürün filtresi">
            {(Object.keys(filters) as (keyof typeof filters)[]).map(key => key === 'invalid' && !counts.invalid && filter !== key ? null :
              <Button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)} color="inherit"
                sx={{ minHeight: 40, px: 1.5, ...(filter === key ? { color: ds.accent, bgcolor: ds.accentSoft } : {}) }}>
                {filters[key]} · {counts[key]}
              </Button>)}
          </Stack>
        </Stack>
        {!visible.length && <EmptyState title="Ürün bulunamadı" action={<Button onClick={() => { setTerm(''); setFilter('all'); }}>Filtreleri temizle</Button>} />}
        {visible.map(i => {
          const Icon = i.kind === 'module' ? ExtensionOutlined : HubOutlined;
          const status = states.get(i.key);
          const run = status?.lastRun;
          const verified = i.status !== 'unverified';
          const available = verified && open[i.key];
          return <Box key={i.key} component="article" aria-label={i.label}
            sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) 210px 145px' }, gap: 2, alignItems: 'center',
              p: { xs: 2, md: 2.5 }, borderTop: 1, borderColor: 'divider' }}>
            <Stack direction="row" gap={1.5}>
              <Box sx={{ borderRadius: 2, bgcolor: i.kind === 'module' ? ds.accentSoft : ds.surface2, color: i.kind === 'module' ? ds.accent : ds.ink2,
                display: 'grid', placeItems: 'center', flexShrink: 0, width: 40, height: 40 }}><Icon fontSize="small" /></Box>
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography variant="caption" color="text.secondary">{i.category} · v{i.version}</Typography>
                <Typography component="h3" fontWeight={700}>{i.label}</Typography>
                <Typography variant="body2" color="text.secondary">{i.description}</Typography>
                {editable && <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{my:1}}>
                  <Button variant="outlined" size="small" startIcon={<FolderOpenOutlined />} aria-label={i.label+' dosyalarını aç'}
                    onClick={()=>setStudio(i.key)}>Ürün dosyaları</Button>
                  {status && <Typography variant="caption">Taslak {status.revision} · {status.publishedRevision===null?'Onay bekliyor':'Onaylı '+status.publishedRevision}</Typography>}
                  <Chip size="small" variant="outlined" color={!run?'default':run.stale?'warning':run.ok?'success':'error'}
                    label={run?(run.stale?'Tekrar test gerekli':run.ok?'Test geçti':'Test başarısız')+' · '+fmtDateTime(run.createdAt)
                      :studioList.isError?'Durum alınamadı':status?'Test yapılmadı':'Durum okunuyor…'}/>
                </Stack>}
                {!!i.requires.length && <Typography variant="caption">
                  Gerekenler · {i.requires.map(key => (source.items.find(m => m.key === key)?.label ?? key) + (open[key] === false ? ' (satışa kapalı)' : '')).join(', ')}
                </Typography>}
                {i.status === 'pilot' && <Chip size="small" sx={{ ml: 0.5 }} label={labels.pilot} />}
              </Box>
            </Stack>
            {i.standard ? <Typography variant="body2" color="text.secondary">Standart abonelikte</Typography>
              : i.monthlyKurus === null ? <Typography variant="body2" color="text.secondary">Modüle dahil</Typography>
              : price(i.key, i.label + ' fiyatı', i.monthlyKurus)}
            {i.standard ? <Chip label="Hep açık" color="success" /> : !verified ? <Typography variant="body2" color="text.secondary">{labels.unverified}</Typography> : editable ?
              <FormControlLabel sx={{ m: 0 }} control={<Switch checked={available} slotProps={{ input: { 'aria-label': i.label + (i.kind === 'module' ? ' yeni satış' : ' yeni kurulum') } }}
                onChange={e => update({ open: { ...open, [i.key]: e.target.checked } })} />} label={available ? 'Açık' : 'Kapalı'} />
              : <Chip label={available ? 'Açık' : 'Kapalı'} color={available ? 'success' : 'default'} />}
          </Box>;
        })}
      </Card>
      {(notice || draft) && <Stack sx={{ position: 'sticky', bottom: 8, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2, boxShadow: 3, p: 1.5, zIndex: 1 }} gap={1}>
        {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
        {draft && <>
          {stale && <Alert severity="warning">Tarife değişti. Taslak korunuyor. Yeni tarifeyi almak için taslağı silin ve yenileyin.</Alert>}
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Typography sx={{ mr: 'auto' }} role="status">{changes.length} değişiklik{invalid.size ? ' · ' + invalid.size + ' hatalı fiyat' : ''}</Typography>
            <Button disabled={save.isPending} onClick={() => dirty ? setDialog('discard') : clear()}>Taslağı sil</Button>
            <Button variant="contained" disabled={!ready} onClick={() => { save.reset(); setDialog('review'); }}>Değişiklikleri incele</Button>
          </Stack>
        </>}
      </Stack>}
    </Stack>
    <ConfirmDialog open={dialog === 'discard'} title="Taslak silinsin mi?" text="Yayımlanmamış değişiklikler kaybolacak."
      danger confirmLabel="Sil" onClose={() => setDialog(null)} onConfirm={() => { clear(); save.reset(); refresh(); }} />
    <Dialog open={dialog === 'review'} fullWidth maxWidth="sm" onClose={() => { if (!save.isPending) setDialog(null); }}>
      <DialogTitle>Tarife değişiklikleri</DialogTitle>
      <DialogContent dividers>
        <Stack gap={2}>
          <Alert severity="warning">Yeni fiyatlar tüm müşterilerin sonraki satın alma ve yenilemelerinde geçerli olur. Kapatılan ürünlerin mevcut kurulumları korunur.</Alert>
          {changes.map((c, index) => <Stack key={index} direction="row" gap={1} justifyContent="space-between" flexWrap="wrap">
            <Typography fontWeight={600}>{c.label}</Typography><Typography>{c.before} → {c.after}</Typography>
          </Stack>)}
          <TextField multiline minRows={2} label="Değişiklik gerekçesi" value={reason} onChange={e => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }} helperText={'İşlem kaydına eklenir. En az 12 karakter · ' + reason.trim().length + '/300'} />
          {stale && <Alert severity="warning">Tarife başka bir kullanıcı tarafından değiştirildi.</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={() => setDialog(null)} disabled={save.isPending}>Geri dön</Button>
        <Button variant="contained" disabled={!validReason || !ready} onClick={() => save.mutate()}>Tarifeyi yayımla</Button>
      </DialogActions>
    </Dialog>
  </>;
}
