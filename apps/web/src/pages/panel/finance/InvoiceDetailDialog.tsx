/**
 * Belge ayrıntısı: kalemler, toplamlar, onayın etkileri, eşlemeler, ekli
 * dosyalar ve geçmiş. Onaya gönderme, onaylama, reddetme, onayı kaldırma,
 * iptal ve silme buradan yapılır; her biri onay ister, geri alan işlemler
 * gerekçe ister.
 */
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Link,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { EBELGE_PATHS, EBELGE_READERS, useIncomingOfInvoice } from '../../../lib/ebelge';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { DUE_BADGE, INVOICE_STATUS_BADGE, type InvoiceDetail, isMoneyKind, LEDGER_INVALIDATE, partyPath, qtyInput, useInvoice, useOpenInvoices } from '../../../lib/ledger';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { hasBranches } from '../../../lib/businessModel';
import { useAccess } from '../../../lib/session';
import { Documents, MoneyField } from './common';
import { ApproveInvoiceDialog } from './ApproveInvoiceDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { InvoiceDisputePanel } from './PartyDisputesTab';
import { DocumentPdfButton, type LedgerBranch, MoveBranchDialog, moveTargets, NUM, ReasonDialog, TagChips } from './ledgerCommon';
import { type Cari2Fields, closingOf, discountOf } from './settlementDiscount';

type Action = 'submit' | 'approve' | 'reject' | 'unapprove' | 'cancel' | 'delete';

