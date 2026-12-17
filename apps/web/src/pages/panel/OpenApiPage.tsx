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

const labels = { 'sales:read': 'Günlük satış özeti', 'products:read': 'Ürünler ve fiyatlar' };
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
    return <Alert severity="warning">Şube anahtarlarını yalnızca yetkili hesap yöneticisi kendi oturumunda yönetebilir.</Alert>;
  }
  return <Workspace key={accountId} />;
}

function Workspace() {
  const list = useAccountQuery<Branch[]>('open-api-branches', '/me/branches?permission=ACCOUNT_MANAGE');
  const [chosen, setChosen] = useState('');
  const branches = list.data ?? [];
  const branch = branches.find(b => b.id === chosen) ?? (branches.length === 1 ? branches[0] : undefined);
  return <>
    <PageHeader title="Şube API anahtarları"
      subtitle="Bir uygulamaya tek şubenin satış özetini veya ürünlerini okuma izni verin. Uygulama sipariş ya da ödeme oluşturamaz."
      action={<Button component={RouterLink} to="/panel/market">Markete dön</Button>} />
    <Stack spacing={2.5}>
      <ErrorAlert error={list.error} />
      {list.isPending && <Loading />}
      {list.isSuccess && (branches.length ? (
        <TextField select fullWidth label="Bağlanacak şube" value={branch?.id ?? ''}
          slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
          onChange={e => setChosen(e.target.value)}>
          <option value="" disabled>Şube seçin</option>
          {branches.map(b => <option key={b.id} value={b.id}>{branchName(b)}</option>)}
        </TextField>
      ) : <Alert severity="info">Yönetebileceğiniz etkin şube bulunamadı.</Alert>)}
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
      notify(revoking.name + ' anahtarı iptal edildi.');
      revoke(null);
      await keys.refetch();
    } catch (e) { fail(e); }
    finally { running.current = false; setBusy(false); }
  }
  return <SectionCard title="Erişim anahtarları" subtitle={branchName(branch)}>
    <Stack spacing={2}>
      {!writable && <Alert severity="info">Hesap salt okunur durumda. Anahtar oluşturma ve iptal kapalı.</Alert>}
      <ErrorAlert error={runtime.error} />
      <ErrorAlert error={keys.error} />
      {(runtime.isPending || keys.isPending) && <Loading />}
      {runtime.isSuccess && !active && <Alert severity="warning">
        Bu şubede dış erişim kapalı. “Veri API’si ve dış bağlantılar”, “Satış ve kasa” ve “Satış ekranı” modüllerini kontrol edin.
        {writable && ' Mevcut anahtarları iptal edebilirsiniz.'}
      </Alert>}
      {active && !scopes.length && <Alert severity="info">Yeni anahtar için satış görüntüleme veya satış ekranı yönetim yetkisi gerekiyor.</Alert>}
      {message && <Alert severity="success" onClose={() => notify('')}>{message}</Alert>}
      {keys.isSuccess && !keys.data.items.length && <EmptyState title="Henüz anahtar yok" icon={<KeyOutlinedIcon />}
        text="Her uygulama için ayrı bir anahtar oluşturun. Böylece diğer bağlantıları etkilemeden erişimi sonlandırabilirsiniz." />}
      {keys.isSuccess && keys.data.items.map(item => {
        const expired = Date.parse(item.expiresAt) <= now;
        const valid = !item.revokedAt && !expired;
        return <Stack key={item.id} spacing={1}>
          <Divider />
          <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            <Typography fontWeight={650} sx={{ overflowWrap: 'anywhere' }}>{item.name}</Typography>
            <Chip size="small" color={valid && active ? 'success' : 'default'} label={item.revokedAt ? 'İptal edildi'
              : expired ? 'Süresi doldu' : active ? 'Etkin' : runtime.isSuccess ? 'Erişim kapalı' : 'Durum bilinmiyor'} />
            <Typography component="code" variant="body2" sx={{ fontFamily: 'monospace' }}>{item.prefix}…</Typography>
          </Stack>
          <Typography variant="body2">{item.scopes.map(s => labels[s]).join(' · ')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <Typography color="text.secondary" variant="body2">
              Oluşturma {fmtDateTime(item.createdAt)} · {item.revokedAt ? 'İptal ' + fmtDateTime(item.revokedAt) : 'Bitiş ' + fmtDateTime(item.expiresAt)}
            </Typography>
            {valid && writable && <Button color="error" disabled={busy} aria-label={item.name + ' anahtarını iptal et'}
              onClick={() => { fail(undefined); notify(''); revoke(item); }}>İptal et</Button>}
          </Stack>
        </Stack>;
      })}
      {canCreate && <Button variant="contained" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }}
        onClick={() => { notify(''); create(true); }}>Yeni anahtar</Button>}
    </Stack>
    {creating && <CreateKey branch={branch} path={path} available={scopes} enabled={canCreate}
      refresh={() => { void keys.refetch(); }} close={() => create(false)} />}
    <ConfirmDialog open={!!revoking} title="Anahtar iptal edilsin mi?"
      text={revoking ? branchName(branch) + ' için ' + revoking.name + ' (' + revoking.prefix + '…) bağlantısı hemen kesilir. Bu işlem geri alınamaz.' : ''}
      danger busy={busy} error={error} onClose={() => { if (!busy) revoke(null); }}
      confirmLabel="Anahtarı iptal et" onConfirm={() => void confirmRevoke()} />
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
    <DialogTitle>{secret ? 'Anahtarınızı kaydedin' : 'Yeni şube anahtarı'}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 0.5 }}>
        <Typography color="text.secondary">{branchName(branch)}</Typography>
        {secret ? <>
          <Alert severity="warning">Bu anahtarı yalnızca şimdi görebilirsiniz. Sunucunuzda güvenli bir yerde saklayın. Sohbette, e-postada veya uygulama kodunda paylaşmayın.</Alert>
          <TextField label="API anahtarı" value={secret} multiline autoComplete="off"
            slotProps={{ input: { readOnly: true }, htmlInput: { spellCheck: false } }}
            onFocus={e => e.target.select()} sx={{ '& textarea': { fontFamily: 'monospace', overflowWrap: 'anywhere' } }} />
          <Button startIcon={<ContentCopyIcon />} variant="outlined" onClick={() => void copy()}>
            {copied === 'ok' ? 'Kopyalandı' : 'Anahtarı kopyala'}
          </Button>
          {copied === 'failed' && <Alert severity="info">Panoya erişilemedi. Anahtarı seçip elle kopyalayın.</Alert>}
          <FormControlLabel control={<Checkbox checked={saved} onChange={e => markSaved(e.target.checked)} />}
            label="Anahtarı kaydettim veya yeniden görüntüleyemeyeceğimi anladım." />
        </> : <>
          <ErrorAlert error={failed} />
          {!!failed && <Typography variant="body2">Bağlantı kesildiyse yeniden denemeden önce anahtar listesini kontrol edin.</Typography>}
          <TextField autoFocus label="Uygulama adı" placeholder="Örn. Muhasebe raporu" value={name}
            onChange={e => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
            <Typography component="legend" variant="subtitle2">Okuma izinleri</Typography>
            <Typography variant="body2" color="text.secondary">Yalnızca uygulamanın ihtiyaç duyduğu verileri seçin.</Typography>
            <Stack>
              {available.map(scope => <FormControlLabel key={scope} label={labels[scope]}
                control={<Checkbox checked={scopes.includes(scope)} onChange={e => setScopes(e.target.checked
                  ? [...scopes, scope] : scopes.filter(s => s !== scope))} />} />)}
            </Stack>
          </Box>
          <TextField type="number" label="Geçerlilik süresi (gün)" helperText="1 ile 365 gün arasında seçin."
            value={days} error={!validDays} slotProps={{ htmlInput: { min: 1, max: 365, step: 1 } }}
            onChange={e => setDays(e.target.value)} />
        </>}
      </Stack>
    </DialogContent>
    <DialogActions>
      {secret ? <Button variant="contained" disabled={!saved} onClick={() => { reveal(''); close(); }}>Kapat</Button> : <>
        <Button disabled={busy} onClick={close}>Vazgeç</Button>
        <Button variant="contained" disabled={busy || !valid} onClick={() => void issue()}>Anahtar oluştur</Button>
      </>}
    </DialogActions>
  </Dialog>;
}

