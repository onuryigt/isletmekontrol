/** POS-4: adisyon notu (Kardo "adisyon notu"): serbest metin, en çok 300 karakter; boş bırakmak notu kaldırır. */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import { useId, useState } from 'react';

export function TicketNoteDialog({ number, initial, onClose, onSubmit }: { number: number; initial: string | null; onClose(): void; onSubmit(note: string | null): Promise<void> }) {
  const [value, setValue] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSubmit(value.trim() || null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId}>Adisyon #{number}: not</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={3}
          label="Adisyon notu"
          helperText={`${value.length}/300 · Boş bırakılırsa not kaldırılır.`}
          value={value}
          inputProps={{ maxLength: 300 }}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save();
          }}
          sx={{ mt: 1 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>
          Vazgeç
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || value.trim() === (initial ?? '')} sx={{ minHeight: 44 }}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