/** Onaylı ödeme ya da tahsilatın fatura eşlemesini değiştirir. */
function AllocationsDialog({ invoice, onClose }: { invoice: InvoiceDetail; onClose(): void }) {
  const open = useOpenInvoices(invoice.partyId, invoice.kind === 'COLLECTION' ? 'COLLECTION' : 'PAYMENT', invoice.id);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(invoice.allocations.map((a) => [a.invoiceId, tlInput(a.amount)])));
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, allocations: { invoiceId: string; amount: number }[]) => api.put(`/finance/invoices/${invoice.id}/allocations`, { allocations }), LEDGER_INVALIDATE);
  const total = Object.values(values).reduce((a, t) => a + (kurusOf(t) ?? 0), 0);
  // cari2: eşlemenin sınırı, carinin hesabından kapanan tutardır (tutar + iskonto).
  const closing = closingOf(invoice);
  const submit = () => {
    const allocations = [];
    for (const [invoiceId, text] of Object.entries(values)) {
      if (!text.trim()) continue;
      const amount = kurusOf(text);
      if (amount === null) return setError('Tutarlardan biri geçersiz.');
      if (amount > 0) allocations.push({ invoiceId, amount });
    }
    if (total > closing) return setError('Ayrılan tutar belgenin kapattığı tutarı aşamaz.');
    setError(null);
    save.mutate(allocations, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Fatura eşlemesi</DialogTitle>
      <DialogContent>
        {open.isPending && <Loading />}
        {open.data && open.data.items.length === 0 && <Typography color="text.secondary">Bu carinin açık faturası yok.</Typography>}
        {(open.data?.items ?? []).map((o) => (
          <Stack key={o.id} direction="row" spacing={2} alignItems="center" sx={{ py: 0.75 }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2">
                {o.documentNo} · {fmtDate(o.documentDate)}
              </Typography>
              <Typography variant="caption" color={o.overdue ? 'error' : 'text.secondary'}>
                Açık {fmtMoney(o.open)}
              </Typography>
            </Box>
            <MoneyField label="Ayrılan" value={values[o.id] ?? ''} onChange={(v) => setValues((x) => ({ ...x, [o.id]: v }))} sx={{ width: 150 }} slotProps={{ htmlInput: { 'aria-label': `${o.documentNo} faturasına ayrılan tutar` } }} />
          </Stack>
        ))}
        <Typography variant="body2" color={total > closing ? 'error' : 'text.secondary'} sx={{ mt: 1 }}>
          {closing !== invoice.grandTotal ? `Kapanan tutar ${fmtMoney(closing)} (iskonto dahil)` : `Belge tutarı ${fmtMoney(invoice.grandTotal)}`} · ayrılan {fmtMoney(total)}
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
        <ErrorAlert error={open.error ?? save.error} />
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

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
    <Typography variant="body2" color="text.secondary">
      {k}
    </Typography>
    <Typography variant="body2" sx={{ textAlign: 'right' }} component="div">
      {v}
    </Typography>
  </Stack>
);

export function InvoiceDetailDialog({ id, branches, onClose }: { id: string; branches: LedgerBranch[]; onClose(): void }) {
  const query = useInvoice(id);
  const [action, setAction] = useState<Action | null>(null);
  const [editing, setEditing] = useState(false);
  const [allocating, setAllocating] = useState(false);
  const [moving, setMoving] = useState(false);
  const move = useAccountMutation((api, v: { branchId: string; reason: string }) => api.post(`/finance/invoices/${id}/move-branch`, v), LEDGER_INVALIDATE);
  const run = useAccountMutation((api, v: { action: Action; reason?: string; ack?: boolean }) => {
    if (v.action === 'delete') return api.delete(`/finance/invoices/${id}`);
    return api.post(`/finance/invoices/${id}/${v.action}`, v.reason ? { reason: v.reason } : v.ack ? { acknowledgePriceDeviation: true } : {});
  }, LEDGER_INVALIDATE);
  const inv = query.data;
  const { data: myAccess } = useAccess();
  // e-Faturadan aktarılan alış faturasında kaynak e-Fatura (55. aşama).
  const source = useIncomingOfInvoice(inv?.kind === 'PURCHASE' && canAny(myAccess, EBELGE_READERS) ? inv.id : undefined);
  const done = (a: Action) => () => {
    setAction(null);
    if (a === 'delete') onClose();
  };
  const closeAction = () => {
    run.reset();
    setAction(null);
  };
  const money = inv ? isMoneyKind(inv.kind) : false;
  const extra = inv as (InvoiceDetail & Cari2Fields) | undefined;
  const discount = extra ? discountOf(extra) : 0;
  // cari2: şubeye taşıma tek şubeli işletmede gizlenir; hedef şube yoksa düğme çıkmaz.
  const targets = inv && hasBranches(myAccess) ? moveTargets(branches, inv) : [];
  const canMove = !!extra?.can.moveBranch && targets.length > 0;
  const title = inv ? `${inv.kindLabel} · ${inv.documentNo}` : 'Belge';

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="invoice-detail-title">
        <DialogTitle id="invoice-detail-title">{title}</DialogTitle>
        <DialogContent>
          {query.isPending && <Loading />}
          <ErrorAlert error={query.error} />
          {inv && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <StatusBadge status={INVOICE_STATUS_BADGE[inv.status]} label={inv.statusLabel} />
                {inv.dueState !== 'NONE' && <StatusBadge status={DUE_BADGE[inv.dueState]} label={inv.dueStateLabel} />}
                <TagChips tags={inv.tags} />
              </Stack>
              {inv.status === 'REJECTED' && inv.decisionReason && <Alert severity="warning">Reddedildi: {inv.decisionReason}. Düzeltip yeniden onaya gönderebilirsiniz.</Alert>}
              {inv.status === 'CANCELLED' && inv.decisionReason && <Alert severity="info">İptal edildi: {inv.decisionReason}</Alert>}
              {inv.status === 'DRAFT' && inv.decisionReason && <Alert severity="info">Onayı kaldırıldı: {inv.decisionReason}</Alert>}

              <Box>
                <Row
                  k={inv.partyTypeLabel}
                  v={
                    inv.partyId ? (
                      <Link component={RouterLink} to={partyPath(inv.partyId)} underline="hover">
                        {inv.partyName}
                      </Link>
                    ) : (
                      inv.partyName
                    )
                  }
                />
                <Row k="Şube" v={inv.branchName} />
                <Row k="Belge tarihi" v={fmtDate(inv.documentDate)} />
                {inv.dueDate && <Row k="Vade" v={`${fmtDate(inv.dueDate)}${inv.daysLeft !== null ? (inv.daysLeft < 0 ? ` (${-inv.daysLeft} gün geçti)` : ` (${inv.daysLeft} gün kaldı)`) : ''}`} />}
                {inv.paymentMethodLabel && <Row k="Ödeme şekli" v={inv.paymentMethodLabel} />}
                {inv.description && <Row k="Açıklama" v={inv.description} />}
                {source.data?.incoming && (
                  <Row
                    k="e-Fatura"
                    v={
                      <Link component={RouterLink} to={`${EBELGE_PATHS.incoming}?durum=ALL&belge=${source.data.incoming.id}`} underline="hover">
                        {source.data.incoming.documentNo}
                      </Link>
                    }
                  />
                )}
              </Box>

              {inv.lines.length > 0 && (
                <TableContainer>
                  <Table size="small" aria-label="Kalemler">
                    <TableHead>
                      <TableRow>
                        <TableCell>Ürün</TableCell>
                        <TableCell align="right">Miktar</TableCell>
                        <TableCell align="right">Birim fiyat</TableCell>
                        <TableCell align="right">KDV</TableCell>
                        <TableCell align="right">Toplam</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {inv.lines.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell>
                            {l.productName}
                            {(l.discount > 0 || l.otv > 0 || l.vatIncluded) && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {[l.vatIncluded ? 'KDV dahil fiyat' : null, l.discount ? `iskonto ${fmtMoney(l.discount)}` : null, l.otv ? `ÖTV ${fmtMoney(l.otv)}` : null].filter(Boolean).join(' · ')}
                              </Typography>
                            )}
                            <TagChips tags={l.tags} />
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {qtyInput(l.quantity)} {l.unit}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {fmtMoney(l.unitPrice)}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            %{l.vatRate} · {fmtMoney(l.vat)}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {fmtMoney(l.total)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              <Box sx={{ maxWidth: 360, ml: 'auto', width: '100%' }} role="region" aria-label="Toplamlar">
                {!money && <Row k="Ara toplam" v={fmtMoney(inv.subtotal)} />}
                {inv.discount > 0 && <Row k="Fatura iskontosu" v={fmtMoney(-inv.discount)} />}
                {inv.otvTotal > 0 && <Row k="ÖTV" v={fmtMoney(inv.otvTotal)} />}
                {inv.shipping > 0 && <Row k="Kargo" v={fmtMoney(inv.shipping)} />}
                {inv.vatBreakdown.map((b) => (
                  <Row key={b.rate} k={`KDV %${b.rate} (matrah ${fmtMoney(b.base)})`} v={fmtMoney(b.vat)} />
                ))}
                {inv.rounding !== 0 && <Row k="Yuvarlama farkı" v={fmtMoney(inv.rounding)} />}
                <Divider sx={{ my: 0.5 }} />
                <Stack direction="row" justifyContent="space-between">
                  <Typography sx={{ fontWeight: 700 }}>{money ? (inv.kind === 'COLLECTION' ? 'Tahsil edilen' : 'Ödenen') : 'Genel toplam'}</Typography>
                  <Typography sx={{ ...NUM, fontWeight: 700 }}>{fmtMoney(inv.grandTotal)}</Typography>
                </Stack>
                {money && discount > 0 && (
                  <>
                    <Row k={inv.kind === 'COLLECTION' ? 'Verilen iskonto' : 'Alınan iskonto'} v={fmtMoney(discount)} />
                    <Row k="Hesaptan kapanan" v={<strong>{fmtMoney(inv.grandTotal + discount)}</strong>} />
                    {inv.kind === 'COLLECTION' && extra?.settlementDiscountCategoryName && <Row k="İskonto gider kategorisi" v={extra.settlementDiscountCategoryName} />}
                  </>
                )}
                {inv.open !== null && (
                  <>
                    <Row k="Kapanan" v={fmtMoney(inv.paid ?? 0)} />
                    <Row k="Açık tutar" v={fmtMoney(inv.open)} />
                    {inv.pendingPayments > 0 && <Row k="Onay bekleyen ödemelerde" v={fmtMoney(inv.pendingPayments)} />}
                  </>
                )}
                {inv.allocated !== null && (
                  <>
                    <Row k="Faturalara ayrılan" v={fmtMoney(inv.allocated)} />
                    <Row k="Boşta kalan" v={fmtMoney(inv.unallocated ?? 0)} />
                  </>
                )}
              </Box>

              {inv.effects.length > 0 && (
                <Alert severity={inv.effectsApplied ? 'success' : 'info'} role="status">
                  <Typography variant="subtitle2">{inv.effectsApplied ? 'Onayın etkileri' : inv.status === 'CANCELLED' ? 'Bu belgenin etkisi yok (iptal edildi)' : 'Onaylanınca'}</Typography>
                  {inv.status !== 'CANCELLED' &&
                    inv.effects.map((e) => (
                      <Typography key={e} variant="body2">
                        {e}
                      </Typography>
                    ))}
                  {!inv.effectsApplied && inv.status !== 'CANCELLED' && <Typography variant="body2">Onaylanana kadar hiçbir bakiye değişmez.</Typography>}
                </Alert>
              )}

              {inv.payments.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    Bu faturayı kapatan belgeler
                  </Typography>
                  {inv.payments.map((p) => (
                    <Row key={p.paymentId} k={`${p.kindLabel} · ${p.documentNo} · ${fmtDate(p.documentDate)}${p.counted ? '' : ` (${p.statusLabel}: sayılmıyor)`}`} v={fmtMoney(p.amount)} />
                  ))}
                </Box>
              )}
              {inv.allocations.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    Eşlenen faturalar
                  </Typography>
                  {inv.allocations.map((a) => (
                    <Row key={a.invoiceId} k={`${a.documentNo} · ${fmtDate(a.documentDate)}`} v={fmtMoney(a.amount)} />
                  ))}
                </Box>
              )}

              {(inv.kind === 'SALES' || inv.kind === 'PURCHASE') && inv.partyId && <InvoiceDisputePanel invoiceId={inv.id} invoiceTotal={inv.grandTotal} />}

              <Documents ownerType="INVOICE" ownerId={inv.id} documents={inv.documents} canManage={inv.can.edit || inv.can.approve || inv.can.unapprove} />

              <Typography variant="caption" color="text.secondary">
                {[
                  inv.createdByName ? `Giren: ${inv.createdByName}, ${fmtDateTime(inv.createdAt)}` : null,
                  inv.submittedByName && inv.submittedAt ? `Onaya gönderen: ${inv.submittedByName}, ${fmtDateTime(inv.submittedAt)}` : null,
                  inv.decidedByName && inv.decidedAt ? `Son karar: ${inv.decidedByName}, ${fmtDateTime(inv.decidedAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
          {inv?.can.delete && (
            <Button color="error" onClick={() => setAction('delete')}>
              Sil
            </Button>
          )}
          {inv?.can.cancel && (
            <Button color="error" onClick={() => setAction('cancel')}>
              İptal et
            </Button>
          )}
          {inv?.can.unapprove && <Button onClick={() => setAction('unapprove')}>Onayı kaldır</Button>}
          {inv?.can.allocate && inv.status === 'APPROVED' && <Button onClick={() => setAllocating(true)}>Eşlemeyi düzenle</Button>}
          {canMove && <Button onClick={() => setMoving(true)}>Şubeye taşı</Button>}
          {inv && <DocumentPdfButton invoiceId={inv.id} documentNo={inv.documentNo} />}
          <Box sx={{ flex: 1 }} />
          <Button onClick={onClose}>Kapat</Button>
          {inv?.can.edit && <Button onClick={() => setEditing(true)}>Düzenle</Button>}
          {inv?.can.reject && (
            <Button color="error" onClick={() => setAction('reject')}>
              Reddet
            </Button>
          )}
          {inv?.can.submit && !inv.can.approve && (
            <Button variant="contained" onClick={() => setAction('submit')}>
              Onaya gönder
            </Button>
          )}
          {inv?.can.approve && (
            <Button variant="contained" onClick={() => setAction('approve')}>
              Onayla
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {inv && (
        <>
          <ConfirmDialog
            open={action === 'submit'}
            title="Belge onaya gönderilsin mi?"
            text="Onay yetkisi olanlara bildirim gider. Onaylanana kadar hiçbir bakiye değişmez."
            confirmLabel="Onaya gönder"
            busy={run.isPending}
            error={run.error}
            onConfirm={() => run.mutate({ action: 'submit' }, { onSuccess: done('submit') })}
            onClose={closeAction}
          />
          <ApproveInvoiceDialog
            open={action === 'approve'}
            invoiceId={inv.id}
            purchase={inv.kind === 'PURCHASE' && !inv.isReturn}
            text={`${inv.partyName} · ${fmtMoney(inv.grandTotal)}. ${inv.effects.join(' ')}`}
            busy={run.isPending}
            error={run.error}
            onConfirm={(ack) => run.mutate({ action: 'approve', ack }, { onSuccess: done('approve') })}
            onClose={closeAction}
          />
          <ConfirmDialog
            open={action === 'delete'}
            title="Belge silinsin mi?"
            text={`${inv.kindLabel} ${inv.documentNo} (${fmtMoney(inv.grandTotal)}) silinir. Onaylanmadığı için hiçbir bakiyeyi etkilememişti. Silme işlemi kayıt altına alınır.`}
            confirmLabel="Sil"
            danger
            busy={run.isPending}
            error={run.error}
            onConfirm={() => run.mutate({ action: 'delete' }, { onSuccess: done('delete') })}
            onClose={closeAction}
          />
          {action === 'reject' && (
            <ReasonDialog
              open
              title="Belge reddedilsin mi?"
              text="Belgeyi giren kişiye gerekçenizle birlikte bildirim gider; düzeltip yeniden gönderebilir."
              confirmLabel="Reddet"
              danger
              busy={run.isPending}
              error={run.error}
              onConfirm={(reason) => run.mutate({ action: 'reject', reason }, { onSuccess: done('reject') })}
              onClose={closeAction}
            />
          )}
          {action === 'unapprove' && (
            <ReasonDialog
              open
              title="Onay kaldırılsın mı?"
              text={`Belge taslağa döner ve etkileri geri alınır: cari bakiyedeki ${fmtMoney(closingOf(extra ?? inv))} tutarındaki etkisi geri alınır${inv.expense ? ', gider kaydı kaldırılır' : ''}${inv.payments.length ? ', bu faturaya yapılan eşlemeler silinir' : ''}. Düzeltip yeniden onaylayabilirsiniz.`}
              confirmLabel="Onayı kaldır"
              danger
              busy={run.isPending}
              error={run.error}
              onConfirm={(reason) => run.mutate({ action: 'unapprove', reason }, { onSuccess: done('unapprove') })}
              onClose={closeAction}
            />
          )}
          {action === 'cancel' && (
            <ReasonDialog
              open
              title="Belge iptal edilsin mi?"
              text={`Belgenin etkileri geri alınır ve belge "İptal" olarak kayıtta kalır. İptal edilen belge yeniden onaylanamaz${inv.payments.length || inv.allocations.length ? '; eşlemeleri silinir' : ''}.`}
              confirmLabel="İptal et"
              danger
              busy={run.isPending}
              error={run.error}
              onConfirm={(reason) => run.mutate({ action: 'cancel', reason }, { onSuccess: done('cancel') })}
              onClose={closeAction}
            />
          )}
          {editing && <InvoiceFormDialog key={inv.updatedAt} invoice={inv} branches={branches} onClose={() => setEditing(false)} />}
          {allocating && <AllocationsDialog invoice={inv} onClose={() => setAllocating(false)} />}
          {moving && (
            <MoveBranchDialog
              branchName={inv.branchName}
              targets={targets}
              hasWarehouse={!!inv.stockWarehouseId}
              busy={move.isPending}
              error={move.error}
              onConfirm={(v) => move.mutate(v, { onSuccess: () => setMoving(false) })}
              onClose={() => {
                move.reset();
                setMoving(false);
              }}
            />
          )}
        </>
      )}
    </>
  );
}
