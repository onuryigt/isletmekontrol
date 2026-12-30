import { touchKeyboardDevice } from './keyboardPolicy';
/** Kalem notu: hazır not çipleri + serbest metin (en çok 140 karakter) ve yalnız not penceresi. */
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import { NoteKeyboard } from './NoteKeyboard';
import { Alert, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { useDs } from '../../design/ds';
import { NOTE_MAX } from '../../lib/posOptions';
import { useLanguage } from './terminalLanguage';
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
  const { t: tr } = useLanguage();
  return <Typography component="p" role="status" variant="caption">
    {tr('Sığmayan hazır notlar kapalı. Eklemek için notu kısaltın.', 'Preset notes that do not fit are disabled. Shorten the note to add them.')}
  </Typography>;
}

export function NoteField({
  value,
  onChange,
  presets,
  placeholder,
  autoFocus,
  disabled = false,
  onSubmit,
  onQuickSave,
}: {
  value: string;
  onChange(v: string): void;
  presets: { id: string; text: string }[];
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Metin kutusunda Enter. */
  onSubmit?(): void;
  onQuickSave?(value: string): void;
}) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const ring = useFocusRing();
  const labelId = useId();
  const choices = presets.map(p => ({ ...p, ...noteChoice(value, p.text, NOTE_MAX) }));
  return (
    <Box component="section" aria-labelledby={labelId}>
      <Typography id={labelId} component="h3" sx={{ fontWeight: 700, fontSize: 15, mb: 1, display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <StickyNote2OutlinedIcon fontSize="small" sx={{ color: ds.ink3 }} aria-hidden />
        {tr('Not', 'Note')}
      </Typography>
      {presets.length > 0 && (
        <Box role="group" aria-label={tr('Hazır notlar', 'Preset notes')} sx={{ gap: 1, mb: 1,
          ...(onQuickSave
            ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))' }
            : { display: 'flex', flexWrap: 'wrap' }),
        }}>
          {choices.map((p) => {
            const { on, blocked, next } = p;
            return (
              <Box key={p.id} sx={{ display: 'flex', minWidth: 0, maxWidth: '100%', borderRadius: '6px',
                border: `1px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface }}>
                <ButtonBase
                  aria-pressed={on}
                  disabled={disabled || blocked}
                  onClick={() => onChange(next)}
                  sx={{ minHeight: 44, minWidth: 44, flexGrow: 1, justifyContent: 'flex-start', textAlign: 'left', px: 1.75, borderRadius: '6px', overflowWrap: 'anywhere',
                    fontWeight: on ? 700 : 500, fontSize: 14, '&.Mui-disabled': { opacity: .55 }, ...ring }}
                >
                  {p.text}
                </ButtonBase>
                {onQuickSave && (
                  <ButtonBase
                    aria-label={`${p.text} · ${tr('Kaydet', 'Save')}`}
                    disabled={disabled || blocked || !!value || !p.text.trim()}
                    onClick={() => onQuickSave(p.text.trim())}
                    sx={{ minHeight: 44, minWidth: 48, px: 1.5, flexShrink: 0, borderLeft: `1px solid ${ds.line2}`,
                      color: ds.ink2, fontWeight: 700, fontSize: 14, '&.Mui-disabled': { opacity: .45 }, ...ring }}
                  >
                    {tr('Kaydet', 'Save')}
                  </ButtonBase>
                )}
              </Box>
            );
          })}
        </Box>
      )}
      {choices.some(p => p.blocked) && <NoteLimitHint />}
      <NoteKeyboard value={value} onChange={onChange} label={tr('Kalem notu', 'Item note')} maxLength={NOTE_MAX} disabled={disabled}>
        <TextField
          fullWidth
          disabled={disabled}
          value={value}
          autoFocus={autoFocus && !touchKeyboardDevice()}
          onChange={(e) => onChange(e.target.value.slice(0, NOTE_MAX))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            // Accept the IME candidate without also confirming an order or note.
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
              e.stopPropagation();
              return;
            }
            if (!onSubmit) return;
            e.preventDefault();
            e.stopPropagation();
            if (!disabled) onSubmit();
          }}
          placeholder={placeholder ?? tr('Mutfağa not (ör. az tuzlu)', 'Note to the kitchen (e.g. less salt)')}
          autoComplete="off"
          helperText={`${value.length}/${NOTE_MAX}`}
          slotProps={{ htmlInput: { 'aria-label': tr('Kalem notu', 'Item note'), maxLength: NOTE_MAX, enterKeyHint: 'done' }, input: { sx: { minHeight: 48 } }, formHelperText: { sx: { textAlign: 'right', mr: 0 } } }}
        />
      </NoteKeyboard>
    </Box>
  );
}

/** Yalnız notu değiştiren pencere (SET_NOTE). */
export function NoteDialog({
  lineName,
  initial,
  stale = false,
  presets,
  busy,
  error,
  onClose,
  onSave,
}: {
  lineName: string;
  initial: string | null;
  stale?: boolean;
  presets: { id: string; text: string }[];
  busy?: boolean;
  error?: string | null;
  onClose(): void;
  onSave(note: string | null): void;
}) {
  const { t: tr } = useLanguage();
  const [note, setNote] = useState(initial ?? '');
  const titleId = useId();
  const normalized = note.trim() || null;
  const unchanged = normalized === (initial?.trim() || null);
  const save = () => {
    if (busy || stale) return;
    if (unchanged) return onClose();
    onSave(normalized);
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="sm"
      sx={{ '@media (max-width: 480px)': { '& .MuiDialog-paper': { m: 1, width: 'calc(100% - 16px)', maxHeight: 'calc(100% - 16px)' } } }}>
      <DialogTitle id={titleId} fontWeight={700}>
        {lineName} · {tr('not', 'note')}
      </DialogTitle>
      <DialogContent>
        <NoteField value={note} onChange={setNote} presets={presets} autoFocus disabled={busy || stale} onSubmit={save}
          onQuickSave={initial?.trim() ? undefined : (text) => {
            if (busy || stale || note) return;
            // Kayıt başarısız olursa talimatı görünür tut.
            setNote(text);
            onSave(text);
          }}
        />
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: { xs: 1.5, sm: 3 }, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        {initial && (
          <Button color="error" onClick={() => onSave(null)} disabled={busy || stale} sx={{ mr: 'auto', minHeight: 48 }}>
            {tr('Notu sil', 'Delete note')}
          </Button>
        )}
        <Button disabled={busy} onClick={onClose} sx={{ minHeight: 48 }}>
          {tr('Vazgeç', 'Cancel')}
        </Button>
        <Button variant="contained" onClick={save} disabled={busy || stale || unchanged} sx={{ minHeight: 48, minWidth: 120 }}>
          {busy ? tr('Kaydediliyor…', 'Saving…') : tr('Kaydet', 'Save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
