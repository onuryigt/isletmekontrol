import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import { useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { usePlatform, usePlatformQuery } from './platformApi';

type Rule = { payer: 'MASTER' | 'BRANCH'; approvalRequired: boolean; allowed: boolean };
type Row = { branchId: string | null; module: string; revision: number } &
  (Rule | { payer: null; approvalRequired: null; allowed: null });
type Catalog = {
  branches: { id: string; label: string }[];
  modules: { key: string; label: string }[];
  rules: Row[];
};
type Draft = {
  key: string; label: string; revision: number; baseRevision: number;
  current: Rule; next: Rule | null; inherited: Rule; reason: string;
};

const defaults: Rule = { payer: 'MASTER', approvalRequired: true, allowed: true };
const select = { select: { native: true }, inputLabel: { shrink: true } };
function saved(row?: Row): Rule | null {
  if (!row?.payer) return null;
  return { payer: row.payer, approvalRequired: row.approvalRequired, allowed: row.allowed };
}
function summary(rule: Rule) {
  if (!rule.allowed) return 'Talep kapalı';
  return (rule.payer === 'MASTER' ? 'Merkez öder' : 'Şube öder') +
    (rule.approvalRequired ? ' · Merkez onayı gerekir' : ' · Ek onay gerekmez');
}

export function AccountFranchise({ accountId, accountName }: { accountId: string; accountName: string }) {
  const p = usePlatform();
  const path = '/platform/accounts/' + accountId + '/franchise';
  const [open, setOpen] = useState(false);
  const [branchId, setBranchId] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<unknown>();
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const query = usePlatformQuery<Catalog>(['franchise', accountId], path, open);
  const data = query.data;
  const scope = branchId ? data?.branches.find(b => b.id === branchId)?.label : 'Hesap varsayılanı';
  const resetLabel = branchId ? 'Hesap kuralına dön' : 'Sistem kuralına dön';
  const row = (key: string, id: string | null) => data?.rules.find(r => r.module === key && r.branchId === id);
  const currentRevision = (key: string, id: string | null) => row(key, id)?.revision ?? 0;
  const stale = draft && (!scope || draft.revision !== currentRevision(draft.key, branchId || null) ||
    draft.baseRevision !== currentRevision(draft.key, null) || !data?.modules.some(m => m.key === draft.key));
  const changed = draft && (draft.next === null || draft.next.allowed !== draft.current.allowed ||
    draft.next.payer !== draft.current.payer || draft.next.approvalRequired !== draft.current.approvalRequired);
  const ready = draft && changed && !stale && !busy && !query.isFetching && !query.isError &&
    draft.reason.trim().length >= 12 && draft.reason.trim().length <= 300;

  function updateRule(patch: Partial<Rule>) {
    if (!draft?.next) return;
    // Kapalı talepte, gizlenen alanlardaki geçici seçimleri kaydetme.
    const base = patch.allowed === false ? draft.current : draft.next;
    setDraft({ ...draft, next: { ...base, ...patch } });
  }

  async function save() {
    if (!draft || !ready || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const saved = await p.put<{revision: number}>(path + '/' + draft.key, {
        ...(branchId ? { branchId, expectedDefaultRevision: draft.baseRevision } : {}), revision: draft.revision, rule: draft.next, reason: draft.reason.trim(),
      });
      if (saved?.revision !== draft.revision + 1) {
        throw new ApiError(502, 'Kural sürümü doğrulanamadı. Yenilenen kuralı kontrol edin.');
      }
      setSuccess(scope + ' · ' + draft.label + ' kuralı güncellendi.');
    } catch (e) {
      setError(e);
    } finally {
      setDraft(undefined);
      await query.refetch();
      lock.current = false;
      setBusy(false);
    }
  }

  return <Stack spacing={2}>
    <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={busy}
      aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Kuralları gizle' : 'Franchise kurallarını göster'}
    </Button>
    {open && <>
      <Typography variant="body2">
        Modül taleplerinde kimin ödeyeceğini ve merkez onayını belirleyin. Kural değişikliği ödeme almaz veya modülü etkinleştirmez.
      </Typography>
      {success && <Alert severity="success">{success}</Alert>}
      <ErrorAlert error={error} />
      <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />
      {query.isLoading && <Loading />}
      {data && <>
        <TextField select slotProps={select} label="Kural kapsamı" value={branchId} disabled={busy}
          helperText={branchId ? 'Şubeye özel kural varsa hesap kuralının yerine geçer.' : 'Özel kuralı olmayan tüm şubelerde geçerlidir.'}
          onChange={e => { setBranchId(e.target.value); setSuccess(''); setError(undefined); }}>
          <option value="">Hesap varsayılanı</option>
          {data.branches.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
        </TextField>
        {!scope && <Alert severity="warning">Şube artık listede yok. Kapsamı yeniden seçin.</Alert>}
        {scope && data.modules.map(({ key, label }) => {
          const base = row(key, null);
          const local = row(key, branchId || null);
          const custom = saved(local);
          const inherited = (branchId && saved(base)) || defaults;
          const current = custom ?? inherited;
          const edit = (next: Rule | null) => {
            setSuccess('');
            setError(undefined);
            setDraft({ key, label, current, next, inherited, revision: local?.revision ?? 0,
              baseRevision: base?.revision ?? 0, reason: '' });
          };
          const disabled = busy || query.isFetching || query.isError;
          return <Stack key={key} direction={{ xs: 'column', sm: 'row' }} spacing={1}
            alignItems={{ xs: 'flex-start', sm: 'center' }} sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={600}>{label}</Typography>
              <Typography variant="body2">{summary(current)}</Typography>
            </Box>
            <Chip size="small" label={branchId && custom ? 'Şubeye özel' : saved(base) ? 'Hesap' : 'Sistem'} />
            <Stack direction="row" flexWrap="wrap">
              {custom && <Button disabled={disabled} aria-label={label + ' · ' + resetLabel} onClick={() => edit(null)}>{resetLabel}</Button>}
              <Button variant="outlined" disabled={disabled} aria-label={label + ' kuralını düzenle'}
                onClick={() => edit(current)}>Düzenle</Button>
            </Stack>
          </Stack>;
        })}
      </>}
    </>}
    {draft && <Dialog open maxWidth="sm" fullWidth onClose={() => { if (!busy) setDraft(undefined); }}>
      <DialogTitle>{draft.next ? 'Franchise kuralını düzenle' : resetLabel}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography fontWeight={600}>{accountName} · {scope} · {draft.label}</Typography>
          {!branchId && <Alert severity="warning">Bu değişiklik, özel kuralı olmayan tüm şubeleri etkiler.</Alert>}
          <Typography>Mevcut kural · {summary(draft.current)}</Typography>
          {draft.next && <>
            <TextField select slotProps={select} label="Modül talebi" value={draft.next.allowed ? 'open' : 'closed'}
              disabled={busy} onChange={e => updateRule({ allowed: e.target.value === 'open' })}>
              <option value="open">Talep edilebilir</option>
              <option value="closed">Talep kapalı</option>
            </TextField>
            {draft.next.allowed && <>
              <TextField select slotProps={select} label="Ödeme sorumlusu" value={draft.next.payer} disabled={busy}
                onChange={e => updateRule({ payer: e.target.value === 'BRANCH' ? 'BRANCH' : 'MASTER' })}>
                <option value="MASTER">Merkez</option>
                <option value="BRANCH">Şube</option>
              </TextField>
              <TextField select slotProps={select} label="Merkez onayı" value={draft.next.approvalRequired ? 'yes' : 'no'} disabled={busy}
                onChange={e => updateRule({ approvalRequired: e.target.value === 'yes' })}>
                <option value="yes">Onay gerekir</option>
                <option value="no">Ek onay gerekmez</option>
              </TextField>
              {draft.next.payer === 'MASTER' && !draft.next.approvalRequired &&
                <Alert severity="info">Merkez adına yapılacak yeni satın alma için merkez onayı yine gerekir.</Alert>}
            </>}
          </>}
          <Typography fontWeight={600}>Yeni kural · {summary(draft.next ?? draft.inherited)}</Typography>
          <TextField label="Değişiklik gerekçesi" multiline minRows={2} value={draft.reason} required disabled={busy}
            onChange={e => setDraft({ ...draft, reason: e.target.value })} slotProps={{ htmlInput: { maxLength: 300 } }}
            helperText="12–300 karakter. Gerekçe işlem kaydına yazılır. Kişisel veri veya parola girmeyin." />
          {(stale || query.isError) && <Alert severity="warning">Kuralı yeniden açıp güncel bilgileri kontrol edin.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setDraft(undefined)}>Vazgeç</Button>
        <Button disabled={!ready} variant="contained" onClick={() => void save()}>Onayla ve kaydet</Button>
      </DialogActions>
    </Dialog>}
  </Stack>;
}
