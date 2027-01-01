import { Alert, Box, Button, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { fmtNumber, fmtPct } from '../../../lib/format';
import { POS_PATHS } from '../../../lib/posPanel';
import type { ReportPage } from '../../../lib/posPayments';

/** Kasada önerilen bahşiş oranlarının sonucu: hangisi seçiliyor, hangisi hiç seçilmiyor, elle en çok ne yazılıyor. */
export function TipRates({ rates: r, canEdit }: { rates: NonNullable<ReportPage['rates']>; canEdit: boolean }) {
  const rows = [...r.presets.map((p) => [fmtPct(p.rate), p.count] as const), [t('Elle yazılan'), r.typed] as const, ...(r.left ? [[t('Para üstü bırakılan'), r.left] as const] : [])];
  const pct = (n: number, all: number) => fmtPct((n * 100) / Math.max(1, all));
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="body2">
        {t('Kasada bahşiş alınabilen {all} ödemenin {n} tanesinde bahşiş bırakıldı ({pct}).', { all: fmtNumber(r.offered), n: fmtNumber(r.tipped), pct: pct(r.tipped, r.offered) })}
        {r.tipped > 0 && ' ' + t('Bırakılan bahşiş hesabın ortalama {pct} kadarı.', { pct: pct(r.tip, r.base) })}
      </Typography>
      {r.tipped > 0 && (
        <Box component="ul" aria-label={t('Seçilen bahşiş oranları')} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5, display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5 }}>
          {rows.map(([label, n]) => <Typography component="li" variant="body2" key={label} sx={{ fontVariantNumeric: 'tabular-nums' }}><span>{label}:</span> <b>{t('{n} kez', { n: fmtNumber(n) })}</b></Typography>)}
        </Box>
      )}
      {(r.add || r.unused.length > 0) && (
        <Alert severity="info" sx={{ mt: 1 }} action={canEdit ? <Button component={RouterLink} to={POS_PATHS.settings} color="inherit" size="small">{t('Oranları değiştir')}</Button> : undefined}>
          {r.add && t('Misafirler elle en çok {rate} yazdırdı ({n} kez). Önerilere eklerseniz tek dokunuşla seçilir.', { rate: fmtPct(r.add.rate), n: fmtNumber(r.add.count) })}{' '}
          {r.unused.length > 0 && t('Bu aralıkta hiç seçilmeyen öneri: {oranlar}.', { oranlar: r.unused.map((x) => fmtPct(x)).join(', ') })}
        </Alert>
      )}
    </Box>
  );
}
