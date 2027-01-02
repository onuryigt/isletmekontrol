import { useSafePost } from '../../../lib/safePost';
import AddIcon from '@mui/icons-material/Add';
import CallSplitIcon from '@mui/icons-material/CallSplit';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { parseMoney } from '../../../lib/accounting';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { type BalanceRow, MERKEZ_INVALIDATE, monthRange, previousMonth, todayLocal, useBalances } from '../../../lib/franchiseOffice';
import { useAccountMutation } from '../../../lib/queries';
import { t } from '../../../i18n';

function AckChip({ row }: { row: BalanceRow }) {
  if (!row.lastAck) return <Chip size="small" variant="outlined" label={t('Yanıt yok')} />;
  const label = `${row.lastAck.status === 'CONFIRMED' ? t('Onaylandı') : t('İtiraz')} · ${fmtDate(row.lastAck.toDay)}`;
  return <Chip size="small" color={row.lastAck.status === 'CONFIRMED' ? 'success' : 'warning'} label={label} />;
}

export function BalancesTab({ onStatement }: { onStatement(row: BalanceRow): void }) {
  const q = useBalances();
  const [dialog, setDialog] = useState<'entry' | 'transfer' | 'shared' | null>(null);
  const rows = q.data?.rows ?? [];
  const manageable = rows.filter((r) => r.canManage);
  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Merkezin alacağı')} value={q.data ? fmtMoney(q.data.totals.receivable) : '—'} note={t('Borçlu şubelerin toplamı')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Merkezin borcu')} value={q.data ? fmtMoney(q.data.totals.payable) : '—'} note={t('Alacaklı şubelerin toplamı')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Net bakiye')} value={q.data ? fmtMoney(q.data.totals.net) : '—'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('İtirazlı ekstre')} value={q.data ? String(q.data.totals.disputed) : '—'} note={t('Son yanıtı itiraz olan şube')} />
        </Grid>
      </Grid>
      {manageable.length > 0 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} data-tour="merkez-eylemler">
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog('entry')}>
            {t('Hareket ekle')}
          </Button>
          <Button variant="outlined" startIcon={<SwapHorizIcon />} disabled={manageable.length < 2} onClick={() => setDialog('transfer')}>
            {t('Şubeler arası mahsup')}
          </Button>
          <Button variant="outlined" startIcon={<CallSplitIcon />} disabled={manageable.length < 2} onClick={() => setDialog('shared')}>
            {t('Ortak gideri dağıt')}
          </Button>
        </Stack>
      )}
      <ResponsiveTable
        label={t('Şube carileri')}
        rows={rows}
        rowKey={(r) => r.branchId}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState title={t('Görebildiğiniz şube yok')} text={t('Merkez ofis carisi şubeli işletmelerde, gider ve kasa görme izniyle açılır.')} />}
        card={(r) => ({
          title: r.branchName,
          subtitle: r.businessName,
          // Telefonda artı eksi yerine kimin borçlu olduğu yazılır.
          amount: fmtMoney(Math.abs(r.balance)),
          amountLabel: r.balance > 0 ? t('Merkeze borcu') : r.balance < 0 ? t('Merkezden alacağı') : t('Bakiye'),
          tone: r.lastAck?.status === 'DISPUTED' ? 'warning' : undefined,
          fields: [
            !!r.debit && { label: t('Borç'), value: fmtMoney(r.debit) },
            !!r.credit && { label: t('Alacak'), value: fmtMoney(r.credit) },
            { label: t('Son hareket'), value: r.lastEntryDate ? fmtDate(r.lastEntryDate) : t('Henüz yok') },
            !!r.draftBills && { label: t('Taslak fatura'), value: String(r.draftBills) },
            (!!r.lastAck || !!r.lastEntryDate) && { label: t('Ekstre'), value: <AckChip row={r} /> },
          ],
          actions: (
            <Button size="small" onClick={() => onStatement(r)} aria-label={t('{branchName} ekstresi', { branchName: r.branchName })}>
              {t('Ekstre')}
            </Button>
          ),
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label={t('Şube carileri')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell>{t('İşletme')}</TableCell>
                <TableCell align="right">{t('Borç')}</TableCell>
                <TableCell align="right">{t('Alacak')}</TableCell>
                <TableCell align="right">{t('Bakiye')}</TableCell>
                <TableCell>{t('Son hareket')}</TableCell>
                <TableCell align="right">{t('Taslak fatura')}</TableCell>
                <TableCell>{t('Ekstre')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.branchId} hover>
                  <TableCell>{r.branchName}</TableCell>
                  <TableCell>{r.businessName}</TableCell>
                  <TableCell align="right">{fmtMoney(r.debit)}</TableCell>
                  <TableCell align="right">{fmtMoney(r.credit)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, color: r.balance < 0 ? 'success.main' : undefined }}>
                    {fmtMoney(r.balance)}
                  </TableCell>
                  <TableCell>{r.lastEntryDate ? fmtDate(r.lastEntryDate) : '—'}</TableCell>
                  <TableCell align="right">{r.draftBills}</TableCell>
                  <TableCell>
                    <AckChip row={r} />
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => onStatement(r)} aria-label={t('{branchName} ekstresi', { branchName: r.branchName })}>
                      {t('Ekstre')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {dialog === 'entry' && <EntryDialog branches={manageable} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && <TransferDialog branches={manageable} onClose={() => setDialog(null)} />}
      {dialog === 'shared' && <SharedCostDialog branches={manageable} onClose={() => setDialog(null)} />}
    </Stack>
  );
}

type Br = Pick<BalanceRow, 'branchId' | 'branchName'>;

function BranchField(props: { label: string; branches: Br[]; value: string; onChange(v: string): void }) {
  return (
    <TextField select size="small" label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)} fullWidth required>
      {props.branches.map((b) => (
        <MenuItem key={b.branchId} value={b.branchId}>
          {b.branchName}
        </MenuItem>
      ))}
    </TextField>
  );
}

