import { Alert } from '@mui/material';
import { useLanguage } from '../terminalLanguage';

/** Sayım yapan kişiye beklenen nakdi veya aradaki farkı gösterme. */
export function CashWarning() {
  const { t } = useLanguage();
  return <Alert severity="warning" role="status">
    {t('Kasada nakit birikti. Sorumluya haber verin.', 'Cash in the till exceeds the limit. Notify the manager.')}
  </Alert>;
}
