/**
 * Sipariş ayrıntısı: satırlar (sipariş / teslim / kalan), durum işlemleri
 * (düzenle, onayla, tedarikçiye gönder, PDF, kapat/iptal), teslim alma ve
 * geçmişi, alış faturasıyla eşleme (adaylar, satır karşılaştırması, fark notu).
 */
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import {
  Alert,
  Box,
  Checkbox,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import {
  apiCode,
  type Comparison,
  type CompareRow,
  defaultReceiptLines,
  FLAG_LABEL,
  type MatchCandidate,
  type OrderLine,
  permilleText,
  type PurchaseOrder,
  rateText,
  useMatchCandidates,
  useOrderMessage,
  usePurchaseOrder,
} from '../../../lib/purchasing';
import { useSession } from '../../../lib/session';
import { fmtQty, fmtUnitCost, parseQty, qtyInput } from '../../../lib/stock';
import { DayField, kurusOf, MoneyField, QtyField, ReasonDialog, tlInput, todayKey } from '../stock/common';
import { OrderFormDialog } from './OrderForm';
import { type Column, OrderStatusChip, ResponsiveTable, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';

type Panel = null | 'edit' | 'send' | 'receive' | 'close' | 'match';

export function OrderDialog({ id, ctx, onClose }: { id: string; ctx: PurchasingCtx; onClose(): void }) {
  const q = usePurchaseOrder(id);
  const o = q.data;
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelReceipt, setCancelReceipt] = useState<string | null>(null);
  const [unmatch, setUnmatch] = useState<string | null>(null);
  const approve = usePurchaseMutation((api, _: void) => api.post<PurchaseOrder>(`/purchasing/orders/${id}/approve`));
  const close = usePurchaseMutation((api, reason: string) => api.post<PurchaseOrder>(`/purchasing/orders/${id}/close`, { reason }));
  const undoReceipt = usePurchaseMutation((api, v: { receiptId: string; reason: string }) => api.post<PurchaseOrder>(`/purchasing/receipts/${v.receiptId}/cancel`, { reason: v.reason }));
  const removeMatch = usePurchaseMutation((api, v: { matchId: string; stock: 'KEEP' | 'RELEASE' }) => api.delete<PurchaseOrder & { stockGuard: boolean }>(`/purchasing/matches/${v.matchId}?confirm=1&stock=${v.stock}`));
  const { api } = useSession();
  const [pdf, setPdf] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null });

  const downloadPdf = async () => {
    setPdf({ busy: true, error: null });
    try {
      const file = await api.download(`/purchasing/orders/${id}/pdf`, `siparis_${o?.no ?? id}.pdf`);
      saveBlob(file.blob, file.filename);
      setPdf({ busy: false, error: null });
    } catch (e) {
      setPdf({ busy: false, error: e });
    }
  };

  const prices = !!o && o.totalAmount !== null;
  const activeReceipts = o?.receipts.filter((r) => r.status === 'ACTIVE') ?? [];

  const lineColumns: Column<OrderLine>[] = [
    {
      id: 'product',
      header: 'Ürün',
      primary: true,
      cell: (l) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            {l.product.name}
          </Typography>
          {l.note && (
            <Typography variant="caption" color="text.secondary">
              {l.note}
            </Typography>
          )}
        </Box>
      ),
    },
    { id: 'flag', header: 'Durum', primary: true, cell: (l) => (l.over ? <Chip size="small" color="warning" label="Fazla teslim" /> : l.remaining === 0 ? <Chip size="small" color="success" variant="outlined" label="Tamam" /> : null), wideOnly: false },
    { id: 'ordered', header: 'Sipariş', align: 'right', cell: (l) => `${fmtQty(l.quantity)} ${l.unit.abbreviation}` },
    { id: 'received', header: 'Teslim', align: 'right', cell: (l) => `${fmtQty(l.receivedQuantity)} ${l.unit.abbreviation}` },
    { id: 'remaining', header: 'Kalan', align: 'right', cell: (l) => `${fmtQty(l.remaining)} ${l.unit.abbreviation}` },
    ...(prices
      ? [
          { id: 'price', header: 'Birim fiyat', align: 'right' as const, cell: (l: OrderLine) => fmtUnitCost(l.unitPrice) },
          { id: 'total', header: 'Tutar', align: 'right' as const, cell: (l: OrderLine) => (l.lineTotal === null ? '–' : fmtMoney(l.lineTotal)) },
        ]
      : []),
  ];

  const actionError = approve.error ?? close.error;
  const fourEyes = apiCode(approve.error) === 'FOUR_EYES';

  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth aria-labelledby="siparis-baslik">
      <DialogTitle id="siparis-baslik">{o ? `Sipariş ${o.no}` : 'Sipariş'}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading label="Sipariş yükleniyor" rows={3} />
        ) : q.isError || !o ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <OrderStatusChip status={o.status} label={o.statusLabel} />
              {o.overdue && <Chip size="small" color="error" variant="outlined" label="Gecikti" />}
              <Chip size="small" variant="outlined" label={o.sourceLabel} />
              {o.requests.map((r) => (
                <Chip key={r.id} size="small" variant="outlined" label={`Talep ${r.no}`} />
              ))}
            </Stack>
            <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              {[
                ['Tedarikçi', o.supplier.name],
                ['Teslim yeri', `${o.branch.name} · ${o.warehouse.name}`],
                ['Sipariş tarihi', fmtDate(o.orderDate)],
                ['Beklenen teslim', o.expectedDate ? fmtDate(o.expectedDate) : 'Belirtilmedi'],
                ...(o.totalAmount !== null ? [['Tutar (KDV hariç)', fmtMoney(o.totalAmount)]] : []),
                ...(o.receivedAmount !== null && activeReceipts.length ? [['Teslim alınan', fmtMoney(o.receivedAmount)]] : []),
                ['Oluşturan', o.createdByName],
                ...(o.approvedByName ? [['Onaylayan', o.approvedByName]] : []),
                ...(o.sentAt ? [['Gönderildi', `${fmtDateTime(o.sentAt)}${o.sentByName ? ` · ${o.sentByName}` : ''}`]] : []),
              ].map(([k, v]) => (
                <Box key={k}>
                  <Typography component="dt" variant="caption" color="text.secondary">
                    {k}
                  </Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>
                    {v}
                  </Typography>
                </Box>
              ))}
            </Box>
            {o.note && <Alert severity="info" icon={false}>Not: {o.note}</Alert>}
            {o.closeReason && (
              <Alert severity={o.status === 'CANCELLED' ? 'error' : 'warning'}>
                {o.status === 'CANCELLED' ? 'İptal' : 'Eksikle kapatıldı'}: {o.closeReason}
                {o.closedByName ? ` (${o.closedByName})` : ''}
              </Alert>
            )}
            {o.status === 'DRAFT' && o.approvalNeedsSecondPerson && (
              <Alert severity="warning">
                Tutar onay sınırının üstünde: siparişi açan kişi onaylayamaz, başka bir yetkili onaylamalı.
                {!o.can.approve && ' Bu siparişi siz açtığınız için onay düğmesi gösterilmiyor.'}
              </Alert>
            )}
            {notice && (
              <Alert severity="success" onClose={() => setNotice(null)}>
                {notice}
              </Alert>
            )}
            {fourEyes ? <Alert severity="warning">{(approve.error as Error).message}</Alert> : <ErrorAlert error={actionError} />}
            <ErrorAlert error={pdf.error} />

            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="Sipariş işlemleri">
              {o.can.edit && (
                <Button variant="outlined" onClick={() => setPanel('edit')}>
                  Düzenle
                </Button>
              )}
              {o.can.approve && (
                <Button variant="contained" disabled={approve.isPending} onClick={() => approve.mutate(undefined, { onSuccess: () => setNotice('Sipariş onaylandı.') })}>
                  Onayla
                </Button>
              )}
              {o.can.send && (
                <Button variant="contained" onClick={() => setPanel('send')}>
                  Tedarikçiye gönder
                </Button>
              )}
              {o.can.receive && (
                <Button variant="contained" color="success" onClick={() => setPanel('receive')}>
                  Teslim al
                </Button>
              )}
              {o.can.match && (
                <Button variant="outlined" onClick={() => setPanel(panel === 'match' ? null : 'match')} aria-expanded={panel === 'match'}>
                  Fatura eşle
                </Button>
              )}
              <Button variant="outlined" startIcon={<PictureAsPdfOutlinedIcon />} disabled={pdf.busy} onClick={() => void downloadPdf()}>
                PDF indir
              </Button>
              {o.can.close && (
                <Button color="error" onClick={() => setPanel('close')}>
                  {activeReceipts.length ? 'Eksikle kapat' : 'Siparişi iptal et'}
                </Button>
              )}
            </Stack>

            <ResponsiveTable label="Sipariş satırları" rows={o.lines} columns={lineColumns} rowKey={(l) => l.id} />

            {panel === 'match' && <MatchSection order={o} onNotice={setNotice} />}

            {o.matches.length > 0 && (
              <Box component="section" aria-label="Eşlenen faturalar">
                <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
                  Eşlenen faturalar
                </Typography>
                <Stack spacing={1}>
                  {o.matches.map((m) => (
                    <Card key={m.id} variant="outlined" sx={{ p: 1.5 }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                        <Box>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            Fatura {m.documentNo}
                            {m.documentDate ? ` · ${fmtDate(m.documentDate)}` : ''}
                            {m.total !== null ? ` · ${fmtMoney(m.total)}` : ''}
                          </Typography>
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                            {m.quantityDiff && <Chip size="small" color="warning" label="Miktar farkı" />}
                            {m.priceDiff && <Chip size="small" color="error" label="Fiyat farkı" />}
                            {!m.quantityDiff && !m.priceDiff && <Chip size="small" color="success" variant="outlined" label="Fark yok" />}
                          </Stack>
                          {m.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Not: {m.note}
                            </Typography>
                          )}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {m.matchedByName} · {fmtDateTime(m.matchedAt)}
                          </Typography>
                        </Box>
                        {o.can.match && (
                          <Button size="small" color="error" onClick={() => setUnmatch(m.id)} aria-label={`${m.documentNo} eşlemesini kaldır`}>
                            Eşlemeyi kaldır
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              </Box>
            )}

            {o.receipts.length > 0 && (
              <Box component="section" aria-label="Teslim geçmişi">
                <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
                  Teslim geçmişi
                </Typography>
                <Stack spacing={1}>
                  {o.receipts.map((r) => (
                    <Card key={r.id} variant="outlined" sx={{ p: 1.5, opacity: r.status === 'CANCELLED' ? 0.7 : 1 }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
                        <Box sx={{ minWidth: 0 }}>
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" alignItems="center">
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {fmtDate(r.receiptDate)} · {r.receivedByName}
                            </Typography>
                            {r.late && <Chip size="small" color="warning" variant="outlined" label="Geç teslim" />}
                            {r.status === 'CANCELLED' && <Chip size="small" color="error" variant="outlined" label="Geri alındı" />}
                            {r.status === 'ACTIVE' && !r.stockEntryId && <Chip size="small" variant="outlined" label="Stok faturadan girdi" />}
                          </Stack>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.lines.map((l) => `${l.productName} ${fmtQty(l.quantity)} ${l.unit}${l.unitPrice !== null ? ` × ${fmtUnitCost(l.unitPrice)}` : ''}`).join(' · ')}
                          </Typography>
                          {r.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Not: {r.note}
                            </Typography>
                          )}
                          {r.cancelledAt && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Geri alan: {r.cancelledByName} · {fmtDateTime(r.cancelledAt)}
                            </Typography>
                          )}
                        </Box>
                        {o.can.cancelReceipt && r.status === 'ACTIVE' && (
                          <Button size="small" color="error" onClick={() => setCancelReceipt(r.id)} aria-label={`${fmtDate(r.receiptDate)} teslimini geri al`}>
                            Teslimi geri al
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
                {!o.can.cancelReceipt && o.matches.length > 0 && activeReceipts.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    Faturayla eşlenmiş siparişin teslimi geri alınamaz; önce eşlemeyi kaldırın.
                  </Typography>
                )}
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>

      {o && panel === 'edit' && <OrderFormDialog ctx={ctx} order={o} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); setNotice('Sipariş güncellendi.'); }} />}
      {o && panel === 'send' && <SendDialog order={o} onClose={() => setPanel(null)} onSent={() => { setPanel(null); setNotice('Sipariş tedarikçiye gönderildi olarak işaretlendi.'); }} />}
      {o && panel === 'receive' && (
        <ReceiveDialog
          order={o}
          onClose={() => setPanel(null)}
          onDone={(skipped) => {
            setPanel(null);
            setNotice(skipped ? 'Teslim kaydedildi. Faturası stoğa girmiş olduğu için stok hareketi ayrıca yazılmadı.' : 'Teslim kaydedildi ve depoya stok girişi yazıldı.');
          }}
        />
      )}
      {o && panel === 'close' && (
        <ReasonDialog
          title={activeReceipts.length ? 'Siparişi eksikle kapat' : 'Siparişi iptal et'}
          text={activeReceipts.length ? 'Kalan miktar artık beklenmeyecek; sipariş "eksikle kapatıldı" olur.' : 'Sipariş iptal edilir. Talepten geldiyse talepler yeniden siparişe dönüştürülebilir.'}
          confirmLabel={activeReceipts.length ? 'Eksikle kapat' : 'İptal et'}
          busy={close.isPending}
          error={close.error}
          onClose={() => setPanel(null)}
          onConfirm={(reason) => close.mutate(reason, { onSuccess: () => setPanel(null) })}
        />
      )}
      {cancelReceipt && (
        <ReasonDialog
          title="Teslimi geri al"
          text="Bu teslimle yazılan stok girişi iptal edilir ve sipariş satırlarının teslim miktarı düşer."
          confirmLabel="Teslimi geri al"
          busy={undoReceipt.isPending}
          error={undoReceipt.error}
          onClose={() => setCancelReceipt(null)}
          onConfirm={(reason) => undoReceipt.mutate({ receiptId: cancelReceipt, reason }, { onSuccess: () => { setCancelReceipt(null); setNotice('Teslim geri alındı.'); } })}
        />
      )}
      {unmatch && (
        <UnmatchDialog
          received={activeReceipts.some((r) => r.stockEntryId)}
          busy={removeMatch.isPending}
          error={removeMatch.error}
          onClose={() => setUnmatch(null)}
          onConfirm={(stock) =>
            removeMatch.mutate(
              { matchId: unmatch, stock },
              {
                onSuccess: (r) => {
                  setUnmatch(null);
                  setNotice(r.stockGuard ? 'Eşleme kaldırıldı. Fatura onaylansa da mal ikinci kez stoğa girmez (stok koruması).' : 'Eşleme kaldırıldı.');
                },
              },
            )
          }
        />
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Eşlemeyi kaldır: teslimle stoğa girmiş siparişte uyarı ve stok koruması
// ---------------------------------------------------------------------------

function UnmatchDialog({ received, busy, error, onClose, onConfirm }: { received: boolean; busy: boolean; error: unknown; onClose(): void; onConfirm(stock: 'KEEP' | 'RELEASE'): void }) {
  const [release, setRelease] = useState(false);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Eşlemeyi kaldır</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">Fatura ile sipariş arasındaki bağ kaldırılır. Eşleme sırasında iptal edilen stok girişi kendiliğinden geri gelmez.</Typography>
          {received && (
            <Alert severity="warning">
              Bu siparişin malı teslimle stoğa girdi. Eşleme kalkınca fatura onaylanır ya da onayı kaldırılıp yeniden onaylanırsa mal ikinci kez stoğa girebilir. Stok koruması açık kalırsa girmez.
            </Alert>
          )}
          {received && (
            <FormControlLabel
              control={<Checkbox checked={release} onChange={(e) => setRelease(e.target.checked)} />}
              label="Fatura bu siparişin malı değil; onaylanınca stoğa girsin (korumayı kaldır)"
            />
          )}
          <ErrorAlert error={error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button color="error" variant="contained" disabled={busy} onClick={() => onConfirm(release ? 'RELEASE' : 'KEEP')}>
          Eşlemeyi kaldır
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tedarikçiye gönder (gerçek e-posta gönderilmez)
// ---------------------------------------------------------------------------

function SendDialog({ order, onClose, onSent }: { order: PurchaseOrder; onClose(): void; onSent(): void }) {
  const q = useOrderMessage(order.id, true);
  const send = usePurchaseMutation((api, _: void) => api.post<PurchaseOrder>(`/purchasing/orders/${order.id}/send`));
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const m = q.data;
  const copy = async () => {
    if (!m) return;
    try {
      await navigator.clipboard.writeText(`Konu: ${m.subject}\n\n${m.body}`);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Tedarikçiye gönder: {order.no}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading label="Metin hazırlanıyor" rows={2} />
        ) : q.isError || !m ? (
          <ErrorAlert error={q.error} />
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Alert severity="info">Sistem e-posta göndermez. Metni kopyalayıp kendi e-postanızdan tedarikçiye gönderin, sonra siparişi "gönderildi" olarak işaretleyin.</Alert>
            <TextField size="small" label="Alıcı" value={m.to ?? ''} placeholder="Tedarikçinin e-posta adresi kayıtlı değil" slotProps={{ input: { readOnly: true } }} helperText={m.to ? undefined : 'Adresi tedarikçinin teslim takviminden ekleyebilirsiniz.'} />
            <TextField size="small" label="Konu" value={m.subject} slotProps={{ input: { readOnly: true } }} />
            <TextField size="small" label="E-posta metni" value={m.body} multiline minRows={8} slotProps={{ input: { readOnly: true } }} />
            {copied === 'ok' && <Alert severity="success">Metin panoya kopyalandı.</Alert>}
            {copied === 'fail' && <Alert severity="warning">Kopyalanamadı; metni seçip elle kopyalayın.</Alert>}
            <ErrorAlert error={send.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="outlined" startIcon={<ContentCopyIcon />} disabled={!m} onClick={() => void copy()}>
          Metni kopyala
        </Button>
        <Button variant="contained" disabled={!m || send.isPending || !order.can.send} onClick={() => send.mutate(undefined, { onSuccess: onSent })}>
          Gönderildi olarak işaretle
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Teslim al
// ---------------------------------------------------------------------------

interface ReceiveRow {
  orderLineId: string;
  qty: string;
  price: string;
  lotNo: string;
  expiry: string;
}

function ReceiveDialog({ order, onClose, onDone }: { order: PurchaseOrder; onClose(): void; onDone(stockSkipped: boolean): void }) {
  const [rows, setRows] = useState<ReceiveRow[]>(() =>
    defaultReceiptLines(order).map((l) => ({ orderLineId: l.orderLineId, qty: qtyInput(l.quantity), price: tlInput(l.unitPrice === null ? null : Math.round(l.unitPrice)), lotNo: '', expiry: '' })),
  );
  const [day, setDay] = useState(todayKey());
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  // k4-muhasebe C6: sunucu son alış fiyatından sapan satırları 409 PRICE_DEVIATION ile döndürürse
  // satırlar gösterilir; kullanıcı onay kutusunu işaretleyip yeniden kaydeder.
  const [deviation, setDeviation] = useState<{ message: string; rows: ReceiveDeviation[] } | null>(null);
  const [confirmDeviation, setConfirmDeviation] = useState(false);
  const save = usePurchaseMutation((api, body: unknown) => api.post<PurchaseOrder & { receipt: { stockSkipped: boolean } }>(`/purchasing/orders/${order.id}/receipts`, body));
  const set = (id: string, patch: Partial<ReceiveRow>) => {
    setRows((rs) => rs.map((r) => (r.orderLineId === id ? { ...r, ...patch } : r)));
    // Miktar ya da fiyat değişince eski uyarının onayı geçmez.
    setDeviation(null);
    setConfirmDeviation(false);
  };

  const submit = () => {
    setFormError(null);
    const lines = [];
    for (const r of rows) {
      const l = order.lines.find((x) => x.id === r.orderLineId)!;
      const qty = r.qty.trim() ? parseQty(r.qty) : 0;
      if (qty === null) return setFormError(`${l.product.name}: miktar geçersiz.`);
      if (!qty) continue;
      let unitPrice: number | null = null;
      if (l.unitPrice !== null && r.price.trim()) {
        const k = kurusOf(r.price);
        if (k === null) return setFormError(`${l.product.name}: fiyat geçersiz.`);
        if (k !== Math.round(l.unitPrice)) unitPrice = k;
      }
      if (l.product.trackLots && !r.lotNo.trim()) return setFormError(`${l.product.name} parti takipli; parti numarasını yazın.`);
      lines.push({ orderLineId: l.id, quantity: qty, unitPrice, lotNo: l.product.trackLots ? r.lotNo.trim() : null, expiryDate: l.product.trackLots && r.expiry ? r.expiry : null });
    }
    if (!lines.length) return setFormError('Teslim alınan en az bir satır girin.');
    if (deviation && !confirmDeviation) return setFormError(t('Fiyat sapmasını onaylamak için kutuyu işaretleyin ya da fiyatı düzeltin.'));
    save.mutate(
      { receiptDate: day, note: note.trim() || null, lines, ...(deviation && confirmDeviation ? { confirmPriceDeviation: true } : {}) },
      {
        onSuccess: (res) => onDone(!!res.receipt?.stockSkipped),
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'PRICE_DEVIATION') {
            const d = err.details as { deviations?: ReceiveDeviation[] } | undefined;
            save.reset();
            setConfirmDeviation(false);
            setDeviation({ message: err.message, rows: d?.deviations ?? [] });
          }
        },
      },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Teslim al: {order.no}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            Her satırda kalan miktar hazır yazılı; gelmeyen ürünü 0 yapın. Teslim, {order.warehouse.name} deposuna stok girişi olarak yazılır.
          </Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 2fr' } }}>
            <DayField label="Teslim tarihi" value={day} onChange={setDay} min={order.orderDate} max={todayKey()} required />
            <TextField size="small" label="Not (irsaliye no vb.)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
          </Box>
          <Divider />
          {order.lines.map((l) => {
            const r = rows.find((x) => x.orderLineId === l.id)!;
            const qty = parseQty(r.qty);
            const over = qty !== null && qty > l.remaining + 1e-9;
            const priceChanged = l.unitPrice !== null && r.price.trim() !== '' && kurusOf(r.price) !== null && kurusOf(r.price) !== Math.round(l.unitPrice);
            return (
              <Box key={l.id} role="group" aria-label={`${l.product.name} teslimi`}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {l.product.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                  Sipariş {fmtQty(l.quantity)} · teslim alınan {fmtQty(l.receivedQuantity)} · kalan {fmtQty(l.remaining)} {l.unit.abbreviation}
                </Typography>
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: `repeat(${2 + (l.product.trackLots ? 2 : 0)}, 1fr)` } }}>
                  <QtyField label={`${l.product.name} alınan miktar`} value={r.qty} onChange={(v) => set(l.id, { qty: v })} unit={l.unit.abbreviation} error={over} helperText={over ? 'Siparişten fazla' : undefined} />
                  {l.unitPrice !== null && (
                    <MoneyField label={`${l.product.name} birim fiyat`} value={r.price} onChange={(v) => set(l.id, { price: v })} helperText={priceChanged ? 'Sipariş fiyatından farklı' : undefined} />
                  )}
                  {l.product.trackLots && (
                    <>
                      <TextField size="small" label={`${l.product.name} parti no`} value={r.lotNo} onChange={(e) => set(l.id, { lotNo: e.target.value })} slotProps={{ htmlInput: { maxLength: 60 } }} required />
                      <DayField label={`${l.product.name} son kullanma`} value={r.expiry} onChange={(v) => set(l.id, { expiry: v })} />
                    </>
                  )}
                </Box>
              </Box>
            );
          })}
          {deviation && (
            <Alert severity="warning" role="group" aria-label={t('Fiyat sapması')}>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                {deviation.message}
              </Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }} aria-label={t('Sapan satırlar')}>
                {deviation.rows.map((r) => (
                  <Typography key={`${r.line}-${r.productId}`} component="li" variant="body2">
                    {t('{name}: son alış {last} / {unit}, girilen {next} / {unit} ({pct})', {
                      name: r.name,
                      last: fmtUnitCost(r.lastCost),
                      next: fmtUnitCost(r.newCost),
                      unit: r.unit,
                      pct: `${r.pct > 0 ? '+' : ''}%${fmtQty(r.pct)}`,
                    })}
                  </Typography>
                ))}
              </Stack>
              <FormControlLabel
                sx={{ mt: 0.5 }}
                control={<Checkbox checked={confirmDeviation} onChange={(e) => setConfirmDeviation(e.target.checked)} />}
                label={t('Fiyatlar doğru; sapmayı gördüm, teslimi kaydet')}
              />
            </Alert>
          )}
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" color="success" onClick={submit} disabled={save.isPending || (!!deviation && !confirmDeviation)}>
          Teslimi kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Sunucunun döndürdüğü fiyat sapması satırı (stok birimi başına kuruş); stok girişiyle aynı biçim. */
interface ReceiveDeviation {
  line: number;
  productId: string;
  name: string;
  unit: string;
  lastCost: number;
  newCost: number;
  pct: number;
}

// ---------------------------------------------------------------------------
// Fatura eşleme
// ---------------------------------------------------------------------------

export function FlagChips({ flags }: { flags: CompareRow['flags'] }) {
  if (!flags.length) return <Chip size="small" color="success" variant="outlined" label="Uyumlu" />;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      {flags.map((f) => (
        <Chip key={f} size="small" color={FLAG_LABEL[f].tone} label={FLAG_LABEL[f].label} />
      ))}
    </Stack>
  );
}

const compareColumns: Column<CompareRow>[] = [
  { id: 'name', header: 'Ürün', primary: true, cell: (r) => r.name },
  { id: 'flags', header: 'Fark', primary: true, cell: (r) => <FlagChips flags={r.flags} /> },
  { id: 'ordered', header: 'Sipariş', align: 'right', cell: (r) => `${fmtQty(r.ordered)} ${r.unit}`.trim() },
  { id: 'received', header: 'Teslim', align: 'right', cell: (r) => `${fmtQty(r.received)} ${r.unit}`.trim() },
  { id: 'invoiced', header: 'Fatura', align: 'right', cell: (r) => `${fmtQty(r.invoiced)} ${r.unit}`.trim() },
  { id: 'orderPrice', header: 'Sipariş fiyatı', align: 'right', cell: (r) => fmtUnitCost(r.orderPrice) },
  { id: 'invoicePrice', header: 'Fatura fiyatı', align: 'right', cell: (r) => fmtUnitCost(r.invoicePrice) },
  { id: 'priceDiff', header: 'Fiyat sapması', align: 'right', cell: (r) => permilleText(r.priceDiffPermille) },
];

export function ComparisonTable({ label, cmp }: { label: string; cmp: Comparison }) {
  return <ResponsiveTable label={label} rows={cmp.rows} columns={compareColumns} rowKey={(r) => `${r.productId ?? ''}|${r.name}`} />;
}

function CandidateCard({ order, c, onNotice }: { order: PurchaseOrder; c: MatchCandidate; onNotice(text: string): void }) {
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const diff = c.quantityDiff || c.priceDiff;
  const match = usePurchaseMutation((api, body: { invoiceId: string; note: string | null }) =>
    api.post<PurchaseOrder & { match: { id: string; stockEntryCancelled: boolean } }>(`/purchasing/orders/${order.id}/matches`, body),
  );
  const needNote = diff || apiCode(match.error) === 'DIFF_NOTE_REQUIRED';
  return (
    <Card variant="outlined" sx={{ p: 1.5 }} component="section" aria-label={`Fatura ${c.documentNo}`}>
      <Stack spacing={1}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Fatura {c.documentNo} · {fmtDate(c.documentDate)} · {fmtMoney(c.total)}
            </Typography>
            <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              <Chip size="small" color={c.score >= 80 ? 'success' : c.score >= 50 ? 'warning' : 'default'} label={`Uyum puanı ${c.score}`} />
              <Chip size="small" variant="outlined" label={`Kalem kapsaması ${rateText(c.coverage)}`} />
              {!c.sameBranch && <Chip size="small" variant="outlined" label="Başka şubenin faturası" />}
              {c.quantityDiff && <Chip size="small" color="warning" label="Miktar farkı" />}
              {c.priceDiff && <Chip size="small" color="error" label="Fiyat farkı" />}
              {!diff && <Chip size="small" color="success" variant="outlined" label="Fark yok" />}
            </Stack>
          </Box>
          <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? 'Karşılaştırmayı gizle' : 'Satır karşılaştırması'}
          </Button>
        </Stack>
        {open && <ComparisonTable label={`${c.documentNo} karşılaştırması`} cmp={c} />}
        <TextField
          size="small"
          label={`${c.documentNo} eşleme notu`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required={needNote}
          helperText={needNote ? 'Faturada miktar ya da fiyat farkı var; nedenini yazın (ör. eksik teslim, fiyat artışı).' : 'İsteğe bağlı'}
          multiline
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
        <ErrorAlert error={match.error} />
        <Box>
          <Button
            variant="contained"
            size="small"
            disabled={match.isPending || (needNote && !note.trim())}
            aria-label={`${c.documentNo} faturasını eşle`}
            onClick={() =>
              match.mutate(
                { invoiceId: c.invoiceId, note: note.trim() || null },
                {
                  onSuccess: (res) =>
                    onNotice(
                      res.match.stockEntryCancelled
                        ? `Fatura ${c.documentNo} eşlendi. Mal teslimle stoğa girdiği için faturanın mükerrer stok girişi iptal edildi.`
                        : `Fatura ${c.documentNo} eşlendi.`,
                    ),
                },
              )
            }
          >
            Eşle
          </Button>
        </Box>
      </Stack>
    </Card>
  );
}

function MatchSection({ order, onNotice }: { order: PurchaseOrder; onNotice(text: string): void }) {
  const q = useMatchCandidates(order.id, true);
  return (
    <Box component="section" aria-label="Fatura eşleme adayları">
      <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
        Fatura eşleme adayları
      </Typography>
      {q.isPending ? (
        <Loading label="Faturalar aranıyor" rows={2} />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.items.length ? (
        <Alert severity="info">
          {order.supplier.name} tedarikçisinden, sipariş tarihinden en çok 15 gün önce başlayan ve henüz eşlenmemiş, bu siparişin ürünlerini içeren alış faturası yok.
        </Alert>
      ) : (
        <Stack spacing={1}>
          <Typography variant="caption" color="text.secondary">
            Fiyat toleransı {permilleText(q.data.tolerance).replace('+', '±')}; üstündeki sapmalar fiyat farkı sayılır.
          </Typography>
          {q.data.items.map((c) => (
            <CandidateCard key={c.invoiceId} order={order} c={c} onNotice={onNotice} />
          ))}
        </Stack>
      )}
    </Box>
  );
}
