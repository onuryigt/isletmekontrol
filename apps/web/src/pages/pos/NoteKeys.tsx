import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import KeyboardReturnRoundedIcon from '@mui/icons-material/KeyboardReturnRounded';
import { Box, ButtonBase } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { useDs } from '../../design/ds';
import { useSharedText } from './terminalLanguage';
import { useFocusRing } from './ui';
import { useHoldRepeat } from './useHoldRepeat';

const DIGITS = Array.from('1234567890');
const LETTERS = [Array.from('qwertyuıopğü'), Array.from('asdfghjklşi'), Array.from('zxcvbnmöç')]; // i18n-ignore: tuş harfleri
const SYMBOLS = [
  ['!', '?', '@', '#', '%', '&', '*', '+', '=', '/', '₺', '€'],
  ['(', ')', '[', ']', '{', '}', '<', '>', '"', "'", '’'],
  ['-', '_', ',', '.', ':', ';', '…', '–', '·'],
];
const SHORT = '@media (orientation: landscape) and (max-height: 490px)';

export function NoteKeys({ press, multiline }: { press: (key: string) => void; multiline: boolean }) {
  const t = useSharedText();
  const ds = useDs();
  const ring = useFocusRing();
  const erase = useHoldRepeat(() => press('back'));
  const [shift, setShift] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const rowSx = { display: 'flex', gap: { xs: '3px', sm: '6px' }, [SHORT]: { gap: '4px' } } as const;

  function key(value: string, label: string, content: ReactNode, options: { action?: () => void; control?: boolean; pressed?: boolean; weight?: number } = {}) {
    return (
      <ButtonBase
        key={value}
        type="button"
        aria-label={label}
        aria-pressed={options.pressed}
        {...(value === 'back' ? erase : { onClick: options.action ?? (() => press(value)) })}
        sx={{
          flex: options.weight ?? 1,
          minWidth: 0,
          touchAction: 'manipulation',
          height: 44,
          borderRadius: '7px',
          border: '1px solid ' + (options.pressed ? ds.button : ds.line),
          bgcolor: options.pressed ? ds.button : options.control ? ds.surface2 : ds.surface,
          color: options.pressed ? ds.buttonText : ds.ink,
          fontSize: options.control ? { xs: 12, sm: 14 } : { xs: 16, sm: 19 },
          fontWeight: 650,
          lineHeight: 1,
          '& .MuiSvgIcon-root': { fontSize: { xs: 18, sm: 21 } },
          '&:hover': { borderColor: ds.accent },
          '&:active': { bgcolor: ds.button, color: ds.buttonText },
          [SHORT]: { height: 30, borderRadius: '5px', '& .MuiSvgIcon-root': { fontSize: 17 } },
          ...ring,
        }}
      >
        {content}
      </ButtonBase>
    );
  }

  function character(value: string) {
    const literal = shift ? value.toLocaleUpperCase('tr-TR') : value;
    return key(value, literal, literal, {
      action: () => {
        press(literal);
        if (literal !== value) setShift(false);
      },
    });
  }

  return (
    <Box
      role="group"
      aria-label={t('Not klavyesi')}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      sx={{
        display: 'grid', gap: '6px', p: '8px', minWidth: 0, flexShrink: 0,
        bgcolor: ds.bg, border: '1px solid ' + ds.line, borderRadius: '12px',
        [SHORT]: { gap: '3px', p: '3px' },
      }}
    >
      <Box sx={rowSx}>
        {DIGITS.map(character)}
        {key('back', t('Geri sil'), <BackspaceOutlinedIcon />, { control: true, weight: 1.35 })}
      </Box>
      {(symbols ? SYMBOLS : LETTERS).map((row, index) => (
        <Box key={index} sx={rowSx}>
          {index === 2 && !symbols && key('shift', t('Büyük harf'), '⇧', { action: () => setShift(value => !value), control: true, pressed: shift })}
          {row.map(character)}
          {index === 2 && !symbols && key('.', '.', '.')}
        </Box>
      ))}
      <Box sx={rowSx}>
        {key('symbols', symbols ? t('Harfler') : t('Simgeler'), symbols ? 'ABC' : '?!#', {
          action: () => { setSymbols(value => !value); setShift(false); },
          control: true,
          pressed: symbols,
          weight: 1.5,
        })}
        {key(',', ',', ',')}
        {key(' ', t('Boşluk'), t('Boşluk'), { weight: 4 })}
        {key('left', t('İmleci sola taşı'), <ArrowBackRoundedIcon />, { control: true })}
        {key('right', t('İmleci sağa taşı'), <ArrowForwardRoundedIcon />, { control: true })}
        {multiline && key('\n', t('Yeni satır'), <KeyboardReturnRoundedIcon />, { control: true, weight: 1.35 })}
      </Box>
    </Box>
  );
}
