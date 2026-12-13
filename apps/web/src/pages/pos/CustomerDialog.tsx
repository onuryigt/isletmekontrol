/** Adisyona müşteri: cep telefonu ya da sadakat kart kodu (SET_CUSTOMER). */
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useState } from 'react';

import { errorText } from '../../components/common';

export function CustomerDialog({
  open,
  current,
  onClose,
  onSave,
}: {
  open: boolean;
  current: string | null;
  onClose(): void;
  onSave(customer: string | null): Promise<void>;
}) {
  const [text, setText] = useState('');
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
    setBusy(true);
    setError(null);
    try {
      await onSave(value);
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void save(text.trim());
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-customer-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-customer-title" fontWeight={700}>
          Müşteri ekle
        </DialogTitle>
        <DialogContent>
          {current && (
            <Typography variant="body2" sx={{ mb: 2 }}>
              Şu an: <b>{current}</b>
            </Typography>
          )}
          <TextField
            label="Telefon ya da sadakat kart kodu"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
            fullWidth
            autoComplete="off"
            placeholder="05xx xxx xx xx"
            helperText="Sadakat üyesiyse puan bu satışa yazılır."
            slotProps={{ htmlInput: { maxLength: 40, style: { fontSize: 20, height: 36 } } }}
          />
          {!!error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(error)}
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
            {current && (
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
