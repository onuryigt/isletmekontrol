/** Satış ekranının ortak küçük parçaları. */
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import { Box, IconButton, type SxProps, type Theme } from '@mui/material';
import type { ReactNode } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY, POS_TILE_COLORS } from '../../design/tokens';
import { useLanguage } from './terminalLanguage';
import { fmtMoney } from '../../lib/format';

/** Kısayol etiketi. Ekran okuyucudan gizlidir; düğmede `aria-keyshortcuts` bulunur. */
export function Kbd({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  const ds = useDs();
  return (
    <Box
      component="kbd"
      aria-hidden
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 22,
        height: 20,
        px: 0.6,
        borderRadius: '5px',
        border: `1px solid ${ds.line2}`,
        borderBottomWidth: 2,
        bgcolor: ds.surface2,
        color: ds.ink3,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 11,
        fontWeight: 600,
        lineHeight: 1,
        ...(sx as object),
      }}
    >
      {children}
    </Box>
  );
}

/** Kategori rengi yoksa sıraya göre sakin bir ton (yalnız şerit/nokta için; metin taşımaz). */
const FALLBACK_COLORS: readonly string[] = POS_TILE_COLORS;

export function categoryColor(color: string | null | undefined, index: number): string {
  if (color && /^#[0-9a-f]{6}$/i.test(color)) return color;
  return FALLBACK_COLORS[((index % FALLBACK_COLORS.length) + FALLBACK_COLORS.length) % FALLBACK_COLORS.length];
}

/**
 * Yalnız ekran okuyucunun gördüğü metin. MUI `sx`'te `width: 1` %100 demektir;
 * 1 px için birim yazılmalı (yoksa öğe sayfayı yana genişletir).
 */
export const srOnly = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const;

/** Büyük rakam yazısı. */
export const displayNumberSx = { fontFamily: FONT_DISPLAY, fontWeight: 700, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' } as const;

/** Odak halkası (klavyeyle gezinirken görünür). */
export function useFocusRing() {
  const ds = useDs();
  return { '&:focus-visible': { outline: `3px solid ${ds.accent}`, outlineOffset: 2 } } as const;
}

export { searchKey } from '../../lib/searchKey';

/** Personel baş harfleri dairesi. */
export function Initials({ text, size = 40, muted }: { text: string; size?: number; muted?: boolean }) {
  const ds = useDs();
  return (
    <Box
      aria-hidden
      sx={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: '50%',
        display: 'grid',
        placeItems: 'center',
        bgcolor: muted ? ds.surface2 : ds.accentSoft,
        color: muted ? ds.ink3 : ds.accent,
        border: `1px solid ${muted ? ds.line2 : 'transparent'}`,
        fontFamily: FONT_DISPLAY,
        fontWeight: 700,
        fontSize: Math.round(size * 0.38),
        letterSpacing: '0.02em',
      }}
    >
      {text}
    </Box>
  );
}

/** Seçim fiyat farkı: "+₺15,00", "−₺10,00"; sıfırsa boş. */
export function deltaText(kurus: number, currency?: string): string {
  if (!kurus) return '';
  return `${kurus > 0 ? '+' : '−'}${fmtMoney(Math.abs(kurus), currency)}`;
}

/** Dokunmaya uygun adet ayarı (−, adet, +). */
export function QtyStepper({
  value,
  onChange,
  min = 1,
  max = 99,
  label,
  size = 48,
}: {
  value: number;
  onChange(next: number): void;
  min?: number;
  max?: number;
  /** Ekran okuyucu için: "Adet", "Ekstra shot". */
  label: string;
  size?: number;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  const btn = { width: size, height: size, border: `1px solid ${ds.line2}`, borderRadius: '10px', ...ring } as const;
  return (
    <Box role="group" aria-label={label} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      <IconButton aria-label={t('{name} azalt', '{name}: decrease', { name: label })} disabled={value <= min} onClick={() => onChange(value - 1)} sx={btn}>
        <RemoveIcon fontSize="small" />
      </IconButton>
      <Box component="output" aria-live="polite" aria-label={`${label}: ${value}`} sx={{ minWidth: 32, textAlign: 'center', fontWeight: 700, fontSize: 17, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </Box>
      <IconButton aria-label={t('{name} artır', '{name}: increase', { name: label })} disabled={value >= max} onClick={() => onChange(value + 1)} sx={btn}>
        <AddIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}
