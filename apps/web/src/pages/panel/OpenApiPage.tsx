import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControlLabel, Stack, TextField, Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { API_BASE } from '../../config';
import { fmtDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountQuery } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { t, tx } from '../../i18n';

const labels = { 'sales:read': tx('Günlük satış özeti'), 'products:read': tx('Ürünler ve fiyatlar') };
type Scope = keyof typeof labels;
type Branch = { id: string; businessName: string; name: string };
type KeyItem = {
  id: string; name: string; prefix: string; scopes: Scope[];
  createdAt: string; expiresAt: string; revokedAt: string | null;
};
type Runtime = { branchId: string; modules: { API_ACCESS: boolean; POS: boolean; SALES: boolean } };
const branchName = (b: Branch) => b.businessName + ' · ' + b.name;

export function OpenApiPage() {
  const { view, accountId } = useSession();
  const { data } = useAccess();
  if (view || !can(data, 'API_MANAGE') || !can(data, 'ACCOUNT_MANAGE')) {
    return <Alert severity="warning">{t('Şube anahtarlarını yalnızca yetkili hesap yöneticisi kendi oturumunda yönetebilir.')}</Alert>;
  }
  return <Workspace key={accountId} />;
}

function Workspace() {
  const list = useAccountQuery<Branch[]>('open-api-branches', '/me/branches?permission=ACCOUNT_MANAGE');
  const [chosen, setChosen] = useState('');
  const branches = list.data ?? [];
  const branch = branches.find(b => b.id === chosen) ?? (branches.length === 1 ? branches[0] : undefined);
  return <>
    <PageHeader title={t('Şube API anahtarları')}
      subtitle={t('Bir uygulamaya tek şubenin satış özetini veya ürünlerini okuma izni verin. Uygulama sipariş ya da ödeme oluşturamaz.')}
      action={<Button component={RouterLink} to="/panel/market">{t('Markete dön')}</Button>} />
    <Stack spacing={2.5}>
      <ErrorAlert error={list.error} />
      {list.isPending && <Loading />}
      {list.isSuccess && (branches.length ? (
        <TextField select fullWidth label={t('Bağlanacak şube')} value={branch?.id ?? ''}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          onChange={e => setChosen(e.target.value)}>
          <option value="" disabled>{t('Şube seçin')}</option>
          {branches.map(b => <option key={b.id} value={b.id}>{branchName(b)}</option>)}
        </TextField>
      ) : <Alert severity="info">{t('Yönetebileceğiniz etkin şube bulunamadı.')}</Alert>)}
      {branch && list.isSuccess && <BranchKeys key={branch.id} branch={branch} />}
      <Examples />
    </Stack>
  </>;
}

