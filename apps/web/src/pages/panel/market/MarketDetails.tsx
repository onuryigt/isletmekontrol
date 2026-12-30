import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { MODULES_PATH } from '../../../lib/modules';
import { pagesOpenedBy } from './modulePages';
import { can } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { branchLabel, enabledHere, installPath, labels, newer,
  type Branch, type Catalog, type Entry, type Installation, type Installs, type Policy } from './catalog';
import { t, tx } from '../../../i18n';

const actions = {
  install: tx('Şubeye kur'), upgrade: tx('Sürümü güncelle'), pause: tx('Duraklat'), resume: tx('Devam ettir'), rollback: tx('Önceki sürüme dön'),
};
const pauses: Record<string, string> = {
  QR_MENU: tx('Müşterilerin QR menüye erişimi durur. Yönetim ekranı ve fiş takibi açık kalır.'),
  ANDROID_CALLER_ID: tx('Android cihazdan gelen çağrı bildirimlerinin alınması durur.'),
  LOCAL_AGENT: tx('Bu şubedeki yerel ajanların veri gönderimi durur. Ajan kayıtları sırada saklar ve bağlantı durumu bildirmeye devam eder. Ayrı API anahtarları etkilenmez.'),
  GOPOS: tx('GoPOS üzerinden satış verisi alma durur.'),
  GOPOS_CUSTOMERS: tx('GoPOS müşteri dosyası önizlemesi ve aktarımı durur. Mevcut müşteri kayıtları korunur.'),
  KARDO: tx('Kardo üzerinden satış verisi alma durur.'),
};
type Action = keyof typeof actions;
type Operation = { action: Action; revision: number; version?: string };
interface Props {
  item: Entry; catalog: Catalog; branch?: Branch; policy?: Policy; ready: boolean;
  record?: Installation; writable: boolean; close(): void;
}

function destination(path: string | null, branch?: Branch) {
  if (!path || !/^\/panel\/[a-z0-9/-]+(?:\?[a-z0-9_=&-]+)?$/i.test(path)) return null;
  if (!branch || !/^\/panel\/(satis-ekrani\/|kasa-merkezi|market\/api)/.test(path)) return path;
  return path + (path.includes('?') ? '&' : '?') + 'sube=' + encodeURIComponent(branch.id);
}

