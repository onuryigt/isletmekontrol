/** Stok durumu: gruplara göre değer. Üst grubun satırı altındakileri kapsar. */
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Accordion, AccordionDetails, AccordionSummary, Box, Typography } from '@mui/material';

import { fmtMoney } from '../../../lib/format';
import type { LevelStatus } from '../../../lib/stock';
import { t } from '../../../i18n';

export function GroupTotals({ rows }: { rows: NonNullable<LevelStatus['categoryTotals']> }) {
  return (
    <Accordion disableGutters variant="outlined" sx={{ mb: 2, borderRadius: 1, '&::before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography variant="subtitle1" component="h2" fontWeight={600}>
          {t('Gruplara göre stok değeri')}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('Üst grubun tutarı altındaki grupları da içerir.')}
        </Typography>
        <Box component="ul" aria-label={t('Gruplara göre stok değeri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {rows.map((r) => (
            <Box component="li" key={r.id} sx={{ display: 'flex', gap: 2, justifyContent: 'space-between', borderTop: 1, borderColor: 'divider', py: 1, paddingInlineStart: `${(r.depth - 1) * 16}px` }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: r.depth === 1 ? 600 : 400, overflowWrap: 'anywhere' }}>
                  {r.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {[t('{n} ürün', { n: r.count }), r.criticalCount > 0 && t('{n} kritik', { n: r.criticalCount }), r.unpricedCount > 0 && t('{unpricedCount} ürünün alış fiyatı yok', { unpricedCount: r.unpricedCount })].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {r.stockValue === null ? '–' : fmtMoney(r.stockValue)}
              </Typography>
            </Box>
          ))}
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}
