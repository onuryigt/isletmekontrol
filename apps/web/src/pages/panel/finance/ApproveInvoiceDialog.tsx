/**
 * Fatura onayı (u-muhasebe A8): alış faturasında son alış fiyatından eşiği
 * aşan kalemler onay ekranında listelenir; onaylayan "gördüm" demeden sunucu
 * onaylamaz (409 PRICE_DEVIATION).
 */
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { usePriceDeviations } from '../../../lib/controls';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { t } from '../../../i18n';

export function ApproveInvoiceDialog(props: {
  open: boolean;
  invoiceId: string;
  purchase: boolean;
  text: string;
  busy?: boolean;
  error?: unknown;
  onConfirm(acknowledgePriceDeviation: boolean): void;
  onClose(): void;
}) {
  const dev = usePriceDeviations(props.invoiceId, props.open && props.purchase);
  const [seen, setSeen] = useState(false);
  const items = dev.data?.items ?? [];
  const needsAck = items.length > 0;
  return (
    <Dialog open={props.open} onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Belge onaylansın mı?')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={props.error} />
        <DialogContentText>{props.text}</DialogContentText>
        {needsAck && (
          <Alert severity="warning" sx={{ mt: 2 }} aria-label={t('Fiyat sapması')}>
            <Typography variant="body2" fontWeight={600}>
              {t('{n} kalemin fiyatı son alıştan %{esik} ya da daha fazla sapıyor', { n: items.length, esik: dev.data?.threshold ?? '' })}
            </Typography>
            <Stack component="ul" sx={{ pl: 2, my: 1 }} spacing={0.5}>
              {items.map((d) => (
                <li key={d.lineId}>
                  <Typography variant="body2">
                    {d.productName}: {fmtMoney(d.previousUnitNet)} → {fmtMoney(d.unitNet)} (%{d.changePct > 0 ? '+' : ''}
                    {d.changePct}) · {t('son alış {tarih}', { tarih: fmtDate(d.previousDate) })} {d.previousDocumentNo}
                    {d.basis === 'STOCK' && d.previousPartyName ? ` · ${d.previousPartyName}` : ''}
                  </Typography>
                </li>
              ))}
            </Stack>
            <FormControlLabel control={<Checkbox checked={seen} onChange={(e) => setSeen(e.target.checked)} />} label={t('Fiyat farklarını gördüm, faturayı onaylıyorum')} />
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={props.busy || (props.purchase && dev.isLoading) || (needsAck && !seen)} onClick={() => props.onConfirm(needsAck && seen)}>
          {t('Onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