function BranchKeys({ branch }: { branch: Branch }) {
  const { api } = useSession();
  const { data: access } = useAccess();
  const id = encodeURIComponent(branch.id);
  const path = '/open-api/branches/' + id + '/keys';
  const keys = useAccountQuery<{ items: KeyItem[] }>('open-api-keys', path, true, [branch.id]);
  const runtime = useAccountQuery<Runtime>('open-api-runtime', '/modules/branches/' + id + '/runtime', true, [branch.id]);
  const active = runtime.data?.branchId === branch.id && runtime.data.modules.API_ACCESS &&
    runtime.data.modules.SALES && runtime.data.modules.POS && !runtime.isError;
  const writable = access?.account.status === 'TRIAL' || access?.account.status === 'ACTIVE';
  const scopes: Scope[] = [];
  if (can(access, 'SALES_VIEW')) scopes.push('sales:read');
  if (can(access, 'POS_MANAGE')) scopes.push('products:read');
  const canCreate = active && writable && scopes.length > 0 && keys.isSuccess;
  const [creating, create] = useState(false);
  const [revoking, revoke] = useState<KeyItem | null>(null);
  const [error, fail] = useState<unknown>();
  const [message, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  async function confirmRevoke() {
    if (!revoking || running.current || !writable) return;
    running.current = true;
    fail(undefined);
    setBusy(true);
    try {
      await api.delete(path + '/' + encodeURIComponent(revoking.id));
      notify(t('{anahtar} anahtarı iptal edildi.', { anahtar: revoking.name }));
      revoke(null);
      await keys.refetch();
    } catch (e) { fail(e); }
    finally { running.current = false; setBusy(false); }
  }
  return <SectionCard title={t('Erişim anahtarları')} subtitle={branchName(branch)}>
    <Stack spacing={2}>
      {!writable && <Alert severity="info">{t('Hesap salt okunur durumda. Anahtar oluşturma ve iptal kapalı.')}</Alert>}
      <ErrorAlert error={runtime.error} />
      <ErrorAlert error={keys.error} />
      {(runtime.isPending || keys.isPending) && <Loading />}
      {runtime.isSuccess && !active && <Alert severity="warning">
        {t('Bu şubede dış erişim kapalı. “Veri API’si ve dış bağlantılar”, “Satış ve kasa” ve “Satış ekranı” modüllerini kontrol edin.')}
        {writable && ' ' + t('Mevcut anahtarları iptal edebilirsiniz.')}
      </Alert>}
      {active && !scopes.length && <Alert severity="info">{t('Yeni anahtar için satış görüntüleme veya satış ekranı yönetim yetkisi gerekiyor.')}</Alert>}
      {message && <Alert severity="success" onClose={() => notify('')}>{message}</Alert>}
      {keys.isSuccess && !keys.data.items.length && <EmptyState title={t('Henüz anahtar yok')} icon={<KeyOutlinedIcon />}
        text={t('Her uygulama için ayrı bir anahtar oluşturun. Böylece diğer bağlantıları etkilemeden erişimi sonlandırabilirsiniz.')} />}
      {keys.isSuccess && keys.data.items.map(item => {
        const expired = Date.parse(item.expiresAt) <= now;
        const valid = !item.revokedAt && !expired;
        return <Stack key={item.id} spacing={1}>
          <Divider />
          <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            <Typography fontWeight={650} sx={{ overflowWrap: 'anywhere' }}>{item.name}</Typography>
            <Chip size="small" color={valid && active ? 'success' : 'default'} label={item.revokedAt ? t('İptal edildi')
              : expired ? t('Süresi doldu') : active ? t('Etkin') : runtime.isSuccess ? t('Erişim kapalı') : t('Durum bilinmiyor')} />
            <Typography component="code" variant="body2" sx={{ fontFamily: 'monospace' }}>{item.prefix}…</Typography>
          </Stack>
          <Typography variant="body2">{item.scopes.map(s => t(labels[s])).join(' · ')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <Typography color="text.secondary" variant="body2">
              {t('Oluşturma {zaman}', { zaman: fmtDateTime(item.createdAt) })} · {item.revokedAt ? t('İptal {zaman}', { zaman: fmtDateTime(item.revokedAt) }) : t('Bitiş {zaman}', { zaman: fmtDateTime(item.expiresAt) })}
            </Typography>
            {valid && writable && <Button color="error" disabled={busy} aria-label={t('{anahtar} anahtarını iptal et', { anahtar: item.name })}
              onClick={() => { fail(undefined); notify(''); revoke(item); }}>{t('İptal et')}</Button>}
          </Stack>
        </Stack>;
      })}
      {canCreate && <Button variant="contained" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }}
        onClick={() => { notify(''); create(true); }}>{t('Yeni anahtar')}</Button>}
    </Stack>
    {creating && <CreateKey branch={branch} path={path} available={scopes} enabled={canCreate}
      refresh={() => { void keys.refetch(); }} close={() => create(false)} />}
    <ConfirmDialog open={!!revoking} title={t('Anahtar iptal edilsin mi?')}
      text={revoking ? t('{sube} için {anahtar} ({onek}…) bağlantısı hemen kesilir. Bu işlem geri alınamaz.', { sube: branchName(branch), anahtar: revoking.name, onek: revoking.prefix }) : ''}
      danger busy={busy} error={error} onClose={() => { if (!busy) revoke(null); }}
      confirmLabel={t('Anahtarı iptal et')} onConfirm={() => void confirmRevoke()} />
  </SectionCard>;
}

