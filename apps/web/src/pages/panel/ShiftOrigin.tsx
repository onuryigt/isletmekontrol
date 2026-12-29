import { Box } from '@mui/material';
import type { Shift } from '../../api/types';
import { t } from '../../i18n';

export function shiftSourceLabel(source: Shift['source']) {
  switch (source) {
    case 'MANUAL': return t('Elle');
    case 'SUGGESTION': return t('Öneri');
    case 'TEMPLATE': return t('Şablon');
    case 'COPY': return t('Kopya');
    case 'OPEN_SHIFT': return t('Açık vardiya');
    case 'FIXED': return t('Sabit mesai');
    default: return null;
  }
}

/** Yalnız planlama penceresinde sunucunun bu vardiya için döndürdüğü adlar. */
export function ShiftOrigin({ shift }: { shift: Shift }) {
  const rows = [
    [t('Kaynak'), shiftSourceLabel(shift.source)],
    [t('Hazırlayan'), shift.proposedByName],
    [t('Onaylayan'), shift.approvedByName],
  ].filter(([, value]) => value?.trim());
  if (!rows.length) return null;
  return (
    <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr)', gap: 0.5,
      typography: 'body2', overflowWrap: 'anywhere', '@media print': { display: 'none' } }}>
      {rows.map(([label, value]) => (
        <Box key={label} sx={{ display: 'contents' }} component="div">
          <Box component="dt" color="text.secondary">{label}</Box>
          <Box component="dd" sx={{ m: 0, fontWeight: 600 }}>{value}</Box>
        </Box>
      ))}
    </Box>
  );
}
