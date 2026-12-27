import { Alert, Button } from '@mui/material';
import { useState } from 'react';

import type { OpsState } from './opsHooks';
import { useLanguage } from './terminalLanguage';

/** Yalnızca oturumun ayarlarını yeniden oku. Satış veya ödeme tekrarlanmaz. */
export function OpsRetry({ refresh }: Pick<OpsState, 'refresh'>) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Alert severity="warning" role="status" sx={{ alignItems: 'center', py: 0 }}
      action={<Button color="inherit" disabled={busy} sx={{ minHeight: 44 }} onClick={() => void retry()}>{t('Yenile', 'Retry')}</Button>}>
      {t('İşlem ayarları alınamadı.', 'Transaction settings unavailable.')}
    </Alert>
  );
}
