import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useState } from 'react';

import { t as translate } from '../../../i18n';

/** Sunucunun yalnız bir kez verdiği gizli değer: kopyalatır, dışına tıklayınca kapanmaz. */
export function SecretDialog({ title, warning, value, note, onClose, testId = 'api-secret' }: { title: string; warning: string; value: string; note?: string; onClose(): void; testId?: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Dialog open onClose={(_, why) => why !== 'backdropClick' && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 2 }}>{warning}</Alert>
        <Typography data-testid={testId} sx={{ fontFamily: 'monospace', wordBreak: 'break-all', userSelect: 'all', p: 1.5, bgcolor: 'action.hover', borderRadius: 1 }}>{value}</Typography>
        {copied === false && <Typography role="alert" variant="body2" color="error" sx={{ mt: 1 }}>{translate('Kopyalanamadı. Metni seçip elle kopyalayın.')}</Typography>}
        {note && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>{note}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={copy}>{copied ? translate('Kopyalandı') : translate('Kopyala')}</Button>
        <Button variant="contained" onClick={onClose}>{translate('Kopyaladım, kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
