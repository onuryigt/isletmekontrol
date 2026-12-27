import { Box, Stack, Typography } from '@mui/material';

import { BRAND } from '../../config';
import { BrandMark } from '../../design/BrandMark';
import { FONT_DISPLAY, shape } from '../../design/tokens';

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

/** Seçilen sayfada yazı ile dolgu birlikte değişir. */
export const navigationSelection = {
  '&[aria-current="page"], &[aria-current="page"]:hover': {
    bgcolor: 'primary.main',
    borderRadius: shape.pill,
    color: 'primary.contrastText',
    fontWeight: 650,
    boxShadow: 'none',
    '& .MuiListItemIcon-root, & .MuiListItemIcon-root svg': { color: 'inherit' },
  },
};
