import { alpha, createTheme, type Theme } from '@mui/material/styles';

import { type ColorMode, type DesignTokens, FONT_BODY, FONT_DISPLAY, tokensFor } from './design/tokens';

/*
 * Tasarım dili "Sakin operasyon" (docs/tasarim-dili.md) MUI teması.
 * - Birincil düğme siyah (koyu temada açık), mavi yalnızca veri ve bağlantı,
 *   yeşil/amber/kırmızı yalnızca durum.
 * - Gölge yok, ince kenar var. Rakamlar tabloda eşit genişlikte.
 * Bileşenler tokenlara `theme.palette.ds` üzerinden ulaşır.
 */

declare module '@mui/material/styles' {
  interface Palette {
    ds: DesignTokens;
  }
  interface PaletteOptions {
    ds?: DesignTokens;
  }
}

export function makeTheme(mode: ColorMode, t: DesignTokens = tokensFor(mode)): Theme {
  const dark = mode === 'dark';
  const status = (main: string, soft: string) => ({ main, light: soft, dark: main, contrastText: dark ? t.bg : '#FFFFFF' });

  const base = createTheme({
    palette: {
      mode,
      ds: t,
      primary: { main: t.button, dark: t === tokensFor(mode) ? (dark ? '#D6D4CE' : '#33312E') : (dark ? '#64E7BF' : '#005A43'), light: t.ink2, contrastText: t.buttonText },
      secondary: { main: t.ink2, contrastText: t.surface },
      info: status(t.accent, t.accentSoft),
      success: status(t.good, t.goodSoft),
      warning: status(t.warn, t.warnSoft),
      error: status(t.crit, t.critSoft),
      background: { default: t.bg, paper: t.surface },
      text: { primary: t.ink, secondary: t.ink2, disabled: alpha(t.ink3, 0.7) },
      divider: t.line,
      action: {
        hover: alpha(t.ink, dark ? 0.06 : 0.04),
        selected: alpha(t.series1, dark ? 0.16 : 0.1),
        focus: alpha(t.accent, 0.16),
      },
    },
    shape: { borderRadius: 8 },
    typography: {
      fontFamily: FONT_BODY,
      fontSize: 14,
      h1: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 48, lineHeight: 1.05, letterSpacing: '-0.035em' },
      h2: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 36, lineHeight: 1.1, letterSpacing: '-0.03em' },
      h3: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 30, lineHeight: 1.15, letterSpacing: '-0.02em' },
      h4: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 28, lineHeight: 1.2, letterSpacing: '-0.02em' },
      h5: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 24, lineHeight: 1.25, letterSpacing: '-0.015em' },
      h6: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 16, lineHeight: 1.35, letterSpacing: '-0.01em' },
      subtitle1: { fontWeight: 600, fontSize: 15, lineHeight: 1.4 },
      subtitle2: { fontWeight: 600, fontSize: 13, lineHeight: 1.4 },
      body1: { fontSize: 14, lineHeight: 1.5 },
      body2: { fontSize: 13, lineHeight: 1.45 },
      caption: { fontSize: 12, lineHeight: 1.4 },
      // Büyük harf + geniş aralıklı etiket kullanılmaz (tasarım dili).
      overline: { fontSize: 12, fontWeight: 500, lineHeight: 1.4, letterSpacing: 0, textTransform: 'none' },
      button: { textTransform: 'none', fontWeight: 600, fontSize: 14, letterSpacing: 0 },
    },
  });

  const focusRing = { outline: `2px solid ${t.accent}`, outlineOffset: 2 };

  return createTheme(base, {
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { '--pos-bg': t.bg, '--pos-paper': t.surface, '--pos-ink': t.ink,
            '--pos-sub': t.ink2, '--pos-line': t.line, '--pos-accent': dark ? '#00F5B8' : '#006E51',
            '--pos-soft': dark ? '#173A32' : '#DBF6ED', '--pos-surface2': t.surface2,
            '--pos-crit': t.crit, '--pos-crit-soft': t.critSoft, colorScheme: mode, WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
          body: { fontFeatureSettings: '"cv11", "ss01"', textRendering: 'optimizeLegibility' },
          '::selection': { background: alpha(t.series1, 0.25) },
          // Tablolarda ve hizalanan rakamlarda eşit genişlikli rakam.
          '.tnum': { fontVariantNumeric: 'tabular-nums' },
        },
      },
      MuiButtonBase: {
        defaultProps: { disableRipple: true },
        styleOverrides: { root: { '&.Mui-focusVisible': focusRing } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 8, minHeight: 36, paddingInline: 14, transition: 'background-color 120ms, border-color 120ms, color 120ms' },
          sizeSmall: { minHeight: 30, paddingInline: 10, fontSize: 13 },
          sizeLarge: { minHeight: 44, paddingInline: 18, fontSize: 15 },
          outlined: {
            backgroundColor: t.surface,
            borderColor: t.line2,
            color: t.ink,
            '&:hover': { backgroundColor: t.surface2, borderColor: t.line2 },
          },
          outlinedError: { color: t.crit, '&:hover': { backgroundColor: t.critSoft, borderColor: t.line2 } },
          text: { color: t.ink, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } },
          textError: { color: t.crit },
          textInherit: { color: 'inherit' },
          containedError: { backgroundColor: t.crit, color: dark ? t.bg : '#FFFFFF' },
        },
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: 8, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } } },
      },
      MuiPaper: {
        styleOverrides: {
          root: { backgroundImage: 'none' },
          outlined: { borderColor: t.line },
        },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        styleOverrides: { root: { borderRadius: 12 } },
      },
      MuiCardActionArea: {
        styleOverrides: { root: { '&:hover .MuiCardActionArea-focusHighlight': { opacity: dark ? 0.06 : 0.03 } } },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: 'inherit' },
        styleOverrides: { root: { backgroundColor: t.surface, color: t.ink } },
      },
      MuiDrawer: {
        styleOverrides: { paper: { backgroundColor: t.bg, borderColor: t.line } },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            '&.Mui-selected, &.active': {
              backgroundColor: t.surface,
              boxShadow: `inset 0 0 0 1px ${t.line}`,
              '&:hover': { backgroundColor: t.surface },
            },
          },
        },
      },
      MuiListItemIcon: { styleOverrides: { root: { minWidth: 34, color: t.ink2 } } },
      MuiMenu: {
        styleOverrides: { paper: { border: `1px solid ${t.line}`, boxShadow: dark ? '0 8px 24px rgba(0,0,0,0.5)' : '0 8px 24px rgba(26,25,23,0.08)' } },
      },
      MuiPopover: { styleOverrides: { paper: { backgroundImage: 'none' } } },
      MuiDialog: {
        styleOverrides: { paper: { borderRadius: 14, border: dark ? `1px solid ${t.line}` : undefined } },
      },
      MuiDialogTitle: { styleOverrides: { root: { fontFamily: FONT_DISPLAY, fontWeight: 600, fontSize: 18, letterSpacing: '-0.01em' } } },
      MuiTextField: { defaultProps: { fullWidth: true, size: 'small' } },
      MuiFormControl: { defaultProps: { size: 'small' } },
      MuiInputBase: {
        styleOverrides: {
          // iPhone 16 pikselden küçük yazılı alana odaklanınca sayfayı büyütür.
          input: ({ theme }: { theme: Theme }) => ({ [theme.breakpoints.down('sm')]: { fontSize: 16 } }),
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            backgroundColor: t.surface,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: t.line2 },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: t.ink3 },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: t.accent, borderWidth: 1.5 },
            '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: t.crit },
          },
        },
      },
      MuiInputLabel: { styleOverrides: { root: { color: t.ink3, '&.Mui-focused': { color: t.accent } } } },
      MuiFormHelperText: { styleOverrides: { root: { marginInline: 2 } } },
      MuiChip: {
        styleOverrides: {
          root: { height: 24, borderRadius: 999, fontSize: 12, fontWeight: 500 },
          label: { paddingInline: 9 },
          filled: { backgroundColor: t.surface2, color: t.ink2, border: `1px solid ${t.line}` },
          filledSuccess: { backgroundColor: t.goodSoft, color: t.good, borderColor: 'transparent' },
          filledWarning: { backgroundColor: t.warnSoft, color: t.warn, borderColor: 'transparent' },
          filledError: { backgroundColor: t.critSoft, color: t.crit, borderColor: 'transparent' },
          filledInfo: { backgroundColor: t.accentSoft, color: t.accent, borderColor: 'transparent' },
          filledPrimary: { backgroundColor: t.ink, color: t.surface, borderColor: 'transparent' },
          outlined: { borderColor: t.line2, color: t.ink2 },
          sizeSmall: { height: 22, fontSize: 11.5 },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: { borderRadius: 10, alignItems: 'flex-start', fontSize: 13.5 },
          standardSuccess: { backgroundColor: t.goodSoft, color: t.ink, '& .MuiAlert-icon': { color: t.good } },
          standardWarning: { backgroundColor: t.warnSoft, color: t.ink, '& .MuiAlert-icon': { color: t.warn } },
          standardError: { backgroundColor: t.critSoft, color: t.ink, '& .MuiAlert-icon': { color: t.crit } },
          standardInfo: { backgroundColor: t.accentSoft, color: t.ink, '& .MuiAlert-icon': { color: t.accent } },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: { minHeight: 44, borderBottom: `1px solid ${t.line}` },
          indicator: { height: 2, backgroundColor: t.ink },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: { minHeight: 44, textTransform: 'none', fontWeight: 500, fontSize: 14, color: t.ink3, paddingInline: 4, marginRight: 20, minWidth: 0, '&.Mui-selected': { color: t.ink } },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: {
          root: { backgroundColor: t.surface2, border: `1px solid ${t.line}`, borderRadius: 8, padding: 3, gap: 2 },
          grouped: { border: 0, borderRadius: '6px !important', margin: 0 },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 500,
            fontSize: 13,
            color: t.ink2,
            paddingBlock: 4,
            paddingInline: 12,
            '&.Mui-selected': { backgroundColor: t.surface, color: t.ink, boxShadow: `0 0 0 1px ${t.line}`, '&:hover': { backgroundColor: t.surface } },
          },
        },
      },
      MuiTableContainer: { styleOverrides: { root: { borderRadius: 12 } } },
      MuiTableCell: {
        styleOverrides: {
          root: { borderColor: t.line, fontVariantNumeric: 'tabular-nums' },
          head: { backgroundColor: t.surface2, color: t.ink3, fontSize: 12, fontWeight: 500, lineHeight: 1.3 },
          body: { fontSize: 13 },
          footer: { color: t.ink, fontSize: 13, fontWeight: 600, borderTop: `1px solid ${t.line2}` },
        },
      },
      MuiTableRow: {
        styleOverrides: {
          root: {
            '&.MuiTableRow-hover:hover': { backgroundColor: t.surface2 },
            '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: t.accentSoft },
            '&:last-of-type > td': { borderBottom: 0 },
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { height: 8, borderRadius: 999, backgroundColor: t.accentSoft },
          bar: { borderRadius: 999, backgroundColor: t.series1 },
        },
      },
      MuiCircularProgress: { defaultProps: { color: 'inherit' }, styleOverrides: { root: { color: t.ink3 } } },
      MuiLink: {
        defaultProps: { underline: 'hover' },
        styleOverrides: { root: { color: t.accent, fontWeight: 500 } },
      },
      MuiTooltip: {
        styleOverrides: { tooltip: { backgroundColor: t.ink, color: t.surface, fontSize: 12, fontWeight: 500, borderRadius: 6 }, arrow: { color: t.ink } },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: t.line } } },
      MuiAvatar: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiSnackbarContent: { styleOverrides: { root: { backgroundColor: t.ink, color: t.surface, borderRadius: 10 } } },
      MuiSwitch: {
        styleOverrides: {
          switchBase: { '&.Mui-checked': { color: '#FFFFFF' }, '&.Mui-checked + .MuiSwitch-track': { opacity: 1, backgroundColor: t.good } },
          track: { backgroundColor: t.line2, opacity: 1 },
        },
      },
      MuiCheckbox: { styleOverrides: { root: { color: t.ink3 } } },
      MuiRadio: { styleOverrides: { root: { color: t.ink3 } } },
    },
  });
}

/** Açık tema: testler ve tek tema isteyen yerler için. */
export const theme = makeTheme('light');
