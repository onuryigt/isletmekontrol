/** Web panelindeki değerlerle aynı (docs/tasarim-dili.md). Safran açık zeminde yazı rengi olmaz. */
export const brandColors = {
  saffron: '#FFC233',
  saffronPressed: '#EDA90C',
  ink: '#16262C',
  ink2: '#2D4048',
} as const;

export const colors = {
  primary: brandColors.ink,
  primaryDark: brandColors.ink,
  accent: brandColors.ink,
  selected: '#E6E5DF',
  bg: '#EFEEEA',
  card: '#FFFFFF',
  text: brandColors.ink,
  muted: '#596468',
  border: '#DCDBD5',
  inputBorder: '#737F83',
  disabled: '#E6E5DF',
  success: brandColors.ink,
  danger: '#A3271B',
  warning: brandColors.ink,
  info: brandColors.ink,
  attendance: brandColors.ink,
  shift: brandColors.ink,
  tasks: brandColors.ink,
  leave: brandColors.ink,
  notifications: brandColors.ink,
  count: brandColors.ink,
} as const;

export const buttonColors = {
  primary: { bg: brandColors.saffron, pressed: brandColors.saffronPressed, fg: brandColors.ink },
  success: { bg: colors.success, pressed: brandColors.ink2, fg: colors.card },
  danger: { bg: colors.danger, pressed: '#7F1D14', fg: colors.card },
  plain: { bg: 'transparent', pressed: colors.selected, fg: colors.primary },
  inverse: { bg: 'transparent', pressed: brandColors.ink2, fg: brandColors.saffron },
  disabled: { bg: colors.disabled, pressed: colors.disabled, fg: colors.muted },
} as const;

export const banners = {
  error: { bg: '#F7E4DF', fg: '#7F1D14' },
  success: { bg: colors.selected, fg: colors.text },
  info: { bg: colors.selected, fg: colors.text },
  warning: { bg: '#FFF0C9', fg: colors.text },
} as const;

export const space = (n: number) => n * 8;
export const touchTarget = 48;
export const radius = { card: 12, control: 10 } as const;
