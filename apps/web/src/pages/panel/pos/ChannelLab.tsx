import {
  Alert, Box, Button, Card, Checkbox, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Stack, Typography,
} from '@mui/material';
import { TgoStage, type TgoAccess } from './TgoStage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { POS_PATHS, type PosUnitBranch } from '../../../lib/posPanel';
import { useSession } from '../../../lib/session';
import { t, tx } from '../../../i18n';

const accessGuide: Record<string,string> = {
  TRENDYOL: tx('Trendyol Go Yemek için 0850 210 75 55 üzerinden test hesabı ve çıkış IP yetkisi talep edin. Yalnızca test mağazasını kullanın.'),
  GETIR: tx('Uber Eats Trendyol Go test mağazasında GetirYemek için Galaxy uygulamasını seçin. Kanal kimliğini doğrulayın.'),
  YEMEKSEPETI: tx('Türkiye restoran entegrasyon ekibinden test restoranı ile POS üzerinden kabul ve ret yetkisi isteyin. Market siparişi testi bu adım için yeterli olmaz.'),
  MIGROS: tx('Migros Yemek entegrasyon ekibinden test restoranı ve onay senaryoları isteyin. Herkese açık bir deneme ortamı doğrulanmadı.'),
};
const labels = { pending: tx('Bekliyor'), unused: tx('Kullanılmıyor'), passed: tx('Başarılı'), failed: tx('Sorun var') };
type Status = keyof typeof labels;
type Action = 'run' | 'stagePassed' | 'stageFailed' | 'reset';
type Channel = {
  localOnly?: boolean; tgoConfigured?: boolean; tgoAccess?: TgoAccess; platform: string; label: string; enabled: boolean; revision: number;
  checks: { key: string; title: string; passed: boolean }[];
  localAt: string | null; stage: Exclude<Status, 'unused'>; stageAt: string | null;
  field: Status; fieldAt: string | null;
};
type Report = { branchId: string; channels: Channel[] };
type Props = { branch: PosUnitBranch };
const dated = (value: unknown) => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
const text = (s: unknown) => typeof s === 'string' && !!s.trim();
const localMode = (c: Channel) => c.localOnly === true || c.tgoAccess === 'LOCAL_ONLY';
const localPassed = (c: Channel) => !!c.localAt && !!c.checks.length && c.checks.every(check => check.passed);

function valid(report: Report | undefined, branch: string): report is Report {
  if (!report || report.branchId !== branch || !Array.isArray(report.channels) || !report.channels.length) return false;
  const seen = new Set<string>();
  return report.channels.every(c => {
    if (!c || !text(c.platform) || seen.has(c.platform) || !text(c.label) || typeof c.enabled !== 'boolean' ||
        (c.localOnly !== undefined && typeof c.localOnly !== 'boolean') ||
        !Number.isSafeInteger(c.revision) || c.revision < 0 || !Array.isArray(c.checks) ||
        !c.checks.every(x => x && text(x.key) && text(x.title) && typeof x.passed === 'boolean') ||
        new Set(c.checks.map(x => x.key)).size !== c.checks.length ||
        !['pending', 'passed', 'failed'].includes(c.stage) || !Object.hasOwn(labels, c.field) ||
        ![c.localAt, c.stageAt, c.fieldAt].every(dated) || (!!c.localAt !== !!c.checks.length) ||
        (c.stage === 'pending' ? !!c.stageAt : !c.stageAt || !localPassed(c))) return false;
    seen.add(c.platform);
    return true;
  });
}

function Result({ title, status, at }: { title: string; status: Status; at: string | null }) {
  return <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
    <Typography component="h4" fontWeight={700}>{title}</Typography>
    <Chip size="small" label={t(labels[status])} color={status === 'passed' ? 'success' : status === 'failed' ? 'error' : 'default'} />
    {at && <Typography variant="caption" color="text.secondary">{fmtDateTime(at)}</Typography>}
  </Stack>;
}

