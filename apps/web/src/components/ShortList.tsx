import { Box, Button, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { t } from '../i18n';

const FIRST = 4;

/** Başlıklı madde listesi: ilk birkaçı görünür, kalanı yerinde açılır. Boşsa hiç çizilmez. */
export function ShortList({ title, items, children }: { title: string; items: string[]; children?: ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h3" variant="subtitle2">
        {title}
      </Typography>
      <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5 }}>
        {(all ? items : items.slice(0, FIRST)).map((x, i) => (
          <Typography component="li" variant="body2" key={i} sx={{ overflowWrap: 'anywhere' }}>
            {x}
          </Typography>
        ))}
      </Box>
      {items.length > FIRST && (
        <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
          {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}
        </Button>
      )}
      {children}
    </Box>
  );
}
