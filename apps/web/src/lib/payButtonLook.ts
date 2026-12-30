import type { PayButton } from './posFloor';
import { loyaltyCardInk } from '../design/tokens';

/** Rolüne kapatılmış düğme gösterilmez. Kişinin yetkileri henüz gelmediyse role ayrılmış düğme de beklenir. */
export const shownPayButtons = (buttons: PayButton[] | undefined, ops: { closedPayButtons?: string[] } | null | undefined) =>
  buttons?.filter(b => !b.roleIds?.length || (ops?.closedPayButtons && !ops.closedPayButtons.includes(b.name)));

/** Seçilen renk zemin olur, yazı rengi okunacak biçimde kendiliğinden seçilir. */
export const payButtonSx = ({ color, wide }: Pick<PayButton, 'color' | 'wide'>) => ({
  ...(wide ? { minHeight: 64, minWidth: 200, fontSize: 18, fontWeight: 700 } : { minHeight: 48 }),
  ...(color ? { '&:not(.Mui-disabled)': { bgcolor: color, borderColor: color, color: loyaltyCardInk(color), '&:hover': { bgcolor: color, filter: 'brightness(0.92)' } } } : {}),
});
