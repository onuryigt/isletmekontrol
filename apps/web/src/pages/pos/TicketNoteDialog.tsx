/**
 * POS-4: adisyon notu (Kardo "adisyon notu"): serbest metin, en çok 300 karakter; boş bırakmak notu kaldırır.
 * d1c (Kardo çizelgesi B·S4): hazır notlardan tek dokunuşla ekleme/çıkarma (çip,
 * `aria-pressed`), Enter kaydeder (Shift+Enter yeni satır), var olan not tek
 * düğmeyle kaldırılır; notun ikram/iptal/zayi açıklaması yerine de geçtiği söylenir.
 */
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useId, useRef, useState } from 'react';

export const TICKET_NOTE_MAX = 300;

const fold = (s: string) => s.trim().toLocaleLowerCase('tr-TR');

/** Hazır not metinde var mı (virgülle ayrılmış parçalar, büyük/küçük harf duyarsız). */
export function hasPreset(note: string, text: string): boolean {
  return note.split(',').some((p) => fold(p) === fold(text));
}

/** Hazır notu metne ekler ya da (varsa) çıkarır. */
export function togglePreset(note: string, text: string): string {
  const parts = note.split(',').map((p) => p.trim()).filter(Boolean);
  const next = hasPreset(note, text) ? parts.filter((p) => fold(p) !== fold(text)) : [...parts, text];
  return next.join(', ').slice(0, TICKET_NOTE_MAX);
}

export function TicketNoteDialog({
  number,
  initial,
  presets = [],
  onClose,
  onSubmit,
}: {
  number: number;
  initial: string | null;
  /** d1c: satış paketindeki hazır notlar. */
  presets?: { id: string; text: string }[];
  onClose(): void;
  onSubmit(note: string | null): Promise<void>;
}) {
  const [value, setValue] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const unchanged = value.trim() === (initial ?? '');
  const save = async (v = value) => {
    if (busy) return;
    setBusy(true);
    try {
      await onSubmit(v.trim() || null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} aria-describedby={hintId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId}>Adisyon #{number}: not</DialogTitle>
      <DialogContent>
        {presets.length > 0 && (
          <Box role="group" aria-label="Hazır notlar" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1, mb: 1.5 }}>
            {presets.map((p) => {
              const on = hasPreset(value, p.text);
              return (
                <Chip
                  key={p.id}
                  label={p.text}
                  clickable
                  color={on ? 'primary' : 'default'}
                  variant={on ? 'filled' : 'outlined'}
                  aria-pressed={on}
                  onClick={() => {
                    setValue((v) => togglePreset(v, p.text));
                    // Odak metne döner: Enter kaydeder, yazmaya devam edilir.
                    requestAnimationFrame(() => {
                      const el = inputRef.current;
                      if (el) {
                        el.focus();
                        el.setSelectionRange(el.value.length, el.value.length);
                      }
                    });
                  }}
                  sx={{ minHeight: 44, borderRadius: 22, fontSize: 15 }}
                />
              );
            })}
          </Box>
        )}
        <TextField
          autoFocus
          inputRef={inputRef}
          fullWidth
          multiline
          minRows={3}
          label="Adisyon notu"
          helperText={`${value.length}/${TICKET_NOTE_MAX} · Enter kaydeder, Shift+Enter yeni satır. Boş bırakılırsa not kaldırılır.`}
          value={value}
          inputProps={{ maxLength: TICKET_NOTE_MAX, 'aria-keyshortcuts': 'Enter' }}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (unchanged) onClose();
            else void save();
          }}
          sx={{ mt: presets.length ? 0 : 1 }}
        />
        <Typography id={hintId} variant="caption" color="text.secondary" component="p" sx={{ mt: 1, mb: 0 }}>
          Adisyon notu, açıklama istenen ikram, iptal, zayi ve adisyon iptalinde açıklama yerine de geçer.
        </Typography>
      </DialogContent>
      <DialogActions>
        {initial && (
          <Button color="error" onClick={() => void save('')} disabled={busy} sx={{ minHeight: 44, mr: 'auto' }}>
            Notu kaldır
          </Button>
        )}
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>
          Vazgeç
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || unchanged} sx={{ minHeight: 44 }}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
