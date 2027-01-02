import { alpha, createTheme, type Theme } from '@mui/material/styles';

import { SelectLabelSlot, SelectSlot, UNCHOSEN_CLASS } from './components/ui/SelectSlots';
import { TOUCH_TARGET } from './design/touch';
import { brandColors, type ColorMode, type DesignTokens, FONT_BODY, FONT_DISPLAY, navTokens, shape, tokensFor } from './design/tokens';

/**
 * Panel, kasa ve telefon aynı temayı kullanır (docs/tasarim-dili.md).
 * `primary` okunur renktir (açıkta mürekkep, koyuda beyaz): yazı, simge ve
 * seçili dolgu. Sarı yalnız uyarı ve bekleyen işlemlerde kullanılır.
 */
declare module '@mui/material/styles' {
  interface Palette {
    ds: DesignTokens;
  }
  interface PaletteOptions {
    ds?: DesignTokens;
  }
}

/**
 * Alanlar bulunduğu satırı doldurur (`fullWidth`). Yan yana dizilen satırda ise
 * bu, yanındaki yazıyı ve düğmeyi ezer, her süzgeci ayrı satıra atar. Bu yüzden
 * yatay `Stack` içindeki alan genişliğini paylaşır: ortak bir tabandan başlar,
 * boş yer varsa büyür. Kendi `width` ya da `flex` değerini yazan alana dokunulmaz.
 */
const ROW_FIELD_WIDTH = 200;
const WRAPPED_FIELD_MAX = 340;
type SxLike = { ownerState?: { fullWidth?: boolean; sx?: unknown } };
const setsOwnWidth = (sx: unknown): boolean =>
  Array.isArray(sx) ? sx.some(setsOwnWidth) : !!sx && typeof sx === 'object' && ['width', 'flex', 'flexGrow', 'flexBasis'].some((k) => k in sx);

function rowFields(theme: Theme, direction: unknown, wraps: boolean): Record<string, unknown> {
  const inRow = { '--alan-en': 'auto', '--alan-esnek': `1 1 ${ROW_FIELD_WIDTH}px`, '--alan-en-cok': wraps ? `${WRAPPED_FIELD_MAX}px` : 'none' };
  const inColumn = { '--alan-en': '100%', '--alan-esnek': '0 1 auto', '--alan-en-cok': 'none' };
  const rule = (d: unknown) => ({ '& > .MuiTextField-root': String(d).startsWith('row') ? inRow : inColumn });
  if (typeof direction === 'string') return direction.startsWith('row') ? rule(direction) : {};
  if (!direction || typeof direction !== 'object') return {};
  const steps = Array.isArray(direction) ? theme.breakpoints.keys.map((k, i) => [k, direction[i]] as const) : theme.breakpoints.keys.map((k) => [k, (direction as Record<string, unknown>)[k]] as const);
  return Object.fromEntries(steps.filter(([, d]) => d).map(([k, d]) => [theme.breakpoints.up(k), rule(d)]));
}

/**
 * Satır dar gelince önce yazı alt satıra iner, düğmenin adı bölünmez; yazı en dar
 * hâline gelince düğme de daralır, taşma olmaz. `:where` ile yazıldığı için öğenin
 * kendi `flexShrink` değeri geçerlidir.
 */
const TEXT_YIELDS_FIRST = { ':where(&) > :where(.MuiTypography-root, .MuiBox-root, .MuiStack-root)': { flexShrink: 20 } };

