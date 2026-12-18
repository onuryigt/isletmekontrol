import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { newOpId } from '../pos/posApi';
import { usePlatform, usePlatformQuery } from './platformApi';

interface Wallet {
  active: boolean;
  monthlyCredits: number;
  balance: number;
  reserved: number;
  period: string;
  grants: { amount: number; createdAt: string }[];
  usage: Usage[];
}

interface Usage {
  feature: string;
  model: string;
  credits: number;
  operations: number;
  branchId?: string | null;
  branchName?: string | null;
  provider?: string | null;
  providerName?: string | null;
  providerRevision?: number | null;
}

interface Pending { requestId: string; amount: number }
const featureLabel = new Map([['guide', 'Kurulum rehberi'], ['extract', 'Menü okuma'], ['style', 'Ürün görselleri']]);
const format = (count: number) => count.toLocaleString('tr-TR');

const builtins = new Map([['openai', 'OpenAI'], ['claude', 'Claude'], ['gemini', 'Gemini']]);
const branchKey = (row: Usage) => row.branchId || 'unknown';
// Slots can be reconfigured. Group by the saved name as well as the slot, never the current catalog.
const providerKey = (row: Usage) => JSON.stringify([row.provider, row.providerName]);

function UsageReport({ rows }: { rows: Usage[] }) {
  const [branch, setBranch] = useState('');
  const [provider, setProvider] = useState('');
  const [limit, setLimit] = useState(10);
  // A branch may have traded under different names during one billing period.
  const aliases = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = branchKey(row);
    const name = row.branchName || 'Şube bilgisi yok';
    if (!aliases.has(id)) aliases.set(id, new Set());
    if (!owners.has(name)) owners.set(name, new Set());
    aliases.get(id)!.add(name);
    owners.get(name)!.add(id);
  }
  const branchLabel = (id: string, name: string) =>
    (owners.get(name)?.size ?? 0) > 1 && id !== 'unknown' ? name + ' · ' + id.slice(-8) : name;
  const branches = new Map([...aliases].map(([id, names]) => [id, [...names].map(name => branchLabel(id, name)).join(' / ')]));
  const providers = new Map(rows.map(row => [providerKey(row),
    row.providerName || builtins.get(row.provider ?? '') || 'Sağlayıcı bilgisi yok']));
  const filtered = rows.filter(row => (!branch || branchKey(row) === branch) && (!provider || providerKey(row) === provider));
  const credits = filtered.reduce((sum, row) => sum + row.credits, 0);
  const operations = filtered.reduce((sum, row) => sum + row.operations, 0);
  const select = (items: Map<string, string>, label: string, all: string, value: string, change: (v: string) => void) =>
    items.size > 1 && <TextField select size="small" label={label} value={value}
      onChange={e => { change(e.target.value); setLimit(10); }} sx={{ minWidth: 0, flex: '1 1 150px' }}
      slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
      <option value="">{all}</option>
      {[...items].sort((a, b) => a[1].localeCompare(b[1], 'tr')).map(([id, name]) =>
        <option key={id} value={id}>{name}</option>)}
    </TextField>;

  return <Stack spacing={1.25} sx={{ minWidth: 0 }}>
    <Typography component="h3" fontWeight={700}>Kurulum asistanı kullanımı</Typography>
    {!rows.length ? <Typography variant="body2">Kullanım kaydı yok.</Typography> : <>
      {(branches.size > 1 || providers.size > 1) && <Stack direction="row" flexWrap="wrap" gap={1.5}>
        {select(branches, 'Kullanım şubesi', 'Tüm şubeler', branch, setBranch)}
        {select(providers, 'Kullanım sağlayıcısı', 'Tüm sağlayıcılar', provider, setProvider)}
      </Stack>}
      <Typography variant="body2" role="status" fontWeight={600}>
        {branch || provider ? 'Seçilen kayıtlar' : 'Dönem toplamı'} · {format(credits)} kredi · {format(operations)} işlem
      </Typography>
      {!filtered.length && <Typography variant="body2">Bu seçim için kullanım kaydı yok.</Typography>}
      {filtered.slice(0, limit).map(row => (
        <Box key={JSON.stringify([branchKey(row), row.branchName, providerKey(row), row.providerRevision, row.feature, row.model])}
          sx={{ pt: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
          <Typography variant="body2" fontWeight={600}>{branchLabel(branchKey(row), row.branchName || 'Şube bilgisi yok')} · {providers.get(providerKey(row))}
            {row.providerRevision != null && ' · Ayar sürümü ' + row.providerRevision}
          </Typography>
          <Typography variant="body2" color="text.secondary">{featureLabel.get(row.feature) ?? row.feature} · {row.model}</Typography>
          <Typography variant="body2">{format(row.operations)} işlem · {format(row.credits)} kredi</Typography>
        </Box>
      ))}
      {limit < filtered.length && <Button onClick={() => setLimit(limit + 10)}>Daha fazla göster</Button>}
    </>}
  </Stack>;
}

function readPending(key: string): Pending | null {
  try {
    const entry = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Pending | null;
    if (entry && /^[\da-f-]{36}$/i.test(entry.requestId) && Number.isInteger(entry.amount) && entry.amount >= 1 && entry.amount <= 100000) return entry;
  } catch { /* Storage may be disabled. The in-memory request still protects retries. */ }
  return null;
}

export function AccountAiCredits({ accountId, accountName }: { accountId: string; accountName: string }) {
  const [open, setOpen] = useState(false);
  const path = '/platform/accounts/' + accountId + '/ai-credits';
  const query = usePlatformQuery<Wallet>(['ai-credits', accountId], path, open);
  const platform = usePlatform();
  const cache = useQueryClient();
  // A lost response must not turn a retry into a second credit grant. Never store the reason.
  const storageKey = 'ik.platform.grant.' + accountId;
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [amount, setAmount] = useState(pending ? String(pending.amount) : '');
  const [reason, setReason] = useState('');
  const [dialog, setDialog] = useState<'grant' | 'discard'>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const wallet = query.data;
  const valid = /^\d{1,6}$/.test(amount) && Number(amount) >= 1 && Number(amount) <= 100000 &&
    reason.trim().length >= 10 && reason.length <= 200 && !/sk-[\w-]{15}/i.test(reason);

  function remember(entry: Pending | null) {
    setPending(entry);
    try {
      if (entry) sessionStorage.setItem(storageKey, JSON.stringify(entry));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Retain the in-memory request. */ }
  }
  function clear() {
    remember(null);
    setAmount('');
    setReason('');
    setDialog(undefined);
  }
  async function submit() {
    if (!wallet?.active || !valid || inFlight.current || dialog !== 'grant' || query.isFetching || query.isError) return;
    const entry = pending ?? { amount: Number(amount), requestId: newOpId() };
    inFlight.current = true;
    setBusy(true);
    setDone(false);
    remember(entry);
    try {
      const key = ['platform', 'ai-credits', accountId];
      await cache.cancelQueries({ queryKey: key });
      const next = await platform.post<Wallet>(path, { ...entry, reason: reason.trim() });
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, next);
      void cache.invalidateQueries({ queryKey: ['setup-ai', accountId] });
      clear();
      setDone(true);
    } catch {
      // The grant may already exist. Keep the original request ID until the operator reconciles it.
      setDialog(undefined);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Stack spacing={2}>
      <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={busy || query.isFetching}
        onClick={() => { setDone(false); if (open) void query.refetch(); else setOpen(true); }}>
        {open ? 'Bakiyeyi yenile' : 'Bakiye ve kullanımı göster'}
      </Button>
      {open && query.isFetching && <Typography role="status">Bakiye alınıyor…</Typography>}
      {open && query.isError && <Alert severity="error">Kredi bilgileri alınamadı. Bakiyeyi yenileyin.</Alert>}
      {open && query.isSuccess && wallet && <>
        <Typography variant="body2" color="text.secondary">Kredi dönemi · {wallet.period}</Typography>
        {wallet.active && <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3,minmax(0,1fr))' } }}>
          {([['Bakiye', wallet.balance], ['Aylık kredi', wallet.monthlyCredits], ['İşlem için ayrılan', wallet.reserved]] as const).map(([label, count]) => (
            <Box key={label} sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1 }}>
              <Typography variant="body2">{label}</Typography>
              <Typography variant="h6" component="p">{format(count)}</Typography>
            </Box>
          ))}
        </Box>}
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,2fr) minmax(0,1fr)' } }}>
          <UsageReport key={accountId + wallet.period} rows={wallet.usage} />
          <Stack spacing={1} sx={{ maxHeight: 200, overflowY: 'auto' }}>
            <Typography component="h3" fontWeight={700}>Son kredi eklemeleri</Typography>
            {!wallet.grants.length && <Typography variant="body2">Kredi ekleme kaydı yok.</Typography>}
            {wallet.grants.map((row, index) => (
              <Typography key={index} variant="body2">{fmtDateTime(row.createdAt)} · +{format(row.amount)} kredi</Typography>
            ))}
          </Stack>
        </Box>
        {done && <Alert severity="success">Kredi işlemi doğrulandı. Güncel bakiye yukarıda.</Alert>}
        {pending && !busy && <Alert severity="warning">
          {format(pending.amount)} kredilik işlemin sonucu doğrulanamadı. Önce bakiyeyi yenileyin.
          Tekrar denediğinizde aynı işlem numarası kullanılır.
          <Button onClick={() => setDialog('discard')}>Kayıtları kontrol ettim</Button>
        </Alert>}
        {!wallet.active ? <Alert severity="info">Bu hesapta kredi ekleme kapalı. Hesap durumunu ve yapay zekâ modülünü kontrol edin.</Alert> : <>
          <Box sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography component="h3" fontWeight={700}>Elle kredi ekle</Typography>
            <Typography variant="body2" color="text.secondary">Bu işlem ödeme almaz. Eklenen tutar ve gerekçe işlem kaydına yazılır.</Typography>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
            <TextField label="Eklenecek kredi" helperText="1–100.000" disabled={busy || !!pending} value={amount}
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6 } }}
              onChange={e => { setAmount(e.target.value); setDone(false); }} />
            <TextField label="Kredi ekleme nedeni" error={/sk-[\w-]{15}/i.test(reason)}
              helperText={/sk-[\w-]{15}/i.test(reason) ? 'Gerekçeye API anahtarı yazmayın.' : '10–200 karakter'} fullWidth disabled={busy}
              value={reason} slotProps={{ htmlInput: { maxLength: 200 } }}
              onChange={e => { setReason(e.target.value); setDone(false); }} />
          </Stack>
          <Button variant="contained" sx={{ alignSelf: 'flex-start' }} disabled={!valid || busy || query.isFetching}
            onClick={() => setDialog('grant')}>{pending ? 'Aynı işlemi tekrar dene' : 'Kredi ekle'}</Button>
        </>}
        <ConfirmDialog open={!!dialog} busy={busy} title={dialog === 'discard' ? 'Bekleyen işlem kapatılsın mı?' : 'Kredi eklensin mi?'}
          text={dialog === 'discard' ? 'Bu işlem sunucudaki kredi kaydını geri almaz. Sonraki ekleme ayrı bir işlem sayılır.'
            : accountName + ' hesabına ' + format(Number(amount)) + ' kredi eklenecek. Ödeme alınmayacak. ' + reason.trim()}
          confirmLabel={dialog === 'discard' ? 'Bekleyen işlemi kapat' : 'Onayla ve kredi ekle'}
          onClose={() => { if (!busy) setDialog(undefined); }}
          onConfirm={() => { if (dialog === 'discard') clear(); else void submit(); }} />
      </>}
    </Stack>
  );
}
