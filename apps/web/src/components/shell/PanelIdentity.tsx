import { Box, Stack, Typography } from '@mui/material';

import { BRAND } from '../../config';
import { BrandMark } from '../../design/BrandMark';
import { brandColors, FONT_DISPLAY } from '../../design/tokens';

/** İşletme ve platform panelinde aynı ad ve işaret. */
export function PanelIdentity({ context }: { context?: string }) {
  return (
    <Stack direction="row" alignItems="center" gap={1.25} sx={{ minWidth: 0, flex: 1 }}>
      <Box sx={{ flexShrink: 0, display: 'flex' }}><BrandMark size={28} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap title={BRAND} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 650, fontSize: 18, lineHeight: 1.25 }}>
          {BRAND}
        </Typography>
        {context && <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>{context}</Typography>}
      </Box>
    </Stack>
  );
}

/** Koyu menüde bulunulan sayfa: safran zemin, mürekkep yazı. */
export const navigationSelection = {
  '&[aria-current="page"], &[aria-current="page"]:hover': {
    bgcolor: brandColors.saffron,
    color: brandColors.ink,
    fontWeight: 650,
    boxShadow: 'none',
    '& .MuiListItemIcon-root, & .MuiListItemIcon-root svg': { color: 'inherit' },
  },
};