export function makeTheme(mode: ColorMode, t: DesignTokens = tokensFor(mode)): Theme {
  const dark = mode === 'dark';
  const action = t.accent;
  const onAction = dark ? brandColors.ink : '#FFFFFF';
  const focusRing = { outline: `2px solid ${dark ? brandColors.focusDark : brandColors.focus}`, outlineOffset: 2 };
  const touch = '@media (any-pointer: coarse)';
  const status = (main: string, soft: string) => ({ main, light: soft, dark: main, contrastText: dark ? brandColors.ink : '#FFFFFF' });

  const base = createTheme({
    palette: {
      mode,
      ds: t,
      primary: { main: action, dark: t.buttonPressed, light: t.accentSoft, contrastText: onAction },
      secondary: { main: t.ink2, contrastText: t.surface },
      info: status(t.accent, t.accentSoft),
      success: status(t.good, t.goodSoft),
      warning: status(t.warn, t.warnSoft),
      error: status(t.crit, t.critSoft),
      background: { default: t.bg, paper: t.surface },
      text: { primary: t.ink, secondary: t.ink2, disabled: t.ink3 },
      divider: t.line,
      action: {
        hover: alpha(t.ink, dark ? 0.06 : 0.04),
        selected: alpha(action, dark ? 0.12 : 0.08),
        focus: alpha(action, 0.16),
      },
    },
    shape: { borderRadius: 6 },
    typography: {
      fontFamily: FONT_BODY,
      fontSize: 14,
      h1: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 48, lineHeight: 1.05, letterSpacing: '-0.03em' },
      h2: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 36, lineHeight: 1.15, letterSpacing: '-0.02em' },
      h3: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 30, lineHeight: 1.2, letterSpacing: '-0.015em' },
      h4: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 28, lineHeight: 1.2, letterSpacing: '-0.015em' },
      h5: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 24, lineHeight: 1.25, letterSpacing: '-0.01em' },
      h6: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 17, lineHeight: 1.35, letterSpacing: 0 },
      subtitle1: { fontWeight: 600, fontSize: 15, lineHeight: 1.4 },
      subtitle2: { fontWeight: 600, fontSize: 14, lineHeight: 1.4 },
      body1: { fontSize: 16, lineHeight: 1.5, letterSpacing: '-0.01em' },
      body2: { fontSize: 14, lineHeight: 1.45 },
      caption: { fontSize: 13, lineHeight: 1.4 },
      // Büyük harf + geniş aralıklı etiket kullanılmaz (tasarım dili).
      overline: { fontSize: 13, fontWeight: 500, lineHeight: 1.4, letterSpacing: 0, textTransform: 'none' },
      button: { textTransform: 'none', fontWeight: 600, fontSize: 15, letterSpacing: 0 },
    },
  });

  return createTheme(base, {
    components: {
      // Sayfa adı h1'dir; bölüm adları ekran okuyucuda düzey atlamaz.
      MuiTypography: { defaultProps: { variantMapping: { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h2', subtitle1: 'h3', subtitle2: 'h3', body1: 'p', body2: 'p', inherit: 'p' } } },
      MuiCssBaseline: {
        styleOverrides: {
          // Tarayıcı düğmeye ve kutuya kendi yazı tipini verir; hepsi sayfanınkini kullanır.
          'button, input, select, textarea, optgroup': { fontFamily: 'inherit' },
          // Bileşensiz bağlantı tarayıcının mavisini almaz.
          ':where(a)': { color: 'inherit' },
          html: { '--pos-bg': t.bg, '--pos-paper': t.surface, '--pos-ink': t.ink,
            '--pos-sub': t.ink2, '--pos-line': t.line, '--pos-accent': action,
            '--pos-soft': t.accentSoft, '--pos-button': t.button, '--pos-button-text': t.buttonText,
            '--pos-warn-soft': t.warnSoft, '--pos-control': t.controlLine, '--pos-surface2': t.surface2,
            '--pos-crit': t.crit, '--pos-crit-soft': t.critSoft, colorScheme: mode, WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
          body: { textRendering: 'optimizeLegibility' },
          '::selection': { background: t.button, color: t.buttonText },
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
            borderRadius: shape.pill, minHeight: 44, paddingInline: 16,
            transition: 'background-color 100ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            [touch]: { minHeight: TOUCH_TARGET },
          },
          sizeSmall: { minHeight: 32, paddingInline: 12, fontSize: 14, [touch]: { minHeight: TOUCH_TARGET } },
          sizeLarge: { minHeight: 48, paddingInline: 20, fontSize: 16 },
          contained: {
            '&.Mui-disabled': { backgroundColor: t.surface2, color: t.ink2, boxShadow: `inset 0 0 0 1px ${t.line2}` },
          },
          containedPrimary: {
            backgroundColor: t.button, color: t.buttonText,
            '&:hover, &:active': { backgroundColor: t.buttonPressed },
            // Seçim düğmesi (sekme, süzgeç, gün) ana düğme değildir: mürekkep dolgu.
            '&[aria-pressed="true"]:not(.Mui-disabled), &[aria-current="page"]:not(.Mui-disabled)': { backgroundColor: action, color: onAction },
          },
          outlined: {
            backgroundColor: t.surface,
            borderColor: t.line2,
            color: t.ink,
            '&:hover': { backgroundColor: t.accentSoft, borderColor: t.line2 },
            '&.Mui-disabled': { backgroundColor: 'transparent', color: t.ink2, borderColor: t.line },
          },
          outlinedError: { color: t.crit, '&:hover': { backgroundColor: t.critSoft, borderColor: t.crit } },
          text: { color: t.ink, '&.Mui-disabled': { color: t.ink2 }, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } },
          textPrimary: { '&:hover': { backgroundColor: t.accentSoft } },
          textError: { color: t.crit, '&:hover': { backgroundColor: t.critSoft } },
          textInherit: { color: 'inherit' },
          containedError: { backgroundColor: t.crit, color: onAction },
          containedInherit: { backgroundColor: t.accentSoft, color: t.ink, '&:hover': { backgroundColor: t.line2 } },
        },
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: '50%', [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET }, '&:hover': { backgroundColor: alpha(t.ink, dark ? 0.08 : 0.05) } } },
      },
      MuiPaper: {
        styleOverrides: {
          root: { backgroundImage: 'none' },
          rounded: { borderRadius: shape.card },
          outlined: { borderColor: t.line },
        },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        // Beyaz zeminde gölge yerine ince bir sınır.
        styleOverrides: {
          root: {
            borderRadius: shape.card, borderColor: t.line, boxShadow: 'none',
          },
        },
      },
      MuiCardActionArea: {
        styleOverrides: { root: { '&:hover .MuiCardActionArea-focusHighlight': { opacity: dark ? 0.06 : 0.03 } } },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: 'inherit' },
        styleOverrides: { root: { backgroundColor: t.bg, color: t.ink, borderRadius: 0 } },
      },
      MuiDrawer: {
        styleOverrides: { paper: { backgroundColor: t.bg, borderColor: t.line, borderRadius: 0 } },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 10,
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
        styleOverrides: { paper: { borderRadius: 12, border: `1px solid ${t.line}`, boxShadow: dark ? 'none' : '0 1px 2px rgba(22,38,44,.10)' } },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            minHeight: 40, fontSize: 15, [touch]: { minHeight: TOUCH_TARGET },
            '&.Mui-selected, &.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': { backgroundColor: t.accentSoft, fontWeight: 600 },
          },
        },
      },
      MuiPopover: { styleOverrides: { paper: { backgroundImage: 'none' } } },
      MuiDialog: {
        styleOverrides: { paper: {
          borderRadius: 14, boxShadow: 'none', border: dark ? `1px solid ${t.line}` : undefined,
          // Düğmeleri saran form bütün pencereyi kaydırıp "Kaydet"i ekranın altına itmesin: yalnız içerik kayar.
          '& > form:has(> .MuiDialogActions-root)': { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 },
        } },
      },
      // Telefonda düğmeler sığmazsa adları bölünmez, alt satıra geçer.
      MuiDialogActions: { styleOverrides: { root: { flexWrap: 'wrap', rowGap: 8 } } },
      MuiDialogTitle: { styleOverrides: { root: { fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 20, lineHeight: 1.3 } } },
      MuiTextField: {
        defaultProps: { fullWidth: true, size: 'small', slots: { select: SelectSlot, inputLabel: SelectLabelSlot } },
        styleOverrides: {
          root: ({ ownerState }: SxLike) => (ownerState?.fullWidth && !setsOwnWidth(ownerState.sx)
            ? { width: 'var(--alan-en, 100%)', flex: 'var(--alan-esnek, 0 1 auto)', maxWidth: 'var(--alan-en-cok, none)' }
            : {}),
        },
      },
      MuiStack: {
        styleOverrides: {
          root: ({ ownerState, theme }: { ownerState?: unknown; theme: Theme }) => {
            const { direction, useFlexGap } = (ownerState ?? {}) as { direction?: unknown; useFlexGap?: boolean };
            return { ...rowFields(theme, direction, !!useFlexGap), ...TEXT_YIELDS_FIRST };
          },
        },
      },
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
            borderRadius: shape.table,
            '&:has(input[type=search])': { borderRadius: shape.pill },
            backgroundColor: t.surface,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: t.controlLine },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: t.ink3 },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: action, borderWidth: 2 },
            '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: t.crit },
            [`&.${UNCHOSEN_CLASS} .MuiSelect-select`]: { color: t.ink3 },
          },
        },
      },
      MuiInputLabel: { styleOverrides: { root: { color: t.ink3, '&.Mui-focused': { color: action }, '&.Mui-error': { color: t.crit } } } },
      MuiFormHelperText: { styleOverrides: { root: { marginInline: 2 } } },
      MuiChip: {
        styleOverrides: {
          root: { height: 26, borderRadius: shape.pill, fontSize: 13, fontWeight: 550 },
          label: { paddingInline: 8 },
          filled: { backgroundColor: t.accentSoft, color: t.ink },
          filledSuccess: { backgroundColor: t.goodSoft, color: t.good },
          filledWarning: { backgroundColor: t.warnSoft, color: t.ink },
          filledError: { backgroundColor: t.critSoft, color: t.crit },
          filledInfo: { backgroundColor: t.accentSoft, color: t.accent },
          filledPrimary: { backgroundColor: action, color: onAction },
          outlined: { borderColor: t.line2, color: t.ink2 },
          sizeSmall: { height: 24, fontSize: 13 },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: { borderRadius: 12, alignItems: 'flex-start', fontSize: 14 },
          standardSuccess: { backgroundColor: t.goodSoft, color: t.ink, '& .MuiAlert-icon': { color: t.good } },
          standardWarning: { backgroundColor: t.warnSoft, color: t.ink, '& .MuiAlert-icon': { color: t.warn } },
          standardError: { backgroundColor: t.critSoft, color: t.ink, '& .MuiAlert-icon': { color: t.crit } },
          standardInfo: { backgroundColor: t.accentSoft, color: t.ink, '& .MuiAlert-icon': { color: t.accent } },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: { minHeight: 44, borderBottom: `1px solid ${t.line}` },
          indicator: { height: 3, backgroundColor: action },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: { minHeight: 44, textTransform: 'none', fontWeight: 550, fontSize: 15, color: t.ink3, paddingInline: 4, marginRight: 20, minWidth: 0, '&.Mui-selected': { color: action, fontWeight: 600 } },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: {
          root: ({ ownerState }: { ownerState?: { fullWidth?: boolean } }) => ({ backgroundColor: t.surface2, borderRadius: shape.pill, padding: 3, gap: 2, flexWrap: ownerState?.fullWidth ? 'nowrap' : 'wrap' }),
          grouped: { border: 0, borderRadius: `${shape.pill} !important`, margin: 0 },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 550,
            fontSize: 14,
            color: t.ink2,
            paddingBlock: 4,
            paddingInline: 12,
            [touch]: { minHeight: TOUCH_TARGET },
            '&.Mui-selected': { backgroundColor: action, color: onAction, '&:hover': { backgroundColor: action } },
          },
        },
      },
      MuiTableContainer: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            // Başlıktaki gizli yazılar (ör. "İşlemler") kapla birlikte kaysın, sayfayı yana taşırmasın.
            position: 'relative',
            // Kap yana kayar: satırın adı (ilk sütun, varsa onay kutusundan sonraki) ve düğmeler
            // sözcük sözcük bölünmez, sütun genişler. Hücrenin kendi ayarı geçerlidir.
            ':where(&) :where(td.MuiTableCell-body:first-of-type:not(.MuiTableCell-paddingCheckbox), .MuiTableCell-paddingCheckbox + td)': { minWidth: 150 },
            ':where(&) :where(td .MuiButton-root)': { whiteSpace: 'nowrap' },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: { borderColor: t.line, fontVariantNumeric: 'tabular-nums' },
          head: { backgroundColor: t.surface2, color: t.ink3, fontSize: 13, fontWeight: 550, lineHeight: 1.3 },
          body: { fontSize: 14 },
          footer: { color: t.ink, fontSize: 14, fontWeight: 600, borderTop: `1px solid ${t.line2}` },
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
          root: { height: 8, borderRadius: 4, backgroundColor: t.accentSoft },
          bar: { borderRadius: 4, backgroundColor: t.series1 },
        },
      },
      MuiCircularProgress: { defaultProps: { color: 'inherit' }, styleOverrides: { root: { color: t.ink3 } } },
      MuiLink: {
        defaultProps: { underline: 'always' },
        styleOverrides: { root: { color: action, fontWeight: 600, textUnderlineOffset: '0.2em', textDecorationColor: t.line2, '&:hover': { textDecorationColor: 'currentColor' }, '&:focus-visible': focusRing } },
      },
      MuiTooltip: {
        styleOverrides: { tooltip: { backgroundColor: t.ink, color: t.surface, fontSize: 13, fontWeight: 500, borderRadius: 8 }, arrow: { color: t.ink } },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: t.line } } },
      // Sayı bekleyen iştir, hata değil: safran zemin, mürekkep rakam.
      MuiBadge: { styleOverrides: { colorError: { '&.MuiBadge-standard': { backgroundColor: brandColors.saffron, color: brandColors.ink } } } },
      MuiAvatar: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiSnackbarContent: { styleOverrides: { root: { backgroundColor: t.ink, color: t.surface, borderRadius: 12, boxShadow: 'none' } } },
      MuiSwitch: {
        styleOverrides: {
          switchBase: {
            // Açık anahtar seçili öğedir: mürekkep dolgu (koyuda beyaz), safran değil.
            '&.Mui-checked:not(.Mui-disabled) .MuiSwitch-thumb': { color: onAction, border: `3px solid ${action}` },
            '&.Mui-checked:not(.Mui-disabled) + .MuiSwitch-track': { opacity: 1, backgroundColor: action },
          },
          track: { backgroundColor: t.controlLine, opacity: 1 },
        },
      },
      MuiCheckbox: { styleOverrides: { root: { color: t.ink3, [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET } } } },
      MuiRadio: { styleOverrides: { root: { color: t.ink3, [touch]: { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET } } } },
    },
  });
}

/** Koyu gezinme alanı (panel menüsü): sayfa açıkken de koyu yüzeyde okunur parçalar. */
export const makeNavTheme = (mode: ColorMode): Theme => makeTheme(mode, navTokens(mode));

/** Açık tema: testler ve tek tema isteyen yerler için. */
export const theme = makeTheme('light');
