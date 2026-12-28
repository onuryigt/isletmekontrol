import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { usePlatform, usePlatformQuery } from './platformApi';

type Unit = 'DAY' | 'MONTH' | 'YEAR';
interface Grant {
  id: string;
  /** STANDARD ya da ek modülün anahtarı. */
  membership: string;
  amount: number;
  unit: Unit;
  startsAt: string;
  endsAt: string;
  reason: string;
  revokedAt: string | null;
  branch: { id: string; name: string; businessName: string } | null;
}
interface Catalog {
  items: Grant[];
  branches: { id: string; name: string; businessName: string }[];
  memberships: { key: string; label: string }[];
}

const UNIT: Record<Unit, string> = { DAY: 'gün', MONTH: 'ay', YEAR: 'yıl' };
/** Sunucudaki sınırla aynı: bir seferde en çok 10 yıl. */
const LIMIT: Record<Unit, number> = { DAY: 3660, MONTH: 120, YEAR: 10 };
const date = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' });
const select = { select: { native: true }, inputLabel: { shrink: true } };
const blank = { membership: 'STANDARD', branchId: '', amount: '1', unit: 'MONTH' as Unit, reason: '' };
const validReason = (r: string) => r.trim().length >= 5 && r.trim().length <= 500;

/** Aynı adlı şubeler karışmasın diye işletmesiyle ve tarih aralığıyla yazılır. */
const scope = (g: Grant) => (g.branch ? g.branch.businessName + ' / ' + g.branch.name : 'Bütün şubeler');
const range = (g: Grant) => date.format(new Date(g.startsAt)) + ' – ' + date.format(new Date(g.endsAt));

