import { Box, Stack, Typography } from '@mui/material';

import { BRAND } from '../../config';
import { BrandMark } from '../../design/BrandMark';
import { brandColors, FONT_DISPLAY } from '../../design/tokens';

/** Both business and operator consoles keep the same wordmark and navigation cues. */
export function PanelIdentity({ context }: { context?: string }) {
  return (
    <Stack direction="row" alignItems="center" gap={1.25} sx={{ minWidth: 0, flex: 1 }}>
      <Box sx={{ flexShrink: 0, display: 'flex' }}><BrandMark size={28} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap title={BRAND} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 18, lineHeight: 1.25, letterSpacing: '-0.025em' }}>
          {BRAND}
        </Typography>
        {context && <Typography variant="body2" sx={{ color: brandColors.mint, fontWeight: 600 }}>{context}</Typography>}
      </Box>
    </Stack>
  );
}

export const navigationSelection = {
  '&[aria-current="page"], &[aria-current="page"]:hover': {
    bgcolor: 'info.light',
    color: 'info.main',
    fontWeight: 650,
    boxShadow: 'none',
    '& .MuiListItemIcon-root': { color: 'inherit' },
    '&::before': {
      content: '""', position: 'absolute', left: 0, top: '25%', height: '50%',
      width: 3, bgcolor: 'currentColor', borderRadius: 1,
    },
  },
};
