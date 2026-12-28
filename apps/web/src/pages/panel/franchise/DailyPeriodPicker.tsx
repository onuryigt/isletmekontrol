/** Franchise günlük raporunun dönemi: tek gün ya da en çok 31 günlük aralık. */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Chip, FormHelperText, IconButton, MenuItem, Stack, TextField } from '@mui/material';
import { useEffect, useState } from 'react';

import { t } from '../../../i18n';
import { type DailyPeriod, MAX_DAILY_DAYS, shiftDay, todayLocal } from '../../../lib/franchiseOffice';
import { datePresets } from '../../../lib/salesReports';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRESETS = ['7', '30', 'month', 'prevMonth'];

/** Adresteki `bas` ve `bit` geçerli bir aralıksa aralık, değilse `gun` okunur. */
export function periodOf(params: URLSearchParams): DailyPeriod {
  const from = params.get('bas') ?? '';
  const to = params.get('bit') ?? '';
  return DAY.test(from) && DAY.test(to) && !rangeError(from, to) ? { from, to } : { day: params.get('gun') ?? shiftDay(todayLocal(), -1) };
}

export function rangeError(from: string, to: string): string | null {
  if (!from || !to) return t('Başlangıç ve bitiş gününü birlikte seçin.');
  if (from > to) return t('Bitiş günü başlangıçtan önce olamaz.');
  return to >= shiftDay(from, MAX_DAILY_DAYS) ? t('En çok {n} gün seçilebilir.', { n: MAX_DAILY_DAYS }) : null;
}

export function DailyPeriodPicker({ period, canRange, onChange }: { period: DailyPeriod; canRange: boolean; onChange(next: DailyPeriod): void }) {
  const range = canRange && 'from' in period ? period : null;
  const day = 'day' in period ? period.day : period.to;
  const [from, setFrom] = useState(range?.from ?? '');
  const [to, setTo] = useState(range?.to ?? '');
  useEffect(() => { setFrom(range?.from ?? ''); setTo(range?.to ?? ''); }, [range?.from, range?.to]);
  const today = todayLocal();
  const change = (a: string, b: string) => {
    setFrom(a);
    setTo(b);
    if (!rangeError(a, b)) onChange({ from: a, to: b });
  };
  const error = range && rangeError(from, to);
  const field = (label: string, value: string, set: (v: string) => void, bad = false) => (
    <TextField size="small" type="date" label={label} value={value} error={bad} onChange={(e) => set(e.target.value)} sx={{ width: { xs: range ? '100%' : 'auto', sm: 170 } }} slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today } }} />
  );
  return (
    <Stack spacing={1}>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
        {canRange && (
          <TextField select size="small" label={t('Dönem')} value={range ? 'range' : 'day'} onChange={(e) => onChange(e.target.value === 'day' ? { day } : { from: shiftDay(day, -6), to: day })} sx={{ width: { xs: '100%', sm: 160 } }}>
            <MenuItem value="day">{t('Tek gün')}</MenuItem>
            <MenuItem value="range">{t('Tarih aralığı')}</MenuItem>
          </TextField>
        )}
        {range ? (
          <>
            {field(t('Başlangıç'), from, (v) => change(v, to), !!error)}
            {field(t('Bitiş'), to, (v) => change(from, v), !!error)}
          </>
        ) : (
          <Stack direction="row" spacing={1} alignItems="center">
            <IconButton aria-label={t('Önceki gün')} onClick={() => onChange({ day: shiftDay(day, -1) })}><ChevronLeftIcon /></IconButton>
            {field(t('Gün'), day, (v) => { if (v) onChange({ day: v }); })}
            <IconButton aria-label={t('Sonraki gün')} disabled={day >= today} onClick={() => onChange({ day: shiftDay(day, 1) })}><ChevronRightIcon /></IconButton>
          </Stack>
        )}
      </Stack>
      {error && <FormHelperText error role="alert">{error}</FormHelperText>}
      {range && (
        <Stack direction="row" gap={0.75} flexWrap="wrap" role="group" aria-label={t('Hazır aralıklar')}>
          {datePresets().filter((p) => PRESETS.includes(p.key)).map((p) => {
            const on = p.from === range.from && p.to === range.to;
            return <Chip key={p.key} size="small" label={p.label} aria-pressed={on} variant={on ? 'filled' : 'outlined'} color={on ? 'primary' : 'default'} onClick={() => onChange({ from: p.from, to: p.to })} />;
          })}
        </Stack>
      )}
    </Stack>
  );
}
