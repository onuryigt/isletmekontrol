import { Alert, Button } from '@mui/material';
import { useLanguage } from './terminalLanguage';

/**
 * Yalnız kesinleşmiş tahsilat ve sıfır bakiye bildirilen açık adisyonlarda.
 * `onPayments`: ödeme ekranını açar; yanlış yöntem orada düzeltilir.
 */
export function PaidOpenWarning({ onPayments, disabled }: { onPayments?(): void; disabled?: boolean }) {
  const { t } = useLanguage();
  return <Alert severity="warning" role="alert"
    action={onPayments && <Button color="inherit" onClick={onPayments} disabled={disabled} sx={{ minHeight: 44, fontWeight: 700 }}>{t('Ödemeler', 'Payments')}</Button>}>
    {t('Ödeme alındı, adisyon açık kaldı. Tekrar tahsilat yapmayın.', 'Paid. Ticket still open. Do not charge again.')}
  </Alert>;
}
