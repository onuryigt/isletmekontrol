/**
 * Sipariş ayrıntısı: satırlar (sipariş / teslim / kalan), durum işlemleri
 * (düzenle, onayla, tedarikçiye gönder, PDF, kapat/iptal), teslim alma ve
 * geçmişi, alış faturasıyla eşleme (adaylar, satır karşılaştırması, fark notu).
 */
import { pricedTotal } from '../../../lib/stock';
import { useQueryClient } from '@tanstack/react-query';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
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
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge, type Status } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import {
  apiCode,
  type Comparison,
  type CompareRow,
  defaultReceiptLines,
  type ExternalOrderStatus,
  externalStatusText,
  FLAG_LABEL,
  type MatchCandidate,
  type OrderLine,
  type OrderMail,
  orderSourceText,
  permilleText,
  PURCHASE_INVALIDATE,
  type PurchaseOrder,
  type PurchasingMeta,
  rateText,
  useMatchCandidates,
  useOrderMessage,
  usePurchaseOrder,
} from '../../../lib/purchasing';
import { useSession } from '../../../lib/session';
import { fmtQty, parseQty, qtyInput } from '../../../lib/stock';
import { whatsappLink } from '../../../lib/whatsapp';
import { purchasePriceInput, purchasePriceText, receiptPrice } from './purchasePrice';
import { DayField, MoneyField, QtyField, ReasonDialog, todayKey } from '../stock/common';
import { PriceEffect, type PriceEffectQuery } from '../stock/PriceEffect';
import { OrderFormDialog } from './OrderForm';
import { type Column, OrderStatusChip, ResponsiveTable, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t, tx, signMark } from '../../../i18n';

type Panel = null | 'edit' | 'send' | 'receive' | 'close' | 'match';

