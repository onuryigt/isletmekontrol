import { Typography } from '@mui/material';
import { t } from '../../../i18n';
import { fmtDateTime } from '../../../lib/format';
import { FRESHNESS_LABEL, type PanoFreshness, type BranchSignalRow } from '../../../lib/pano';

export function indexSignals(data?: PanoFreshness) {
  return data?.branches && new Map(data.branches.map(item => [item.branchId, item]));
}

export type Signals = ReturnType<typeof indexSignals>;

export function SignalTime({ data }: { data?: PanoFreshness }) {
  if (!data?.branches || !Number.isFinite(Date.parse(data.asOf))) return null;
  return <Typography variant="caption" display="block" color="text.secondary">
    {t('Veri tazeliği')} · {t('{zaman} itibarıyla', { zaman: fmtDateTime(data.asOf) })}
  </Typography>;
}

function status(row: BranchSignalRow) {
  if (row.state === 'NO_SOURCE') return t('Bağlı değil');
  if (row.state === 'PAUSED') return t('Duraklatıldı');
  if (row.state === 'ERROR') return t(FRESHNESS_LABEL.ERROR);
  // Kaynak eski olsa bile gecikme şubenin çalışma saatlerine göre belirlenir.
  if (row.state === 'NEVER') return t(FRESHNESS_LABEL.NEVER);
  if (row.late) return t(FRESHNESS_LABEL.LATE);
  if (row.openNow === false) return t('Kapalı');
  if (row.state === 'LATE' || row.state === 'STALE') return row.limitMinutes === null ? t(FRESHNESS_LABEL[row.state]) : null;
  return t(FRESHNESS_LABEL[row.state]);
}

export function BranchSignal({ signals, id }: { signals: Signals; id?: string }) {
  if (!signals || !id) return null;
  const row = signals.get(id);
  if (!row) return null;
  const last = row.lastSaleAt && Number.isFinite(Date.parse(row.lastSaleAt)) ? fmtDateTime(row.lastSaleAt) : '—';
  const label = row && status(row);
  return (
    <Typography component="span" display="block" variant="caption" color="text.secondary" sx={{ whiteSpace: 'normal' }}>
      {t('Son satış')} · {last}
      {label && <Typography component="span" display="block" variant="caption" color={row.late ? 'warning.main' : 'inherit'} fontWeight={row.late ? 700 : 400}>{label}</Typography>}
    </Typography>
  );
}
