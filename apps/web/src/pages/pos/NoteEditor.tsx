import { touchKeyboardDevice } from './keyboardPolicy';
/** Kalem notu: hazır not çipleri + serbest metin (en çok 140 karakter) ve yalnız not penceresi. */
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import { NoteKeyboard } from './NoteKeyboard';
import { Alert, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { useDs } from '../../design/ds';
import { NOTE_MAX } from '../../lib/posOptions';
import { useFocusRing } from './ui';

// Never shorten a kitchen instruction to fit. Even a single missing suffix
// can reverse its meaning, e.g. "Acısız" becoming "Acı".
export function noteChoice(value: string, text: string, limit: number) {
  const fold = (s: string) => s.trim().toLocaleLowerCase('tr-TR');
  const parts = value.split('·');
  const count = text.split('·').length;
  const index = parts.findIndex((_, i) => fold(parts.slice(i, i + count).join('·')) === fold(text));
  if (index >= 0) {
    parts.splice(index, count);
    return { on: true, blocked: false, next: parts.join('·').trim() };
  }
  const next = value.trim() ? value.trimEnd() + ' · ' + text : text;
  return { on: false, blocked: next.length > limit, next: next.length > limit ? value : next };
}

export function NoteLimitHint() {
  return <Typography component="p" role="status" variant="caption">
    Sığmayan hazır notlar kapalı. Eklemek için notu kısaltın.
  </Typography>;
}

export function NoteField({
  value,
  onChange,
  presets,
  autoFocus,
  onSubmit,
}: {
  value: string;
  onChange(v: string): void;
  presets: { id: string; text: string }[];
  autoFocus?: boolean;
  /** Metin kutusunda Enter. */
  onSubmit?(): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const labelId = useId();
  const choices = presets.map(p => ({ ...p, ...noteChoice(value, p.text, NOTE_MAX) }));
  return (
    <Box component="section" aria-labelledby={labelId}>
      <Typography id={labelId} component="h3" sx={{ fontWeight: 700, fontSize: 15, mb: 1, display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <StickyNote2OutlinedIcon fontSize="small" sx={{ color: ds.ink3 }} aria-hidden />
        Not
      </Typography>
      {presets.length > 0 && (
        <Box role="group" aria-label="Hazır notlar" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>
          {choices.map((p) => {
            const { on, blocked, next } = p;
            return (
              <ButtonBase
                key={p.id}
                aria-pressed={on}
                disabled={blocked}
                onClick={() => onChange(next)}
                sx={{
                  minHeight: 44,
                  px: 1.75,
                  borderRadius: '999px',
                  border: `1px solid ${on ? ds.accent : ds.line2}`,
                  bgcolor: on ? ds.accentSoft : ds.surface,
                  fontWeight: on ? 700 : 500,
                  fontSize: 14,
                  '&.Mui-disabled': { opacity: .55 },
                  ...ring,
                }}
              >
                {p.text}
              </ButtonBase>
            );
          })}
        </Box>
      )}
      {choices.some(p => p.blocked) && <NoteLimitHint />}
      <NoteKeyboard value={value} onChange={onChange} label="Kalem notu" maxLength={NOTE_MAX}>
        <TextField
          fullWidth
          value={value}
          autoFocus={autoFocus && !touchKeyboardDevice()}
          onChange={(e) => onChange(e.target.value.slice(0, NOTE_MAX))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onSubmit) {
              e.preventDefault();
              e.stopPropagation();
              onSubmit();
            }
          }}
          placeholder="Mutfağa not (ör. az tuzlu)"
          autoComplete="off"
          helperText={`${value.length}/${NOTE_MAX}`}
          slotProps={{ htmlInput: { 'aria-label': 'Kalem notu', maxLength: NOTE_MAX, enterKeyHint: 'done' }, input: { sx: { minHeight: 48 } }, formHelperText: { sx: { textAlign: 'right', mr: 0 } } }}
        />
      </NoteKeyboard>
    </Box>
  );
}

/** Yalnız notu değiştiren pencere (SET_NOTE). */
export function NoteDialog({
  lineName,
  initial,
  presets,
  busy,
  error,
  onClose,
  onSave,
}: {
  lineName: string;
  initial: string | null;
  presets: { id: string; text: string }[];
  busy?: boolean;
  error?: string | null;
  onClose(): void;
  onSave(note: string | null): void;
}) {
  const [note, setNote] = useState(initial ?? '');
  const titleId = useId();
  const save = () => {
    if (busy) return;
    onSave(note.trim() || null);
  };
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} fontWeight={700}>
        {lineName} · not
      </DialogTitle>
      <DialogContent>
        <NoteField value={note} onChange={setNote} presets={presets} autoFocus onSubmit={save} />
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        {initial && (
          <Button color="error" onClick={() => onSave(null)} disabled={busy} sx={{ mr: 'auto', minHeight: 48 }}>
            Notu sil
          </Button>
        )}
        <Button onClick={onClose} sx={{ minHeight: 48 }}>
          Vazgeç
        </Button>
        <Button variant="contained" onClick={save} disabled={busy || (note.trim() || null) === (initial ?? null)} sx={{ minHeight: 48, minWidth: 120 }}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
