import {
  Alert, Box, Button, Card, Chip, FormControlLabel, MenuItem, Stack, Switch,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { type AccountRow, type Paged, usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';
import { adminPath } from '../../lib/staffSite';

const path = '/platform/pos-rollout';
const stages = ['paused', 'pilot', '10', '100'] as const;
type Stage = typeof stages[number];
const labels: Record<Stage, string> = {
  paused: 'Duraklatıldı', pilot: 'Pilot hesaplar', '10': 'Pilot ve yaklaşık %10', '100': 'Tüm hesaplar',
};
const features = {
  setupHints: 'Kurulum ipuçları',
  releaseBanner: 'Sürüm duyurusu',
  queueStatus: 'Kuyruk durumu',
};
type Flag = keyof typeof features;
const flagKeys = Object.keys(features) as Flag[];
type Policy = {
  revision: number;
  stage: Stage;
  pilotAccountIds: string[];
  flags: Record<Flag, boolean>;
  targetVersion: string;
};
type Counts = { total: number; recent: number; errors: number };
type Readiness = { ready: boolean; pilotsReady: number; pilotsTotal: number; errors: number };
type State = Policy & { readiness?: Readiness; updatedAt: string | null; summary: Counts; versions: (Counts & {version:string})[] };
type Terminal = { terminalId: string; accountId: string; branchId: string; version: string;
  health: 'ok' | 'error'; lastSeenAt: string; enabled: boolean };
type Fleet = { items: Terminal[]; total: number; page: number; pageSize: number };

function snapshot({revision, stage, pilotAccountIds, flags, targetVersion}: Policy): Policy {
  return { revision, stage, pilotAccountIds, flags, targetVersion };
}
function describe(policy: Policy) {
  return flagKeys.filter(k => policy.flags[k]).map(k => features[k]).join(', ') || 'Özellik seçilmedi';
}

function AccountPicker({ids, change}: {ids: string[]; change(ids: string[]): void}) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const list = usePlatformQuery<Paged<AccountRow>>(['pos-pilot-search',term],
    '/platform/accounts?limit=10&q=' + encodeURIComponent(term), !!term);
  return <Stack spacing={1}>
    <Typography variant="subtitle2">Pilot hesaplar · {ids.length}/100</Typography>
    <Stack direction="row" gap={1} flexWrap="wrap">
      {ids.map(id => <Chip key={id} title={id} sx={{maxWidth:'100%'}} label={id}
        onDelete={() => change(ids.filter(v => v !== id))} />)}
    </Stack>
    <Stack component="form" direction="row" spacing={1} onSubmit={e => {
      e.preventDefault();
      if (search.trim()) setTerm(search.trim());
    }}>
      <TextField label="Hesap veya işletme adı" fullWidth size="small" value={search}
        inputProps={{maxLength:120}} onChange={e => { setSearch(e.target.value); setTerm(''); }} />
      <Button type="submit" disabled={!search.trim()}>Ara</Button>
    </Stack>
    {term && list.isPending && <Loading />}
    {term && <ErrorAlert error={list.error} />}
    {term && list.data && <>
      {!list.data.items.length && <Typography>Hesap bulunamadı.</Typography>}
      {list.data.total > 10 && <Typography variant="caption">İlk on sonuç gösteriliyor. Aramayı daraltın.</Typography>}
      {list.data.items.map(a => <Stack direction="row" key={a.id} spacing={1} alignItems="center">
        <Box flexGrow={1} sx={{overflowWrap:'anywhere'}}>
          <Typography>{a.name}</Typography>
          <Typography variant="caption">{a.id}</Typography>
        </Box>
        <Button disabled={ids.includes(a.id) || ids.length >= 100} onClick={() => change([...ids,a.id])}>
          {ids.includes(a.id) ? 'Eklendi' : 'Ekle'}
        </Button>
      </Stack>)}
    </>}
  </Stack>;
}

function PolicyEditor({state, admin}: {state: State; admin: boolean}) {
  const platform = usePlatform();
  const cache = useQueryClient();
  // Never rebase an unconfirmed edit onto a newer server revision.
  const [draft, edit] = useState<Policy | null>(null);
  const [pending, confirm] = useState<Policy | null>(null);
  const conflict = draft !== null && draft.revision !== state.revision;
  const save = useMutation({
    mutationFn: (body: Policy) => platform.put<State>(path, body),
    retry: false,
    onSuccess: async next => {
      cache.setQueryData(['platform','pos-rollout'], next);
      confirm(null);
      edit(null);
      await cache.invalidateQueries({ queryKey: ['platform','pos-terminals'] });
    },
    onError: async error => {
      confirm(null);
      if (error instanceof ApiError && (error.status === 409 || error.status === 400))
        await cache.invalidateQueries({ queryKey: ['platform','pos-rollout'] });
    },
  });
  const busy = save.isPending;
  const { readiness } = state;
  const locked = draft?.stage === '10' || draft?.stage === '100';
  const settingsChanged = draft && (draft.targetVersion !== state.targetVersion ||
    flagKeys.some(k => draft.flags[k] !== state.flags[k]) ||
    draft.pilotAccountIds.length !== state.pilotAccountIds.length ||
    draft.pilotAccountIds.some(id => !state.pilotAccountIds.includes(id)));
  function blocked(stage: Stage) {
    const step = stages.indexOf(stage) - stages.indexOf(state.stage);
    return step > 1 || (step > 0 && stage !== 'pilot' && (!readiness?.ready || !!settingsChanged));
  }
  const invalid = draft && (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/.test(draft.targetVersion) ? 'Sürümü Latin harfi veya rakamla başlatın. En fazla 40 karakter kullanın. Nokta, alt çizgi ve tire eklenebilir.'
    : draft.stage === 'pilot' && !draft.pilotAccountIds.length ? 'Pilot aşaması için bir hesap seçin.'
    : blocked(draft.stage) ? 'Kapsamı genişletmek için güncel raporları kontrol edin.'
    : null
  );
  function change(patch: Partial<Policy>) {
    if (draft && !busy) edit({...draft,...patch});
  }
  return <Card variant="outlined" sx={{p:2}}>
    <Stack spacing={2}>
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
        <Typography variant="h6" component="h2">Özellik dağıtımı</Typography>
        <Chip label={labels[state.stage]} color={state.stage === 'paused' ? 'default' : 'primary'} />
      </Stack>
      <Box sx={{overflowWrap:'anywhere'}}>
        <Typography fontWeight={600}>Hedef {state.targetVersion} · {state.pilotAccountIds.length} pilot hesap</Typography>
        <Typography>{describe(state)}</Typography>
        {!!state.pilotAccountIds.length && <details>
          <summary>Pilot hesapları göster</summary>
          <Stack>{state.pilotAccountIds.map(id => <Link key={id} to={adminPath('/hesaplar/')+id}>{id}</Link>)}</Stack>
        </details>}
        <Typography variant="body2" color="text.secondary">Kayıt {state.revision}{state.updatedAt && ' · '+fmtDateTime(state.updatedAt)}</Typography>
      </Box>
      <Typography variant="body2">Bu ayar, destekleyen kasalarda seçilen özelliklerin görünürlüğünü değiştirir. Hedef sürüm bilgi amaçlıdır. Uygulama kurulmaz, oturum kapanmaz. Çevrimdışı cihazlar değişikliği yeniden bağlanınca alır.</Typography>
      {(state.stage === 'pilot' || state.stage === '10') && (
        <Alert severity={readiness?.ready ? 'success' : 'warning'}>
          <Typography fontWeight={600}>{readiness?.ready ? 'Kapsam genişletilebilir' : 'Kapsam genişletilemiyor'}</Typography>
          {readiness && <Typography variant="body2">Sağlıklı pilot hesaplar {readiness.pilotsReady}/{readiness.pilotsTotal} · Kapsamdaki hatalı cihazlar {readiness.errors}</Typography>}
          Son 15 dakikada her pilot hesaptan en az bir kasa güncel ayarı uygulayıp sağlıklı çalıştığını bildirmeli. Kapsamda güncel hata kalmamalı.
          {!readiness?.ready && ' Son durumu görmek için Yenile’ye basın.'}
        </Alert>
      )}
      {!admin ? <Typography variant="body2">Destek hesabı yalnızca görüntüleyebilir.</Typography> : <>
        <ErrorAlert error={save.error} />
        {save.isSuccess && !draft && <Alert severity="success">Dağıtım ayarı kaydedildi. Cihazlardan yeni rapor bekleniyor.</Alert>}
        <Stack direction="row" gap={1} flexWrap="wrap">
          {!draft && <Button disabled={busy} variant="contained" onClick={() => {
            save.reset(); edit(snapshot(state));
          }}>Dağıtımı düzenle</Button>}
          {state.stage !== 'paused' && <Button disabled={busy} color="warning" variant="outlined"
            onClick={() => confirm({...snapshot(state),stage:'paused'})}>Dağıtımı duraklat</Button>}
        </Stack>
        {draft && <>
          {conflict && <Alert severity="warning">Başka bir yönetici ayarı değiştirdi. Taslağı kapatıp güncel ayarı yeniden açın.</Alert>}
          <TextField label="Hedef sürüm" helperText="Sürüm duyurusu açıksa hedef sürüm, farklı bir sürüm kullanan kasalara gösterilir." value={draft.targetVersion} disabled={busy || locked}
            onChange={e => change({targetVersion:e.target.value})} inputProps={{maxLength:40}} />
          <TextField select label="Dağıtım aşaması" value={draft.stage} disabled={busy}
            onChange={e => change({stage:e.target.value as Stage})}>
            {stages.map(v => <MenuItem key={v} value={v} disabled={blocked(v)}>{labels[v]}</MenuItem>)}
          </TextField>
          <Typography variant="body2">Önce pilot hesaplarda kontrol edin. Sonra %10 ve tüm hesaplar adımlarını ayrı ayrı onaylayın.</Typography>
          {locked ? <Typography variant="body2">Hedefi, pilotları veya özellikleri değiştirmek için pilot aşamasına dönün veya dağıtımı duraklatın.</Typography> : <>
            {settingsChanged && draft.stage === 'pilot' && <Alert severity="info">Kapsamı genişletmeden önce pilot ayarlarını kaydedin ve yeni raporları bekleyin.</Alert>}
            <AccountPicker ids={draft.pilotAccountIds} change={ids => change({pilotAccountIds:ids})} />
          </>}
          <Box>
            {flagKeys.map(k => <FormControlLabel key={k} label={features[k]} control={<Switch checked={draft.flags[k]} disabled={busy || locked}
              onChange={e => change({flags:{...draft.flags,[k]:e.target.checked}})} />} />)}
          </Box>
          {invalid && <Alert severity="warning">{invalid}</Alert>}
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button disabled={busy} onClick={() => {edit(null); save.reset();}}>Taslağı kapat</Button>
            <Button variant="contained" disabled={!!invalid || busy || conflict || JSON.stringify(snapshot(state)) === JSON.stringify(draft)}
              onClick={() => confirm(draft)}>Değişiklikleri incele</Button>
          </Stack>
        </>}
        {pending && <ConfirmDialog open title={pending.stage === 'paused' ? 'Dağıtım duraklatılsın mı?' : 'Dağıtım ayarını onaylayın'}
          text={labels[pending.stage]+' · '+pending.targetVersion+' · '+pending.pilotAccountIds.length+' pilot hesap. '+describe(pending)+'. '+
            (pending.stage === 'paused' ? 'Seçili özellikler sonraki bağlantıda kapanır. Yüklü sürüm korunur.' : 'Uygulama dosyalarını değiştirmez.')}
          busy={busy} blocked={pending.revision !== state.revision || blocked(pending.stage)}
          danger={pending.stage === '100'} confirmLabel={pending.stage === 'paused'?'Duraklat':'Ayarı kaydet'}
          onClose={() => {if (!busy) confirm(null);}}
          onConfirm={() => {if (!busy && pending.revision === state.revision && !blocked(pending.stage)) save.mutate(pending);}} />}
      </>}
    </Stack>
  </Card>;
}

function VersionSummary({state, admin}: {state: State; admin: boolean}) {
  const {summary} = state;
  return <Card variant="outlined" sx={{p:2}}>
    <Stack spacing={2}>
      <Typography variant="h6" component="h2">Sürüm dağılımı</Typography>
      <Typography>{summary.total} terminal · Son 15 dakikada rapor veren {summary.recent} cihaz · {summary.errors} hatalı</Typography>
      <TableContainer>
        <Table size="small" aria-label="Sürümler">
          <TableHead><TableRow>
            <TableCell>Sürüm</TableCell><TableCell align="right">Toplam</TableCell>
            <TableCell align="right">Son 15 dk</TableCell><TableCell align="right">Hata</TableCell>
          </TableRow></TableHead>
          <TableBody>{state.versions.map(v => <TableRow key={v.version}>
            <TableCell>{v.version}</TableCell><TableCell align="right">{v.total}</TableCell>
            <TableCell align="right">{v.recent}</TableCell><TableCell align="right">{v.errors}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>
      {!state.versions.length && <Typography>Henüz sürüm bildiren kasa yok.</Typography>}
      <Typography variant="body2" color="text.secondary">Yalnızca sürüm bildiren cihazlar listelenir. Hata sayısı son 15 dakikadaki raporlara dayanır. Hata bildiren kasalarda dağıtılan özellikler sağlıklı bildirim gelene kadar kapanır. Dahil görünen cihazlar ayarı henüz almamış olabilir.</Typography>
      {admin && <Button component={Link} to={adminPath('/kayit')} sx={{alignSelf:'flex-start'}}>İşlem kaydını aç</Button>}
    </Stack>
  </Card>;
}

export default function PlatformUpdatesPage() {
  const [page, setPage] = useState(1);
  const me = usePlatformMe();
  const admin = !!(me.data?.isPlatformAdmin && me.data.role === 'ADMIN');
  const policy = usePlatformQuery<State>(['pos-rollout'], path);
  const devices = usePlatformQuery<Fleet>(['pos-terminals',page],path+'/terminals?page='+page);
  const busy = policy.isFetching || devices.isFetching;
  const fleet = devices.data;
  return <>
    <PageHeader title="Kasa güncellemeleri" subtitle={admin ? "Kasalardan gelen son raporları inceleyin ve özellikleri aşamalı olarak açın." : "Kasalardan gelen son raporları ve güncelleme kapsamını inceleyin."}
      action={<Button variant="outlined" disabled={busy} onClick={() => {void policy.refetch(); void devices.refetch();}}>Yenile</Button>} />
    <Stack spacing={2}>
      <ErrorAlert error={policy.error} />
      {policy.isPending && <Loading />}
      {policy.isSuccess && <Box sx={{display:'grid', alignItems:'start', gap:2, gridTemplateColumns:{xs:'minmax(0,1fr)',md:'repeat(2,minmax(0,1fr))'}}}>
        <PolicyEditor state={policy.data} admin={admin} />
        <VersionSummary state={policy.data} admin={admin} />
      </Box>}
      <Typography variant="h6" component="h2">Terminal raporları</Typography>
      <ErrorAlert error={devices.error} />
      {devices.isPending && <Loading />}
      {devices.isSuccess && fleet && <>
        <TableContainer component={Card} variant="outlined">
          <Table size="small" aria-label="Terminal raporları">
            <TableHead><TableRow>
              {['Terminal','Hesap ve şube','Sürüm','Son rapor','Son bildirim','Kapsam'].map(label=><TableCell key={label}>{label}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>{fleet.items.map(t => <TableRow key={t.terminalId}>
              <TableCell>{t.terminalId}</TableCell>
              <TableCell><Link to={adminPath('/hesaplar/')+t.accountId}>{t.accountId}</Link><br/>{t.branchId}</TableCell>
              <TableCell>{t.version}</TableCell>
              <TableCell>
                <Chip size="small" color={t.health==='error'?'error':'default'} label={t.health==='error'?'Hata':'Normal'} />
              </TableCell>
              <TableCell>{fmtDateTime(t.lastSeenAt)}{Date.now()-Date.parse(t.lastSeenAt)>900000 && ' · Eski rapor'}</TableCell>
              <TableCell>{t.enabled?'Dahil':'Hariç'}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
          {!fleet.items.length && <Typography sx={{p:2}}>Bu sayfada cihaz raporu yok.</Typography>}
        </TableContainer>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Button disabled={page===1 || busy} onClick={()=>setPage(page-1)}>Önceki</Button>
          <Typography>Sayfa {page} · {fleet.total} cihaz</Typography>
          <Button disabled={page*fleet.pageSize>=fleet.total || busy} onClick={()=>setPage(page+1)}>Sonraki</Button>
        </Stack>
      </>}
    </Stack>
  </>;
}
