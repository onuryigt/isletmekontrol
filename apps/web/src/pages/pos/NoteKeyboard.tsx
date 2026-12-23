import { isTablet, nativeKeyboardOnly } from './keyboardPolicy';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import { Box, Button, Dialog, DialogTitle, IconButton, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDs } from '../../design/ds';
import { useNoteKeyboardPolicy } from './OnScreenKeyboard';
import { useSharedText } from './terminalLanguage';
import { NoteKeys } from './NoteKeys';
import { editNote } from './editNote';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Props = {
  children: ReactNode;
  value: string;
  onChange: (value: string) => void;
  label: string;
  maxLength?: number;
  multiline?: boolean;
  disabled?: boolean;
};

function height() {
  return window.visualViewport?.height ?? window.innerHeight;
}
function keyboardHeight() {
  return (navigator as Navigator & { virtualKeyboard?: {boundingRect?: DOMRect} })
    .virtualKeyboard?.boundingRect?.height ?? 0;
}

export function NoteKeyboard(props: Props) {
  if (nativeKeyboardOnly()) return <>{props.children}</>;
  return <RegisterNoteKeyboard {...props} />;
}

function RegisterNoteKeyboard({ children, value, onChange, label, maxLength, multiline = false, disabled }: Props) {
  const ds = useDs();
  const t = useSharedText();
  const tablet = isTablet();
  const { policy, closeFieldKeyboard } = useNoteKeyboardPolicy();
  const title = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<Field | null>(null);
  const selection = useRef<[number, number]>([0, 0]);
  const attachEditor = useCallback((node: Field | null) => {
    editor.current = node;
    // The MUI portal can mount after the parent's layout effect.
    node?.setSelectionRange(...selection.current);
  }, []);
  const timer = useRef<number | undefined>(undefined);
  const field = () => root.current?.querySelector<Field>('input:not([type=hidden]),textarea:not([aria-hidden=true])');
  const [draft, setDraft] = useState<string | null>(null);
  const cancelTimer = () => window.clearTimeout(timer.current);
  useEffect(() => cancelTimer, []);
  useLayoutEffect(() => {
    const node = field();
    if (!node || policy === 'auto') return;
    const before = node.getAttribute('inputmode');
    node.inputMode = 'none';
    return () => {
      if (before == null) node.removeAttribute('inputmode');
      else node.inputMode = before;
    };
  }, [policy]);

  function open(node = field()) {
    cancelTimer();
    if (!node || disabled || node.disabled || node.readOnly) return;
    closeFieldKeyboard?.();
    const focused = document.activeElement === node;
    selection.current = focused ? [node.selectionStart ?? value.length, node.selectionEnd ?? value.length] : [value.length, value.length];
    // Moving focus off the native input closes the device keyboard first.
    node.blur();
    trigger.current?.focus({ preventScroll: true });
    setDraft(node.value);
  }
  useLayoutEffect(() => {
    if (draft !== null) editor.current?.setSelectionRange(...selection.current);
  }, [draft]);
  function press(key: string) {
    const node = editor.current;
    if (!node || draft === null) return;
    const result = editNote(draft, node.selectionStart ?? draft.length, node.selectionEnd ?? draft.length, key, maxLength);
    selection.current = [result.cursor, result.cursor];
    node.focus({ preventScroll: true });
    if (draft === result.value) node.setSelectionRange(result.cursor, result.cursor);
    else setDraft(result.value);
  }
  function finish() {
    if (!disabled && draft !== null && draft !== value) onChange(draft);
    setDraft(null);
  }

  return <>
    <Box ref={root} sx={{ position: 'relative', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', alignItems: 'center', gap: .5, minWidth: 0, width: '100%' }}
      onClick={e => {
        // Click follows a completed tap, unlike pointerdown during a scroll.
        if (tablet && e.target === field()) open();
      }}
      onPointerDownCapture={event => {
        if (tablet) return;
        cancelTimer();
        const node = field();
        if (!node || event.target !== node || disabled || policy === 'manual') return;
        if (policy === 'auto' && event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
        const start = height();
        timer.current = window.setTimeout(() => {
          if (node === document.activeElement && keyboardHeight() === 0 && start - height() < 95 && window.innerHeight - height() < 95) open(node);
        }, policy === 'app' ? 50 : 600);
      }}
      onPointerCancel={cancelTimer} onPointerMove={e => { if (e.buttons && Math.abs(e.movementY) + Math.abs(e.movementX) > 6) cancelTimer(); }} onBlurCapture={cancelTimer} onInputCapture={cancelTimer} onKeyDownCapture={cancelTimer}>
      {children}
      <IconButton type="button" ref={trigger} disabled={disabled}
        aria-label={label + ' · ' + t('Ekran klavyesi', 'On-screen keyboard')} title={t('Ekran klavyesi', 'On-screen keyboard')}
        aria-haspopup="dialog" aria-expanded={draft !== null} onMouseDown={e => e.preventDefault()} onClick={() => open()}
        sx={{ width: 44, height: 44, border: '1px solid ' + ds.line2, color: ds.ink2, borderRadius: '8px' }}>
        <KeyboardOutlinedIcon />
      </IconButton>
    </Box>
    {draft !== null && <Dialog open aria-labelledby={title} onClose={() => setDraft(null)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') setDraft(null);
        if (e.key === 'Enter' && e.target === editor.current && !e.nativeEvent.isComposing && (!multiline || e.ctrlKey || e.metaKey)) {
          e.preventDefault(); finish();
        }
      }}
      sx={{ zIndex: 1700, '& .MuiDialog-container': { alignItems: 'flex-end' } }}
      slotProps={{ paper: { sx: { m: 0, width: '100%', maxWidth: 950, maxHeight: '100dvh', borderRadius: '14px 14px 0 0',
        p: { xs: 1, sm: 2 }, pb: 'max(10px, env(safe-area-inset-bottom))', gap: 1, bgcolor: ds.surface,
        '@media(max-height: 490px)': { p: .5, gap: .5 } } } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <DialogTitle id={title} noWrap sx={{ p: 0, flex: 1, fontSize: 16 }}>{label}</DialogTitle>
        {maxLength && <Typography variant="caption" color="text.secondary">{draft.length}/{maxLength}</Typography>}
        <Button type="button" color="inherit" onClick={() => setDraft(null)} sx={{ minHeight: 44 }}>{t('Vazgeç', 'Cancel')}</Button>
        <Button type="button" variant="contained" onClick={finish} disabled={disabled} sx={{ minHeight: 44 }}>{t('Tamam', 'Done')}</Button>
      </Box>
      <TextField inputRef={attachEditor} autoFocus fullWidth size="small" multiline={multiline} maxRows={multiline ? 3 : undefined}
        value={draft} onChange={e => { selection.current = [e.target.selectionStart ?? 0, e.target.selectionEnd ?? 0]; setDraft(e.target.value); }}
        slotProps={{ htmlInput: { inputMode: 'none', autoComplete: 'off', maxLength, 'aria-label': t('Not metni', 'Note text') },
          input: { sx: { fontSize: 18, bgcolor: ds.bg, minHeight: 44 } } }} />
      <NoteKeys press={press} multiline={multiline} />
    </Dialog>}
  </>;
}
