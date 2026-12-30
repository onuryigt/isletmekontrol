/**
 * POS-4: adisyon notu (Kardo "adisyon notu"): serbest metin, en çok 300 karakter; boş bırakmak notu kaldırır.
 * d1c (Kardo çizelgesi B·S4): hazır notlardan tek dokunuşla ekleme/çıkarma (çip,
 * `aria-pressed`), Enter kaydeder (Shift+Enter yeni satır), var olan not tek
 * düğmeyle kaldırılır; notun ikram/iptal/zayi açıklaması yerine de geçtiği söylenir.
 */
import { touchKeyboardDevice } from './keyboardPolicy';
import { useLanguage } from './terminalLanguage';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from './NoteKeyboard';
import { useId, useRef, useState } from 'react';

export const TICKET_NOTE_MAX = 300;

const fold = (s: string) => s.trim().toLocaleLowerCase('tr-TR');

// Hazır notun kendisi de virgül içerebilir. Tam metni parça sınırlarında ara.
function presetIndex(parts: string[], text: string) {
  const count = text.split(',').length;
  const index = parts.findIndex((_, i) => fold(parts.slice(i, i + count).join(',')) === fold(text));
  return { index, count };
}

export function hasPreset(note: string, text: string): boolean {
  return presetIndex(note.split(','), text).index >= 0;
}

export function togglePreset(note: string, text: string): string {
  const parts = note.split(',');
  const { index, count } = presetIndex(parts, text);
  if (index >= 0) {
    parts.splice(index, count);
    return parts.join(',').trim();
  }
  const next = note.trim() ? `${note.trimEnd()}, ${text}` : text;
  return next.length <= TICKET_NOTE_MAX ? next : note;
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
  const { t: tr } = useLanguage();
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
      <DialogTitle id={titleId}>{tr('Adisyon #{n}: not', 'Ticket #{n}: note', { n: number })}</DialogTitle>
      <DialogContent>
        {presets.length > 0 && (
          <Box role="group" aria-label={tr('Hazır notlar', 'Preset notes')} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1, mb: 1.5 }}>
            {presets.map((p) => {
              const on = hasPreset(value, p.text);
              return (
                <Chip
                  key={p.id}
                  label={p.text}
                  clickable
                  disabled={busy || (!on && togglePreset(value, p.text) === value)}
                  color={on ? 'primary' : 'default'}
                  variant={on ? 'filled' : 'outlined'}
                  aria-pressed={on}
                  onClick={() => {
                    setValue((v) => togglePreset(v, p.text));
                    // Masaüstünde hazır not seçildikten sonra yazmaya devam edilebilir.
                    requestAnimationFrame(() => {
                      const el = inputRef.current;
                      if (el && !touchKeyboardDevice()) {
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
        <NoteKeyboard value={value} onChange={setValue} label={tr('Adisyon notu', 'Ticket note')} maxLength={TICKET_NOTE_MAX} multiline disabled={busy}>
          <TextField
            autoFocus={!touchKeyboardDevice()}
            inputRef={inputRef}
            fullWidth
            multiline
            minRows={3}
            label={tr('Adisyon notu', 'Ticket note')}
            helperText={`${value.length}/${TICKET_NOTE_MAX} · ${tr('Enter kaydeder, Shift+Enter yeni satır. Boş bırakılırsa not kaldırılır.', 'Enter saves, Shift+Enter adds a line. Leave empty to remove the note.')}`}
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
        </NoteKeyboard>
        <Typography id={hintId} variant="caption" color="text.secondary" component="p" sx={{ mt: 1, mb: 0 }}>
          {tr('İkram, iptal ve zayide adisyon notu açıklama yerine geçer. Seçtiğiniz sebep ayrıca açıklama istiyorsa onu da yazın.', 'For complimentary, void and waste actions the ticket note counts as the note. If the chosen reason asks for its own note, enter that too.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        {initial && (
          <Button color="error" onClick={() => void save('')} disabled={busy} sx={{ minHeight: 44, mr: 'auto' }}>
            {tr('Notu kaldır', 'Remove note')}
          </Button>
        )}
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>
          {tr('Vazgeç', 'Cancel')}
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || unchanged} sx={{ minHeight: 44 }}>
          {tr('Kaydet', 'Save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