function EntryDialog({ branches, onClose }: { branches: Br[]; onClose(): void }) {
  const [branchId, setBranchId] = useState(branches[0]?.branchId ?? '');
  const [kind, setKind] = useState<'CHARGE' | 'PAYMENT' | 'ADJUSTMENT'>('CHARGE');
  const [side, setSide] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [date, setDate] = useState(todayLocal());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const safe = useSafePost();
  const m = useAccountMutation((api, body: object) => safe.post(api, '/franchise-office/entries', body), MERKEZ_INVALIDATE);
  const kurus = parseMoney(amount);
  const ok = !!branchId && !!kurus && kurus > 0 && description.trim().length > 0;
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Cari hareket ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ErrorAlert error={m.error} />
          <BranchField label={t('Şube')} branches={branches} value={branchId} onChange={setBranchId} />
          <TextField select size="small" label={t('Tür')} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} helperText={kind === 'CHARGE' ? t('Şube merkeze borçlanır.') : kind === 'PAYMENT' ? t('Şubenin merkeze yaptığı ödeme: borcu azaltır.') : t('Tarafı seçerek düzeltme yazın.')}>
            <MenuItem value="CHARGE">{t('Borç (merkezden şubeye)')}</MenuItem>
            <MenuItem value="PAYMENT">{t('Ödeme (şubeden merkeze)')}</MenuItem>
            <MenuItem value="ADJUSTMENT">{t('Düzeltme')}</MenuItem>
          </TextField>
          {kind === 'ADJUSTMENT' && (
            <TextField select size="small" label={t('Taraf')} value={side} onChange={(e) => setSide(e.target.value as typeof side)}>
              <MenuItem value="DEBIT">{t('Borç (bakiye artar)')}</MenuItem>
              <MenuItem value="CREDIT">{t('Alacak (bakiye azalır)')}</MenuItem>
            </TextField>
          )}
          <TextField size="small" type="date" label={t('Tarih')} value={date} onChange={(e) => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" label={t('Tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && !kurus} helperText={t('Ör. 1.250,50')} />
          <TextField size="small" label={t('Açıklama')} value={description} onChange={(e) => setDescription(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <TextField size="small" label={t('Belge no (isteğe bağlı)')} value={reference} onChange={(e) => setReference(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!ok || m.isPending}
          onClick={() => m.mutate({ branchId, kind, side: kind === 'ADJUSTMENT' ? side : undefined, entryDate: date, amount: kurus, description, reference: reference || null }, { onSuccess: onClose })}
        >
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function TransferDialog({ branches, onClose }: { branches: Br[]; onClose(): void }) {
  const [from, setFrom] = useState(branches[0]?.branchId ?? '');
  const [to, setTo] = useState(branches[1]?.branchId ?? '');
  const [date, setDate] = useState(todayLocal());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const safe = useSafePost();
  const m = useAccountMutation((api, body: object) => safe.post(api, '/franchise-office/transfers', body), MERKEZ_INVALIDATE);
  const kurus = parseMoney(amount);
  const ok = from && to && from !== to && !!kurus && description.trim().length > 0;
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Şubeler arası mahsup fişi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ErrorAlert error={m.error} />
          <Typography variant="body2" color="text.secondary">
            {t('Veren şube alacaklanır, alan şube borçlanır. İki satır tek fiştir; iptal edilirse ikisi birlikte iptal olur.')}
          </Typography>
          <BranchField label={t('Veren şube')} branches={branches} value={from} onChange={setFrom} />
          <BranchField label={t('Alan şube')} branches={branches} value={to} onChange={setTo} />
          {from && from === to && <Alert severity="warning">{t('İki ayrı şube seçin.')}</Alert>}
          <TextField size="small" type="date" label={t('Tarih')} value={date} onChange={(e) => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" label={t('Tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && !kurus} />
          <TextField size="small" label={t('Açıklama')} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Ör. 20 kg kahve çekirdeği transferi')} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <TextField size="small" label={t('Belge no (isteğe bağlı)')} value={reference} onChange={(e) => setReference(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!ok || m.isPending} onClick={() => m.mutate({ fromBranchId: from, toBranchId: to, entryDate: date, amount: kurus, description, reference: reference || null }, { onSuccess: onClose })}>
          {t('Fişi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface Plan {
  rows: { branchId: string; branchName: string; share: number; amount: number }[];
}

function SharedCostDialog({ branches, onClose }: { branches: Br[]; onClose(): void }) {
  const last = monthRange(previousMonth(todayLocal()));
  const [selected, setSelected] = useState<string[]>(branches.map((b) => b.branchId));
  const [method, setMethod] = useState<'EQUAL' | 'REVENUE'>('REVENUE');
  const [from, setFrom] = useState(last.from);
  const [to, setTo] = useState(last.to);
  const [date, setDate] = useState(todayLocal());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const preview = useAccountMutation((api, body: object) => api.post<Plan>('/franchise-office/shared-costs/preview', body), []);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => safe.post(api, '/franchise-office/shared-costs', body), MERKEZ_INVALIDATE);
  const kurus = parseMoney(amount);
  const body = { branchIds: selected, amount: kurus, method, revenueFrom: method === 'REVENUE' ? from : undefined, revenueTo: method === 'REVENUE' ? to : undefined };
  const ok = selected.length >= 2 && !!kurus && description.trim().length > 0;
  const toggle = (id: string) => {
    setPlan(null);
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Ortak gideri şubelere dağıt')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ErrorAlert error={preview.error ?? save.error} />
          <TextField size="small" label={t('Toplam tutar (TL)')} value={amount} onChange={(e) => { setPlan(null); setAmount(e.target.value); }} error={!!amount && !kurus} />
          <TextField size="small" label={t('Açıklama')} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Ör. Mart reklam kampanyası')} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <TextField size="small" type="date" label={t('Hareket tarihi')} value={date} onChange={(e) => setDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField select size="small" label={t('Dağıtım anahtarı')} value={method} onChange={(e) => { setPlan(null); setMethod(e.target.value as typeof method); }}>
            <MenuItem value="REVENUE">{t('Ciro payına göre')}</MenuItem>
            <MenuItem value="EQUAL">{t('Eşit')}</MenuItem>
          </TextField>
          {method === 'REVENUE' && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="date" label={t('Ciro başlangıcı')} value={from} onChange={(e) => { setPlan(null); setFrom(e.target.value); }} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField size="small" type="date" label={t('Ciro bitişi')} value={to} onChange={(e) => { setPlan(null); setTo(e.target.value); }} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            </Stack>
          )}
          <Stack aria-label={t('Şubeler')}>
            {branches.map((b) => (
              <FormControlLabel key={b.branchId} control={<Checkbox size="small" checked={selected.includes(b.branchId)} onChange={() => toggle(b.branchId)} />} label={b.branchName} />
            ))}
          </Stack>
          {plan && (
            <Stack component="ul" divider={<Divider component="li" aria-hidden />} spacing={1} aria-label={t('Dağıtım önizlemesi')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {plan.rows.map((r) => (
                <Stack component="li" key={r.branchId} direction="row" spacing={1.5} alignItems="baseline">
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><bdi>{r.branchName}</bdi></Typography>
                  <Typography variant="body2" color="text.secondary">{fmtPct(r.share, 2)}</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtMoney(r.amount)}</Typography>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button disabled={!ok || preview.isPending} onClick={() => preview.mutate(body, { onSuccess: (p) => setPlan(p) })}>
          {t('Önizle')}
        </Button>
        <Button variant="contained" disabled={!ok || !plan || save.isPending} onClick={() => save.mutate({ ...body, entryDate: date, description }, { onSuccess: onClose })}>
          {t('Dağıt ve kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
