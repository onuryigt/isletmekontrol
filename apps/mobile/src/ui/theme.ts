/** Web ve yerel uygulamadaki marka değerleri. Açık zeminde yazı rengi koyu mint. */
export const brandColors = {
  mint: '#00F5B8',
  ink: '#062A20',
  graphite: '#111314',
  deepMint: '#006E51',
} as const;

export const colors = {
  primary: brandColors.deepMint,
  primaryDark: brandColors.ink,
  accent: brandColors.deepMint,
  selected: '#DBF6ED',
  bg: '#F3F6F5',
  card: '#FFFFFF',
  text: brandColors.graphite,
  muted: '#50615B',
  border: '#D6E0DC',
  inputBorder: '#71817B',
  disabled: '#E1E9E6',
  success: '#0F762F',
  danger: '#B42318',
  warning: '#8A5300',
  info: '#1F5FBF',
  attendance: brandColors.deepMint,
  shift: brandColors.deepMint,
  tasks: brandColors.deepMint,
  leave: brandColors.deepMint,
  notifications: brandColors.deepMint,
  count: brandColors.deepMint,
} as const;

export const buttonColors = {
  primary: { bg: brandColors.mint, pressed: '#00DCA5', fg: brandColors.ink },
  success: { bg: colors.success, pressed: '#095623', fg: colors.card },
  danger: { bg: colors.danger, pressed: '#8A1F1F', fg: colors.card },
  plain: { bg: 'transparent', pressed: colors.selected, fg: colors.primary },
  inverse: { bg: 'transparent', pressed: brandColors.ink, fg: brandColors.mint },
  disabled: { bg: colors.disabled, pressed: colors.disabled, fg: colors.muted },
} as const;

export const banners = {
  error: { bg: '#FDECEC', fg: '#8A1F1F' },
  success: { bg: '#E8F6EF', fg: '#1D6B47' },
  info: { bg: '#E8F1FB', fg: '#1D4F7A' },
  warning: { bg: '#FDF3E6', fg: '#7A4A12' },
} as const;

export const space = (n: number) => n * 8;
export const touchTarget = 48;
export const radius = { card: 12, control: 10 } as const;
