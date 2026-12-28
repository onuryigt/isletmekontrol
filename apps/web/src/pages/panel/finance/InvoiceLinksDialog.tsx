/**
 * Alış faturasının kalemlerini siparişlere bağlar. Bir fatura birden çok
 * siparişe, bir sipariş birden çok faturaya bölünebilir. Kaydetmek bağların
 * tamamını yazar; bu yüzden pencere açıldığında okunan sürüm geri gönderilir.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Link, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';
import { draftOf, draftQty, INVOICE_LINKS_INVALIDATE, type InvoiceLinkLine, type InvoiceLinks, type LinkDraft, lineTotal, linkKey, linksBody, orderRowsOf, spread, useInvoiceLinks } from '../../../lib/invoiceLinks';
import { PURCHASING_PATH } from '../../../lib/purchasing';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty } from '../../../lib/stock';

const FIRST_ROWS = 5;
const orderPath = (id: string) => `${PURCHASING_PATH}?sekme=siparisler&siparis=${id}`;

function diffText(permille: number | null): string | null {
  if (!permille) return null;
  const oran = fmtNumber(Math.abs(permille) / 10);
  return permille > 0 ? t('Fatura fiyatı siparişten %{oran} yüksek.', { oran }) : t('Fatura fiyatı siparişten %{oran} düşük.', { oran });
}

function LineSection({ data, line, draft, disabled, onChange }: { data: InvoiceLinks; line: InvoiceLinkLine; draft: LinkDraft; disabled: boolean; onChange(key: string, value: string): void }) {
  const [all, setAll] = useState(false);
  const rows = orderRowsOf(data, line);
  const total = lineTotal(draft, line.id);
  const over = total > line.quantity;
  // Bağlı ya da miktar yazılmış satır "daha fazla" altında kalmaz.
  const shown = rows.filter((r, i) => all || i < FIRST_ROWS || !!draft[linkKey(line.id, r.ol.id)]?.trim());
  return (
    <Box component="section" aria-label={line.name} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
        {line.name}
      </Typography>
      {line.linkable && (
        <Typography variant="body2" color={over ? 'error' : 'text.secondary'} role={over ? 'alert' : undefined}>
          {over
            ? t('Faturada {miktar} {birim} var, {bagli} {birim} yazdınız.', { miktar: fmtQty(line.quantity), bagli: fmtQty(total), birim: line.unit })
            : t('Faturada {miktar} {birim}, bağlanan {bagli} {birim}, kalan {kalan} {birim}', { miktar: fmtQty(line.quantity), bagli: fmtQty(total), kalan: fmtQty(Math.round((line.quantity - total) * 10_000) / 10_000), birim: line.unit })}
        </Typography>
      )}
      {!line.linkable ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bu kalem stok kartına bağlı değil. Bağlamak için önce faturayı düzenleyip kartını seçin.')}
        </Typography>
      ) : !rows.length ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bu ürün için bu tedarikçiye verilmiş, bağlanabilecek sipariş yok.')}
        </Typography>
      ) : (
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          {shown.map(({ order, ol }) => {
            const key = linkKey(line.id, ol.id);
            const qty = draftQty(draft[key]);
            const tooMuch = qty !== null && ol.unit === line.unit && qty > ol.available;
            const saved = data.links.find((l) => l.invoiceLineId === line.id && l.orderLineId === ol.id);
            const diff = saved ? diffText(saved.priceDiffPermille) : null;
            return (
              <Stack key={ol.id} direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 2 }} alignItems={{ sm: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography variant="body2">
                    <Link component={RouterLink} to={orderPath(order.id)} target="_blank" rel="noopener" sx={{ fontWeight: 600 }}>
                      {order.no}
                    </Link>
                    {` · ${fmtDate(order.orderDate)} · ${order.branch.name}`}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t('Sipariş {siparis}, teslim alınan {alinan}, bağlanabilir {bos} {birim}', { siparis: fmtQty(ol.ordered), alinan: fmtQty(ol.received), bos: fmtQty(ol.available), birim: ol.unit })}
                    {ol.unitPrice !== null && ` · ${fmtMoney(ol.unitPrice)}/${ol.unit}`}
                  </Typography>
                  {diff && (
                    <Typography variant="body2" color="text.secondary">
                      {diff}
                    </Typography>
                  )}
                </Box>
                <TextField
                  size="small"
                  label={t('Miktar')}
                  value={draft[key] ?? ''}
                  onChange={(e) => onChange(key, e.target.value)}
                  disabled={disabled}
                  error={qty === null || tooMuch}
                  helperText={qty === null ? t('Miktarı sayıyla yazın.') : tooMuch ? t('En çok {miktar} {birim}', { miktar: fmtQty(ol.available), birim: ol.unit }) : undefined}
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14, 'aria-label': t('{urun}, {siparis}: bağlanacak miktar', { urun: line.name, siparis: order.no }) }, input: { endAdornment: <InputAdornment position="end">{line.unit}</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 170 }, flexShrink: 0, '& .MuiInputBase-root': { minHeight: 44 } }}
                />
              </Stack>
            );
          })}
          {shown.length < rows.length && (
            <Button onClick={() => setAll(true)} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              {t('Öteki siparişleri göster ({sayi})', { sayi: rows.length - shown.length })}
            </Button>
          )}
        </Stack>
      )}
    </Box>
  );
}

type Difference = { invoiceLineId: string; orderLineId: string; priceDiffPermille: number };

function Editor({ data, onReload, onClose }: { data: InvoiceLinks; onReload(): void; onClose(): void }) {
  const [draft, setDraft] = useState<LinkDraft>(() => draftOf(data));
  const [note, setNote] = useState(() => data.links.find((l) => l.note)?.note ?? '');
  const save = useAccountMutation(
    (api, confirm: boolean) => api.put<InvoiceLinks>(`/purchasing/invoices/${data.invoice.id}/links`, { revision: data.revision, note: note.trim() || null, links: linksBody(draft), ...(confirm ? { confirm } : {}) }),
    INVOICE_LINKS_INVALIDATE,
  );
  const change = (next: LinkDraft) => {
    // Stok uyarısının onayı yalnız görülen miktarlar içindir.
    save.reset();
    setDraft(next);
  };
  const error = save.error instanceof ApiError ? save.error : null;
  const warnsStock = error?.code === 'UNLINK_STOCK_WARNING';
  const needsNote = error?.code === 'DIFF_NOTE_REQUIRED';
  const stale = error?.status === 409 && !error.code;
  const differences = (needsNote && (error.details as { differences?: Difference[] })?.differences) || [];
  const readOnly = !!data.wholeMatch || data.hasHiddenLinks || data.invoice.status === 'CANCELLED' || data.invoice.status === 'REJECTED';
  const spreadable = spread(data, draft);
  const canSpread = Object.keys(spreadable).some((k) => spreadable[k] !== draft[k]);
  const written = (d: LinkDraft) => linksBody(d).map((l) => `${linkKey(l.invoiceLineId, l.orderLineId)}=${l.quantity}`).sort().join();
  const dirty = written(draft) !== written(draftOf(data)) || note.trim() !== (data.links.find((l) => l.note)?.note ?? '');
  const invalid = Object.values(draft).some((v) => draftQty(v) === null) || data.lines.some((l) => lineTotal(draft, l.id) > l.quantity);
  const lineName = (d: Difference) => {
    const line = data.lines.find((l) => l.id === d.invoiceLineId)?.name ?? '';
    const no = data.orders.find((o) => o.lines.some((l) => l.id === d.orderLineId))?.no ?? '';
    return `${line} · ${no}: ${diffText(d.priceDiffPermille) ?? ''}`;
  };
  return (
    <>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {`${data.invoice.partyName} · ${fmtDate(data.invoice.documentDate)}`}
            <br />
            {t('Bağlanan mal stoğa bir kez girer: teslim alındıysa faturanın onayıyla yeniden yazılmaz.')}
          </Typography>
          {data.wholeMatch && (
            <Alert severity="info">
              {t('Bu fatura bütün olarak {no} siparişiyle eşli. Satır satır bağlamak için önce siparişte o eşlemeyi kaldırın.', { no: data.wholeMatch.orderNo })}{' '}
              <Link component={RouterLink} to={orderPath(data.wholeMatch.orderId)}>
                {t('Siparişi aç')}
              </Link>
            </Alert>
          )}
          {data.hasHiddenLinks && <Alert severity="info">{t('Bu fatura, görme yetkiniz olmayan bir siparişe de bağlı. Bağları o şubeyi de yöneten biri değiştirebilir.')}</Alert>}
          {!readOnly && canSpread && (
            <Box>
              <Button variant="outlined" sx={{ minHeight: 44 }} disabled={save.isPending} onClick={() => change(spreadable)}>
                {t('Kalan miktarı siparişlere dağıt')}
              </Button>
            </Box>
          )}
          {data.lines.map((l) => (
            <LineSection key={l.id} data={data} line={l} draft={draft} disabled={readOnly || save.isPending} onChange={(k, v) => change({ ...draft, [k]: v })} />
          ))}
          {!readOnly && (
            <TextField
              label={t('Not')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={save.isPending}
              required={needsNote}
              error={needsNote && !note.trim()}
              helperText={t('Fiyat siparişten farklıysa nedenini yazın.')}
              fullWidth
              multiline
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
          )}
          {warnsStock ? <Alert severity="warning">{error.message}</Alert> : <ErrorAlert error={save.error} />}
          {differences.length > 0 && (
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {differences.map((d) => (
                <Typography component="li" variant="body2" key={d.invoiceLineId + d.orderLineId} sx={{ overflowWrap: 'anywhere' }}>
                  {lineName(d)}
                </Typography>
              ))}
            </Box>
          )}
          {stale && (
            <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={onReload}>
              {t('Güncel bağları yükle')}
            </Button>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>
          {readOnly ? t('Kapat') : t('Vazgeç')}
        </Button>
        {!readOnly && (
          <Button variant="contained" color={warnsStock ? 'warning' : 'primary'} disabled={save.isPending || !dirty || invalid || stale || (needsNote && !note.trim())} onClick={() => save.mutate(warnsStock, { onSuccess: onClose })}>
            {warnsStock ? t('Yine de kaydet') : t('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </>
  );
}

export function InvoiceLinksDialog({ invoiceId, documentNo, onClose }: { invoiceId: string; documentNo: string; onClose(): void }) {
  const q = useInvoiceLinks(invoiceId);
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  // Yazarken gelen yenileme formu değiştirmesin: form yalnız "güncel bağları yükle" ile baştan kurulur.
  const [round, setRound] = useState(0);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={fullScreen} aria-labelledby="invoice-links-title">
      <DialogTitle id="invoice-links-title" sx={{ overflowWrap: 'anywhere' }}>
        {t('{no}: siparişe bağla', { no: documentNo })}
      </DialogTitle>
      {q.data && !(q.isFetching && !q.isFetchedAfterMount) ? (
        <Editor key={round} data={q.data} onReload={() => void q.refetch().then((r) => r.isSuccess && setRound((n) => n + 1))} onClose={onClose} />
      ) : (
        <>
          <DialogContent>{q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Loading />}</DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Kapat')}</Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
