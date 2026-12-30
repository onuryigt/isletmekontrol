import { isTablet, nativeKeyboardOnly } from './keyboardPolicy';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import { Box, Button, ButtonBase, TextField, useMediaQuery } from '@mui/material';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { useOskField } from './OnScreenKeyboard';
import { useLanguage } from './terminalLanguage';
import { useFocusRing } from './ui';

const letters = 'qwertyuıopğüasdfghjklşizxcvbnmöç';
const digits = '1234567890.-\'';
const limit = 60;

/** Açılış ve sonradan ad vermede aynı alan. Fiziksel klavye her zaman kullanılabilir. */
export function GuestNameField({ value, onChange, required, hideSoftKeyboard, busy, autoFocus, onEnter }: {
  value: string;
  onChange(name: string): void;
  onEnter(): void;
  required?: boolean;
  hideSoftKeyboard?: boolean;
  busy?: boolean;
  autoFocus: boolean;
}) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const ring = useFocusRing();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const native = nativeKeyboardOnly();
  const tablet = isTablet();
  const touch = useMediaQuery('(pointer: coarse)') && !native && !tablet;
  const [shown, setShown] = useState(false);
  const [upper, setUpper] = useState(!value);
  const [numbers, setNumbers] = useState(false);
  const keys = numbers ? digits : upper ? letters.toLocaleUpperCase('tr') : letters;

  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current === null) return;
    input.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);

  function edit(key: string) {
    const field = input.current;
    if (!field || busy) return;
    const from = field.selectionStart ?? value.length;
    const to = field.selectionEnd ?? from;
    const start = !key && from === to ? Math.max(0, from - 1) : from;
    const next = value.slice(0, start) + key + value.slice(to);
    if (next.length > limit) return;
    if (next === value) return;
    cursor.current = start + key.length;
    onChange(next);
    setUpper(!next || key === ' ');
  }

  // Terminal klavyesi açıkken dokunma yalnız onu açar. Ad klavyesi düğmeyle de kullanılabilir.
  const osk = useOskField({ value, onChange, onEdit: edit, onEnter, label: tr('Müşteri adı', 'Customer name'), maxLength: limit });
  return (
    <Box>
      <TextField
        required={required}
        label={required ? tr('Müşteri adı', 'Customer name') : tr('Müşteri adı (isteğe bağlı)', 'Customer name (optional)')}
        inputRef={input}
        value={value}
        disabled={busy}
        onChange={e => onChange(e.target.value.slice(0, limit))}
        onFocus={() => { if (touch && !hideSoftKeyboard && !osk.onPointerDown) setShown(true); }}
        autoFocus={autoFocus && !touch && !native && !tablet}
        fullWidth
        helperText={tr('Çoklu adisyonda adisyonları ayırt etmek için de kullanılır.', 'Also used to tell tickets apart when a table has several.')}
        slotProps={{ htmlInput: {
          maxLength: limit, inputMode: !native && ((!tablet && hideSoftKeyboard) || shown || touch) ? 'none' : 'text', autoComplete: 'off',
          ...(!shown && osk),
        } }}
      />
      {!native && !tablet && <Button startIcon={<KeyboardOutlinedIcon />} aria-expanded={shown} aria-controls={shown ? id : undefined}
        disabled={busy} sx={{ minHeight: 44 }} onClick={() => setShown(!shown)}>
        {shown ? tr('Klavyeyi kapat', 'Close keyboard') : tr('Ekran klavyesi', 'On-screen keyboard')}
      </Button>}
      {!native && shown && (
        <Box role="group" id={id} aria-label={tr('Ad klavyesi', 'Name keyboard')}
          sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5,
            '& button': { minHeight: 44, fontSize: 16, fontWeight: 600, borderRadius: 1, bgcolor: ds.surface2, ...ring } }}>
          {[...keys].map(key => (
            <ButtonBase key={key} disabled={busy} onClick={() => edit(key)}>{key}</ButtonBase>
          ))}
          <ButtonBase disabled={busy} aria-label={tr('Son karakteri sil', 'Delete last character')} onClick={() => edit('')}><BackspaceOutlinedIcon fontSize="small" /></ButtonBase>
          <ButtonBase disabled={busy} sx={{ gridColumn: '1 / span 2' }} onClick={() => setNumbers(!numbers)}>{numbers ? 'ABC' : '123'}</ButtonBase>
          <ButtonBase disabled={busy} sx={{ gridColumn: 'span 3' }} onClick={() => edit(' ')}>{tr('Boşluk', 'Space')}</ButtonBase>
          <ButtonBase disabled={busy || numbers} sx={{ gridColumn: 'span 2' }} aria-pressed={upper} aria-label={tr('Büyük harf', 'Uppercase')} onClick={() => setUpper(!upper)}>Aa</ButtonBase>
        </Box>
      )}
    </Box>
  );
}