function Examples() {
  const base = new URL(API_BASE || '/', window.location.origin).href.replace(/\/$/, '');
  return <SectionCard title="Geliştirici örnekleri" subtitle="İstekleri sunucunuzdan HTTPS ile gönderin. Anahtarı SUBE_API_KEY ortam değişkeninden okuyun.">
    <Stack spacing={2}>
      {([
        ['sales:read', 'summary', 'Şubenin iş günü başlangıcına göre günlük özeti döndürür. revenue net satış tutarıdır (kuruş), receipts fiş sayısıdır.'],
        ['products:read', 'products?limit=50', 'Sayfa başına 1–100 ürün alın. Sonraki sayfa için nextCursor değerini after parametresine yazın. Sabit fiyatı olmayan üründe price alanı null döner.'],
      ] as const).map(([scope, route, description]) => (
        <Box key={scope}>
          <Typography variant="subtitle2">{labels[scope]} · {scope}</Typography>
          <Box component="pre" sx={{ bgcolor: 'action.hover', borderRadius: 1, p: 1.5, fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {`printf 'Authorization: Bearer %s\\n' "$SUBE_API_KEY" | curl --fail-with-body -H @- '${base}/external/v1/${route}'`}
          </Box>
          <Typography variant="body2" color="text.secondary">{description}</Typography>
        </Box>
      ))}
      <Divider />
      <Typography variant="body2">Dakikada anahtar başına 60, IP adresi başına 120 istek gönderebilirsiniz. 429 yanıtında tekrar denemeden önce bekleyin. Anahtar açığa çıkarsa hemen iptal edin.</Typography>
    </Stack>
  </SectionCard>;
}