/** Müşteri sayfası: istenen şubeye, istenen üyeliğe ücretsiz gün, ay ya da yıl. */
export function AccountFreeGrants({ accountId, accountName }: { accountId: string; accountName: string }) {
  const platform = usePlatform();
  const cache = useQueryClient();
  const path = '/platform/accounts/' + accountId + '/free-grants';
  const [open, setOpen] = useState(false);
  const query = usePlatformQuery<Catalog>(['free-grants', accountId], path, open);
  const [form, setForm] = useState(blank);
  const [confirm, setConfirm] = useState(false);
  const [revoke, setRevoke] = useState<Grant | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  /** Onayın kimliği: içerik aynı kaldıkça değişmez, yanıtı kaybolan istek yinelenince sunucu süreyi bir kez ekler. */
  const approval = useRef({ content: '', id: '' });
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  const [warning, setWarning] = useState('');
  const data = query.data;
  const amount = /^\d{1,4}$/.test(form.amount) ? Number(form.amount) : 0;
  const validAmount = amount >= 1 && amount <= LIMIT[form.unit];
  const valid = validAmount && validReason(form.reason);

  const membership = (key: string) => data?.memberships.find(m => m.key === key)?.label ?? key;
  const branch = (id: string) => {
    const b = data?.branches.find(x => x.id === id);
    return b ? b.businessName + ' / ' + b.name : 'Şube';
  };

  /** Tek seferde bir istek; başarınca hesabın durumu ve liste yenilenir. */
  async function run(work: () => Promise<string>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    setWarning('');
    try {
      setMessage(await work());
      setConfirm(false);
      setRevoke(null);
      await cache.invalidateQueries({ queryKey: ['platform'] });
    } catch (e) {
      setError(e);
      void query.refetch();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const grant = () => run(async () => {
    const body = {
      membership: form.membership, amount, unit: form.unit, reason: form.reason.trim(),
      ...(form.branchId && { branchId: form.branchId }),
    };
    const content = JSON.stringify(body);
    if (approval.current.content !== content) approval.current = { content, id: crypto.randomUUID() };
    const { id } = approval.current;
    let saved: { startsAt: string; endsAt: string };
    try {
      saved = await platform.post(path, { id, ...body });
    } catch (e) {
      // Yanıt kaybolmuş ama tanım yazılmış olabilir: önce listeye bakılır.
      const written = (await query.refetch()).data?.items.find(g => g.id === id);
      if (!written) throw e;
      if (written.revokedAt) {
        approval.current = { content: '', id: '' };
        setWarning(`${membership(written.membership)}, ${scope(written)}: süre tanımlandı ama sonra kaldırıldı, geçerli değil. Gerekirse yeniden tanımlayın.`);
        return '';
      }
      saved = written;
    }
    approval.current = { content: '', id: '' };
    const text = `${membership(form.membership)}, ${form.branchId ? branch(form.branchId) : 'bütün şubeler'}: ${date.format(new Date(saved.startsAt))} ile ${date.format(new Date(saved.endsAt))} arasında ücretsiz.`;
    setForm(blank);
    return text;
  });
  const end = () => run(async () => {
    await platform.delete(path + '/' + revoke!.id, { reason: revokeReason.trim() });
    return membership(revoke!.membership) + ' için ücretsiz süre kaldırıldı.';
  });

  return (
    <Stack spacing={2}>
      <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        {open ? 'Ücretsiz süreleri gizle' : 'Ücretsiz süre tanımla'}
      </Button>
      {open && <>
        {warning && <Alert severity="warning">{warning}</Alert>}
        {message && <Alert severity="success">{message}</Alert>}
        {query.isLoading && <Loading />}
        <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />
        {data && <>
          <Typography variant="body2">
            Süre, hesabın elindeki deneme, ödenmiş dönem ya da önceki ücretsiz süre bitince başlar; hiçbiri yoksa hemen başlar.
            Ödeyen hesapta ücretsiz süreye denk gelen bölüm yenileme tutarından düşer.
          </Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
            <TextField select label="Üyelik" slotProps={select} value={form.membership} onChange={e => setForm({ ...form, membership: e.target.value })}>
              {data.memberships.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
            </TextField>
            <TextField select label="Şube" slotProps={select} value={form.branchId} onChange={e => setForm({ ...form, branchId: e.target.value })}>
              <option value="">Bütün şubeler</option>
              {data.branches.map(b => <option key={b.id} value={b.id}>{b.businessName} / {b.name}</option>)}
            </TextField>
            <TextField label="Süre" value={form.amount} error={!validAmount} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }}
              helperText={'1 ile ' + LIMIT[form.unit] + ' arasında tam sayı'} onChange={e => setForm({ ...form, amount: e.target.value.trim() })} />
            <TextField select label="Birim" slotProps={select} value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value as Unit })}>
              <option value="DAY">Gün</option>
              <option value="MONTH">Ay</option>
              <option value="YEAR">Yıl</option>
            </TextField>
            <TextField label="Gerekçe" value={form.reason} sx={{ gridColumn: '1 / -1' }} slotProps={{ htmlInput: { maxLength: 500 } }}
              helperText="İşlem kaydına yazılır, müşteri görmez. En az 5 karakter." onChange={e => setForm({ ...form, reason: e.target.value })} />
          </Box>
          <Button variant="contained" sx={{ alignSelf: 'flex-start' }} disabled={!valid || busy || query.isError}
            onClick={() => { setError(undefined); setMessage(''); setWarning(''); setConfirm(true); }}>Süreyi gözden geçir</Button>
          <Typography fontWeight={700}>Tanımlanan süreler ({data.items.length})</Typography>
          {!data.items.length && <Typography variant="body2">Bu hesaba henüz ücretsiz süre tanımlanmadı.</Typography>}
          {data.items.map(g => {
            const over = Date.parse(g.endsAt) <= Date.now();
            const waiting = Date.parse(g.startsAt) > Date.now();
            const live = !g.revokedAt && !over;
            return (
              <Stack key={g.id} direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1}
                sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
                <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography fontWeight={700}>{membership(g.membership)} · {g.amount} {UNIT[g.unit]}</Typography>
                  <Typography variant="body2">{scope(g)} · {range(g)}</Typography>
                  <Typography variant="caption" color="text.secondary">{g.reason}</Typography>
                </Box>
                <Chip size="small" color={live && !waiting ? 'success' : live ? 'info' : 'default'}
                  label={g.revokedAt ? 'Kaldırıldı' : over ? 'Bitti' : waiting ? 'Başlayacak' : 'Sürüyor'} />
                {live && <Button color="error" disabled={busy || query.isError} aria-label={`${membership(g.membership)} ücretsiz süresini kaldır, ${scope(g)}, ${range(g)}`}
                  onClick={() => { setError(undefined); setMessage(''); setWarning(''); setRevokeReason(''); setRevoke(g); }}>Kaldır</Button>}
              </Stack>
            );
          })}
        </>}
      </>}
      <ConfirmDialog open={confirm} busy={busy} error={error} title="Ücretsiz süre tanımlansın mı?"
        text={`${accountName} · ${form.branchId ? branch(form.branchId) : 'Bütün şubeler'} · ${membership(form.membership)} · ${amount} ${UNIT[form.unit]}.`}
        confirmLabel="Tanımla" onConfirm={() => { if (confirm) void grant(); }} onClose={() => { if (!busy) setConfirm(false); }} />
      <Dialog open={!!revoke} fullWidth maxWidth="xs" onClose={() => { if (!busy) setRevoke(null); }}>
        <DialogTitle>Ücretsiz süre kaldırılsın mı?</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <ErrorAlert error={error} />
            <Typography>
              {revoke && `${membership(revoke.membership)} · ${scope(revoke)} · ${range(revoke)}. Süre hemen biter. Başka hakkı yoksa hesap ya da modül kilitlenir; veriler silinmez.`}
            </Typography>
            <TextField label="Kaldırma gerekçesi" value={revokeReason} slotProps={{ htmlInput: { maxLength: 500 } }}
              helperText="En az 5 karakter." onChange={e => setRevokeReason(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setRevoke(null)}>Vazgeç</Button>
          <Button variant="contained" color="error" disabled={busy || !validReason(revokeReason)} onClick={() => void end()}>Kaldır</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
