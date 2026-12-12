import type { SxProps, Theme } from '@mui/material';

/** Parmakla dokunulan hedeflerin en küçük boyu (WCAG 2.5.5, Apple HIG 44 pt). */
export const TOUCH_TARGET = 44;

/**
 * Personel uygulamasının kökünde: içindeki tüm düğme, simge düğmesi, seçim
 * düğmesi, onay kutusu ve liste satırı en az 44 px olur. "small" boyutlu
 * düğmeler de yazı küçük kalsa bile parmağa yetecek alan alır. `&&` seçicinin
 * önceliğini artırır; temanın küçük düğme yüksekliğini ezmek için gerekli.
 */
export const touchTargetsSx: SxProps<Theme> = {
  '&& .MuiButton-root, && .MuiToggleButton-root, && .MuiListItemButton-root, && .MuiTab-root': { minHeight: TOUCH_TARGET },
  '&& .MuiIconButton-root, && .MuiCheckbox-root, && .MuiRadio-root, && .MuiSwitch-switchBase': { minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET },
  '&& .MuiChip-clickable': { minHeight: 36, my: 0.5 },
};