export function OrderDialog({ id, ctx, receiveNow = false, onClose }: { id: string; ctx: PurchasingCtx; /** Teslim listesinden açıldı: sipariş yüklenince teslim formu açılır. */ receiveNow?: boolean; onClose(): void }) {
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

  // Önbellekteki eski miktarla açılmasın: ilk yanıt beklenir.
  const asked = useRef(!receiveNow);
  const ready = !!o && !q.isFetching;
  const canReceive = !!o?.can.receive;
  useEffect(() => {
    if (asked.current || !ready) return;
    asked.current = true;
    if (canReceive) setPanel('receive');
  }, [ready, canReceive]);

  const prices = !!o && o.totalAmount !== null;
  const activeReceipts = o?.receipts.filter((r) => r.status === 'ACTIVE') ?? [];

  const lineColumns: Column<OrderLine>[] = [
    {
      id: 'product',
      header: t('Ürün'),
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
    { id: 'flag', header: t('Durum'), primary: true, cell: (l) => (l.over ? <Chip size="small" color="warning" label={t('Fazla teslim')} /> : l.remaining === 0 ? <Chip size="small" color="success" variant="outlined" label={t('Tamam')} /> : null), wideOnly: false },
    { id: 'ordered', header: t('Sipariş'), align: 'right', cell: (l) => `${fmtQty(l.quantity)} ${l.unit.abbreviation}` },
    { id: 'received', header: t('Teslim|stok'), align: 'right', cell: (l) => `${fmtQty(l.receivedQuantity)} ${l.unit.abbreviation}` },
    { id: 'remaining', header: t('Kalan'), align: 'right', cell: (l) => `${fmtQty(l.remaining)} ${l.unit.abbreviation}` },
    ...(prices
      ? [
          { id: 'price', header: t('Birim fiyat'), align: 'right' as const, cell: (l: OrderLine) => (
              <>
                {purchasePriceText(l.unitPrice)}
                {l.overAgreement && (
                  <Typography variant="caption" color="warning.main" display="block">
                    {t('Anlaşma {fiyat}', { fiyat: purchasePriceText(l.agreedPrice) })}
                  </Typography>
                )}
              </>
            ) },
          { id: 'total', header: t('Tutar'), align: 'right' as const, cell: (l: OrderLine) => (l.lineTotal === null ? '–' : fmtMoney(l.lineTotal)) },
        ]
      : []),
  ];

  const actionError = approve.error ?? close.error;
  // Pencere saatlerdir açıksa teslim günü ve kalan miktar eskimiş olabilir.
  const receive = () => {
    if (Date.now() - q.dataUpdatedAt < 10 * 60_000) return setPanel('receive');
    void q.refetch().finally(() => setPanel('receive'));
  };
  const fourEyes = apiCode(approve.error) === 'FOUR_EYES';

  return (
    <Dialog open onClose={approve.isPending || close.isPending || undoReceipt.isPending || removeMatch.isPending ? undefined : onClose} maxWidth="lg" fullWidth aria-labelledby="siparis-baslik">
      <DialogTitle id="siparis-baslik">{o ? t('Sipariş {no}', { no: o.no }) : t('Sipariş')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading label={t('Sipariş yükleniyor')} rows={3} />
        ) : q.isError || !o ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <OrderStatusChip status={o.status} label={o.statusLabel} />
              {o.overdue && <Chip size="small" color="error" variant="outlined" label={t('Gecikti')} />}
              <Chip size="small" variant="outlined" label={orderSourceText(o)} />
              {o.requests.map((r) => (
                <Chip key={r.id} size="small" variant="outlined" label={t('Talep {no}', { no: r.no })} />
              ))}
            </Stack>
            <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
              {[
                [t('Tedarikçi'), o.supplier.name],
                [t('Teslim yeri'), `${o.branch.name} · ${o.warehouse.name}`],
                [t('Sipariş tarihi'), fmtDate(o.orderDate)],
                [t('Beklenen teslim'), o.expectedDate ? fmtDate(o.expectedDate) : t('Belirtilmedi')],
                ...(o.totalAmount !== null ? [[t('Tutar (KDV hariç)'), pricedTotal(o.totalAmount, o.unpricedCount)]] : []),
                ...(o.receivedAmount !== null && activeReceipts.length ? [[t('Teslim alınan'), pricedTotal(o.receivedAmount, o.receivedUnpricedCount)]] : []),
                [t('Oluşturan'), o.createdByName],
                ...(o.approvedByName ? [[t('Onaylayan'), o.approvedByName]] : []),
                ...(o.sentAt ? [[t('Gönderildi'), `${fmtDateTime(o.sentAt)}${o.sentByName ? ` · ${o.sentByName}` : ''}`]] : []),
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
            {o.note && <Alert severity="info" icon={false}>{t('Not:')}{' '}{o.note}</Alert>}
            {o.external && <ExternalNotice external={o.external} open={['APPROVED', 'SENT', 'PARTIAL'].includes(o.status)} />}
            {o.closeReason && (
              <Alert severity={o.status === 'CANCELLED' ? 'error' : 'warning'}>
                {o.status === 'CANCELLED' ? t('İptal|durum') : t('Eksikle kapatıldı')}: {o.closeReason}
                {o.closedByName ? ` (${o.closedByName})` : ''}
              </Alert>
            )}
            {o.status === 'DRAFT' && o.approvalNeedsSecondPerson && (
              <Alert severity="warning">
                {t('Tutar onay sınırının üstünde: siparişi açan kişi onaylayamaz, başka bir yetkili onaylamalı.')}
                {!o.can.approve && t(' Bu siparişi siz açtığınız için onay düğmesi gösterilmiyor.')}
              </Alert>
            )}
            {notice && (
              <Alert severity="success" onClose={() => setNotice(null)}>
                {notice}
              </Alert>
            )}
            {fourEyes ? <Alert severity="warning">{(approve.error as Error).message}</Alert> : <ErrorAlert error={actionError} />}
            <ErrorAlert error={pdf.error} />

            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label={t('Sipariş işlemleri')}>
              {o.can.edit && (
                <Button variant="outlined" onClick={() => setPanel('edit')}>
                  {t('Düzenle')}
                </Button>
              )}
              {o.can.approve && (
                <Button variant="contained" disabled={approve.isPending} onClick={() => approve.mutate(undefined, { onSuccess: () => setNotice(t('Sipariş onaylandı.')) })}>
                  {t('Onayla')}
                </Button>
              )}
              {(o.can.send || o.can.email) && (
                <Button variant={o.can.send ? 'contained' : 'outlined'} onClick={() => setPanel('send')}>
                  {o.can.send ? t('Tedarikçiye gönder') : ctx.meta.orderMail?.enabled ? t('E-postayla gönder') : t('Yeniden gönder')}
                </Button>
              )}
              {o.can.receive && (
                <Button variant="contained" color="success" onClick={receive}>
                  {t('Teslim al|stok')}
                </Button>
              )}
              {o.can.match && (
                <Button variant="outlined" onClick={() => setPanel(panel === 'match' ? null : 'match')} aria-expanded={panel === 'match'}>
                  {t('Fatura eşle')}
                </Button>
              )}
              <Button variant="outlined" startIcon={<PictureAsPdfOutlinedIcon />} disabled={pdf.busy} onClick={() => void downloadPdf()}>
                {t('PDF indir')}
              </Button>
              {o.can.close && (
                <Button color="error" onClick={() => setPanel('close')}>
                  {activeReceipts.length ? t('Eksikle kapat') : t('Siparişi iptal et')}
                </Button>
              )}
            </Stack>

            <ResponsiveTable label={t('Sipariş satırları')} rows={o.lines} columns={lineColumns} rowKey={(l) => l.id} />

            {!!o.mails?.length && <MailHistory mails={o.mails} />}

            {panel === 'match' && <MatchSection order={o} onNotice={setNotice} />}

            {o.matches.length > 0 && (
              <Box component="section" aria-label={t('Eşlenen faturalar')}>
                <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
                  {t('Eşlenen faturalar')}
                </Typography>
                <Stack spacing={1}>
                  {o.matches.map((m) => (
                    <Card key={m.id} variant="outlined" sx={{ p: 1.5 }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                        <Box>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {t('Fatura')}{' '}{m.documentNo}
                            {m.documentDate ? ` · ${fmtDate(m.documentDate)}` : ''}
                            {m.total !== null ? ` · ${fmtMoney(m.total)}` : ''}
                          </Typography>
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                            {m.quantityDiff && <Chip size="small" color="warning" label={t('Miktar farkı')} />}
                            {m.priceDiff && <Chip size="small" color="error" label={t('Fiyat farkı')} />}
                            {!m.quantityDiff && !m.priceDiff && <Chip size="small" color="success" variant="outlined" label={t('Fark yok')} />}
                          </Stack>
                          {m.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {t('Not:')}{' '}{m.note}
                            </Typography>
                          )}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {m.matchedByName} · {fmtDateTime(m.matchedAt)}
                          </Typography>
                        </Box>
                        {o.can.match && (
                          <Button size="small" color="error" onClick={() => setUnmatch(m.id)} aria-label={t('{documentNo} eşlemesini kaldır', { documentNo: m.documentNo })}>
                            {t('Eşlemeyi kaldır')}
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              </Box>
            )}

            {o.receipts.length > 0 && (
              <Box component="section" aria-label={t('Teslim geçmişi')}>
                <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
                  {t('Teslim geçmişi')}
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
                            {r.late && <Chip size="small" color="warning" variant="outlined" label={t('Geç teslim')} />}
                            {r.status === 'CANCELLED' && <Chip size="small" color="error" variant="outlined" label={t('Geri alındı|kayıt')} />}
                            {r.status === 'ACTIVE' && !r.stockEntryId && <Chip size="small" variant="outlined" label={t('Stok faturadan girdi')} />}
                          </Stack>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.lines.map((l) => `${l.productName} ${fmtQty(l.quantity)} ${l.unit}${l.unitPrice !== null ? ` × ${purchasePriceText(l.unitPrice)}` : ''}`).join(' · ')}
                          </Typography>
                          {r.note && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {t('Not:')}{' '}{r.note}
                            </Typography>
                          )}
                          {r.cancelledAt && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {t('Geri alan:')}{' '}{r.cancelledByName} · {fmtDateTime(r.cancelledAt)}
                            </Typography>
                          )}
                        </Box>
                        {o.can.cancelReceipt && r.status === 'ACTIVE' && (
                          <Button size="small" color="error" onClick={() => setCancelReceipt(r.id)} aria-label={t('{tarih} teslimini geri al', { tarih: fmtDate(r.receiptDate) })}>
                            {t('Teslimi geri al')}
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
                {!o.can.cancelReceipt && o.matches.length > 0 && activeReceipts.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    {t('Faturayla eşlenmiş siparişin teslimi geri alınamaz; önce eşlemeyi kaldırın.')}
                  </Typography>
                )}
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={approve.isPending || close.isPending || undoReceipt.isPending || removeMatch.isPending}>{t('Kapat')}</Button>
      </DialogActions>

      {o && panel === 'edit' && <OrderFormDialog ctx={ctx} order={o} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); setNotice(t('Sipariş güncellendi.')); }} />}
      {o && panel === 'send' && <SendDialog order={o} phone={ctx.meta.suppliers.find((s) => s.id === o.supplier.id)?.phone ?? null} mail={ctx.meta.orderMail} onClose={() => setPanel(null)} onSent={(text) => { setPanel(null); setNotice(text); }} />}
      {o && panel === 'receive' && (
        <ReceiveDialog
          order={o}
          onClose={() => setPanel(null)}
          onDone={(skipped) => {
            setPanel(null);
            setNotice(skipped ? t('Teslim kaydedildi. Faturası stoğa girmiş olduğu için stok hareketi ayrıca yazılmadı.') : t('Teslim kaydedildi ve depoya stok girişi yazıldı.'));
          }}
        />
      )}
      {o && panel === 'close' && (
        <ReasonDialog
          title={activeReceipts.length ? t('Siparişi eksikle kapat') : t('Siparişi iptal et')}
          text={activeReceipts.length ? t('Kalan miktar artık beklenmeyecek; sipariş "eksikle kapatıldı" olur.') : t('Sipariş iptal edilir. Talepten geldiyse talepler yeniden siparişe dönüştürülebilir.')}
          confirmLabel={activeReceipts.length ? t('Eksikle kapat') : t('İptal et')}
          busy={close.isPending}
          error={close.error}
          onClose={() => setPanel(null)}
          onConfirm={(reason) => close.mutate(reason, { onSuccess: () => setPanel(null) })}
        />
      )}
      {cancelReceipt && (
        <ReasonDialog
          title={t('Teslimi geri al')}
          text={t('Bu teslimle yazılan stok girişi iptal edilir ve sipariş satırlarının teslim miktarı düşer.')}
          confirmLabel={t('Teslimi geri al')}
          busy={undoReceipt.isPending}
          error={undoReceipt.error}
          onClose={() => setCancelReceipt(null)}
          onConfirm={(reason) => undoReceipt.mutate({ receiptId: cancelReceipt, reason }, { onSuccess: () => { setCancelReceipt(null); setNotice(t('Teslim geri alındı.')); } })}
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
                  setNotice(r.stockGuard ? t('Eşleme kaldırıldı. Fatura onaylansa da mal ikinci kez stoğa girmez (stok koruması).') : t('Eşleme kaldırıldı.'));
                },
              },
            )
          }
        />
      )}
    </Dialog>
  );
}

/** Muhasebe ya da tedarikçi programının bildirdiği durum. Bilgidir: teslim ve stok yalnız panelden değişir. */
function ExternalNotice({ external: e, open }: { external: ExternalOrderStatus; open: boolean }) {
  const rejected = e.status === 'REJECTED';
  return (
    <Alert severity={rejected ? 'warning' : 'info'} role="region" aria-label={t('Dış programın bildirdiği durum')}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t('Dış program: {durum}', { durum: externalStatusText(e) })}
      </Typography>
      {e.reference && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {t('Dış programdaki numarası')}: <bdi>{e.reference}</bdi>
        </Typography>
      )}
      {e.note && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
          {t('Not:')} <bdi>{e.note}</bdi>
        </Typography>
      )}
      <Typography variant="caption" component="p" color="text.secondary">
        <bdi>{[e.source, e.at ? fmtDateTime(e.at) : ''].filter(Boolean).join(' · ')}</bdi>
      </Typography>
      {open && (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {rejected ? t('Tedarikçi siparişi kabul etmedi ama sipariş açık duruyor. Mal gelmeyecekse siparişi kapatın.') : t('Bu bilgi stoğu değiştirmez; mal gelince teslim alın.')}
        </Typography>
      )}
    </Alert>
  );
}

