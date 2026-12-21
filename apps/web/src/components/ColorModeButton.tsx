import BrightnessAutoOutlinedIcon from '@mui/icons-material/BrightnessAutoOutlined';
import CheckIcon from '@mui/icons-material/Check';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import { type ReactElement, useState } from 'react';

import { type ColorPref, colorPrefLabel, useColorMode } from '../lib/colorMode';
import { t } from '../i18n';

const PREFS: ColorPref[] = ['light', 'dark', 'system'];

const ICON: Record<ColorPref, ReactElement> = {
  light: <LightModeOutlinedIcon fontSize="small" />,
  dark: <DarkModeOutlinedIcon fontSize="small" />,
  system: <BrightnessAutoOutlinedIcon fontSize="small" />,
};

/**
 * Üst çubukta her zaman görünen görünüm düğmesi: açık, koyu ya da cihaz ayarı.
 * Seçim cihazda saklanır (ColorModeProvider).
 */
export function ColorModeButton({ color }: { color?: 'inherit' | 'default' }) {
  const { pref, setPref } = useColorMode();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = t('Görünüm: {colorPrefLabel}', { colorPrefLabel: colorPrefLabel(pref) });
  return (
    <>
      <Tooltip title={label}>
        <IconButton color={color} aria-label={label} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>
          {ICON[pref]}
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { 'aria-label': t('Görünüm') } }}
      >
        {PREFS.map((p) => (
          <MenuItem
            key={p}
            role="menuitemradio"
            aria-checked={pref === p}
            selected={pref === p}
            onClick={() => {
              setPref(p);
              setAnchor(null);
            }}
          >
            <ListItemIcon>{ICON[p]}</ListItemIcon>
            <ListItemText>{colorPrefLabel(p)}</ListItemText>
            {pref === p && <CheckIcon fontSize="small" sx={{ ml: 2, color: 'text.secondary' }} />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
