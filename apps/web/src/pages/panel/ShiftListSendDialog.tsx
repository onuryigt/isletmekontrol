/**
 * Vardiya listesini personele gönderme (üstünlük turu, u-personel). Her kişiye
 * yalnız kendi satırı gider: PDF ekli e-posta ve uygulama içi bildirim
 * (Vardiyam ekranını açar). E-postası olmayana yalnız bildirim gider.
 */
import SendIcon from '@mui/icons-material/Send';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../components/common';
import { useSession } from '../../lib/session';
import { t } from '../../i18n';
import { withParts } from './textParts';

export interface ShiftListSendResult {
  people: number;
  emailed: number;
  notified: number;
  noEmail: string[];
  failed: string[];
}

/** Gönderim sonucunun özeti. */
export function sendResultText(r: ShiftListSendResult): string {
  const parts = [t('{people} kişiye gönderildi', { people: r.people }), t('{n} e-posta (PDF ekli)', { n: r.emailed }), t('{n} uygulama bildirimi', { n: r.notified })];
  return parts.join(' · ') + '.';
}

export function ShiftListSendDialog({ range, branchId, onClose }: { range: { from: string; to: string; label: string }; branchId: string; onClose(): void }) {
  const { api } = useSession();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<ShiftListSendResult | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<ShiftListSendResult>('/shift-list/send', { from: range.from, to: range.to, branchId, ...(note.trim() ? { note: note.trim() } : {}) }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="shift-list-send-title">
      <DialogTitle id="shift-list-send-title">{t('Vardiya listesini personele gönder')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2">
            {withParts(t('{aralik} için listede vardiyası olan her kişiye {kendi} gider: PDF ekli e-posta ve uygulama bildirimi. Başkasının saatini kimse görmez.', { aralik: range.label }), { kendi: <strong>{t('yalnız kendi vardiyaları')}</strong> })}
          </Typography>
          <TextField label={t('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} multiline minRows={2} helperText={t('E-postada ve bildirimde görünür.')} disabled={busy || !!result} />
          <ErrorAlert error={error} />
          {result && (
            <Alert severity={result.failed.length ? 'warning' : 'success'}>
              {sendResultText(result)}
              {result.noEmail.length > 0 && <div>{t('E-postası olmayan (yalnız bildirim):')} {result.noEmail.join(', ')}</div>}
              {result.failed.length > 0 && <div>{t('E-postası gönderilemeyen (bildirim gitti):')} {result.failed.join(', ')}</div>}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{result ? t('Kapat') : t('Vazgeç')}</Button>
        {!result && (
          <Button variant="contained" startIcon={<SendIcon />} onClick={send} disabled={busy}>
            {busy ? t('Gönderiliyor…') : t('Gönder')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