export function MarketDetails({ item, catalog, branch, policy, record, ready, writable, close }: Props) {
  const { api, accountId, view } = useSession();
  const { data: access } = useAccess();
  const cache = useQueryClient();
  const [pending, ask] = useState<Operation>();
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const integration = item.kind === 'integration';
  const pages = integration ? [] : pagesOpenedBy(item.key, access);
  const module = (key: string) => catalog.modules.find(m => m.key === key);
  const keys = integration ? item.requires : [...item.requires, item.key];
  const missing = [...keys].reverse().find(key => !module(key)?.entitled);
  const off = keys.find(key => !module(key)?.enabled);
  const restricted = policy && keys.some(key => !enabledHere(policy, key));
  const owner = catalog.canPurchase && access?.role.isOwner && !view;
  const actionPath = destination(item.actionPath, branch);
  const permission = !item.actionPermission || can(access, item.actionPermission);
  const supports = item.status !== 'unverified';
  const canChange = !!branch && ready && writable && !stale;
  const permitted = supports && !restricted && item.enabled && !off && !missing;
  const latest = !!record && newer(item.version, record.version);
  const pause = pauses[item.key] ? t(pauses[item.key]) : undefined;
  const update = useMutation({
    retry: false,
    mutationFn: async (body: Operation) => {
      if (!branch) throw new Error();
      const result = await api.put<Installs>(installPath(branch.id) + '/' + encodeURIComponent(item.key), body);
      const changed = result.items.find(r => r.key === item.key);
      if (result.branchId !== branch.id || !changed || changed.revision <= body.revision) throw new Error();
      return result;
    },
    onSuccess: async next => {
      const queryKey = ['market-installs', accountId, next.branchId];
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, next);
      setNotice(t('Şube kurulum kaydı güncellendi.'));
    },
    onError: () => setStale(true),
    onSettled: () => ask(undefined),
  });
  const refresh = async () => {
    await Promise.all(['market-installs', 'branch-module-policy', 'module-market'].map(name =>
      cache.invalidateQueries({ queryKey: [name, accountId] })));
    setStale(false);
    update.reset();
  };
  function command(action: Action) {
    return <Button key={action} variant={action === 'install' || action === 'upgrade' ? 'contained' : 'outlined'}
      disabled={!canChange || update.isPending || (action !== 'pause' && !permitted)}
      onClick={() => {
        setNotice('');
        ask({ action, revision: record?.revision ?? 0,
          ...(action === 'install' || action === 'upgrade' ? { version: item.version } : {}) });
      }}>{t(actions[action])}</Button>;
  }
  const request = pending?.action;
  const consequence = request === 'pause' ? pause ?? t('Yalnızca Market kaydı duraklatılır. Sağlayıcı bağlantısı değişmez.')
    : request === 'resume' ? (pause ? t('Mevcut ayarlarınızla kullanım yeniden mümkün olur.') : t('Yalnızca Market kaydı yeniden açılır.'))
    : request === 'rollback' ? t('Kurulum kaydı {surum} sürümüne döner. Önceki sürüm kaydı temizlenir.', { surum: record?.previousVersion ?? '' })
    : t('Kurulum kaydında {surum} sürümü kullanılacak. Sağlayıcı anahtarları ve bağlantı ayarları değişmez.', { surum: pending?.version ?? '' });
  const purchase = missing ?? item.key;
  const closed = item.open === false || keys.some(k => module(k)?.open === false && !module(k)?.entitled);
  const canBuy = !closed && owner && catalog.purchasePath === '/panel/abonelik' &&
    (missing || (!integration && item.basis === 'TRIAL'));
  const showSetup = actionPath && permission && item.enabled && !restricted && (!integration || !!branch);
  return <Dialog open fullWidth maxWidth="sm" onClose={() => { if (!update.isPending && !pending) close(); }}>
    <DialogTitle>{item.label}</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        <Box>
          <Typography color="text.secondary" variant="body2">
            {item.category} · {t(labels[item.status])} · {t('Katalog sürümü {surum}', { surum: item.version })}
          </Typography>
          {item.descriptionRevision != null && branch && <Typography variant="caption" color="text.secondary">
            {branchLabel(branch)} · {t('Açıklama sürümü {surum}', { surum: item.descriptionRevision })}
          </Typography>}
          <Typography sx={{ mt: 1, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{item.description}</Typography>
        </Box>
        <Typography fontWeight={600}>
          {item.standard ? t('Standart abonelikte, ek ücret yok.') : item.monthlyKurus === null ? t('Gerekli modüllere dahil. Sağlayıcı ücretleri ayrıca uygulanabilir.')
            : t('{tutar} / şube / ay + %{oran} KDV', { tutar: fmtMoney(item.monthlyKurus), oran: catalog.vatPercent })}
        </Typography>
        {item.requires.length > 0 && <Box>
          <Typography fontWeight={600}>{t('Gerekli modüller')}</Typography>
          {item.requires.map(key => (
            <Stack key={key} direction="row" gap={1} justifyContent="space-between" sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
              <Typography variant="body2">{module(key)?.label ?? key}</Typography>
              <Typography variant="body2" color="text.secondary">
                {!module(key)?.entitled ? t('Paket dışı') : !module(key)?.enabled ? t('Hesapta kapalı') :
                  policy && !enabledHere(policy, key) ? t('Şubede kapalı') : policy ? t('Şubede açık') : t('Hesapta açık')}
              </Typography>
            </Stack>
          ))}
        </Box>}
        {item.kind === 'module' && pages.length > 0 && <Box>
          <Typography fontWeight={600}>{t('Bu işletmede açtığı sayfalar')}</Typography>
          <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
            {pages.map(p => <Typography component="li" variant="body2" key={p.to}>{t(p.group)} › {t(p.label)}</Typography>)}
          </Box>
        </Box>}
        {item.prerequisites.length > 0 && <Box>
          <Typography fontWeight={600}>{t('Hazırlık')}</Typography>
          <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
            {item.prerequisites.map(text => <Typography component="li" variant="body2" key={text}>{text}</Typography>)}
          </Box>
        </Box>}
        {!supports && <Alert severity="warning">{t('Bu entegrasyonun canlı bağlantısı doğrulanmadı. Market kurulumu kapalı.')}</Alert>}
        {closed && !record && <Alert severity="info">{integration ? t('Yeni kurulumlara kapalı.') : t('Yeni satışlara kapalı.')}</Alert>}
        {!closed && missing && !owner && <Alert severity="info">{t('Gerekli modülü hesap sahibi aboneliğe ekleyebilir.')}</Alert>}
        {canBuy && <Box>
          <Button component={Link} variant="contained" to={'/panel/abonelik?modul=' + encodeURIComponent(purchase)}>
            {integration ? t('{modul} modülünü aboneliğe ekle', { modul: module(purchase)?.label ?? purchase }) : t('Aboneliğe ekle')}
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('Seçili modülü ve toplam tutarı abonelik ekranında kontrol edin. Bu adımda ödeme alınmaz.')}
          </Typography>
        </Box>}
        {!missing && off && !view && <Button component={Link} variant="outlined"
          to={MODULES_PATH + '?modul=' + encodeURIComponent(off)}>{t('Hesaptaki modülü yönet')}</Button>}
        {restricted && branch && !off && !view && <Button component={Link} variant="outlined"
          to={MODULES_PATH + '?sube=' + encodeURIComponent(branch.id)}>{t('Şube kısıtlamalarını incele')}</Button>}
        {integration && <>
          {!branch && <Alert severity="info">{t('Kurulumu yönetmek için Market ekranından şube seçin.')}</Alert>}
          {branch && <Stack spacing={1.5} sx={{ bgcolor: 'action.hover', p: 2, borderRadius: 2 }}>
            <Typography fontWeight={700}>{branchLabel(branch)}</Typography>
            {record ? <>
              <Typography variant="body2">
                {record.enabled ? t('Kurulu') : t('Duraklatıldı')} · {record.version} · {fmtDateTime(record.updatedAt)}
              </Typography>
              {latest && <Typography variant="body2">{t('Yeni katalog sürümü ·')}{' '}{item.version}</Typography>}
            </> : <Typography variant="body2">{ready ? t('Kurulum kaydı yok.') : t('Kurulum durumu doğrulanamadı.')}</Typography>}
            <Typography variant="body2">
              {t('Market kaydı sağlayıcı bağlantısını doğrulamaz. Sürüm değişikliği cihazlara yazılım yüklemez.')}
            </Typography>
            {record && <Typography variant="body2">{pause ? t('Duraklatmanın etkisi · {etki}', { etki: pause })
              : t('Duraklatma yalnızca Market kaydını etkiler.')}</Typography>}
            {notice && <Alert severity="success">{notice}</Alert>}
            {stale && <Alert severity="warning" action={<Button onClick={() => void refresh()}>{t('Yenile')}</Button>}>
              {update.error instanceof ApiError && update.error.status === 409
                ? t('Kurulum veya katalog sürümü değişti. Güncel kaydı alın.')
                : t('İşlem doğrulanamadı. Yeniden denemeden önce kaydı yenileyin.')}
            </Alert>}
            {!stale && <ErrorAlert error={update.error} />}
            {writable && <Stack direction="row" gap={1} flexWrap="wrap">
              {record ? <>
                {supports && latest && command('upgrade')}
                {supports && record.previousVersion && newer(record.version, record.previousVersion) && command('rollback')}
                {record.enabled ? command('pause') : supports && command('resume')}
              </> : supports && !closed && command('install')}
            </Stack>}
          </Stack>}
        </>}
        {item.enabled && !permission && <Typography variant="body2">{t('İlgili ayar ekranı için ek yetki gerekiyor.')}</Typography>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
      <Button disabled={update.isPending} onClick={close}>{t('Kapat')}</Button>
      {showSetup && actionPath && <Button component={Link} to={actionPath} disabled={update.isPending} variant="outlined">
        {integration ? t('Bağlantı ayarlarına git') : t('Modülü aç')}
      </Button>}
    </DialogActions>
    <ConfirmDialog open={!!pending} title={request ? t(actions[request]) : ''}
      text={item.label + ' · ' + (branch ? branchLabel(branch) : '') + '. ' + consequence}
      confirmLabel={t('İşlemi onayla')} busy={update.isPending} danger={request === 'pause' || request === 'rollback'}
      onClose={() => { if (!update.isPending) ask(undefined); }}
      onConfirm={() => { if (pending && !update.isPending && canChange) update.mutate(pending); }} />
  </Dialog>;
}