// ---------------------------------------------------------------------------
// Eşlemeyi kaldır: teslimle stoğa girmiş siparişte uyarı ve stok koruması
// ---------------------------------------------------------------------------

function UnmatchDialog({ received, busy, error, onClose, onConfirm }: { received: boolean; busy: boolean; error: unknown; onClose(): void; onConfirm(stock: 'KEEP' | 'RELEASE'): void }) {
  const [release, setRelease] = useState(false);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Eşlemeyi kaldır')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{t('Fatura ile sipariş arasındaki bağ kaldırılır. Eşleme sırasında iptal edilen stok girişi kendiliğinden geri gelmez.')}</Typography>
          {received && (
            <Alert severity="warning">
              {t('Bu siparişin malı teslimle stoğa girdi. Eşleme kalkınca fatura onaylanır ya da onayı kaldırılıp yeniden onaylanırsa mal ikinci kez stoğa girebilir. Stok koruması açık kalırsa girmez.')}
            </Alert>
          )}
          {received && (
            <FormControlLabel
              control={<Checkbox checked={release} onChange={(e) => setRelease(e.target.checked)} />}
              label={t('Fatura bu siparişin malı değil; onaylanınca stoğa girsin (korumayı kaldır)')}
            />
          )}
          <ErrorAlert error={error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
        <Button color="error" variant="contained" disabled={busy} onClick={() => onConfirm(release ? 'RELEASE' : 'KEEP')}>
          {t('Eşlemeyi kaldır')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Tedarikçiye gönder: PDF ekli e-posta ya da elle işaretleme
// ---------------------------------------------------------------------------

const MAIL_STATUS: Record<OrderMail['status'], { label: string; status: Status }> = {
  SENDING: { label: tx('Gönderiliyor'), status: 'info' },
  SENT: { label: tx('Gönderildi'), status: 'ontrack' },
  FAILED: { label: tx('Gitmedi'), status: 'critical' },
  UNKNOWN: { label: tx('Sonucu belirsiz'), status: 'behind' },
};
const MAIL_ERROR: Record<string, string> = {
  REJECTED: tx('posta servisi kabul etmedi'),
  UNREACHABLE: tx('posta servisine ulaşılamadı'),
  PREPARE: tx('sipariş belgesi hazırlanamadı'),
  NO_ANSWER: tx('posta servisi yanıt vermedi'),
};

function MailHistory({ mails }: { mails: OrderMail[] }) {
  return (
    <Box component="section" aria-label={t('E-posta geçmişi')}>
      <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
        {t('E-posta geçmişi')}
      </Typography>
      <Stack spacing={0.5}>
        {mails.map((m) => (
          <Stack key={m.id} direction="row" columnGap={1.5} useFlexGap flexWrap="wrap" alignItems="center">
            <StatusBadge status={MAIL_STATUS[m.status].status} label={t(MAIL_STATUS[m.status].label)} />
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              {m.to}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {[fmtDateTime(m.createdAt), m.requestedByName, m.errorCode && MAIL_ERROR[m.errorCode] ? t(MAIL_ERROR[m.errorCode]) : ''].filter(Boolean).join(' · ')}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function SendDialog({ order, phone, mail, onClose, onSent }: { order: PurchaseOrder; phone: string | null; mail: PurchasingMeta['orderMail']; onClose(): void; onSent(notice: string): void }) {
  const q = useOrderMessage(order.id, true);
  const qc = useQueryClient();
  const mark = usePurchaseMutation((api, _: void) => api.post<PurchaseOrder>(`/purchasing/orders/${order.id}/send`));
  const send = usePurchaseMutation((api, body: { to?: string; resendOf?: string }) => api.post<PurchaseOrder & { alreadySent: boolean }>(`/purchasing/orders/${order.id}/send`, { via: 'EMAIL', ...body }));
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const m = q.data;
  const wa = m ? whatsappLink(phone, `${m.subject}\n\n${m.body}`) : null;
  const to = (typed ?? m?.to ?? '').trim();
  const byMail = !!mail?.enabled && !!order.can.email;
  const last = order.mails?.[0];
  const sending = send.isPending || last?.status === 'SENDING';
  // Önceki gönderim gitmiş ya da gitmiş olabilir: kişi uyarıyı görüp bilerek yeniden gönderir.
  const again = last?.status === 'SENT' || last?.status === 'UNKNOWN';
  const copy = async () => {
    if (!m) return;
    try {
      await navigator.clipboard.writeText(`${t('Konu')}: ${m.subject}\n\n${m.body}`);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };
  const submit = () =>
    send.mutate(
      { ...(to !== (m?.to ?? '') ? { to } : {}), ...(again && last ? { resendOf: last.id } : {}) },
      {
        onSuccess: (r) => onSent(r.alreadySent ? t('Bu siparişin e-postası daha önce gönderilmişti; ikinci e-posta gönderilmedi.') : t('Sipariş {adres} adresine e-postayla gönderildi.', { adres: to })),
        // Başarısız ya da belirsiz deneme de siparişe yazılır: geçmiş ve uyarı güncellensin.
        onError: () => void qc.invalidateQueries({ queryKey: ['purchase-order'] }),
      },
    );
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Tedarikçiye gönder:')}{' '}{order.no}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading label={t('Metin hazırlanıyor')} rows={2} />
        ) : q.isError || !m ? (
          <ErrorAlert error={q.error} />
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!byMail && <Alert severity="info">{mail && !mail.enabled && mail.reason ? mail.reason : t('Sistem e-posta göndermez. Metni kopyalayıp kendi e-postanızdan tedarikçiye gönderin, sonra siparişi "gönderildi" olarak işaretleyin.')}</Alert>}
            {byMail && last?.status === 'SENT' && <Alert severity="warning">{t('Bu sipariş {tarih} tarihinde {adres} adresine gönderildi. Yeniden gönderirseniz tedarikçiye ikinci bir e-posta gider.', { tarih: fmtDateTime(last.createdAt), adres: last.to })}</Alert>}
            {byMail && last?.status === 'UNKNOWN' && <Alert severity="warning">{t('Önceki e-postanın sonucu bilinmiyor, gitmiş olabilir. Yeniden göndermeden önce tedarikçiye sorun.')}</Alert>}
            {byMail && sending && <Alert severity="info">{t('E-posta gönderiliyor. Bu bir dakika kadar sürebilir.')}</Alert>}
            <TextField
              size="small"
              type={byMail ? 'email' : undefined}
              label={t('Alıcı')}
              value={byMail ? (typed ?? m.to ?? '') : (m.to ?? '')}
              onChange={(e) => setTyped(e.target.value)}
              disabled={byMail && sending}
              placeholder={byMail ? t('ornek@tedarikci.com') : t('Tedarikçinin e-posta adresi kayıtlı değil')}
              slotProps={{ input: { readOnly: !byMail }, htmlInput: { maxLength: 200 } }}
              helperText={byMail ? t('Sipariş PDF olarak eklenir. Tedarikçinin yanıtı sizin e-postanıza gelir.') : m.to ? undefined : t('Adresi tedarikçinin teslim takviminden ekleyebilirsiniz.')}
            />
            <TextField size="small" label={t('Konu')} value={m.subject} slotProps={{ input: { readOnly: true } }} />
            <TextField size="small" label={t('E-posta metni')} value={m.body} multiline minRows={8} slotProps={{ input: { readOnly: true }, htmlInput: { dir: 'auto' } }} />
            {wa && (
              <Box>
                <Button component="a" href={wa.href} target="_blank" rel="noopener noreferrer" variant="outlined" startIcon={<WhatsAppIcon />} onClick={() => setOpened(true)}>
                  {t("WhatsApp'ta aç")}
                </Button>
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                  {wa.number ? t('Metin, tedarikçinin {telefon} numarasıyla yazışmada hazır gelir; siz gönderirsiniz.', { telefon: phone! }) : t('Tedarikçinin geçerli bir telefonu kayıtlı değil; kişiyi WhatsApp\'ta siz seçersiniz.')}{' '}
                  {wa.textIncluded ? t("PDF eklemek isterseniz siparişten indirip yazışmaya ekleyin.") : t('Metin uzun; kopyalayıp yazışmaya yapıştırın.')}
                </Typography>
              </Box>
            )}
            {opened && order.can.send && <Alert severity="info">{t('İletiyi gönderdikten sonra aşağıdan "Gönderildi olarak işaretle" düğmesine basın.')}</Alert>}
            {copied === 'ok' && <Alert severity="success">{t('Metin panoya kopyalandı.')}</Alert>}
            {copied === 'fail' && <Alert severity="warning">{t('Kopyalanamadı; metni seçip elle kopyalayın.')}</Alert>}
            <ErrorAlert error={send.error ?? mark.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={send.isPending}>{t('Vazgeç')}</Button>
        <Button variant={byMail ? 'text' : 'outlined'} startIcon={<ContentCopyIcon />} disabled={!m} onClick={() => void copy()}>
          {t('Metni kopyala')}
        </Button>
        {order.can.send && (
          <Button variant={byMail ? 'outlined' : 'contained'} disabled={!m || mark.isPending || sending} onClick={() => mark.mutate(undefined, { onSuccess: () => onSent(t('Sipariş tedarikçiye gönderildi olarak işaretlendi.')) })}>
            {t('Gönderildi olarak işaretle')}
          </Button>
        )}
        {mail && order.can.email && (
          <Button variant="contained" disabled={!mail.enabled || !m || !to || sending} onClick={submit}>
            {again ? t('Yeniden gönder') : t('E-postayla gönder')}
          </Button>
        )}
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

function ReceiveDialog({ order: source, onClose, onDone }: { order: PurchaseOrder; onClose(): void; onDone(stockSkipped: boolean): void }) {
  const [order] = useState(source);
  const qc = useQueryClient();
  const [rows, setRows] = useState<ReceiveRow[]>(() =>
    defaultReceiptLines(order).map((l) => ({ orderLineId: l.orderLineId, qty: qtyInput(l.quantity), price: purchasePriceInput(l.unitPrice), lotNo: '', expiry: '' })),
  );
  const [day, setDay] = useState(order.receiptDay ?? todayKey());
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  // k4-muhasebe C6: sunucu son alış fiyatından sapan satırları 409 PRICE_DEVIATION ile döndürürse
  // satırlar gösterilir; kullanıcı onay kutusunu işaretleyip yeniden kaydeder.
  const [warning, setWarning] = useState<{ submitted: ReceiveRow[]; message: string; rows: ReceiveDeviation[] } | null>(null);
  // Beklerken satır düzenlendiyse önceki isteğin geç gelen uyarısı yeni fiyatı onaylatamaz.
  const deviation = warning?.submitted === rows ? warning : null;
  const [confirmDeviation, setConfirmDeviation] = useState(false);
  // Sunucu önce fazla miktarı, ardından fiyat farkını sorabilir.
  const [quantityWarning, setQuantityWarning] = useState<{ submitted: ReceiveRow[]; message: string; rows: QuantityDeviation[] } | null>(null);
  const surplus = quantityWarning?.submitted === rows ? quantityWarning : null;
  const [confirmQuantity, setConfirmQuantity] = useState(false);
  const save = usePurchaseMutation((api, body: unknown) => api.post<PurchaseOrder & { receipt: { stockSkipped: boolean } }>(`/purchasing/orders/${order.id}/receipts`, body));
  const set = (id: string, patch: Partial<ReceiveRow>) => {
    setRows((rs) => rs.map((r) => (r.orderLineId === id ? { ...r, ...patch } : r)));
    // Miktar ya da fiyat değişince eski uyarının onayı geçmez.
    setWarning(null);
    setConfirmDeviation(false);
    setQuantityWarning(null);
    setConfirmQuantity(false);
  };

  /** Teslim alınacak satırların fiyatı: elle yazılan, yoksa siparişteki. Fiyatı göremeyende boş kalır. */
  const effect: PriceEffectQuery = {
    businessId: order.businessId, entryDate: day, supplierId: order.supplier.id,
    lines: rows.flatMap((r) => {
      const l = order.lines.find((x) => x.id === r.orderLineId)!;
      const unitPrice = receiptPrice(l.unitPrice, r.price);
      return l.unitPrice !== null && unitPrice !== undefined && parseQty(r.qty) ? [{ productId: l.product.id, unitId: l.unit.id, unitPrice: unitPrice ?? l.unitPrice }] : [];
    }),
  };

  const submit = () => {
    setFormError(null);
    const lines = [];
    for (const r of rows) {
      const l = order.lines.find((x) => x.id === r.orderLineId)!;
      const qty = r.qty.trim() ? parseQty(r.qty) : 0;
      if (qty === null) return setFormError(t('{name}: miktar geçersiz.', { name: l.product.name }));
      if (!qty) continue;
      const unitPrice = receiptPrice(l.unitPrice, r.price);
      if (unitPrice === undefined) return setFormError(t('{name}: fiyat geçersiz.', { name: l.product.name }));
      if (l.product.trackLots && !r.lotNo.trim()) return setFormError(t('{name} parti takipli; parti numarasını yazın.', { name: l.product.name }));
      lines.push({ orderLineId: l.id, receivedBefore: l.receivedQuantity, quantity: qty, unitPrice, lotNo: l.product.trackLots ? r.lotNo.trim() : null, expiryDate: l.product.trackLots && r.expiry ? r.expiry : null });
    }
    if (!lines.length) return setFormError(t('Teslim alınan en az bir satır girin.'));
    if (save.isPending || (surplus && !confirmQuantity)) return;
    if (deviation && !confirmDeviation) return setFormError(t('Fiyat sapmasını onaylamak için kutuyu işaretleyin ya da fiyatı düzeltin.'));
    save.mutate(
      {
        receiptDate: day, note: note.trim() || null, lines,
        ...(deviation && confirmDeviation ? { confirmPriceDeviation: true } : {}),
        ...(surplus && confirmQuantity ? { confirmQuantityDeviation: true } : {}),
      },
      {
        onSuccess: (res) => onDone(!!res.receipt?.stockSkipped),
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'QUANTITY_DEVIATION') {
            const d = err.details as { deviations?: QuantityDeviation[] } | undefined;
            save.reset();
            setConfirmQuantity(false);
            setQuantityWarning({ submitted: rows, message: err.message, rows: d?.deviations ?? [] });
          } else if (err instanceof ApiError && err.code === 'PRICE_DEVIATION') {
            const d = err.details as { deviations?: ReceiveDeviation[] } | undefined;
            save.reset();
            setConfirmDeviation(false);
            setWarning({ submitted: rows, message: err.message, rows: d?.deviations ?? [] });
          } else if (err instanceof ApiError && err.status === 409) {
            for (const k of PURCHASE_INVALIDATE) void qc.invalidateQueries({ queryKey: [k] });
          }
        },
      },
    );
  };

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('Teslim al:')}{' '}{order.no}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Her satırda kalan miktar hazır yazılı; gelmeyen ürünü 0 yapın. Teslim, {depo} deposuna stok girişi olarak yazılır.', { depo: order.warehouse.name })}
          </Typography>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 2fr' } }}>
            <DayField label={t('Teslim tarihi')} value={day} onChange={setDay} min={order.orderDate} max={todayKey()} required />
            <TextField size="small" label={t('Not (irsaliye no vb.)')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
          </Box>
          <Divider />
          {order.lines.map((l) => {
            const r = rows.find((x) => x.orderLineId === l.id)!;
            const qty = parseQty(r.qty);
            const over = qty !== null && qty > l.remaining + 1e-9;
            const enteredPrice = receiptPrice(l.unitPrice, r.price);
            return (
              <Box key={l.id} role="group" aria-label={t('{name} teslimi', { name: l.product.name })}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {l.product.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                  {t('Sipariş {siparis} · teslim alınan {alinan} · kalan {kalan}', { siparis: fmtQty(l.quantity), alinan: fmtQty(l.receivedQuantity), kalan: fmtQty(l.remaining) })} {l.unit.abbreviation}
                </Typography>
                <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: `repeat(${2 + (l.product.trackLots ? 2 : 0)}, 1fr)` } }}>
                  <QtyField label={t('{name} alınan miktar', { name: l.product.name })} value={r.qty} onChange={(v) => set(l.id, { qty: v })} unit={l.unit.abbreviation} error={over} helperText={over ? t('Siparişten fazla') : undefined} />
                  {l.unitPrice !== null && (
                    <MoneyField label={t('{name} birim fiyat', { name: l.product.name })} value={r.price} onChange={(v) => set(l.id, { price: v })}
                      error={enteredPrice === undefined}
                      placeholder={purchasePriceInput(l.unitPrice)}
                      helperText={enteredPrice === undefined ? t('TL fiyatını en fazla iki ondalık hane ile girin.')
                        : enteredPrice !== null ? t('Sipariş fiyatından farklı')
                        : !r.price.trim() ? t('Sipariş fiyatı') + ' · ' + purchasePriceText(l.unitPrice) : undefined}
                    />
                  )}
                  {l.product.trackLots && (
                    <>
                      <TextField size="small" label={t('{name} parti no', { name: l.product.name })} value={r.lotNo} onChange={(e) => set(l.id, { lotNo: e.target.value })} slotProps={{ htmlInput: { maxLength: 60 } }} required />
                      <DayField label={t('{name} son kullanma', { name: l.product.name })} value={r.expiry} onChange={(v) => set(l.id, { expiry: v })} />
                    </>
                  )}
                </Box>
              </Box>
            );
          })}
          {day && !deviation && <PriceEffect query={effect} />}
          {surplus && (
            <Alert severity="warning" role="group" aria-label={t('Fazla teslim')}>
              <Typography variant="body2" sx={{ mb: 0.5 }}>{surplus.message}</Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }}>
                {surplus.rows.map(r => (
                  <Typography key={r.orderLineId} component="li" variant="body2">
                    {t('{name} · Sipariş {ordered}, toplam teslim {received} {unit} · Fazla {excess} {unit} ({pct}), sınır {limit}', {
                      name: r.name, ordered: fmtQty(r.ordered), received: fmtQty(r.received), unit: r.unit,
                      excess: fmtQty(r.excess), pct: '%' + fmtQty(r.changePct), limit: '%' + fmtQty(r.threshold),
                    })}
                  </Typography>
                ))}
              </Stack>
              <FormControlLabel
                sx={{ mt: 0.5 }}
                control={<Checkbox checked={confirmQuantity} onChange={e => setConfirmQuantity(e.target.checked)} />}
                label={t('Fazla teslim alınan miktarı onaylıyorum')}
              />
            </Alert>
          )}
          {deviation && (
            <Alert severity="warning" role="group" aria-label={t('Fiyat sapması')}>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                {deviation.message}
              </Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }} aria-label={t('Sapan satırlar')}>
                {deviation.rows.map((r, index) => (
                  <Typography key={`${index}-${r.productId}`} component="li" variant="body2">
                    {r.lastCost == null || r.newCost == null || r.pct == null ? (
                      <>{r.name} · {purchasePriceText(r.newCost)} / {r.unit}</>
                    ) : t('{name}: son alış {last} / {unit}, girilen {next} / {unit} ({pct})', {
                      name: r.name,
                      last: purchasePriceText(r.lastCost),
                      next: purchasePriceText(r.newCost),
                      unit: r.unit,
                      pct: `${r.pct > 0 ? signMark('+') : ''}%${fmtQty(r.pct)}`,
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
          {day && deviation && <PriceEffect query={effect} show />}
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={save.isPending} onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" color="success" onClick={submit} disabled={save.isPending || (save.error instanceof ApiError && save.error.status === 409) || (!!surplus && !confirmQuantity) || (!!deviation && !confirmDeviation)}>
          {t('Teslimi kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface QuantityDeviation {
  orderLineId: string;
  name: string;
  unit: string;
  ordered: number;
  received: number;
  excess: number;
  changePct: number;
  threshold: number;
}

/** Sunucunun döndürdüğü fiyat sapması satırı (stok birimi başına kuruş); stok girişiyle aynı biçim. */
interface ReceiveDeviation {
  line: number | null;
  productId: string;
  name: string;
  unit: string;
  lastCost: number | null;
  newCost: number | null;
  pct: number | null;
}

// ---------------------------------------------------------------------------
// Fatura eşleme
// ---------------------------------------------------------------------------

export function FlagChips({ flags }: { flags: CompareRow['flags'] }) {
  if (!flags.length) return <Chip size="small" color="success" variant="outlined" label={t('Uyumlu')} />;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      {flags.map((f) => (
        <Chip key={f} size="small" color={FLAG_LABEL[f].tone} label={t(FLAG_LABEL[f].label)} />
      ))}
    </Stack>
  );
}

const compareColumns: Column<CompareRow>[] = [
  { id: 'name', header: tx('Ürün'), primary: true, cell: (r) => r.name },
  { id: 'flags', header: tx('Fark'), primary: true, cell: (r) => <FlagChips flags={r.flags} /> },
  { id: 'ordered', header: tx('Sipariş'), align: 'right', cell: (r) => `${fmtQty(r.ordered)} ${r.unit}`.trim() },
  { id: 'received', header: tx('Teslim|stok'), align: 'right', cell: (r) => `${fmtQty(r.received)} ${r.unit}`.trim() },
  { id: 'invoiced', header: tx('Fatura'), align: 'right', cell: (r) => `${fmtQty(r.invoiced)} ${r.unit}`.trim() },
  { id: 'orderPrice', header: tx('Sipariş fiyatı'), align: 'right', cell: (r) => purchasePriceText(r.orderPrice) },
  { id: 'invoicePrice', header: tx('Fatura fiyatı'), align: 'right', cell: (r) => purchasePriceText(r.invoicePrice) },
  { id: 'priceDiff', header: tx('Fiyat sapması'), align: 'right', cell: (r) => permilleText(r.priceDiffPermille) },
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
    <Card variant="outlined" sx={{ p: 1.5 }} component="section" aria-label={t('Fatura {documentNo}', { documentNo: c.documentNo })}>
      <Stack spacing={1}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {t('Fatura')}{' '}{c.documentNo} · {fmtDate(c.documentDate)} · {fmtMoney(c.total)}
            </Typography>
            <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
              <Chip size="small" color={c.score >= 80 ? 'success' : c.score >= 50 ? 'warning' : 'default'} label={t('Uyum puanı {score}', { score: c.score })} />
              <Chip size="small" variant="outlined" label={t('Kalem kapsaması {rateText}', { rateText: rateText(c.coverage) })} />
              {!c.sameBranch && <Chip size="small" variant="outlined" label={t('Başka şubenin faturası')} />}
              {c.quantityDiff && <Chip size="small" color="warning" label={t('Miktar farkı')} />}
              {c.priceDiff && <Chip size="small" color="error" label={t('Fiyat farkı')} />}
              {!diff && <Chip size="small" color="success" variant="outlined" label={t('Fark yok')} />}
            </Stack>
          </Box>
          <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? t('Karşılaştırmayı gizle') : t('Satır karşılaştırması')}
          </Button>
        </Stack>
        {open && <ComparisonTable label={t('{documentNo} karşılaştırması', { documentNo: c.documentNo })} cmp={c} />}
        <TextField
          size="small"
          label={t('{documentNo} eşleme notu', { documentNo: c.documentNo })}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required={needNote}
          helperText={needNote ? t('Faturada miktar ya da fiyat farkı var; nedenini yazın (ör. eksik teslim, fiyat artışı).') : t('İsteğe bağlı')}
          multiline
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
        <ErrorAlert error={match.error} />
        <Box>
          <Button
            variant="contained"
            size="small"
            disabled={match.isPending || (needNote && !note.trim())}
            aria-label={t('{documentNo} faturasını eşle', { documentNo: c.documentNo })}
            onClick={() =>
              match.mutate(
                { invoiceId: c.invoiceId, note: note.trim() || null },
                {
                  onSuccess: (res) =>
                    onNotice(
                      res.match.stockEntryCancelled
                        ? t('Fatura {documentNo} eşlendi. Mal teslimle stoğa girdiği için faturanın mükerrer stok girişi iptal edildi.', { documentNo: c.documentNo })
                        : t('Fatura {documentNo} eşlendi.', { documentNo: c.documentNo }),
                    ),
                },
              )
            }
          >
            {t('Eşle')}
          </Button>
        </Box>
      </Stack>
    </Card>
  );
}

function MatchSection({ order, onNotice }: { order: PurchaseOrder; onNotice(text: string): void }) {
  const q = useMatchCandidates(order.id, true);
  return (
    <Box component="section" aria-label={t('Fatura eşleme adayları')}>
      <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
        {t('Fatura eşleme adayları')}
      </Typography>
      {q.isPending ? (
        <Loading label={t('Faturalar aranıyor')} rows={2} />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.items.length ? (
        <Alert severity="info">
          {t('{tedarikci} tedarikçisinden, sipariş tarihinden en çok 15 gün önce başlayan ve henüz eşlenmemiş, bu siparişin ürünlerini içeren alış faturası yok.', { tedarikci: order.supplier.name })}
        </Alert>
      ) : (
        <Stack spacing={1}>
          <Typography variant="caption" color="text.secondary">
            {t('Fiyat toleransı {oran}; üstündeki sapmalar fiyat farkı sayılır.', { oran: permilleText(q.data.tolerance).replace('+', '±') })}
          </Typography>
          {q.data.items.map((c) => (
            <CandidateCard key={c.invoiceId} order={order} c={c} onNotice={onNotice} />
          ))}
        </Stack>
      )}
    </Box>
  );
}