function CreateKey({ branch, path, available, enabled, refresh, close }: {
  branch: Branch; path: string; available: Scope[]; enabled: boolean; refresh(): void; close(): void;
}) {
  const { api } = useSession();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failed, fail] = useState<unknown>();
  // Keep the one-time key out of the query/mutation caches, URLs and storage.
  const [secret, reveal] = useState('');
  const [copied, copyState] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [saved, markSaved] = useState(false);
  const lifetime = Number(days);
  const validDays = Number.isInteger(lifetime) && lifetime >= 1 && lifetime <= 365;
  const valid = enabled && validDays && name.trim().length >= 2 && name.trim().length <= 80 &&
    scopes.length > 0 && scopes.every(s => available.includes(s));
  async function issue() {
    if (running.current || secret || !valid) return;
    running.current = true;
    setBusy(true);
    fail(undefined);
    try {
      const result = await api.post<{ key: string }>(path, { name: name.trim(), scopes, expiresInDays: lifetime });
      reveal(result.key);
      refresh();
    } catch (err) {
      fail(err);
      refresh();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(secret); copyState('ok'); }
    catch { copyState('failed'); }
  }
  return <Dialog open maxWidth="sm" fullWidth onClose={() => { if (!busy && !secret) close(); }}>
    <DialogTitle>{secret ? t('Anahtarınızı kaydedin') : t('Yeni şube anahtarı')}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 0.5 }}>
        <Typography color="text.secondary">{branchName(branch)}</Typography>
        {secret ? <>
          <Alert severity="warning">{t('Bu anahtarı yalnızca şimdi görebilirsiniz. Sunucunuzda güvenli bir yerde saklayın. Sohbette, e-postada veya uygulama kodunda paylaşmayın.')}</Alert>
          <TextField label={t('API anahtarı')} value={secret} multiline autoComplete="off"
            slotProps={{ input: { readOnly: true }, htmlInput: { spellCheck: false } }}
            onFocus={e => e.target.select()} sx={{ '& textarea': { fontFamily: 'monospace', overflowWrap: 'anywhere' } }} />
          <Button startIcon={<ContentCopyIcon />} variant="outlined" onClick={() => void copy()}>
            {copied === 'ok' ? t('Kopyalandı') : t('Anahtarı kopyala')}
          </Button>
          {copied === 'failed' && <Alert severity="info">{t('Panoya erişilemedi. Anahtarı seçip elle kopyalayın.')}</Alert>}
          <FormControlLabel control={<Checkbox checked={saved} onChange={e => markSaved(e.target.checked)} />}
            label={t('Anahtarı kaydettim veya yeniden görüntüleyemeyeceğimi anladım.')} />
        </> : <>
          <ErrorAlert error={failed} />
          {!!failed && <Typography variant="body2">{t('Bağlantı kesildiyse yeniden denemeden önce anahtar listesini kontrol edin.')}</Typography>}
          <TextField autoFocus label={t('Uygulama adı')} placeholder={t('Örn. Muhasebe raporu')} value={name}
            onChange={e => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
            <Typography component="legend" variant="subtitle2">{t('Okuma izinleri')}</Typography>
            <Typography variant="body2" color="text.secondary">{t('Yalnızca uygulamanın ihtiyaç duyduğu verileri seçin.')}</Typography>
            <Stack>
              {available.map(scope => <FormControlLabel key={scope} label={t(labels[scope])}
                control={<Checkbox checked={scopes.includes(scope)} onChange={e => setScopes(e.target.checked
                  ? [...scopes, scope] : scopes.filter(s => s !== scope))} />} />)}
            </Stack>
          </Box>
          <TextField type="number" label={t('Geçerlilik süresi (gün)')} helperText={t('1 ile 365 gün arasında seçin.')}
            value={days} error={!validDays} slotProps={{ htmlInput: { min: 1, max: 365, step: 1 } }}
            onChange={e => setDays(e.target.value)} />
        </>}
      </Stack>
    </DialogContent>
    <DialogActions>
      {secret ? <Button variant="contained" disabled={!saved} onClick={() => { reveal(''); close(); }}>{t('Kapat')}</Button> : <>
        <Button disabled={busy} onClick={close}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={busy || !valid} onClick={() => void issue()}>{t('Anahtar oluştur')}</Button>
      </>}
    </DialogActions>
  </Dialog>;
}

function Examples() {
  const base = new URL(API_BASE || '/', window.location.origin).href.replace(/\/$/, '');
  return <SectionCard title={t('Geliştirici örnekleri')} subtitle={t('İstekleri sunucunuzdan HTTPS ile gönderin. Anahtarı SUBE_API_KEY ortam değişkeninden okuyun.')}>
    <Stack spacing={2}>
      <Typography variant="body2">{t('Hata mesajlarının dili için isteğe Accept-Language başlığını ekleyin (ör. en). Başlık yoksa dil Türkçedir. Hata kodları değişmez.')}</Typography>
      {([
        ['sales:read', 'summary', t('Şubenin iş günü başlangıcına göre günlük özeti döndürür. revenue net satış tutarıdır (kuruş), receipts fiş sayısıdır.')],
        ['products:read', 'products?limit=50', t('Sayfa başına 1–100 ürün alın. Sonraki sayfa için nextCursor değerini after parametresine yazın. Sabit fiyatı olmayan üründe price alanı null döner.')],
      ] as const).map(([scope, route, description]) => (
        <Box key={scope}>
          <Typography variant="subtitle2">{t(labels[scope])} · {scope}</Typography>
          <Box component="pre" sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5, fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {/* i18n-ignore-next-line: komut örneği çevrilmez */}
            {`printf 'Authorization: Bearer %s\\n' "$SUBE_API_KEY" | curl --fail-with-body -H @- '${base}/external/v1/${route}'`}
          </Box>
          <Typography variant="body2" color="text.secondary">{description}</Typography>
        </Box>
      ))}
      <Divider />
      <Typography variant="body2">{t('Dakikada anahtar başına 60, IP adresi başına 120 istek gönderebilirsiniz. 429 yanıtında tekrar denemeden önce bekleyin. Anahtar açığa çıkarsa hemen iptal edin.')}</Typography>
    </Stack>
  </SectionCard>;
}
