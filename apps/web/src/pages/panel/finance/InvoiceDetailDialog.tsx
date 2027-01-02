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
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { EBELGE_PATHS, EBELGE_READERS, useIncomingOfInvoice } from '../../../lib/ebelge';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { ACCOUNTING_BADGE, DUE_BADGE, INVOICE_STATUS_BADGE, type InvoiceDetail, invoicePath, isMoneyKind, LEDGER_INVALIDATE, partyPath, qtyInput, RETURN_BADGE, useInvoice, useOpenInvoices } from '../../../lib/ledger';
import { can, canAny } from '../../../lib/permissions';
import { usePurchasingMeta } from '../../../lib/purchasing';
import { useAccountMutation } from '../../../lib/queries';
import { hasBranches } from '../../../lib/businessModel';
import { useAccess } from '../../../lib/session';
import { Documents, MoneyField } from './common';
import { ApproveInvoiceDialog } from './ApproveInvoiceDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { InvoiceLinksDialog } from './InvoiceLinksDialog';
import { InvoiceReturnDialog, LinkReturnDialog } from './InvoiceReturnDialogs';
import { InvoiceDisputePanel } from './PartyDisputesTab';
import { DocumentPdfButton, type LedgerBranch, MoveBranchDialog, moveTargets, NUM, ReasonDialog, TagChips } from './ledgerCommon';
import { type Cari2Fields, closingOf, discountOf } from './settlementDiscount';
import { t as translate } from '../../../i18n';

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
      if (amount === null) return setError(translate('Tutarlardan biri geçersiz.'));
      if (amount > 0) allocations.push({ invoiceId, amount });
    }
    if (total > closing) return setError(translate('Ayrılan tutar belgenin kapattığı tutarı aşamaz.'));
    setError(null);
    save.mutate(allocations, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Fatura eşlemesi')}</DialogTitle>
      <DialogContent>
        {open.isPending && <Loading />}
        {open.data && open.data.items.length === 0 && <Typography color="text.secondary">{translate('Bu carinin açık faturası yok.')}</Typography>}
        {(open.data?.items ?? []).map((o) => (
          <Stack key={o.id} direction="row" spacing={2} alignItems="center" sx={{ py: 0.75 }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2">
                {o.documentNo} · {fmtDate(o.documentDate)}
              </Typography>
              <Typography variant="caption" color={o.overdue ? 'error' : 'text.secondary'}>
                {translate('Açık')}{' '}{fmtMoney(o.open)}
              </Typography>
            </Box>
            <MoneyField label={translate('Ayrılan')} value={values[o.id] ?? ''} onChange={(v) => setValues((x) => ({ ...x, [o.id]: v }))} sx={{ width: 150 }} slotProps={{ htmlInput: { 'aria-label': translate('{documentNo} faturasına ayrılan tutar', { documentNo: o.documentNo }) } }} />
          </Stack>
        ))}
        <Typography variant="body2" color={total > closing ? 'error' : 'text.secondary'} sx={{ mt: 1 }}>
          {closing !== invoice.grandTotal ? translate('Kapanan tutar {tutar} (iskonto dahil)', { tutar: fmtMoney(closing) }) : translate('Belge tutarı {tutar}', { tutar: fmtMoney(invoice.grandTotal) })} · {translate('ayrılan {tutar}', { tutar: fmtMoney(total) })}
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
        <ErrorAlert error={open.error ?? save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => (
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
  const [linking, setLinking] = useState(false);
  const [returning, setReturning] = useState(false);
  const [returnLink, setReturnLink] = useState<'link' | 'unlink' | null>(null);
  const [unmarking, setUnmarking] = useState(false);
  const navigate = useNavigate();
  const unlink = useAccountMutation((api) => api.delete(`/finance/invoices/${id}/return-of`), LEDGER_INVALIDATE);
  const unmark = useAccountMutation((api, v: { businessId: string; reason: string }) => api.post('/accounting/journal/unmark', { businessId: v.businessId, invoiceIds: [id], reason: v.reason }), [...LEDGER_INVALIDATE, 'accounting-journal', 'accounting-batches']);
  const move = useAccountMutation((api, v: { branchId: string; reason: string }) => api.post(`/finance/invoices/${id}/move-branch`, v), LEDGER_INVALIDATE);
  const run = useAccountMutation((api, v: { action: Action; reason?: string; body?: object }) => {
    if (v.action === 'delete') return api.delete(`/finance/invoices/${id}`);
    return api.post(`/finance/invoices/${id}/${v.action}`, v.reason ? { reason: v.reason } : (v.body ?? {}));
  }, LEDGER_INVALIDATE);
  const inv = query.data;
  const { data: myAccess } = useAccess();
  // e-Faturadan aktarılan alış faturasında kaynak e-Fatura (55. aşama).
  const source = useIncomingOfInvoice(inv?.kind === 'PURCHASE' && canAny(myAccess, EBELGE_READERS) ? inv.id : undefined);
  // Kalemi siparişe bağlama satın alma yetkisi ister; iade ve şubeler arası fatura siparişe bağlanmaz.
  const orderable = inv?.kind === 'PURCHASE' && !inv.isReturn && inv.partyType === 'SUPPLIER' && inv.lines.length > 0 && !['CANCELLED', 'REJECTED'].includes(inv.status);
  const purchasing = usePurchasingMeta(orderable && myAccess?.modules?.STOCK !== false && can(myAccess, 'STOCK_MANAGE'));
  // İade bağını onaysız belgede giren, onaylı belgede onaylayan değiştirir.
  const canLink = !!inv?.returnLink && inv.status !== 'CANCELLED' && can(myAccess, inv.status === 'APPROVED' ? 'INVOICE_APPROVE' : 'INVOICE_CREATE');
  // Onaysız belge zaten geçmez; "geçmedi" yalnız onaylı belgede bilgi verir.
  const acc = inv?.accounting && (inv.status === 'APPROVED' || inv.accounting.state !== 'NONE') ? inv.accounting : null;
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
      <Dialog open onClose={unlink.isPending || unmark.isPending || move.isPending || run.isPending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="invoice-detail-title">
        <DialogTitle id="invoice-detail-title">{title}</DialogTitle>
        <DialogContent>
          {query.isPending && <Loading />}
          <ErrorAlert error={query.error} />
          {inv && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <StatusBadge status={INVOICE_STATUS_BADGE[inv.status]} label={inv.statusLabel} />
                {inv.dueState !== 'NONE' && <StatusBadge status={DUE_BADGE[inv.dueState]} label={inv.dueStateLabel} />}
                {inv.returnState && RETURN_BADGE[inv.returnState] && <StatusBadge status="info" label={translate(RETURN_BADGE[inv.returnState]!)} />}
                <TagChips tags={inv.tags} />
              </Stack>
              {inv.status === 'REJECTED' && inv.decisionReason && <Alert severity="warning">{translate('Reddedildi: {neden}. Düzeltip yeniden onaya gönderebilirsiniz.', { neden: inv.decisionReason })}</Alert>}
              {inv.status === 'CANCELLED' && inv.decisionReason && <Alert severity="info">{translate('İptal edildi:')}{' '}{inv.decisionReason}</Alert>}
              {inv.status === 'DRAFT' && inv.decisionReason && <Alert severity="info">{translate('Onayı kaldırıldı:')}{' '}{inv.decisionReason}</Alert>}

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
                <Row k={translate('Şube')} v={inv.branchName} />
                <Row k={translate('Belge tarihi')} v={fmtDate(inv.documentDate)} />
                {inv.dueDate && <Row k={translate('Vade')} v={`${fmtDate(inv.dueDate)}${inv.daysLeft !== null ? (inv.daysLeft < 0 ? translate(' ({n} gün geçti)', { n: -inv.daysLeft }) : translate(' ({n} gün kaldı)', { n: inv.daysLeft })) : ''}`} />}
                {inv.paymentMethodLabel && <Row k={translate('Ödeme şekli')} v={inv.paymentMethodLabel} />}
                {inv.returnOf && (
                  <Row
                    k={translate('Asıl fatura')}
                    v={
                      <Link component={RouterLink} to={invoicePath(inv.returnOf.id)} underline="hover">
                        {inv.returnOf.documentNo} · {fmtDate(inv.returnOf.documentDate)}
                      </Link>
                    }
                  />
                )}
                {acc && (
                  <Row
                    k={translate('Muhasebe')}
                    v={`${translate(ACCOUNTING_BADGE[acc.state].label)}${acc.exportedAt ? ` · ${[fmtDateTime(acc.exportedAt), acc.exportedByName].filter(Boolean).join(', ')}` : ''}`}
                  />
                )}
                {inv.description && <Row k={translate('Açıklama')} v={inv.description} />}
                {source.data?.incoming && (
                  <Row
                    k={translate('e-Fatura')}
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
                  <Table size="small" aria-label={translate('Kalemler|belge')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Ürün')}</TableCell>
                        <TableCell align="right">{translate('Miktar')}</TableCell>
                        <TableCell align="right">{translate('Birim fiyat')}</TableCell>
                        <TableCell align="right">{translate('KDV')}</TableCell>
                        <TableCell align="right">{translate('Toplam')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {inv.lines.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell>
                            {l.productName}
                            {(l.discount > 0 || l.otv > 0 || l.vatIncluded) && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {[l.vatIncluded ? translate('KDV dahil fiyat') : null, l.discount ? translate('iskonto {tutar}', { tutar: fmtMoney(l.discount) }) : null, l.otv ? translate('ÖTV {tutar}', { tutar: fmtMoney(l.otv) }) : null].filter(Boolean).join(' · ')}
                              </Typography>
                            )}
                            {(!!l.withheld || !!l.exemptionCode) && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {[l.withheld ? translate('Tevkifat {oran}/10 (kod {kod}): {tutar}', { oran: l.withholdingRate ?? '–', kod: l.withholdingCode ?? '–', tutar: fmtMoney(l.withheld) }) : null, l.exemptionCode ? translate('KDV istisna kodu {kod}', { kod: l.exemptionCode }) : null].filter(Boolean).join(' · ')}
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

              <Box sx={{ maxWidth: 360, ml: 'auto', width: '100%' }} role="region" aria-label={translate('Toplamlar')}>
                {!money && <Row k={translate('Ara toplam')} v={fmtMoney(inv.subtotal)} />}
                {inv.discount > 0 && <Row k={translate('Fatura iskontosu')} v={fmtMoney(-inv.discount)} />}
                {inv.otvTotal > 0 && <Row k={translate('ÖTV')} v={fmtMoney(inv.otvTotal)} />}
                {inv.shipping > 0 && <Row k={translate('Kargo')} v={fmtMoney(inv.shipping)} />}
                {inv.vatBreakdown.map((b) => (
                  <Row key={b.rate} k={translate('KDV %{oran} (matrah {matrah})', { oran: b.rate, matrah: fmtMoney(b.base) })} v={fmtMoney(b.vat)} />
                ))}
                {!!inv.withheldVat && <Row k={translate('Tevkif edilen KDV')} v={fmtMoney(-inv.withheldVat)} />}
                {inv.rounding !== 0 && <Row k={translate('Yuvarlama farkı')} v={fmtMoney(inv.rounding)} />}
                <Divider sx={{ my: 0.5 }} />
                <Stack direction="row" justifyContent="space-between">
                  <Typography sx={{ fontWeight: 700 }}>{money ? (inv.kind === 'COLLECTION' ? translate('Tahsil edilen') : translate('Ödenen')) : inv.withheldVat ? translate('Ödenecek tutar') : translate('Genel toplam')}</Typography>
                  <Typography sx={{ ...NUM, fontWeight: 700 }}>{fmtMoney(inv.grandTotal)}</Typography>
                </Stack>
                {money && discount > 0 && (
                  <>
                    <Row k={inv.kind === 'COLLECTION' ? translate('Verilen iskonto') : translate('Alınan iskonto')} v={fmtMoney(discount)} />
                    <Row k={translate('Hesaptan kapanan')} v={<strong>{fmtMoney(inv.grandTotal + discount)}</strong>} />
                    {inv.kind === 'COLLECTION' && extra?.settlementDiscountCategoryName && <Row k={translate('İskonto gider kategorisi')} v={extra.settlementDiscountCategoryName} />}
                  </>
                )}
                {inv.open !== null && (
                  <>
                    <Row k={translate('Kapanan|tutar')} v={fmtMoney(inv.paid ?? 0)} />
                    {!!inv.returned && <Row k={translate('İade edilen')} v={fmtMoney(inv.returned)} />}
                    <Row k={translate('Açık tutar')} v={fmtMoney(inv.open)} />
                    {inv.pendingPayments > 0 && <Row k={translate('Onay bekleyen ödemelerde')} v={fmtMoney(inv.pendingPayments)} />}
                  </>
                )}
                {inv.allocated !== null && (
                  <>
                    <Row k={translate('Faturalara ayrılan')} v={fmtMoney(inv.allocated)} />
                    <Row k={translate('Boşta kalan')} v={fmtMoney(inv.unallocated ?? 0)} />
                  </>
                )}
              </Box>

              {inv.effects.length > 0 && (
                <Alert severity={inv.effectsApplied ? 'success' : 'info'} role="status">
                  <Typography variant="subtitle2">{inv.effectsApplied ? translate('Onayın etkileri') : inv.status === 'CANCELLED' ? translate('Bu belgenin etkisi yok (iptal edildi)') : translate('Onaylanınca')}</Typography>
                  {inv.status !== 'CANCELLED' &&
                    inv.effects.map((e) => (
                      <Typography key={e} variant="body2">
                        {e}
                      </Typography>
                    ))}
                  {!inv.effectsApplied && inv.status !== 'CANCELLED' && <Typography variant="body2">{translate('Onaylanana kadar hiçbir bakiye değişmez.')}</Typography>}
                </Alert>
              )}

              {!!inv.returnSummary?.returns.length && (
                <Box role="region" aria-label={translate('İadeler')}>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    {translate('İadeler')}
                  </Typography>
                  {inv.returnSummary.returns.map((r) => (
                    <Row
                      key={r.id}
                      k={
                        <>
                          <Link component={RouterLink} to={invoicePath(r.id)} underline="hover">
                            {r.documentNo}
                          </Link>
                          {` · ${fmtDate(r.documentDate)} · ${r.statusLabel}`}
                        </>
                      }
                      v={fmtMoney(r.grandTotal)}
                    />
                  ))}
                  <Row k={translate('Daha iade edilebilir')} v={fmtMoney(inv.returnSummary.remainingTotal)} />
                </Box>
              )}
              {inv.payments.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    {translate('Bu faturayı kapatan belgeler')}
                  </Typography>
                  {inv.payments.map((p) => (
                    <Row key={p.paymentId} k={`${p.kindLabel} · ${p.documentNo} · ${fmtDate(p.documentDate)}${p.counted ? '' : translate(' ({statusLabel}: sayılmıyor)', { statusLabel: p.statusLabel })}`} v={fmtMoney(p.amount)} />
                  ))}
                </Box>
              )}
              {inv.allocations.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    {translate('Eşlenen faturalar')}
                  </Typography>
                  {inv.allocations.map((a) => (
                    <Row key={a.invoiceId} k={`${a.documentNo} · ${fmtDate(a.documentDate)}`} v={fmtMoney(a.amount)} />
                  ))}
                </Box>
              )}

              {(inv.kind === 'SALES' || inv.kind === 'PURCHASE') && (inv.partyId || inv.partyType === 'BRANCH') && <InvoiceDisputePanel invoiceId={inv.id} invoiceTotal={inv.grandTotal} internal={inv.partyType === 'BRANCH'} />}

              <Documents ownerType="INVOICE" ownerId={inv.id} documents={inv.documents} canManage={inv.can.edit || inv.can.approve || inv.can.unapprove} />

              <Typography variant="caption" color="text.secondary">
                {[
                  inv.createdByName ? translate('Giren: {ad}, {zaman}', { ad: inv.createdByName, zaman: fmtDateTime(inv.createdAt) }) : null,
                  inv.submittedByName && inv.submittedAt ? translate('Onaya gönderen: {submittedByName}, {zaman}', { submittedByName: inv.submittedByName, zaman: fmtDateTime(inv.submittedAt) }) : null,
                  inv.decidedByName && inv.decidedAt ? translate('Son karar: {kisi}, {zaman}', { kisi: inv.decidedByName, zaman: fmtDateTime(inv.decidedAt) }) : null,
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
              {translate('Sil')}
            </Button>
          )}
          {inv?.can.cancel && (
            <Button color="error" onClick={() => setAction('cancel')}>
              {translate('İptal et')}
            </Button>
          )}
          {inv?.can.unapprove && <Button onClick={() => setAction('unapprove')}>{translate('Onayı kaldır')}</Button>}
          {inv?.can.allocate && inv.status === 'APPROVED' && <Button onClick={() => setAllocating(true)}>{translate('Eşlemeyi düzenle')}</Button>}
          {orderable && purchasing.data?.acceptsInvoiceLinks && <Button onClick={() => setLinking(true)}>{translate('Siparişe bağla')}</Button>}
          {inv?.can.return && <Button onClick={() => setReturning(true)}>{translate('İade aç')}</Button>}
          {canLink && inv.returnLink === 'UNLINKED' && <Button onClick={() => setReturnLink('link')}>{translate('Asıl faturaya bağla')}</Button>}
          {canLink && inv.returnLink === 'LINKED' && <Button onClick={() => setReturnLink('unlink')}>{translate('İade bağını kaldır')}</Button>}
          {acc && acc.state !== 'NONE' && can(myAccess, 'FINANCE_MANAGE') && <Button onClick={() => setUnmarking(true)}>{translate('Muhasebe işaretini kaldır')}</Button>}
          {canMove && <Button onClick={() => setMoving(true)}>{translate('Şubeye taşı')}</Button>}
          {inv && <DocumentPdfButton invoiceId={inv.id} documentNo={inv.documentNo} />}
          <Box sx={{ flex: 1 }} />
          <Button onClick={onClose} disabled={unlink.isPending || unmark.isPending || move.isPending || run.isPending}>{translate('Kapat')}</Button>
          {inv?.can.edit && <Button onClick={() => setEditing(true)}>{translate('Düzenle')}</Button>}
          {inv?.can.reject && (
            <Button color="error" onClick={() => setAction('reject')}>
              {translate('Reddet')}
            </Button>
          )}
          {inv?.can.submit && !inv.can.approve && (
            <Button variant="contained" onClick={() => setAction('submit')}>
              {translate('Onaya gönder')}
            </Button>
          )}
          {inv?.can.approve && (
            <Button variant="contained" onClick={() => setAction('approve')}>
              {translate('Onayla')}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {inv && returning && (
        <InvoiceReturnDialog
          invoiceId={inv.id}
          documentNo={inv.documentNo}
          onClose={() => setReturning(false)}
          onCreated={(created) => {
            setReturning(false);
            navigate(invoicePath(created));
          }}
        />
      )}
      {inv && returnLink === 'link' && <LinkReturnDialog invoice={inv} onClose={() => setReturnLink(null)} />}
      <ConfirmDialog
        open={returnLink === 'unlink'}
        title={translate('İade bağı kaldırılsın mı?')}
        text={translate('İade belgesi kalır; tutarı artık asıl faturanın açık tutarından düşülmez.')}
        confirmLabel={translate('İade bağını kaldır')}
        busy={unlink.isPending}
        error={unlink.error}
        onConfirm={() => unlink.mutate(undefined, { onSuccess: () => setReturnLink(null) })}
        onClose={() => {
          unlink.reset();
          setReturnLink(null);
        }}
      />
      {inv && unmarking && (
        <ReasonDialog
          open
          title={translate('Muhasebe işareti kaldırılsın mı?')}
          text={translate('Belge muhasebeye geçmemiş sayılır ve yeni belgeler dosyasına yeniden girer. Muhasebe programındaki fiş silinmez.')}
          confirmLabel={translate('Muhasebe işaretini kaldır')}
          busy={unmark.isPending}
          error={unmark.error}
          onConfirm={(reason) => unmark.mutate({ businessId: inv.businessId, reason }, { onSuccess: () => setUnmarking(false) })}
          onClose={() => {
            unmark.reset();
            setUnmarking(false);
          }}
        />
      )}
      {inv && linking && <InvoiceLinksDialog invoiceId={inv.id} documentNo={inv.documentNo} onClose={() => setLinking(false)} />}
      {inv && (
        <>
          <ConfirmDialog
            open={action === 'submit'}
            title={translate('Belge onaya gönderilsin mi?')}
            text={translate('Onay yetkisi olanlara bildirim gider. Onaylanana kadar hiçbir bakiye değişmez.')}
            confirmLabel={translate('Onaya gönder')}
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
            openOrders={inv.openOrderWarning}
            agreement={inv.agreementWarnings}
            busy={run.isPending}
            error={run.error}
            onConfirm={(ack, confirmOpenOrder, confirmAgreementPrice) =>
              run.mutate(
                { action: 'approve', body: { ...(ack ? { acknowledgePriceDeviation: true } : {}), ...(inv.openOrderWarning !== undefined ? { confirmOpenOrder } : {}), ...(inv.agreementWarnings !== undefined ? { confirmAgreementPrice } : {}) } },
                // Pencere açıkken sipariş verildiyse ya da anlaşma değiştiyse sunucu sorar; güncel liste getirilir.
                { onSuccess: done('approve'), onError: () => void query.refetch() },
              )
            }
            onClose={closeAction}
          />
          <ConfirmDialog
            open={action === 'delete'}
            title={translate('Belge silinsin mi?')}
            text={translate('{kindLabel} {documentNo} ({tutar}) silinir. Onaylanmadığı için hiçbir bakiyeyi etkilememişti. Silme işlemi kayıt altına alınır.', { kindLabel: inv.kindLabel, documentNo: inv.documentNo, tutar: fmtMoney(inv.grandTotal) })}
            confirmLabel={translate('Sil')}
            danger
            busy={run.isPending}
            error={run.error}
            onConfirm={() => run.mutate({ action: 'delete' }, { onSuccess: done('delete') })}
            onClose={closeAction}
          />
          {action === 'reject' && (
            <ReasonDialog
              open
              title={translate('Belge reddedilsin mi?')}
              text={translate('Belgeyi giren kişiye gerekçenizle birlikte bildirim gider; düzeltip yeniden gönderebilir.')}
              confirmLabel={translate('Reddet')}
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
              title={translate('Onay kaldırılsın mı?')}
              text={[translate('Belge taslağa döner ve etkileri geri alınır: cari bakiyedeki {tutar} tutarındaki etkisi geri alınır', { tutar: fmtMoney(closingOf(extra ?? inv)) }), inv.expense ? translate('gider kaydı kaldırılır') : null, inv.payments.length ? translate('bu faturaya yapılan eşlemeler silinir') : null].filter(Boolean).join(', ') + '. ' + translate('Düzeltip yeniden onaylayabilirsiniz.')}
              confirmLabel={translate('Onayı kaldır')}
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
              title={translate('Belge iptal edilsin mi?')}
              text={inv.payments.length || inv.allocations.length ? translate('Belgenin etkileri geri alınır ve belge "İptal" olarak kayıtta kalır. İptal edilen belge yeniden onaylanamaz; eşlemeleri silinir.') : translate('Belgenin etkileri geri alınır ve belge "İptal" olarak kayıtta kalır. İptal edilen belge yeniden onaylanamaz.')}
              confirmLabel={translate('İptal et')}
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
