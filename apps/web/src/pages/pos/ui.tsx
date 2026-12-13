/** Satış ekranının ortak küçük parçaları. */
import { Box, type SxProps, type Theme } from '@mui/material';
import type { ReactNode } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';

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
const FALLBACK_COLORS = ['#2F7DD1', '#0F8A6A', '#C2410C', '#7C3AED', '#B45309', '#BE185D', '#0E7490', '#4D7C0F'];

export function categoryColor(color: string | null | undefined, index: number): string {
  if (color && /^#[0-9a-f]{6}$/i.test(color)) return color;
  return FALLBACK_COLORS[((index % FALLBACK_COLORS.length) + FALLBACK_COLORS.length) % FALLBACK_COLORS.length];
}

/** Büyük rakam yazısı. */
export const displayNumberSx = { fontFamily: FONT_DISPLAY, fontWeight: 700, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' } as const;

/** Odak halkası (klavyeyle gezinirken görünür). */
export function useFocusRing() {
  const ds = useDs();
  return { '&:focus-visible': { outline: `3px solid ${ds.accent}`, outlineOffset: 2 } } as const;
}

/** Türkçe büyük/küçük harf duyarsız arama anahtarı. */
export const searchKey = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFC').trim();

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
