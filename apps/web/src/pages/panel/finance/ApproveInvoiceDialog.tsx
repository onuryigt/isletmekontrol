/**
 * Fatura onayı (u-muhasebe A8): alış faturasında son alış fiyatından eşiği
 * aşan kalemler onay ekranında listelenir; onaylayan "gördüm" demeden sunucu
 * onaylamaz (409 PRICE_DEVIATION). Tedarikçi anlaşmasından pahalı kalemler de aynı
 * pencerede sorulur (409 AGREEMENT_PRICE_EXCEEDED).
 */
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { usePriceDeviations } from '../../../lib/controls';
import { fmtDate, fmtMoney, fmtNumber, fmtSignedPct } from '../../../lib/format';
import { type AgreementWarning, type OpenOrderWarning, qtyInput } from '../../../lib/ledger';
import { purchasePriceText } from '../purchasing/purchasePrice';
import { t } from '../../../i18n';

export function ApproveInvoiceDialog(props: {
  open: boolean;
  invoiceId: string;
  purchase: boolean;
  text: string;
  /** Teslim bekleyen sipariş; alan yoksa sunucu sormaz (eski sunucu). */
  openOrders?: OpenOrderWarning | null;
  /** Anlaşmadan pahalı kalemler; alan yoksa sunucu sormaz (eski sunucu). */
  agreement?: AgreementWarning[];
  busy?: boolean;
  error?: unknown;
  onConfirm(acknowledgePriceDeviation: boolean, confirmOpenOrder: boolean, confirmAgreementPrice: boolean): void;
  onClose(): void;
}) {
  const dev = usePriceDeviations(props.invoiceId, props.open && props.purchase);
  const orders = props.openOrders?.orders ?? [];
  const items = dev.data?.items ?? [];
  const agreement = props.agreement ?? [];
  const needsAck = items.length > 0;
  // Onay yalnız ekranda görülen liste içindir: liste değişince ya da pencere yeniden açılınca işaret kalkar.
  const ordersKey = orders.map((o) => o.id).sort().join();
  const itemsKey = items.map((d) => `${d.lineId}:${d.previousUnitNet}:${d.unitNet}`).sort().join();
  const agreementKey = agreement.map((a) => `${a.lineId}:${a.unitNet}:${a.agreedUnitPrice}`).sort().join();
  const [agreementSeenKey, setAgreementSeenKey] = useState('');
  const agreementSeen = agreement.length > 0 && agreementSeenKey === agreementKey;
  const [seenKey, setSeenKey] = useState('');
  const [separateKey, setSeparateKey] = useState('');
  const seen = needsAck && seenKey === itemsKey;
  const separate = orders.length > 0 && separateKey === ordersKey;
  useEffect(() => {
    if (props.open) return;
    setSeenKey('');
    setSeparateKey('');
    setAgreementSeenKey('');
  }, [props.open]);
  return (
    <Dialog open={props.open} onClose={props.busy ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Belge onaylansın mı?')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={props.error} />
        <DialogContentText>{props.text}</DialogContentText>
        {orders.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }} aria-label={t('Teslim bekleyen sipariş')}>
            <Typography variant="body2" fontWeight={600}>
              {t('Bu mal için teslim bekleyen sipariş var. Hem fatura onaylanır hem sipariş teslim alınırsa stok iki kez artar.')}
            </Typography>
            <Stack component="ul" sx={{ pl: 2, my: 1 }} spacing={0.5}>
              {orders.map((o) => (
                <li key={o.id}>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {o.no} · {o.supplier.name} · {fmtDate(o.orderDate)}
                    {o.lines && ` · ${o.lines.filter((l) => l.entering || o.lines!.every((x) => !x.entering)).map((l) => t('{urun}: {n} {birim} bekliyor', { urun: l.product.name, n: qtyInput(l.remaining), birim: l.unit })).join(', ')}`}
                  </Typography>
                </li>
              ))}
            </Stack>
            <Typography variant="body2">{t('Aynı malsa önce faturayı siparişe bağlayın.')}</Typography>
            <FormControlLabel control={<Checkbox checked={separate} onChange={(e) => setSeparateKey(e.target.checked ? ordersKey : '')} />} label={t('Bu ayrı bir mal, yine de onaylıyorum')} />
          </Alert>
        )}
        {needsAck && (
          <Alert severity="warning" sx={{ mt: 2 }} aria-label={t('Fiyat sapması')}>
            <Typography variant="body2" fontWeight={600}>
              {t('{n} kalemin fiyatı son alıştan %{esik} ya da daha fazla sapıyor', { n: items.length, esik: dev.data?.threshold ?? '' })}
            </Typography>
            <Stack component="ul" sx={{ pl: 2, my: 1 }} spacing={0.5}>
              {items.map((d) => (
                <li key={d.lineId}>
                  <Typography variant="body2">
                    {d.productName}: {fmtMoney(d.previousUnitNet)} → {fmtMoney(d.unitNet)} ({fmtSignedPct(d.changePct, 2)}) · {t('son alış {tarih}', { tarih: fmtDate(d.previousDate) })} {d.previousDocumentNo}
                    {d.basis === 'STOCK' && d.previousPartyName ? ` · ${d.previousPartyName}` : ''}
                  </Typography>
                </li>
              ))}
            </Stack>
            <FormControlLabel control={<Checkbox checked={seen} onChange={(e) => setSeenKey(e.target.checked ? itemsKey : '')} />} label={t('Fiyat farklarını gördüm, faturayı onaylıyorum')} />
          </Alert>
        )}
        {agreement.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }} aria-label={t('Anlaşma fiyatının üstünde')}>
            <Typography variant="body2" fontWeight={600}>
              {t('Tedarikçiyle anlaşılan fiyattan pahalı kalem: {n}', { n: agreement.length })}
            </Typography>
            <Stack component="ul" sx={{ pl: 2, my: 1 }} spacing={0.5}>
              {agreement.map((a) => (
                <li key={a.lineId}>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {a.productName}: {t('anlaşma {anlasma}, fatura {fatura} / {birim}', { anlasma: purchasePriceText(a.agreedUnitPrice), fatura: purchasePriceText(a.unitNet), birim: a.unit })} (%+{fmtNumber(a.overPct, 2)}) · {t('fazla tutar {tutar}', { tutar: fmtMoney(a.overAmount) })}
                  </Typography>
                </li>
              ))}
            </Stack>
            <FormControlLabel control={<Checkbox checked={agreementSeen} onChange={(e) => setAgreementSeenKey(e.target.checked ? agreementKey : '')} />} label={t('Anlaşmadan pahalı olduğunu gördüm, yine de onaylıyorum')} />
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={props.busy || (props.purchase && dev.isLoading) || (needsAck && !seen) || (orders.length > 0 && !separate) || (agreement.length > 0 && !agreementSeen)} onClick={() => props.onConfirm(seen, separate, agreementSeen)}>
          {t('Onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
