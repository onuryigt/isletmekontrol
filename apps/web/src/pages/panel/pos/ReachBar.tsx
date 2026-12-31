/** Yayınlanan fiyatların kaç kasaya ulaştığı, çubuk olarak. */
import { LinearProgress } from '@mui/material';

import { t } from '../../../i18n';

export function ReachBar({ reached, total, label }: { reached: number; total: number; label: string }) {
  return (
    <LinearProgress
      variant="determinate"
      value={total ? (reached / total) * 100 : 0}
      color={reached === total ? 'success' : 'primary'}
      aria-label={label}
      aria-valuetext={t('{reached}/{total} kasa yeni fiyatları aldı', { reached, total })}
      sx={{ height: 6, borderRadius: 3, my: 0.75 }}
    />
  );
}
