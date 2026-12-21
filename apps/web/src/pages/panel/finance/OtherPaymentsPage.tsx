/**
 * Diğer ödemeler ve tahsilatlar: gider sayılmayan para hareketleri (ortak
 * payı, depozito, borç ödemesi, toplu tahsilat…). Kayıt onay bekler; onay
 * yetkisi olan onaylar ya da gerekçeyle reddeder.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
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

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { FINANCE_INVALIDATE, financeQs, kurusOf, OTHER_PAYMENT_BADGE, type OtherPayment, type PaymentMethodKey, tlInput, useFinanceMeta, useOtherPayments } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { DayField, Documents, ExportButtons, FilterBar, filterOf, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope, useRange } from './common';

interface Draft {
  branchId: string;
  direction: 'PAYMENT' | 'COLLECTION';
  businessDate: string;
  counterparty: string;
  description: string;
  paymentMethod: PaymentMethodKey;
  amount: string;
}

function PaymentDialog({ payment, branches, initialBranch, onClose }: { payment: OtherPayment | null; branches: ScopeBranch[]; initialBranch: string; onClose(): void }) {
  const writable = branches.filter((b) => b.canManage);
  const meta = useFinanceMeta();
  const [d, setD] = useState<Draft>(() =>
    payment
      ? {
          branchId: payment.branchId,
          direction: payment.direction,
          businessDate: payment.businessDate,
          counterparty: payment.counterparty ?? '',
          description: payment.description,
          paymentMethod: payment.paymentMethod,
          amount: tlInput(payment.amount),
        }
      : {
          branchId: writable.some((b) => b.id === initialBranch) ? initialBranch : (writable[0]?.id ?? ''),
          direction: 'PAYMENT',
          businessDate: todayKey(),
          counterparty: '',
          description: '',
          paymentMethod: 'BANK_TRANSFER',
          amount: '',
        },
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (payment ? api.patch(`/finance/other-payments/${payment.id}`, body) : api.post('/finance/other-payments', body)),
    FINANCE_INVALIDATE,
  );
  const submit = () => {
    const amount = kurusOf(d.amount);
    if (!d.branchId) return setError('Şubeyi seçin.');
    if (!d.description.trim()) return setError('Açıklama yazın.');
    if (!amount) return setError('Tutarı girin.');
    setError(null);
    save.mutate(
      {
        ...(payment ? {} : { branchId: d.branchId }),
        direction: d.direction,
        businessDate: d.businessDate,
        counterparty: d.counterparty.trim() || null,
        description: d.description.trim(),
        paymentMethod: d.paymentMethod,
        amount,
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{payment ? 'Kaydı düzenle' : 'Ödeme ya da tahsilat ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={payment ? branches : writable} value={d.branchId} onChange={(branchId) => set({ branchId })} required fullWidth disabled={!!payment} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label="Tür" value={d.direction} onChange={(e) => set({ direction: e.target.value as Draft['direction'] })} fullWidth>
              <MenuItem value="PAYMENT">Ödeme (para çıkışı)</MenuItem>
              <MenuItem value="COLLECTION">Tahsilat (para girişi)</MenuItem>
            </TextField>
            <DayField label="Gün" value={d.businessDate} onChange={(businessDate) => set({ businessDate })} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField label="Tutar" value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
            <TextField select size="small" label="Ödeme şekli" value={d.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as PaymentMethodKey })} fullWidth>
              {(meta.data?.paymentMethods ?? []).map((m) => (
                <MenuItem key={m.key} value={m.key}>
                  {m.label}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <TextField size="small" label="Kime ya da kimden" value={d.counterparty} onChange={(e) => set({ counterparty: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label="Açıklama" value={d.description} onChange={(e) => set({ description: e.target.value })} required fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {payment && <Documents ownerType="OTHER_PAYMENT" ownerId={payment.id} documents={payment.documents} canManage={payment.canManage} />}
          {payment && payment.status !== 'PENDING' && <Alert severity="info">Düzenlenen kayıt yeniden onay bekler.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function OtherPaymentsPage() {
  const scope = useFinanceScope();
  const { range, setRange, error: rangeError } = useRange();
  const [direction, setDirection] = useState('');
  const [status, setStatus] = useState('');
  const filter = { ...filterOf(range, scope.branchId), direction, status };
  const list = useOtherPayments(filter);
  const [editing, setEditing] = useState<OtherPayment | 'new' | null>(null);
  const [deleting, setDeleting] = useState<OtherPayment | null>(null);
  const [rejecting, setRejecting] = useState<OtherPayment | null>(null);
  const [reason, setReason] = useState('');
  const decide = useAccountMutation(
    (api, v: { id: string; action: 'approve' | 'reject' | 'reset'; reason?: string }) => api.post(`/finance/other-payments/${v.id}/${v.action}`, v.action === 'reject' ? { reason: v.reason } : {}),
    FINANCE_INVALIDATE,
  );
  const remove = useAccountMutation((api, id: string) => api.delete(`/finance/other-payments/${id}`), FINANCE_INVALIDATE);
  const data = list.data;
  const current = editing && editing !== 'new' ? (data?.items.find((p) => p.id === editing.id) ?? editing) : null;

  const rowActions = (p: OtherPayment) => (
    <>
      {p.canApprove && p.status === 'PENDING' && (
        <>
          <Button size="small" variant="outlined" onClick={() => decide.mutate({ id: p.id, action: 'approve' })} disabled={decide.isPending} aria-label={`${p.description}: onayla`}>
            Onayla
          </Button>
          <Button
            size="small"
            onClick={() => {
              setReason('');
              setRejecting(p);
            }}
            aria-label={`${p.description}: reddet`}
          >
            Reddet
          </Button>
        </>
      )}
      {p.canApprove && p.status !== 'PENDING' && (
        <Button size="small" onClick={() => decide.mutate({ id: p.id, action: 'reset' })} disabled={decide.isPending} aria-label={`${p.description}: kararı geri al`}>
          Kararı geri al
        </Button>
      )}
      {p.canManage && (
        <>
          {p.status !== 'APPROVED' && (
            <Button size="small" onClick={() => setEditing(p)} aria-label={`${p.description}: düzenle`}>
              Düzenle
            </Button>
          )}
          <Button size="small" color="error" onClick={() => setDeleting(p)} aria-label={`${p.description}: sil`}>
            Sil
          </Button>
        </>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Diğer ödemeler ve tahsilatlar"
        subtitle="Gider sayılmayan para hareketleri. Onaylananlar tahmini kâr görünümüne yansır."
        action={
          data?.canCreate && (
            <Button data-tour="muh-diger-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Kayıt ekle
            </Button>
          )
        }
      />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        <TextField select size="small" label="Tür" value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 140 }}>
          <MenuItem value="">Hepsi</MenuItem>
          <MenuItem value="PAYMENT">Ödeme</MenuItem>
          <MenuItem value="COLLECTION">Tahsilat</MenuItem>
        </TextField>
        <TextField data-tour="muh-diger-durum" select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Bütün durumlar</MenuItem>
          <MenuItem value="PENDING">Onay bekliyor</MenuItem>
          <MenuItem value="APPROVED">Onaylandı</MenuItem>
          <MenuItem value="REJECTED">Reddedildi</MenuItem>
        </TextField>
      </FilterBar>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? decide.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label="Onaylı ödemeler" value={fmtMoney(data.totals.payments)} />
            </Grid>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label="Onaylı tahsilatlar" value={fmtMoney(data.totals.collections)} />
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <StatTile label="Onay bekleyen" value={fmtMoney(data.totals.pending)} note={`${data.totals.pendingCount} kayıt`} trend={data.totals.pendingCount ? 'bad' : 'neutral'} />
            </Grid>
          </Grid>
          <Stack data-tour="muh-diger-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/finance/other-payments/export${financeQs(filter)}`} name="diger-odemeler" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta kayıt yok" text="Gider dışındaki ödeme ve tahsilatları buraya ekleyin." />
          ) : (
            <Box data-tour="muh-diger-tablo">
              <ResponsiveTable
                label="Diğer ödemeler ve tahsilatlar"
                rows={data.items}
                rowKey={(p) => p.id}
                card={(p) => ({
                  label: p.description,
                  title: p.description,
                  subtitle: [fmtDate(p.businessDate), p.branchName].filter(Boolean).join(' · '),
                  amount: `${p.direction === 'COLLECTION' ? '+' : '−'}${fmtMoney(p.amount)}`,
                  amountLabel: p.directionLabel,
                  badge: <StatusBadge status={OTHER_PAYMENT_BADGE[p.status]} label={p.statusLabel} />,
                  fields: [
                    !!p.counterparty && { label: 'Karşı taraf', value: p.counterparty },
                    { label: 'Ödeme şekli', value: p.paymentMethodLabel },
                    p.documents.length > 0 && { label: 'Belge', value: `${p.documents.length} belge` },
                    !!p.decidedByName && { label: 'Karar veren', value: p.decidedByName },
                    p.status === 'REJECTED' && !!p.rejectReason && { label: 'Ret gerekçesi', value: p.rejectReason },
                  ],
                  actions: rowActions(p),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label="Diğer ödemeler ve tahsilatlar">
                    <TableHead>
                      <TableRow>
                        <TableCell>Gün</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Şube</TableCell>
                        <TableCell>Açıklama</TableCell>
                        <TableCell align="right">Tutar</TableCell>
                        <TableCell>Durum</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.items.map((p) => (
                        <TableRow key={p.id} hover>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(p.businessDate)}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{p.branchName}</TableCell>
                          <TableCell>
                            {p.description}
                            <Typography variant="caption" color="text.secondary" component="div">
                              {[p.directionLabel, p.counterparty, p.paymentMethodLabel, p.documents.length ? `${p.documents.length} belge` : null].filter(Boolean).join(' · ')}
                            </Typography>
                            {p.status === 'REJECTED' && p.rejectReason && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                Ret gerekçesi: {p.rejectReason}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {p.direction === 'COLLECTION' ? '+' : '−'}
                            {fmtMoney(p.amount)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={OTHER_PAYMENT_BADGE[p.status]} label={p.statusLabel} />
                            {p.decidedByName && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {p.decidedByName}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            {rowActions(p)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}
        </>
      )}

      {editing === 'new' && <PaymentDialog payment={null} branches={scope.branches} initialBranch={scope.branchId} onClose={() => setEditing(null)} />}
      {current && <PaymentDialog key={current.id} payment={current} branches={scope.branches} initialBranch={scope.branchId} onClose={() => setEditing(null)} />}
      <Dialog open={!!rejecting} onClose={() => setRejecting(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Kayıt reddedilsin mi?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{rejecting ? `${rejecting.description} (${fmtMoney(rejecting.amount)})` : ''}</DialogContentText>
          <TextField label="Gerekçe" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejecting(null)}>Vazgeç</Button>
          <Button
            variant="contained"
            color="error"
            disabled={reason.trim().length < 3 || decide.isPending}
            onClick={() => rejecting && decide.mutate({ id: rejecting.id, action: 'reject', reason: reason.trim() }, { onSuccess: () => setRejecting(null) })}
          >
            Reddet
          </Button>
        </DialogActions>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        title="Kayıt silinsin mi?"
        text={deleting ? `${fmtDate(deleting.businessDate)} günlü ${fmtMoney(deleting.amount)} tutarındaki kayıt silinir. Silme işlemi kayıt altına alınır.` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
