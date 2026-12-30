/** Adisyona müşteri: cep telefonu ya da sadakat kart kodu (SET_CUSTOMER). */
import { useLanguage } from './terminalLanguage';
import { touchKeyboardDevice } from './keyboardPolicy';
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { useOskField } from './OnScreenKeyboard';

export function CustomerDialog({
  open,
  current,
  packageSale,
  onClose,
  onSave,
}: {
  open: boolean;
  current: string | null;
  packageSale?: boolean;
  onClose(): void;
  onSave(customer: string | null): Promise<void>;
}) {
  const { t } = useLanguage();
  const [text, setText] = useState('');
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function save(value: string | null) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    } finally {
      saving.current = false;
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void save(text.trim());
  };
  // D1-12: ekran klavyesi (terminal ayarı açıksa).
  const osk = useOskField({ value: text, onChange: (v) => setText(v.slice(0, 40)), onEnter: () => text.trim() && void save(text.trim()), label: 'Müşteri', maxLength: 40 });

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-customer-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-customer-title" fontWeight={700}>
          Müşteri ekle
        </DialogTitle>
        <DialogContent>
          {packageSale && <Alert severity="info" sx={{ mb: 2 }}>{t('Paket yalnız üyeye satılır. Ödeme otomatik tekrarlanmaz.', 'Packages are for members only. Payment will not retry automatically.')}</Alert>}
          {current && !packageSale && (
            <Typography variant="body2" sx={{ mb: 2 }}>
              Şu an: <b>{current}</b>
            </Typography>
          )}
          <TextField
            label="Telefon ya da sadakat kart kodu"
            disabled={busy}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus={!touchKeyboardDevice()}
            fullWidth
            autoComplete="off"
            placeholder="05xx xxx xx xx"
            helperText={packageSale ? t('Üyenin kayıtlı telefonunu veya kart kodunu girin.', 'Enter the registered phone number or card code.') : 'Sadakat üyesiyse puan bu satışa yazılır.'}
            slotProps={{ htmlInput: { maxLength: 40, style: { fontSize: 20, height: 36 }, ...osk } }}
          />
          {!!error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(error)}
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
            {current && !packageSale && (
              <Button color="error" onClick={() => void save(null)} disabled={busy}>
                Müşteriyi kaldır
              </Button>
            )}
            <Box sx={{ flex: 1 }} />
            <Button onClick={onClose} disabled={busy}>
              Vazgeç
            </Button>
            <Button type="submit" variant="contained" disabled={busy || !text.trim()}>
              Ekle
            </Button>
          </Stack>
        </DialogContent>
      </Box>
    </Dialog>
  );
}