export function ChannelLab({ branch }: Props) {
  const { accountId, user, view } = useSession();
  return <Lab key={JSON.stringify([accountId, user?.id, branch.id, !!view])} branch={branch} />;
}

function Lab({ branch }: Props) {
  const { api, accountId, user, view } = useSession();
  const cache = useQueryClient();
  const path = '/pos/onboarding/' + encodeURIComponent(branch.id) + '/channel-lab';
  const queryKey = ['channel-lab', accountId, branch.id, user?.id, !!view];
  const query = useQuery({ queryKey, queryFn: () => api.get<Report>(path), retry: false, staleTime: 0, refetchOnWindowFocus: 'always' });
  const [platform, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [warning, warn] = useState('');
  const [prompt, ask] = useState<{ action: Action; channel: Channel } | null>(null);
  const [checked, check] = useState(false);
  const disabled = busy || query.isFetching;
  const refresh = <Button disabled={disabled} onClick={() => { warn(''); void query.refetch(); }}>{t('Kanalları yenile')}</Button>;
  const report = query.data;
  const blockedPrompt = prompt?.action === 'stagePassed' && Array.isArray(report?.channels) && report.channels.some(c =>
    c?.platform === prompt.channel.platform && localMode(c));
  useEffect(() => {
    if (blockedPrompt) { ask(null); check(false); }
  }, [blockedPrompt]);
  if (query.isPending) return <Loading />;
  if (query.isError || !valid(report, branch.id))
    return <Alert severity="warning" action={refresh}>{t('Entegrasyon testleri okunamadı.')}</Alert>;

  const channels = report.channels;
  const row = channels.find(c => c.platform === platform) ?? channels[0];
  const outdated = ['GETIR','TRENDYOL'].includes(row.platform) && !!row.localAt && (row.tgoConfigured !== undefined || row.tgoAccess !== undefined) &&
    !row.checks.some(c=>c.key==='tgo_package');
  const localOnly = localMode(row);
  const hideStage = localOnly && row.stage === 'passed';
  const passed = !outdated && localPassed(row);
  const stageAction = prompt?.action === 'stagePassed' || prompt?.action === 'stageFailed';
  const hasResults = !!row.localAt || row.stage !== 'pending' || row.field !== 'pending';
  const close = () => { ask(null); check(false); };
  const fieldKey = ['field-trials', accountId, branch.id];
  async function save(action: Action) {
    if (view || disabled || saving.current || (action === 'stagePassed' && localOnly) ||
        (action.startsWith('stage') && (!passed || !checked || prompt?.channel !== row || cache.getQueryData(queryKey) !== report))) return;
    saving.current = true;
    setBusy(true);
    warn('');
    close();
    try {
      const next = await api.put<Report>(path, { platform: row.platform, revision: row.revision, action });
      if (!valid(next, branch.id) || cache.getQueryData(queryKey) !== report || cache.isFetching({ queryKey }) ||
          next.channels.length !== channels.length || channels.some(c => {
            const updated = next.channels.find(item => item.platform === c.platform);
            return !updated || updated.revision < c.revision;
          })) throw Error();
      const changed = next.channels.find(c => c.platform === row.platform);
      if (!changed || changed.revision !== row.revision + 1 ||
          (action === 'run' && (!changed.localAt || changed.stage !== 'pending')) ||
          (action === 'reset' && (changed.localAt || changed.stage !== 'pending')) ||
          (action === 'stagePassed' && changed.stage !== 'passed') ||
          (action === 'stageFailed' && changed.stage !== 'failed')) throw Error();
      cache.setQueryData(queryKey, next);
    } catch (error) {
      warn(error instanceof ApiError && error.status === 409
        ? t('Sonuç başka bir oturumda değişti. Güncel durumu kontrol edin.')
        : t('Kayıt doğrulanamadı. Güncel durumu kontrol edin.'));
      await cache.invalidateQueries({ queryKey });
    } finally {
      await Promise.all([cache.invalidateQueries({ queryKey: fieldKey }),
        cache.invalidateQueries({ queryKey: ['pos-readiness', accountId, branch.id] })]);
      saving.current = false;
      setBusy(false);
    }
  }

  return <Card sx={{ p: 2, minWidth: 0 }}>
    <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" justifyContent="space-between">
      <Typography variant="h6" component="h3">{t('Entegrasyon test merkezi')}</Typography>
      {refresh}
    </Stack>
    <Typography variant="body2" color="text.secondary">
      {t('{sube} · Yerel test örnek sipariş kullanır. Sağlayıcıya sipariş göndermez ve kanalı açmaz.', { sube: branch.name })}
    </Typography>
    <Box role="group" aria-label={t('Yemek kanalları')} sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1, my: 1.5 }}>
      {channels.map(c => <Button key={c.platform} variant={row === c ? 'contained' : 'outlined'}
        aria-pressed={row === c} disabled={busy} onClick={() => { choose(c.platform); warn(''); }}
        sx={{ minHeight: 54, flexDirection: 'column', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
        {c.label}
        <Typography variant="caption">{c.enabled ? t('Kanal açık') : t('Kanal kapalı')}</Typography>
      </Button>)}
    </Box>
    {warning && <Alert severity="warning" onClose={() => warn('')}>{warning}</Alert>}
    {view && <Typography variant="body2">{t('Görüntüleme modunda sonuçlar değiştirilemez.')}</Typography>}
    {busy && <Typography role="status">{t('Sonuç kaydediliyor…')}</Typography>}
    <Stack divider={<Box sx={{ borderBottom: 1, borderColor: 'divider' }} />} spacing={1.5} sx={{ mt: 1.5 }}>
      <Stack gap={1} alignItems="flex-start">
        <Result title={t('1. Yerel test')} status={!row.localAt || outdated ? 'pending' : passed ? 'passed' : 'failed'} at={row.localAt} />
        {outdated && <Alert severity="warning">{t('Paket kontrolleri güncellendi. Yeni deneme için yerel testi tekrarlayın.')}</Alert>}
        {row.localAt && <Box sx={{ display: 'grid', width: '100%', gap: .5, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
          {row.checks.map(item => <Typography key={item.key} variant="body2" color={item.passed ? 'text.primary' : 'error.main'}>
            {item.passed ? t('Geçti') : t('Kaldı|sınav')} · {item.title}
          </Typography>)}
        </Box>}
        {!view && <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="contained" disabled={disabled} onClick={() => hasResults ? ask({ action: 'run', channel: row }) : void save('run')}>
            {row.localAt ? t('Yeniden çalıştır') : t('Yerel testi çalıştır')}
          </Button>
          {hasResults && <Button color="error" disabled={disabled} onClick={() => ask({ action: 'reset', channel: row })}>{t('Sonuçları sıfırla')}</Button>}
        </Stack>}
      </Stack>
      <Stack gap={1}>
        <Result title={t('2. Resmî test')} status={hideStage ? 'pending' : row.stage} at={hideStage ? null : row.stageAt} />
        <Typography variant="body2" color="text.secondary">
          {localOnly ? t('Yerel deneme modunda resmî test başarısı kaydedilemez. Sağlayıcı testleri için ayrı bir test ortamı kullanın.') :
            passed ? t('Sağlayıcının test ortamında işlemleri kontrol edin. Sonucu buraya elle kaydedin.') : t('Önce tüm yerel kontrolleri geçin.')}
        </Typography>
        <details>
          <summary style={{cursor:'pointer',paddingBlock:10}}>{t('Test erişimi ve kontrol adımları')}</summary>
          <Typography variant="body2">{t(accessGuide[row.platform] ?? '')}</Typography>
          <Typography variant="body2" sx={{mt:1}}>
            {t('Test mağazasında ürün, not ve tutarı karşılaştırın. Kabul, ret ve iptali ayrı siparişlerde deneyin. Aynı bildirim tekrarlanınca ikinci adisyon açılmadığını ve teslim durumunun sağlayıcıya döndüğünü doğrulayın. Test paketi sorgusu yalnızca yetkili test mağazasından okuma yapar. Canlı anahtar veya müşteri bilgisi kullanmayın.')}
          </Typography>
        </details>
        {!localOnly && (row.tgoAccess !== undefined || (passed && !view)) && (row.platform === 'GETIR' || row.platform === 'TRENDYOL') &&
          <TgoStage key={[branch.id,row.platform,row.revision].join(':')} branchId={branch.id} platform={row.platform}
            revision={row.revision} configured={row.tgoConfigured === true} access={row.tgoAccess} localPassed={passed} />}
        {!view && passed && <Stack direction="row" gap={1} flexWrap="wrap">
          {!localOnly && <Button variant="outlined" disabled={disabled || row.stage === 'passed'} onClick={() => ask({ action: 'stagePassed', channel: row })}>{t('Başarılı bildir')}</Button>}
          <Button variant="outlined" color="error" disabled={disabled || row.stage === 'failed'} onClick={() => ask({ action: 'stageFailed', channel: row })}>{t('Sorun bildir')}</Button>
        </Stack>}
      </Stack>
      <Stack gap={1} alignItems="flex-start">
        <Result title={t('3. Saha testi')} status={row.field} at={row.fieldAt} />
        <Button href={POS_PATHS.setup + '?adim=prova&sube=' + encodeURIComponent(branch.id) + '#sube-saha-testleri'}
          onClick={e => {
            const target = document.getElementById('sube-saha-testleri');
            if (target?.scrollIntoView) { e.preventDefault(); target.scrollIntoView({ block: 'start' }); }
          }}>{t('Şube saha testlerine git')}</Button>
      </Stack>
    </Stack>
    {prompt && !view && !blockedPrompt && !(localOnly && prompt.action === 'stagePassed') && <Dialog open aria-labelledby="channel-confirm-title" onClose={close} maxWidth="xs" fullWidth>
      <DialogTitle id="channel-confirm-title">{row.label} · {stageAction ? t('Resmî test sonucu') : prompt.action === 'run' ? t('Yerel testi tekrarla') : t('Sonuçları sıfırla')}</DialogTitle>
      <DialogContent>
        {prompt.channel !== row ? <Alert severity="warning">{t('Kanal değişti. Güncel sonuçları kontrol edin.')}</Alert> :
          stageAction ? <Stack gap={1}>
            {row.field !== 'pending' && <Alert severity="warning">{t('Önceki saha onayı kaldırılacak. Açık arızalar korunur.')}</Alert>}
            <FormControlLabel sx={{ alignItems: 'flex-start' }} control={<Checkbox checked={checked} onChange={e => check(e.target.checked)} />}
            label={localOnly ? t('Bu kanalın testinde sorun tespit ettim.') : (prompt.action === 'stagePassed' ? t('Sağlayıcının test ortamında sipariş, kabul, iptal ve tekrarlanan bildirimleri kontrol ettim. Tümü başarılı.') : t('Sağlayıcının test ortamında sipariş, kabul, iptal ve tekrarlanan bildirimleri kontrol ettim. Sorun tespit ettim.'))} /></Stack> :
            <Typography>{t('Bu kanalın önceki resmî test ve saha onayları sıfırlanacak. Devam etmek istiyor musunuz?')}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={disabled || prompt.channel !== row || (stageAction && !checked)} onClick={() => void save(prompt.action)}>
          {stageAction ? t('Sonucu kaydet') : prompt.action === 'run' ? t('Testi tekrarla') : t('Sıfırla')}
        </Button>
      </DialogActions>
    </Dialog>}
  </Card>;
}
