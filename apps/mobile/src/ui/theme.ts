/** Web panelindeki değerlerle aynı (docs/tasarim-dili.md). */
export const brandColors = {
  ink: '#111111',
  ink2: '#303030',
} as const;

export const colors = {
  primary: brandColors.ink,
  primaryDark: brandColors.ink,
  accent: brandColors.ink,
  selected: '#F1F1F1',
  bg: '#FFFFFF',
  card: '#FFFFFF',
  text: brandColors.ink,
  muted: '#606060',
  border: '#E5E7EB',
  inputBorder: '#797979',
  disabled: '#F1F1F1',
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
  primary: { bg: colors.primary, pressed: brandColors.ink2, fg: colors.card },
  success: { bg: colors.success, pressed: brandColors.ink2, fg: colors.card },
  danger: { bg: colors.danger, pressed: '#7F1D14', fg: colors.card },
  plain: { bg: 'transparent', pressed: colors.selected, fg: colors.primary },
  inverse: { bg: 'transparent', pressed: brandColors.ink2, fg: colors.card },
  disabled: { bg: colors.disabled, pressed: colors.disabled, fg: colors.muted },
} as const;

export const banners = {
  error: { bg: '#F7E4DF', fg: '#7F1D14' },
  success: { bg: '#DCF1E5', fg: '#175137' },
  info: { bg: colors.selected, fg: colors.text },
  warning: { bg: '#FFF5D6', fg: colors.text },
} as const;

export const space = (n: number) => n * 8;
export const touchTarget = 48;
export const radius = { card: 6, control: 10, pill: 9999 } as const;
