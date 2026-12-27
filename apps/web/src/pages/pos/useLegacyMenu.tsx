import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from '@mui/material';
import { POS_PACKAGE_KEY, confirmLegacyMenu, reviewLegacyMenu, type SaleChannel } from '../../lib/posTerminal';
import { normalizePackage } from '../../lib/posOptions';
import { fmtMoney } from '../../lib/format';
import { useLanguage } from './terminalLanguage';

export function useLegacyMenu(id: string, channel: SaleChannel, eligible: boolean, retry?: () => Promise<void>) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [revision, update] = useState(0);
  useEffect(() => {
    if (!eligible) return;
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(POS_PACKAGE_KEY)) update(n => n + 1);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [eligible]);
  const record = useMemo(() => eligible ? reviewLegacyMenu(id, channel) : null, [eligible, id, channel, revision]);
  const [review, setReview] = useState<typeof record>(null);
  const pkg = useMemo(() => record?.channel === channel ? normalizePackage(record.pkg) : null, [record, channel]);
  if (!record) return { pkg: null, notice: null, open: false };
  const title = t('Eski fiyatları incele', 'Review previous prices');
  const open = review === record && !pkg;
  const close = () => setReview(null);
  function confirm() {
    if (!review) return;
    confirmLegacyMenu(review.pkg, channel);
    close();
    update(n => n + 1);
  }
  const notice = <>
    <Alert severity="warning" action={<Stack sx={{ gap: 0.5 }}>
      {retry && <Button color="inherit" disabled={busy} sx={{ minHeight: 44 }} onClick={async () => {
        setBusy(true);
        try { await retry(); } finally { setBusy(false); }
      }}>{t('Tekrar dene', 'Try again')}</Button>}
      {!pkg && <Button color="inherit" disabled={busy} onClick={() => setReview(record)}>{title}</Button>}
    </Stack>}>
      {t('Fiyatlar güncel olmayabilir', 'Prices may be outdated')}
    </Alert>
    <Dialog open={open} onClose={close} aria-labelledby="legacy-prices">
      <DialogTitle id="legacy-prices">{title}</DialogTitle>
      <DialogContent>
        {record.pkg.items.slice(0, 5).map(i => <Stack key={i.id} direction="row" justifyContent="space-between" gap={2} py={1}>
          <span>{i.name}</span><b>{fmtMoney(i.price)}</b>
        </Stack>)}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Button onClick={close}>{t('Vazgeç', 'Cancel')}</Button>
        <Button variant="contained" onClick={confirm}>{channel === 'DINE_IN'
          ? t('Masa fiyatlarını doğruluyorum', 'Confirm table prices')
          : t('Hızlı satış fiyatlarını doğruluyorum', 'Confirm quick sale prices')}</Button>
      </DialogActions>
    </Dialog>
  </>;
  return { pkg, notice, open };
}
