import { alpha, createTheme, type Theme } from '@mui/material/styles';

import { TOUCH_TARGET } from './design/touch';
import { mandarin, brandColors, type ColorMode, type DesignTokens, FONT_BODY, FONT_DISPLAY, tokensFor } from './design/tokens';

/** Panel ve kasada aynı eylem hiyerarşisi. Durum renkleri işlem sonucunu belirtir. */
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
  const register = t.button === mandarin.action;
  const action = register ? t.accent : dark ? brandColors.mint : brandColors.deepMint;
  const pressed = register ? mandarin.pressed : dark ? '#64E7BF' : '#005A43';
  const focusRing = { outline: `2px solid ${action}`, outlineOffset: 2 };
  const touch = '@media (any-pointer: coarse)';
  const status = (main: string, soft: string) => ({ main, light: soft, dark: main, contrastText: dark ? t.bg : '#FFFFFF' });

  const base = createTheme({
    palette: {
      mode,
      ds: t,
      primary: { main: t.button, dark: pressed, light: register ? '#FFAE7C' : dark ? '#91FADA' : '#008260', contrastText: t.buttonText },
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
        selected: alpha(action, dark ? 0.12 : 0.08),
        focus: alpha(action, 0.16),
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

  return createTheme(base, {
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { '--pos-bg': t.bg, '--pos-paper': t.surface, '--pos-ink': t.ink,
            '--pos-sub': t.ink2, '--pos-line': t.line, '--pos-accent': action,
            '--pos-soft': t.accentSoft, '--pos-surface2': t.surface2,
            '--pos-crit': t.crit, '--pos-crit-soft': t.critSoft, colorScheme: mode, WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
          body: { fontFeatureSettings: '"cv11", "ss01"', textRendering: 'optimizeLegibility' },
          '::selection': { background: t.accentSoft, color: t.ink },
          'a:focus-visible, button:focus-visible': focusRing,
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
          root: {
            borderRadius: 8, minHeight: 36, paddingInline: 14, fontVariantNumeric: 'tabular-nums',
            transition: 'background-color 120ms, border-color 120ms, color 120ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            [touch]: { minHeight: TOUCH_TARGET },
          },
          sizeSmall: { minHeight: 30, paddingInline: 10, fontSize: 13, [touch]: { minHeight: TOUCH_TARGET } },
          sizeLarge: { minHeight: 46, paddingInline: 18, fontSize: 15 },
          contained: {
            '&.Mui-disabled': { backgroundColor: t.surface2, color: t.ink2, boxShadow: `inset 0 0 0 1px ${t.line2}` },
          },
          containedPrimary: { '&:active': { backgroundColor: pressed } },
          outlined: {
            backgroundColor: t.surface,
            borderColor: t.controlLine,
            color: t.ink,
            '&:hover': { backgroundColor: t.surface2, borderColor: t.controlLine },
          },
          outlinedPrimary: { '&:hover': { backgroundColor: t.accentSoft, borderColor: action, color: action } },
          outlinedError: { color: t.crit, '&:hover': { backgroundColor: t.critSoft, borderColor: t.crit } },
          text: { color: t.ink, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } },
          textPrimary: { color: action, '&:hover': { backgroundColor: t.accentSoft } },
          textError: { color: t.crit, '&:hover': { backgroundColor: t.critSoft } },
          textInherit: { color: 'inherit' },
          containedError: { backgroundColor: t.crit, color: dark ? t.bg : '#FFFFFF' },
        },
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: 8, [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET }, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } } },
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
              color: action, backgroundColor: t.accentSoft,
              '& .MuiListItemIcon-root': { color: 'inherit' },
              '&:hover': { backgroundColor: t.accentSoft },
            },
          },
        },
      },
      MuiListItemIcon: { styleOverrides: { root: { minWidth: 34, color: t.ink2 } } },
      MuiMenu: {
        styleOverrides: { paper: { border: `1px solid ${t.line}`, boxShadow: 'none' } },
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
            '& .MuiOutlinedInput-notchedOutline': { borderColor: t.controlLine },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: t.ink3 },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: action, borderWidth: 2 },
            '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: t.crit },
          },
        },
      },
      MuiInputLabel: { styleOverrides: { root: { color: t.ink3, '&.Mui-focused': { color: action }, '&.Mui-error': { color: t.crit } } } },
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
          filledPrimary: { backgroundColor: t.accentSoft, color: action, borderColor: 'transparent' },
          outlined: { borderColor: t.controlLine, color: t.ink2 },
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
          indicator: { height: 3, borderRadius: 2, backgroundColor: action },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: { minHeight: 44, textTransform: 'none', fontWeight: 500, fontSize: 14, color: t.ink3, paddingInline: 4, marginRight: 20, minWidth: 0, '&.Mui-selected': { color: action, fontWeight: 600 } },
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
            [touch]: { minHeight: TOUCH_TARGET },
            '&.Mui-selected': { backgroundColor: t.accentSoft, color: action, '&:hover': { backgroundColor: t.accentSoft } },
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
        styleOverrides: { root: { color: action, fontWeight: 500, textUnderlineOffset: '0.16em', '&:focus-visible': focusRing } },
      },
      MuiTooltip: {
        styleOverrides: { tooltip: { backgroundColor: t.ink, color: t.surface, fontSize: 12, fontWeight: 500, borderRadius: 6 }, arrow: { color: t.ink } },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: t.line } } },
      MuiAvatar: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiSnackbarContent: { styleOverrides: { root: { backgroundColor: t.ink, color: t.surface, borderRadius: 10 } } },
      MuiSwitch: {
        styleOverrides: {
          switchBase: {
            '&.Mui-checked:not(.Mui-disabled)': { color: t.buttonText },
            '&.Mui-checked:not(.Mui-disabled) + .MuiSwitch-track': { opacity: 1, backgroundColor: t.button },
          },
          track: { backgroundColor: t.controlLine, opacity: 1 },
        },
      },
      MuiCheckbox: { styleOverrides: { root: { color: t.ink3, [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET } } } },
      MuiRadio: { styleOverrides: { root: { color: t.ink3, [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET } } } },
    },
  });
}

/** Açık tema: testler ve tek tema isteyen yerler için. */
export const theme = makeTheme('light');
