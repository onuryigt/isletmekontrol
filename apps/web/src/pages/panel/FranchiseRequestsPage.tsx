import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  Stack, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountQuery } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { t, t as translate, tx } from '../../i18n';

const path = '/modules/franchise-requests';
const payers = { MASTER: tx('Merkez'), BRANCH: tx('Şube') };
const statuses = { PENDING: tx('Karar bekliyor'), APPROVED: tx('Onaylandı'), REJECTED: tx('Reddedildi') };
type Status = keyof typeof statuses;
type Branch = { id: string; businessName: string; name: string };
type Item = {
  id: string; branchId: string; businessName: string; branchName: string; module: string; moduleLabel: string; canApprove: boolean;
  reason: string; status: Status; createdAt: string; decidedAt: string | null;
  decisionNote: string | null; mine: boolean; canDecide: boolean; payer: keyof typeof payers;
};
type ModuleChoice = { key: string; label: string; payer: keyof typeof payers };
type Catalog = { items: Item[]; modules: ModuleChoice[] };
type Action = { item: Item; decision: 'APPROVED' | 'REJECTED' };
const select = { select: { native: true }, inputLabel: { shrink: true } };
const validNote = (note: string) => note.trim().length >= 4 && note.length <= 400;
const noteProps = { multiline: true, minRows: 2, fullWidth: true, slotProps: { htmlInput: { maxLength: 400 } } };
const noteHelp = tx('4–400 karakter. Müşteri bilgisi veya parola yazmayın.');

export function FranchiseRequestsPage() {
  const { view, accountId } = useSession();
  const { data } = useAccess();
  const master = can(data, 'ACCOUNT_MANAGE');
  if (view || (!master && !can(data, 'POS_MANAGE'))) {
    return <Alert severity="warning">{t('Modül taleplerine kendi yönetici oturumunuzdan erişebilirsiniz.')}</Alert>;
  }
  return <Requests key={accountId} master={master} owner={!!data?.role.isOwner}
    writable={data?.account.status === 'ACTIVE' || data?.account.status === 'TRIAL'} />;
}

function Requests({ master, owner, writable }: { master: boolean; owner: boolean; writable: boolean }) {
  const [chosen, choose] = useState<string | null>(null);
  const permission = master ? 'ACCOUNT_MANAGE' : 'POS_MANAGE';
  const list = useAccountQuery<Branch[]>('request-branches', '/me/branches?permission=' + permission, true, [permission]);
  const branches = list.data ?? [];
  // Tek şubeyi yalnızca ilk yüklemede seç. Sonraki yetki değişimi kapsamı değiştirmesin.
  useEffect(() => {
    if (list.isSuccess && chosen === null) choose(!master && list.data.length === 1 ? list.data[0].id : '');
  }, [chosen, list.data, list.isSuccess, master]);
  const branch = branches.find(b => b.id === chosen);
  const missing = !!chosen && !branch;
  return <>
    <PageHeader title={t('Modül talepleri')}
      subtitle={master ? t('Şubelerin modül ihtiyaçlarını inceleyin. Yeni talep için bir şube seçin.') : t('İhtiyacınız olan modülü merkeze iletin ve yanıtı buradan takip edin.')}
      action={master ? <Button component={Link} to="/panel/market/franchise">{t('Franchise kuralları')}</Button> : undefined} />
    <Stack spacing={2.5}>
      <Alert severity="info">{t('Onay verildiğinde ücret alınmaz ve modül açılmaz. Satın alma gerekiyorsa işlemi hesap sahibi ayrıca tamamlar.')}</Alert>
      {!writable && <Alert severity="warning">{t('Bu hesapta şimdilik yalnızca talepleri görüntüleyebilirsiniz.')}</Alert>}
      <ErrorAlert error={list.error} />
      {list.isLoading && <Loading />}
      {list.isSuccess && missing && <Alert severity="warning">{t('Seçili şube artık listede yok. Devam etmek için kapsamı yeniden seçin.')}</Alert>}
      {list.isSuccess && (master || branches.length > 0 ? (
        <TextField label={t('Talep şubesi')} select slotProps={select} value={chosen ?? ''} onChange={e => choose(e.target.value)}>
          {missing && <option value={chosen!} disabled>{t('Şube kullanılamıyor')}</option>}
          <option value="" disabled={!master}>{master ? t('Tüm şubeler') : t('Şube seçin')}</option>
          {branches.map(b => <option key={b.id} value={b.id}>{b.businessName} · {b.name}</option>)}
        </TextField>
      ) : <Alert severity="info">{t('Talep oluşturabileceğiniz etkin şube yok.')}</Alert>)}
      {list.isSuccess && (branch || (master && chosen === '')) &&
        <Inbox key={branch?.id ?? 'all'} branch={branch} master={master} owner={owner} writable={writable} />}
    </Stack>
  </>;
}

