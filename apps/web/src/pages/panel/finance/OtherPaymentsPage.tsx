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
import { confirmedFinancialRecord, useFinancialRecord } from '../useFinancialRecord';
import { PaymentMethodField, paymentSelection } from './PaymentMethodField';
import { DayField, Documents, ExportButtons, FilterBar, filterOf, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope, useRange } from './common';
import { t } from '../../../i18n';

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
  const save = useFinancialRecord({
    create: !payment, onClose, invalidate: FINANCE_INVALIDATE,
    write: async (api, body, init) => payment
      ? api.patch(`/finance/other-payments/${payment.id}`, body)
      : confirmedFinancialRecord(await api.post('/finance/other-payments', body, init)),
  });
  const paymentChoice = paymentSelection(meta, d.paymentMethod);
  const submit = () => {
    if (paymentChoice.blocked) return;
    const amount = kurusOf(d.amount);
    if (!d.branchId) return setError(t('Şubeyi seçin.'));
    if (!d.description.trim()) return setError(t('Açıklama yazın.'));
    if (!amount) return setError(t('Tutarı girin.'));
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
  if (save.dialog) return save.dialog;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{payment ? t('Kaydı düzenle') : t('Ödeme ya da tahsilat ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={payment ? branches : writable} value={d.branchId} onChange={(branchId) => set({ branchId })} required fullWidth disabled={!!payment} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label={t('Tür')} value={d.direction} onChange={(e) => set({ direction: e.target.value as Draft['direction'] })} fullWidth>
              <MenuItem value="PAYMENT">{t('Ödeme (para çıkışı)')}</MenuItem>
              <MenuItem value="COLLECTION">{t('Tahsilat (para girişi)')}</MenuItem>
            </TextField>
            <DayField label={t('Gün')} value={d.businessDate} onChange={(businessDate) => set({ businessDate })} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField label={t('Tutar')} value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
            <PaymentMethodField selection={paymentChoice} onChange={paymentMethod => set({ paymentMethod })} />
          </Stack>
          <TextField size="small" label={t('Kime ya da kimden')} value={d.counterparty} onChange={(e) => set({ counterparty: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={t('Açıklama')} value={d.description} onChange={(e) => set({ description: e.target.value })} required fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {payment && <Documents ownerType="OTHER_PAYMENT" ownerId={payment.id} documents={payment.documents} canManage={payment.canManage} />}
          {payment && payment.status !== 'PENDING' && <Alert severity="info">{t('Düzenlenen kayıt yeniden onay bekler.')}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || paymentChoice.blocked}>
          {t('Kaydet')}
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
          <Button size="small" variant="outlined" onClick={() => decide.mutate({ id: p.id, action: 'approve' })} disabled={decide.isPending} aria-label={t('{description}: onayla', { description: p.description })}>
            {t('Onayla')}
          </Button>
          <Button
            size="small"
            onClick={() => {
              setReason('');
              setRejecting(p);
            }}
            aria-label={t('{description}: reddet', { description: p.description })}
          >
            {t('Reddet')}
          </Button>
        </>
      )}
      {p.canApprove && p.status !== 'PENDING' && (
        <Button size="small" onClick={() => decide.mutate({ id: p.id, action: 'reset' })} disabled={decide.isPending} aria-label={t('{description}: kararı geri al', { description: p.description })}>
          {t('Kararı geri al')}
        </Button>
      )}
      {p.canManage && (
        <>
          {p.status !== 'APPROVED' && (
            <Button size="small" onClick={() => setEditing(p)} aria-label={t('{description}: düzenle', { description: p.description })}>
              {t('Düzenle')}
            </Button>
          )}
          <Button size="small" color="error" onClick={() => setDeleting(p)} aria-label={t('{description}: sil', { description: p.description })}>
            {t('Sil')}
          </Button>
        </>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={t('Diğer ödemeler ve tahsilatlar')}
        subtitle={t('Gider sayılmayan para hareketleri. Onaylananlar tahmini kâr görünümüne yansır.')}
        action={
          data?.canCreate && (
            <Button data-tour="muh-diger-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {t('Kayıt ekle')}
            </Button>
          )
        }
      />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        <TextField select size="small" label={t('Tür')} value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 140 }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="PAYMENT">{t('Ödeme')}</MenuItem>
          <MenuItem value="COLLECTION">{t('Tahsilat')}</MenuItem>
        </TextField>
        <TextField data-tour="muh-diger-durum" select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{t('Bütün durumlar')}</MenuItem>
          <MenuItem value="PENDING">{t('Onay bekliyor')}</MenuItem>
          <MenuItem value="APPROVED">{t('Onaylandı')}</MenuItem>
          <MenuItem value="REJECTED">{t('Reddedildi')}</MenuItem>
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
              <StatTile label={t('Onaylı ödemeler')} value={fmtMoney(data.totals.payments)} />
            </Grid>
            <Grid size={{ xs: 6, md: 4 }}>
              <StatTile label={t('Onaylı tahsilatlar')} value={fmtMoney(data.totals.collections)} />
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <StatTile label={t('Onay bekleyen')} value={fmtMoney(data.totals.pending)} note={t('{pendingCount} kayıt', { pendingCount: data.totals.pendingCount })} trend={data.totals.pendingCount ? 'bad' : 'neutral'} />
            </Grid>
          </Grid>
          <Stack data-tour="muh-diger-disa-aktar" direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/finance/other-payments/export${financeQs(filter)}`} name="diger-odemeler" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title={t('Bu aralıkta kayıt yok')} text={t('Gider dışındaki ödeme ve tahsilatları buraya ekleyin.')} />
          ) : (
            <Box data-tour="muh-diger-tablo">
              <ResponsiveTable
                label={t('Diğer ödemeler ve tahsilatlar')}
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
                    !!p.counterparty && { label: t('Karşı taraf'), value: p.counterparty },
                    { label: t('Ödeme şekli'), value: p.paymentMethodLabel },
                    p.documents.length > 0 && { label: t('Belge'), value: `${p.documents.length} belge` },
                    !!p.decidedByName && { label: t('Karar veren'), value: p.decidedByName },
                    p.status === 'REJECTED' && !!p.rejectReason && { label: t('Ret gerekçesi'), value: p.rejectReason },
                  ],
                  actions: rowActions(p),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label={t('Diğer ödemeler ve tahsilatlar')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('Gün')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Şube')}</TableCell>
                        <TableCell>{t('Açıklama')}</TableCell>
                        <TableCell align="right">{t('Tutar')}</TableCell>
                        <TableCell>{t('Durum')}</TableCell>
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
                              {[p.directionLabel, p.counterparty, p.paymentMethodLabel, p.documents.length ? t('{n} belge', { n: p.documents.length }) : null].filter(Boolean).join(' · ')}
                            </Typography>
                            {p.status === 'REJECTED' && p.rejectReason && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {t('Ret gerekçesi:')}{' '}{p.rejectReason}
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
        <DialogTitle>{t('Kayıt reddedilsin mi?')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{rejecting ? `${rejecting.description} (${fmtMoney(rejecting.amount)})` : ''}</DialogContentText>
          <TextField label={t('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejecting(null)}>{t('Vazgeç')}</Button>
          <Button
            variant="contained"
            color="error"
            disabled={reason.trim().length < 3 || decide.isPending}
            onClick={() => rejecting && decide.mutate({ id: rejecting.id, action: 'reject', reason: reason.trim() }, { onSuccess: () => setRejecting(null) })}
          >
            {t('Reddet')}
          </Button>
        </DialogActions>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        title={t('Kayıt silinsin mi?')}
        text={deleting ? t('{tarih} günlü {tutar} tutarındaki kayıt silinir. Silme işlemi kayıt altına alınır.', { tarih: fmtDate(deleting.businessDate), tutar: fmtMoney(deleting.amount) }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
