import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

import { type ColorPref, colorPrefLabel, useColorMode } from '../lib/colorMode';
import { t } from '../i18n';

const PREFS: ColorPref[] = ['light', 'dark', 'system'];

/** Görünüm seçimi: açık, koyu ya da cihazın ayarı. */
export function ColorModeSwitch({ compact = false }: { compact?: boolean }) {
  const { pref, setPref } = useColorMode();
  return (
    <Box>
      {!compact && (
        <Typography id="gorunum-etiket" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.75 }}>
          {t('Görünüm')}
        </Typography>
      )}
      <ToggleButtonGroup
        exclusive
        size="small"
        value={pref}
        onChange={(_, v: ColorPref | null) => v && setPref(v)}
        aria-label={t('Görünüm')}
        fullWidth
      >
        {PREFS.map((p) => (
          <ToggleButton key={p} value={p} aria-label={colorPrefLabel(p)}>
            {colorPrefLabel(p)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  );
}
