/**
 * Ödeme tuş takımı: 0–9, 00, virgül, sil, temizle ve kesir düğmeleri
 * (1/2, 1/3, 1/4, 1/n). Dokunmatik hedefler ≥ 56 px. Klavye girişi ödeme
 * ekranında dinlenir (rakamlar, Backspace, Delete).
 */
import { useLanguage } from '../terminalLanguage';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import { Box, ButtonBase } from '@mui/material';
import type { ReactNode } from 'react';

import { useDs } from '../../../design/ds';
import { useFocusRing } from '../ui';
import type { KeypadKey } from './paymentModel';

const KEYS: KeypadKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', ','];

export function Keypad({
  onKey,
  onSplit,
  disabled,
  splitDisabled,
  remaining,
  minimumShareHint,
}: {
  onKey(k: KeypadKey): void;
  /** 2, 3, 4 ya da 'n' (kişi sayısı sorulur). */
  onSplit(parts: number | 'n'): void;
  disabled?: boolean;
  /** Kesir düğmeleri kapalıysa nedeni. */
  splitDisabled?: string | null;
  remaining: number;
  minimumShareHint: string;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const splitOptions = (parts: number) => ({
    tone: 'accent' as const,
    off: !!splitDisabled || remaining < parts,
    title: splitDisabled ?? (remaining < parts ? minimumShareHint : undefined),
  });
  const { t } = useLanguage();
  const key = (label: ReactNode, onClick: () => void, aria: string, opts: { tone?: 'soft' | 'accent'; off?: boolean; title?: string } = {}) => (
    <ButtonBase
      key={aria}
      onClick={onClick}
      disabled={disabled || opts.off}
      aria-label={aria}
      title={opts.title}
      sx={{
        minHeight: 'clamp(56px, 7.2vh, 70px)',
        // Kısa ekranda (tablet yatay 768) özet ve yöntemler görünür kalsın.
        '@media (max-height: 820px)': { minHeight: 46, fontSize: 20 },
        borderRadius: '11px',
        border: `1px solid ${opts.tone ? ds.line : 'transparent'}`,
        bgcolor: opts.tone === 'accent' ? ds.accentSoft : opts.tone === 'soft' ? ds.surface : ds.surface2,
        color: ds.ink,
        fontSize: opts.tone ? 18 : 26,
        touchAction: 'manipulation',
        '@media (hover: hover)': { '&:hover': { borderColor: ds.accent, bgcolor: ds.accentSoft } },
        fontWeight: 700,
        fontVariantNumeric: 'tabular-nums',
        '&.Mui-disabled': { opacity: 0.45 },
        '&:active': { transform: 'scale(0.98)' },
        ...ring,
      }}
    >
      {label}
    </ButtonBase>
  );
  return (
    <Box
      dir="ltr" // Rakamlar ve 1/n her dilde aynı yerde.
      role="group"
      aria-label={t('Tuş takımı', 'Keypad')}
      tabIndex={-1}
      onClickCapture={(event) => {
        // Dokunuş sonrası Enter son rakamı tekrarlamasın. Tab ile seçilen tuş odağı korur.
        if (event.detail > 0) event.currentTarget.focus({ preventScroll: true });
      }}
      sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: { xs: 0.75, lg: 1.25 }, flex: '1 0 auto', maxHeight: 430 }}
    >
      {KEYS.slice(0, 3).map((k) => key(k, () => onKey(k), k))}
      {key('1/2', () => onSplit(2), t('Yarıya böl (1/2)', 'Split in half (1/2)'), splitOptions(2))}
      {KEYS.slice(3, 6).map((k) => key(k, () => onKey(k), k))}
      {key('1/3', () => onSplit(3), t('Üçe böl (1/3)', 'Split in three (1/3)'), splitOptions(3))}
      {KEYS.slice(6, 9).map((k) => key(k, () => onKey(k), k))}
      {key('1/4', () => onSplit(4), t('Dörde böl (1/4)', 'Split in four (1/4)'), splitOptions(4))}
      {key('00', () => onKey('00'), '00')}
      {key('0', () => onKey('0'), '0')}
      {key(',', () => onKey(','), t('Virgül', 'Decimal point'))}
      {key('1/n', () => onSplit('n'), t('Kişi sayısına böl (1/n)', 'Split by number of people (1/n)'), splitOptions(2))}
      <Box sx={{ gridColumn: '1 / span 2', display: 'grid' }}>{key(t('Temizle', 'Clear'), () => onKey('clear'), t('Temizle', 'Clear'), { tone: 'soft' })}</Box>
      <Box sx={{ gridColumn: '3 / span 2', display: 'grid' }}>{key(<BackspaceOutlinedIcon />, () => onKey('back'), t('Sil', 'Delete'), { tone: 'soft' })}</Box>
    </Box>
  );
}
