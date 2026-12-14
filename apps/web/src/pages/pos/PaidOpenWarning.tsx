import { Alert } from '@mui/material';
import { useLanguage } from './terminalLanguage';

/** Yalnız kesinleşmiş tahsilat ve sıfır bakiye bildirilen açık adisyonlarda. */
export function PaidOpenWarning() {
  const { t } = useLanguage();
  return <Alert severity="warning" role="alert">
    {t('Ödeme alındı, adisyon açık kaldı. Tekrar tahsilat yapmayın.', 'Paid. Ticket still open. Do not charge again.')}
  </Alert>;
}
