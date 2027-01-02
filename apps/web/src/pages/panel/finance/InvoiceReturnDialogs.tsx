/**
 * Asıl faturadan iade: kalan miktarlar sunucudan gelir, iade belgesi kişinin
 * yazdığı numarayla taslak ya da onaya gönderilmiş olarak açılır. Elle
 * girilmiş iade de asıl faturasına buradan bağlanır.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { kurusOf } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { estimate, RETURN_BLOCKED, type Returnable, useReturnable } from '../../../lib/invoiceReturns';
import { type InvoiceDetail, LEDGER_INVALIDATE, parseQty, qtyInput, useInvoices } from '../../../lib/ledger';
import { useAccountMutation, useReportBusy } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';
import { DayField, MoneyField } from './common';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function ReturnForm({ data, onClose, onCreated, onReload, onBusy }: { data: Returnable; onClose(): void; onCreated(id: string): void; onReload(): void; onBusy(busy: boolean): void }) {
  const [all, setAll] = useState(true);
  const [documentNo, setDocumentNo] = useState('');
  const [documentDate, setDocumentDate] = useState(today);
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [shipping, setShipping] = useState('');
  const [error, setError] = useState<string | null>(null);
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => safe.post<InvoiceDetail>(api, `/finance/invoices/${data.invoiceId}/returns`, body), LEDGER_INVALIDATE);
  useReportBusy(save.isPending, onBusy);
  const open = data.lines.filter((l) => l.remainingQuantity > 0);
  const quantities = Object.fromEntries(open.map((l) => [l.lineId, parseQty(qty[l.lineId] ?? '') ?? 0]));
  const shippingK = kurusOf(shipping) ?? 0;
  const submit = (send: boolean) => {
    if (!documentNo.trim()) return setError(t('İade faturasının numarasını yazın.'));
    if (!documentDate || documentDate < data.documentDate) return setError(t('İade tarihi asıl faturadan önce olamaz.'));
    const body: Record<string, unknown> = { documentNo: documentNo.trim(), documentDate, description: description.trim() || null, expectedTotal: data.remainingTotal, submit: send };
    if (all) body.all = true;
    else {
      for (const l of open) {
        const text = (qty[l.lineId] ?? '').trim();
        const n = parseQty(text);
        if (text && n === null && !/^0+([.,]0+)?$/.test(text)) return setError(t('{urun}: miktar geçersiz.', { urun: l.productName }));
        if (n !== null && n > l.remainingQuantity) return setError(t('{urun}: en çok {n} {birim} iade edilebilir.', { urun: l.productName, n: qtyInput(l.remainingQuantity), birim: l.unit }));
      }
      if (shipping.trim() && kurusOf(shipping) === null) return setError(t('Kargo tutarı geçersiz.'));
      if (shippingK > data.remainingShipping) return setError(t('Kargo için en çok {tutar} iade edilebilir.', { tutar: fmtMoney(data.remainingShipping) }));
      const lines = open.filter((l) => quantities[l.lineId]).map((l) => ({ lineId: l.lineId, quantity: quantities[l.lineId] }));
      if (!lines.length && !shippingK) return setError(t('İade edilecek miktarı yazın.'));
      if (lines.length) body.lines = lines;
      if (shippingK) body.shipping = shippingK;
    }
    setError(null);
    save.mutate(body, { onSuccess: (r) => onCreated(r.id) });
  };
  const stale = save.error instanceof ApiError && ['RETURN_CHANGED', 'RETURN_EXCEEDS', 'RETURN_NOTHING_LEFT'].includes(save.error.code ?? '');
  return (
    <>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {[data.partyName, fmtDate(data.documentDate), t('iade edilebilir {tutar}', { tutar: fmtMoney(data.remainingTotal) })].filter(Boolean).join(' · ')}
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('İade faturası no')} value={documentNo} onChange={(e) => setDocumentNo(e.target.value)} required fullWidth disabled={save.isPending} slotProps={{ htmlInput: { maxLength: 60 } }} />
            <DayField label={t('İade tarihi')} value={documentDate} onChange={setDocumentDate} />
          </Stack>
          <RadioGroup value={all ? 'all' : 'some'} onChange={(e) => setAll(e.target.value === 'all')} aria-label={t('Ne iade ediliyor')}>
            <FormControlLabel value="all" control={<Radio />} disabled={save.isPending} label={t('Kalanın tamamı')} />
            <FormControlLabel value="some" control={<Radio />} disabled={save.isPending} label={t('Seçtiğim miktarlar')} />
          </RadioGroup>
          {!all && (
            <Stack spacing={1.5}>
              {data.lines.map((l) => (
                <Stack key={l.lineId} direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                      {l.productName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {l.remainingQuantity ? t('Kalan {n} {birim}', { n: qtyInput(l.remainingQuantity), birim: l.unit }) : t('Tamamı iade edildi')}
                      {l.pendingQuantity > 0 && ` · ${t('onay bekleyen iadede {n}', { n: qtyInput(l.pendingQuantity) })}`}
                    </Typography>
                  </Box>
                  {l.remainingQuantity > 0 && (
                    <TextField
                      label={t('İade miktarı')}
                      value={qty[l.lineId] ?? ''}
                      onChange={(e) => setQty((x) => ({ ...x, [l.lineId]: e.target.value }))}
                      disabled={save.isPending}
                      sx={{ width: 130, flexShrink: 0 }}
                      slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': t('{urun}: iade miktarı', { urun: l.productName }) } }}
                    />
                  )}
                </Stack>
              ))}
              {data.remainingShipping > 0 && <MoneyField label={t('Kargo iadesi (KDV hariç, en çok {tutar})', { tutar: fmtMoney(data.remainingShipping) })} value={shipping} onChange={setShipping} />}
              <Typography variant="body2" role="status">
                {t('Yaklaşık iade tutarı: {tutar}. Kesin tutar kaydedince hesaplanır.', { tutar: fmtMoney(estimate(data, quantities, shippingK)) })}
              </Typography>
            </Stack>
          )}
          <TextField label={t('Açıklama')} value={description} onChange={(e) => setDescription(e.target.value)} disabled={save.isPending} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <Typography variant="body2" color="text.secondary">
            {t('İade onaylanana kadar cari bakiyesi ve stok değişmez.')}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
          {stale && (
            <Button variant="outlined" onClick={onReload} sx={{ alignSelf: 'flex-start' }}>
              {t('Güncel kalanı getir')}
            </Button>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        <Button onClick={onClose} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button onClick={() => submit(false)} disabled={save.isPending}>
          {t('Taslak kaydet')}
        </Button>
        <Button variant="contained" onClick={() => submit(true)} disabled={save.isPending}>
          {t('Onaya gönder')}
        </Button>
      </DialogActions>
    </>
  );
}

export function InvoiceReturnDialog({ invoiceId, documentNo, onClose, onCreated }: { invoiceId: string; documentNo: string; onClose(): void; onCreated(id: string): void }) {
  const q = useReturnable(invoiceId);
  const d = q.data;
  const [busy, setBusy] = useState(false);
  // Açılınca güncel kalan beklenir; form açıldıktan sonra arkadaki yenileme yazılanı ve istek kimliğini silmez.
  const [shown, setShown] = useState(false);
  const ready = d?.canReturn && (shown || !q.isFetching);
  if (ready && !shown) setShown(true);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="return-title">
      <DialogTitle id="return-title" sx={{ overflowWrap: 'anywhere' }}>
        {t('{belge}: iade aç', { belge: documentNo })}
      </DialogTitle>
      {ready ? (
        <ReturnForm data={d} onClose={onClose} onCreated={onCreated} onReload={() => {
          void q.refetch();
          setShown(false);
        }} onBusy={setBusy} />
      ) : (
        <>
          <DialogContent>
            {q.isFetching ? <Loading rows={3} /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Alert severity="info">{d?.blockedReason ? t(RETURN_BLOCKED[d.blockedReason]) : d?.state === 'FULL' ? t('Bu faturada iade edilecek bir şey kalmadı.') : t('Bu şubede iade açma yetkiniz yok.')}</Alert>}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Kapat')}</Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}

/** Elle girilmiş iadeyi asıl faturasına bağlar; açık tutar o faturadan düşer. */
export function LinkReturnDialog({ invoice, onClose }: { invoice: InvoiceDetail; onClose(): void }) {
  const list = useInvoices({ branchId: invoice.branchId, kind: invoice.kind, partyId: invoice.partyId ?? '', status: 'APPROVED', to: invoice.documentDate });
  const [originalId, setOriginalId] = useState('');
  const [lines, setLines] = useState<Record<string, string>>({});
  const original = useReturnable(originalId || null);
  const link = useAccountMutation((api, body: object) => api.put(`/finance/invoices/${invoice.id}/return-of`, body), LEDGER_INVALIDATE);
  const options = (list.data?.items ?? []).filter((i) => !i.isReturn && i.returnState !== 'FULL');
  // Kalemler çoğu zaman kendiliğinden eşleşir; yalnız bulunamayan olunca elle seçtirilir.
  const manual = link.error instanceof ApiError && link.error.code === 'RETURN_LINE_NOT_FOUND';
  const [pick, setPick] = useState(false);
  const showLines = pick || manual;
  const submit = () => {
    const chosen = Object.entries(lines).filter(([, lineId]) => lineId).map(([returnLineId, lineId]) => ({ returnLineId, lineId }));
    link.mutate({ invoiceId: originalId, ...(chosen.length ? { lines: chosen } : {}) }, { onSuccess: onClose, onError: () => setPick(true) });
  };
  return (
    <Dialog open onClose={link.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="link-return-title">
      <DialogTitle id="link-return-title">{t('Asıl faturaya bağla')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {list.isPending ? (
            <Loading rows={2} />
          ) : list.isError ? (
            <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
          ) : !options.length ? (
            <Alert severity="info">{t('Bu carinin iade tarihinden önceki onaylı faturası yok.')}</Alert>
          ) : (
            <TextField
              select
              label={t('Asıl fatura')}
              value={originalId}
              disabled={link.isPending}
              onChange={(e) => {
                link.reset();
                setLines({});
                setPick(false);
                setOriginalId(e.target.value);
              }}
            >
              {options.map((i) => (
                <MenuItem key={i.id} value={i.id} sx={{ whiteSpace: 'normal' }}>
                  {i.documentNo} · {fmtDate(i.documentDate)} · {fmtMoney(i.grandTotal)}
                </MenuItem>
              ))}
            </TextField>
          )}
          {showLines &&
            original.data &&
            invoice.lines.map((l) => (
              <TextField key={l.id} select label={t('{urun}: asıl faturadaki kalem', { urun: l.productName })} value={lines[l.id] ?? ''} onChange={(e) => setLines((x) => ({ ...x, [l.id]: e.target.value }))} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{t('Kendiliğinden bulunsun')}</MenuItem>
                {original.data.lines.map((o) => (
                  <MenuItem key={o.lineId} value={o.lineId}>
                    {o.productName} · {t('Kalan {n} {birim}', { n: qtyInput(o.remainingQuantity), birim: o.unit })}
                  </MenuItem>
                ))}
              </TextField>
            ))}
          <ErrorAlert error={link.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={link.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={submit} disabled={!originalId || link.isPending}>
          {t('Bağla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
