/** Etiket ve değer satırları: personel kartı ve "Dosyam" ekranındaki bilgi bölümleri. */
import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { useDs } from '../../design/ds';
import { t } from '../../i18n';

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  const ds = useDs();
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" sx={{ fontSize: 12, fontWeight: 500, color: ds.ink3, m: 0 }}>
        {label}
      </Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, mt: 0.25, wordBreak: 'break-word' }}>
        {children || <Box component="span" sx={{ color: ds.ink3 }}>{t('Girilmemiş')}</Box>}
      </Typography>
    </Box>
  );
}

export function FactGrid({ children }: { children: ReactNode }) {
  return (
    <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)' }, columnGap: 3, rowGap: 2, m: 0 }}>
      {children}
    </Box>
  );
}
