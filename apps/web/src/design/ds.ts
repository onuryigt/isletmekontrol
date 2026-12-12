import { type Theme, useTheme } from '@mui/material/styles';

import { type DesignTokens, lightTokens } from './tokens';

/**
 * Temadaki tasarım tokenları. Tema sağlayıcısı dışında (ör. tek başına
 * çizilen bir bileşen testinde) açık temaya düşer, hata vermez.
 */
export const dsOf = (t: Theme): DesignTokens => (t.palette as { ds?: DesignTokens }).ds ?? lightTokens;

export const useDs = (): DesignTokens => dsOf(useTheme());