function Inbox({ branch, master, owner, writable }: {
  branch?: Branch; master: boolean; owner: boolean; writable: boolean;
}) {
  const { api, accountId } = useSession();
  const cache = useQueryClient();
  const url = path + (branch ? '?branchId=' + encodeURIComponent(branch.id) : '');
  const query = useAccountQuery<Catalog>('franchise-requests', url, true, [branch?.id ?? 'all', master]);
  const [chosen, choose] = useState<ModuleChoice>();
  const [reason, setReason] = useState('');
  const [filter, filterBy] = useState<Status | ''>('');
  const [action, setAction] = useState<Action>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  const items = query.data?.items ?? [];
  const pending = items.filter(item => item.status === 'PENDING');
  const options = query.data?.modules.filter(m => !pending.some(item => item.module === m.key)) ?? [];
  const current = options.find(m => m.key === chosen?.key);
  const payerChanged = current && current.payer !== chosen?.payer;
  const selected = payerChanged ? undefined : current;
  const visible = filter ? items.filter(i => i.status === filter) : [...pending, ...items.filter(i => i.status !== 'PENDING')];
  const canDecide = (item: Item) => master && item.canDecide && !item.mine && item.status === 'PENDING';
  if (branch && items.some(item => item.branchId !== branch.id)) {
    return <Alert severity="warning" action={<Button disabled={query.isFetching} onClick={() => void query.refetch()}>{t('Yenile')}</Button>}>
      {t('Talepler seçili şubeyle eşleşmiyor. Listeyi yenileyin.')}
    </Alert>;
  }
  const submitting = writable && !query.isError && !query.isFetching && !busy;
  const valid = submitting && (action
    ? validNote(note) && pending.some(i => i.id === action.item.id && canDecide(i) && (action.decision === "REJECTED" || i.canApprove))
    : branch && selected && validNote(reason));

  function review(item: Item, decision: Action['decision']) {
    setNote('');
    setMessage('');
    setError(undefined);
    setAction({ item, decision });
  }

  async function submit() {
    if (lock.current || !valid) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    setMessage('');
    try {
      if (action) {
        const response = await api.post<{ item: Item }>(path + '/' + encodeURIComponent(action.item.id) + '/decision', { decision: action.decision, note: note.trim() });
        const saved = response?.item;
        if (!saved || saved.id !== action.item.id || saved.branchId !== action.item.branchId ||
            saved.module !== action.item.module || saved.payer !== action.item.payer ||
            saved.status !== action.decision || saved.decisionNote !== note.trim()) {
          throw new ApiError(502, t('Karar doğrulanamadı. Tekrar işlem yapmadan önce talep geçmişini kontrol edin.'));
        }
        setMessage(action.decision === 'APPROVED' ? t('Talep onaylandı. Ücret alınmadı ve modül açılmadı.') : translate('Talep reddedildi.'));
        setAction(undefined);
      } else if (branch && selected) {
        const response = await api.post<{ item: Item }>(path, { branchId: branch.id, module: selected.key, expectedPayer: selected.payer, reason: reason.trim() });
        const saved = response?.item;
        if (!saved?.id || saved.branchId !== branch.id || saved.module !== selected.key || saved.payer !== selected.payer ||
            saved.status !== 'PENDING' || !saved.mine || saved.reason !== reason.trim()) {
          throw new ApiError(502, t('Talep doğrulanamadı. Tekrar göndermeden önce talep geçmişini kontrol edin.'));
        }
        setMessage(t('{modul} talebi merkeze gönderildi.', { modul: selected.label }));
        setReason('');
        choose(undefined);
      }
      filterBy('');
    } catch (e) {
      setError(e);
    } finally {
      await cache.invalidateQueries({ queryKey: ['franchise-requests', accountId] });
      setBusy(false);
      lock.current = false;
    }
  }

  return <>
    <ErrorAlert error={query.error} />
    {query.isLoading && <Loading />}
    {message && <Alert severity="success">{message}</Alert>}
    {!action && <ErrorAlert error={error} />}
    {query.data && <>
      {branch && writable && <SectionCard title={t('Yeni modül talebi')} subtitle={branch.businessName + ' · ' + branch.name}>
        {options.length ? <Stack spacing={2}>
          {payerChanged && <Alert severity="warning">{t('Ödemeyi üstlenen taraf değişti. Güncel kuralı kontrol etmek için modülü yeniden seçin.')}</Alert>}
          <TextField select label={t('Talep edilen modül')} slotProps={select} value={selected?.key ?? ''} disabled={busy}
            onChange={e => choose(options.find(m => m.key === e.target.value))} helperText={selected && t('Ödemeyi üstlenen taraf · {taraf}', { taraf: t(payers[selected.payer]) })}>
            <option value="" disabled>{t('Modül seçin')}</option>
            {options.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
          </TextField>
          <TextField {...noteProps} label={t('İhtiyaç gerekçesi')} helperText={t(noteHelp)} value={reason} disabled={busy}
            onChange={e => setReason(e.target.value)} />
          <Button variant="contained" sx={{ alignSelf: 'flex-start' }} disabled={!valid || !!action} onClick={() => void submit()}>
            {t('Merkeze gönder')}
          </Button>
        </Stack> : <Typography variant="body2">{t('Bu şubede şu anda yeni talep açılabilecek modül yok. Bekleyen talepleri aşağıda görebilirsiniz.')}</Typography>}
      </SectionCard>}
      <SectionCard title={t('Talep geçmişi')} subtitle={t('{n} talep karar bekliyor', { n: pending.length })}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField select fullWidth label={t('Talep durumu')} size="small" slotProps={select} value={filter}
              onChange={e => filterBy(e.target.value as Status | '')}>
              <option value="">{t('Tüm durumlar')}</option>
              {Object.entries(statuses).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
            </TextField>
            <Button disabled={query.isFetching || busy} onClick={() => void query.refetch()}>{t('Yenile')}</Button>
          </Stack>
          {!visible.length && <Typography variant="body2">{filter ? t('Bu durumda talep bulunamadı.') : t('Henüz talep yok.')}</Typography>}
          <Stack spacing={2} divider={<Divider />}>
            {visible.map(i => <Stack key={i.id} spacing={1} sx={{ overflowWrap: 'anywhere' }}>
              <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
                <Typography fontWeight={700}>{i.moduleLabel}</Typography>
                <Chip size="small" label={t(statuses[i.status])} color={i.status === 'PENDING' ? 'warning' : i.status === 'APPROVED' ? 'success' : 'default'} />
                {i.mine && <Chip size="small" variant="outlined" label={t('Benim talebim')} />}
              </Stack>
              <Typography variant="body2" color="text.secondary">{i.businessName} · {i.branchName} · {fmtDateTime(i.createdAt)} · {t('Ödeyen taraf · {taraf}', { taraf: t(payers[i.payer]) })}</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{i.reason}</Typography>
              {i.decisionNote && <Box sx={{ bgcolor: 'background.default', borderRadius: '10px', p: 1.5 }}>
                <Typography variant="caption">{t('Merkez yanıtı')}{' '}{i.decidedAt && ' · ' + fmtDateTime(i.decidedAt)}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{i.decisionNote}</Typography>
              </Box>}
              {i.status === 'PENDING' && i.mine && master && <Typography variant="caption">{t('Kendi talebinize başka bir merkez yöneticisi karar verebilir.')}</Typography>}
              {canDecide(i) && !i.canApprove && <Typography variant="caption">{t('Güncel şube veya modül koşulları onaya uygun değil. Talebi gerekçesiyle reddedebilirsiniz.')}</Typography>}
              {writable && canDecide(i) && <Stack direction="row" spacing={1}>
                <Button variant="outlined" disabled={!submitting || !i.canApprove} onClick={() => review(i, "APPROVED")}>{t('Onayla')}</Button>
                <Button color="error" disabled={!submitting} onClick={() => review(i, 'REJECTED')}>{t('Reddet')}</Button>
              </Stack>}
              {i.status === 'APPROVED' && owner && writable && <Button sx={{ alignSelf: 'flex-start' }} component={Link} to="/panel/abonelik">{t('Aboneliği incele')}</Button>}
            </Stack>)}
          </Stack>
        </Stack>
      </SectionCard>
    </>}
    {action && <Dialog open maxWidth="sm" fullWidth onClose={() => { if (!busy) setAction(undefined); }}>
      <DialogTitle>{action.decision === 'APPROVED' ? translate('Talebi onayla') : translate('Talebi reddet')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography fontWeight={700}>{action.item.businessName} · {action.item.branchName} · {action.item.moduleLabel}</Typography>
          <Typography>{t('Ödemeyi üstlenen taraf · {taraf}', { taraf: t(payers[action.item.payer]) })}</Typography>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{action.item.reason}</Typography>
          {action.decision === 'APPROVED' && <Alert severity="info">{t('Onay yalnızca kararı kaydeder. Ödeme alınmaz ve modül açılmaz.')}</Alert>}
          <ErrorAlert error={error} />
          <TextField {...noteProps} label={t('Şubeye yanıt')} value={note} onChange={e => setNote(e.target.value)} disabled={busy} helperText={t(noteHelp)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => { setAction(undefined); setError(undefined); }}>{t('Vazgeç')}</Button>
        <Button disabled={!valid} variant="contained" color={action.decision === 'APPROVED' ? 'primary' : 'error'} onClick={() => void submit()}>
          {action.decision === 'APPROVED' ? t('Onayı kaydet') : translate('Reddi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>}
  </>;
}
