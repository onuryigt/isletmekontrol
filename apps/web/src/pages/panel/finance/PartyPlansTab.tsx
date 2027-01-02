/**
 * Cari sayfası, "Ödeme planı" sekmesi: taksitli ödeme planları. Taksitler
 * eşit dağıtılır (kuruş artığı son taksite), elle düzeltilebilir; taksit
 * durumu onaylı ödeme ve tahsilatlardan kendiliğinden hesaplanır.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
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
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useEffect, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtMoney } from '../../../lib/format';
import type { PartyDetail } from '../../../lib/ledger';
import {
  INSTALLMENT_BADGE,
  kurusInput,
  parseKurus,
  type PaymentPlan,
  type Side,
  splitInstallments,
  usePartyPlans,
  usePlanCandidates,
  useRelMutation,
} from '../../../lib/partyRelations';
import { DayField } from './common';
import { t } from '../../../i18n';

const NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;
type Row = { dueDate: string; amount: string };

/** Taksit düzenleyici: tarih ve tutar satırları, toplam denetimi. */
export function InstallmentEditor({ rows, total, onChange }: { rows: Row[]; total: number; onChange(rows: Row[]): void }) {
  const sum = rows.reduce((a, r) => a + (parseKurus(r.amount) ?? 0), 0);
  const diff = total - sum;
  const set = (i: number, patch: Partial<Row>) => onChange(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  return (
    <Box>
      <TableContainer component={Card} variant="outlined">
        <Table size="small" aria-label={t('Taksitler')}>
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell>
              <TableCell>{t('Vade')}</TableCell>
              <TableCell>{t('Tutar (TL)')}</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell>{i + 1}</TableCell>
                <TableCell>
                  <TextField size="small" type="date" value={r.dueDate} onChange={(e) => set(i, { dueDate: e.target.value })} slotProps={{ htmlInput: { 'aria-label': t('{n}. taksit vadesi', { n: i + 1 }) } }} />
                </TableCell>
                <TableCell>
                  <TextField
                    size="small"
                    value={r.amount}
                    onChange={(e) => set(i, { amount: e.target.value })}
                    error={parseKurus(r.amount) === null || (parseKurus(r.amount) ?? 0) <= 0}
                    sx={{ width: 120 }}
                    slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': t('{n}. taksit tutarı', { n: i + 1 }) } }}
                  />
                </TableCell>
                <TableCell padding="none">
                  <IconButton size="small" disabled={rows.length < 2} onClick={() => onChange(rows.filter((_, n) => n !== i))} aria-label={t('{n}. taksiti sil', { n: i + 1 })}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
        <Button size="small" onClick={() => onChange([...rows, { dueDate: rows[rows.length - 1]?.dueDate ?? '', amount: diff > 0 ? kurusInput(diff) : '' }])}>
          {t('Taksit ekle')}
        </Button>
        {diff !== 0 && rows.length > 0 && (
          <Button size="small" onClick={() => onChange(rows.map((r, n) => (n === rows.length - 1 ? { ...r, amount: kurusInput((parseKurus(r.amount) ?? 0) + diff) } : r)))}>
            {t('Farkı son taksite yaz')}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Typography variant="body2" color={diff === 0 ? 'text.secondary' : 'error'} role="status">
          {t('Taksitler {taksit} / plan {plan}', { taksit: fmtMoney(sum), plan: fmtMoney(total) })}
          {diff !== 0 ? ` · ${t('fark {tutar}', { tutar: fmtMoney(diff) })}` : ` · ${t('toplam tutuyor')}`}
        </Typography>
      </Stack>
    </Box>
  );
}

const toRows = (list: { dueDate: string; amount: number }[]): Row[] => list.map((i) => ({ dueDate: i.dueDate, amount: kurusInput(i.amount) }));
const fromRows = (rows: Row[]) => rows.map((r) => ({ dueDate: r.dueDate, amount: parseKurus(r.amount) ?? 0 }));
const rowsError = (rows: Row[], total: number) => {
  if (!rows.length) return t('En az bir taksit gerekir.');
  if (rows.some((r) => !r.dueDate)) return 'Her taksitin vadesini girin.';
  if (rows.some((r) => (parseKurus(r.amount) ?? 0) <= 0)) return t('Her taksitin tutarı sıfırdan büyük olmalı.');
  if (rows.some((r, i) => i > 0 && r.dueDate < rows[i - 1].dueDate)) return t('Vadeler sıralı olmalı.');
  const sum = fromRows(rows).reduce((a, r) => a + r.amount, 0);
  if (sum !== total) return t('Taksitlerin toplamı plan tutarına eşit olmalı.');
  return null;
};

function PlanDialog({ p, onClose }: { p: PartyDetail; onClose(): void }) {
  const [side, setSide] = useState<Side>(p.isSupplier ? 'PAYABLE' : 'RECEIVABLE');
  const cand = usePlanCandidates(p.id, side, true);
  const [picked, setPicked] = useState<string[]>([]);
  const [totalText, setTotalText] = useState('');
  const [count, setCount] = useState('3');
  const [interval, setInterval] = useState<'MONTH' | 'WEEK'>('MONTH');
  const [first, setFirst] = useState('');
  const [countFrom, setCountFrom] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useRelMutation((api, body: object) => api.post<PaymentPlan>(`/finance/parties/${p.id}/payment-plans`, body));
  const c = cand.data;

  // Önerilen toplam: seçilen faturaların açık tutarı, yoksa güncel bakiye.
  const suggested = useMemo(() => {
    if (!c) return 0;
    if (picked.length) return c.invoices.filter((i) => picked.includes(i.id)).reduce((a, i) => a + i.open, 0);
    return Math.max(0, c.balance);
  }, [c, picked]);
  useEffect(() => {
    if (c) {
      setTotalText(suggested > 0 ? kurusInput(suggested) : '');
      if (!first) setFirst(c.today);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggested, c?.today]);
  const total = parseKurus(totalText) ?? 0;
  // Eşit dağıtım; kullanıcı satırlara dokunduysa onun düzeltmesi korunur.
  useEffect(() => {
    if (!touched) setRows(toRows(splitInstallments(total, Number(count), first, interval)));
  }, [total, count, first, interval, touched]);

  const submit = () => {
    setError(null);
    if (total <= 0) return setError(t('Plan tutarını girin.'));
    const err = rowsError(rows, total);
    if (err) return setError(err);
    save.mutate(
      {
        side,
        totalAmount: total,
        invoiceIds: picked,
        installments: fromRows(rows),
        interval: touched ? undefined : interval,
        countFrom: countFrom || undefined,
        title: title.trim() || undefined,
        note: note.trim() || null,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="plan-dialog-title">
      <DialogTitle id="plan-dialog-title">{t('Taksitli ödeme planı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {p.isSupplier && p.isCustomer && (
            <TextField select size="small" label={t('Hesap')} value={side} onChange={(e) => { setSide(e.target.value as Side); setPicked([]); setTouched(false); }}>
              <MenuItem value="PAYABLE">{t('Borcumuz (tedarikçi hesabı)')}</MenuItem>
              <MenuItem value="RECEIVABLE">{t('Alacağımız (müşteri hesabı)')}</MenuItem>
            </TextField>
          )}
          {cand.isPending && <Loading rows={2} />}
          <ErrorAlert error={cand.error} />
          {c && (
            <>
              <Typography variant="body2" color="text.secondary">
                {side === 'PAYABLE' ? t('Güncel borcumuz:') : t('Güncel alacağımız:')} <b>{fmtMoney(c.balance)}</b>. {t('Plan, isterseniz aşağıdaki açık faturalara dayanır; seçmezseniz güncel bakiye önerilir.')}
              </Typography>
              {c.invoices.length > 0 && (
                <Box role="group" aria-label={t('Plana konu açık faturalar')} sx={{ maxHeight: 180, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, px: 1 }}>
                  {c.invoices.map((i) => (
                    <FormControlLabel
                      key={i.id}
                      sx={{ display: 'flex', m: 0 }}
                      control={<Checkbox size="small" checked={picked.includes(i.id)} onChange={(e) => { setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id)); setTouched(false); }} />}
                      label={
                        <Typography variant="body2">
                          {i.documentNo} · {fmtDate(i.documentDate)}
                          {i.dueDate ? ` · ${t('vade {tarih}', { tarih: fmtDate(i.dueDate) })}` : ''} · {t('açık {tutar}', { tutar: fmtMoney(i.open) })}
                        </Typography>
                      }
                    />
                  ))}
                </Box>
              )}
            </>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField size="small" label={t('Plan tutarı (TL)')} value={totalText} onChange={(e) => { setTotalText(e.target.value); setTouched(false); }} slotProps={{ htmlInput: { inputMode: 'decimal' } }} required />
            <TextField size="small" label={t('Taksit sayısı')} type="number" value={count} onChange={(e) => { setCount(e.target.value); setTouched(false); }} slotProps={{ htmlInput: { min: 1, max: 120 } }} sx={{ width: { sm: 130 } }} />
            <TextField select size="small" label={t('Taksit aralığı')} value={interval} onChange={(e) => { setInterval(e.target.value as 'MONTH' | 'WEEK'); setTouched(false); }} sx={{ minWidth: 120 }}>
              <MenuItem value="MONTH">{t('Aylık')}</MenuItem>
              <MenuItem value="WEEK">{t('Haftalık')}</MenuItem>
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <DayField label={t('İlk vade')} value={first} onChange={(v) => { setFirst(v); setTouched(false); }} required />
            <DayField label={t('Ödemeleri şu günden say')} value={countFrom} onChange={setCountFrom} max={first || undefined} />
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {side === 'PAYABLE' ? t('Saymaya başlama günü boşsa bugündür. Bu günden sonraki onaylı ödemeler taksitlere sırayla dağıtılır; elle eşleme gerekmez.') : t('Saymaya başlama günü boşsa bugündür. Bu günden sonraki onaylı tahsilatlar taksitlere sırayla dağıtılır; elle eşleme gerekmez.')}
          </Typography>
          {rows.length > 0 ? (
            <InstallmentEditor rows={rows} total={total} onChange={(r) => { setRows(r); setTouched(true); }} />
          ) : (
            <Alert severity="info">{t('Tutar, taksit sayısı ve ilk vadeyi girince taksitler burada görünür.')}</Alert>
          )}
          <TextField size="small" label={t('Plan adı (isteğe bağlı)')} value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Planı kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EditDialog({ plan, onClose }: { plan: PaymentPlan; onClose(): void }) {
  const [rows, setRows] = useState<Row[]>(toRows(plan.installments));
  const [error, setError] = useState<string | null>(null);
  const save = useRelMutation((api, body: object) => api.put<PaymentPlan>(`/finance/payment-plans/${plan.id}/installments`, body));
  const submit = () => {
    const err = rowsError(rows, plan.totalAmount);
    if (err) return setError(err);
    save.mutate({ installments: fromRows(rows) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="plan-edit-title">
      <DialogTitle id="plan-edit-title">{t('Taksitleri düzelt')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Plan tutarı değişmez; tarihleri ve tutarları değiştirebilir, taksit ekleyip silebilirsiniz. Değişiklik işlem kaydına eski ve yeni hâliyle yazılır.')}
        </Typography>
        <InstallmentEditor rows={rows} total={plan.totalAmount} onChange={setRows} />
        {error && <Alert severity="warning" sx={{ mt: 1.5 }}>{error}</Alert>}
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Gerekçe isteyen iptal penceresi (plan ve söz için ortak). */
export function CancelDialog({ title, text, path, onClose }: { title: string; text: string; path: string; onClose(): void }) {
  const [reason, setReason] = useState('');
  const run = useRelMutation((api, body: object) => api.post(path, body));
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="cancel-title">
      <DialogTitle id="cancel-title">{title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          {text}
        </Typography>
        <TextField label={t('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} fullWidth required multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <ErrorAlert error={run.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{t('Vazgeç')}</Button>
        <Button color="error" variant="contained" disabled={reason.trim().length < 3 || run.isPending} onClick={() => run.mutate({ reason: reason.trim() }, { onSuccess: onClose })}>
          {t('İptal et')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PlanCard({ plan, canManage, onEdit, onCancel }: { plan: PaymentPlan; canManage: boolean; onEdit(): void; onCancel(): void }) {
  const active = plan.status === 'ACTIVE';
  return (
    <SectionCard
      title={plan.title}
      subtitle={t('{sideLabel} · {intervalLabel} · ödemeler {tarih} tarihinden sayılıyor · {createdByName}', { sideLabel: plan.sideLabel, intervalLabel: plan.intervalLabel, tarih: fmtDate(plan.countFrom), createdByName: plan.createdByName })}
      action={
        active && canManage ? (
          <Stack direction="row" spacing={1}>
            <Button size="small" onClick={onEdit}>
              {t('Taksitleri düzelt')}
            </Button>
            <Button size="small" color="error" onClick={onCancel}>
              {t('İptal et')}
            </Button>
          </Stack>
        ) : undefined
      }
    >
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1.5 }}>
        <StatusBadge status={!active ? 'locked' : plan.completed ? 'ahead' : plan.overdueCount ? 'critical' : 'info'} label={plan.statusLabel} />
        <Typography variant="body2">
          {t('Toplam {toplam} · ödenen {odenen} · kalan {kalan}', { toplam: fmtMoney(plan.totalAmount), odenen: fmtMoney(plan.paidTotal), kalan: fmtMoney(plan.remaining) })}
          {plan.overdueAmount ? t(' · gecikmiş {tutar}', { tutar: fmtMoney(plan.overdueAmount) }) : ''}
          {plan.next ? t(' · sıradaki {seq}. taksit {tarih}', { seq: plan.next.seq, tarih: fmtDate(plan.next.dueDate) }) : ''}
        </Typography>
      </Stack>
      {!active && plan.cancelReason && (
        <Alert severity="info" sx={{ mb: 1.5 }}>
          {t('{kisi} iptal etti', { kisi: plan.cancelledByName ?? '' })}{plan.cancelledAt ? ` (${fmtDate(plan.cancelledAt.slice(0, 10))})` : ''}: {plan.cancelReason}
        </Alert>
      )}
      {plan.surplus > 0 && active && (
        <Alert severity="info" sx={{ mb: 1.5 }}>
          {t('Plan tutarını aşan {tutar} ödeme var.', { tutar: fmtMoney(plan.surplus) })}
        </Alert>
      )}
      {plan.note && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {plan.note}
        </Typography>
      )}
      <TableContainer>
        <Table size="small" aria-label={t('{title} taksitleri', { title: plan.title })}>
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell>
              <TableCell>{t('Vade')}</TableCell>
              <TableCell align="right">{t('Tutar')}</TableCell>
              <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                {t('Ödenen')}
              </TableCell>
              <TableCell align="right">{t('Kalan')}</TableCell>
              <TableCell>{t('Durum')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {plan.installments.map((i) => (
              <TableRow key={i.seq}>
                <TableCell>{i.seq}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.dueDate)}</TableCell>
                <TableCell align="right" sx={NUM}>
                  {fmtMoney(i.amount)}
                </TableCell>
                <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                  {i.paid ? fmtMoney(i.paid) : '–'}
                </TableCell>
                <TableCell align="right" sx={NUM}>
                  {fmtMoney(i.remaining)}
                </TableCell>
                <TableCell>
                  <StatusBadge status={active ? INSTALLMENT_BADGE[i.state] : 'locked'} label={i.stateLabel} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </SectionCard>
  );
}

export function PartyPlansTab({ p }: { p: PartyDetail }) {
  const list = usePartyPlans(p.id);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<PaymentPlan | null>(null);
  const [cancelling, setCancelling] = useState<PaymentPlan | null>(null);
  const canManage = !!list.data?.canManage && !p.archived;
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {p.isSupplier ? t('Borcu ya da alacağı taksitlere bölün. Onaylı ödemeler tarih sırasıyla taksitleri kapatır; vadesi geçen taksit gecikti olarak görünür.') : t('Borcu ya da alacağı taksitlere bölün. Onaylı tahsilatlar tarih sırasıyla taksitleri kapatır; vadesi geçen taksit gecikti olarak görünür.')}
        </Typography>
        {canManage && (
          <Button variant="contained" onClick={() => setCreating(true)}>
            {t('Plan oluştur')}
          </Button>
        )}
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {list.data && list.data.items.length === 0 && <EmptyState title={t('Ödeme planı yok')} text={t('Bu cari için taksitli ödeme planı oluşturulmamış.')} />}
      <Stack spacing={2}>
        {list.data?.items.map((plan) => (
          <PlanCard key={plan.id} plan={plan} canManage={canManage} onEdit={() => setEditing(plan)} onCancel={() => setCancelling(plan)} />
        ))}
      </Stack>
      {creating && <PlanDialog p={p} onClose={() => setCreating(false)} />}
      {editing && <EditDialog plan={editing} onClose={() => setEditing(null)} />}
      {cancelling && (
        <CancelDialog
          title={t('Planı iptal et')}
          text={t('Plan silinmez; iptal gerekçesiyle birlikte listede kalır. Ödemeler bakiyeden düşmeye devam eder.')}
          path={`/finance/payment-plans/${cancelling.id}/cancel`}
          onClose={() => setCancelling(null)}
        />
      )}
    </Box>
  );
}
