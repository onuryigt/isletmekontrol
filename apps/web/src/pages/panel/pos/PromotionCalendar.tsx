import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { monthGrid } from '../../../lib/dateRange';
import { trDate, WEEKDAYS, ymdOf, zonedOf } from '../../../lib/posPromos';
import { t as translate, currentLocale } from '../../../i18n';

type Props = {
  label: string;
  timezone: string;
  date: string;
  time: string;
  start?: string;
  onChange(date: string, time: string): void;
};

const pad = (n: number) => String(n).padStart(2, '0');
const monthName = () => new Intl.DateTimeFormat(currentLocale(), { year: 'numeric', month: 'long', timeZone: 'UTC' });

/** Elle girişin yanında aynı gün ve saat alanlarını dolduran takvim. */
export function PromotionCalendar({ label, timezone, date, time, start, onChange }: Props) {
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [clock, setClock] = useState('');
  const now = () => zonedOf(new Date().toISOString(), timezone);
  const min = start === undefined ? '' : ymdOf(start) ?? now().date;
  const show = () => {
    const value = ymdOf(date) ?? '';
    setMonth((value || min || now().date).slice(0, 7));
    setDay(value);
    setClock(time);
  };
  const close = () => setMonth('');
  const apply = (value: string, hour: string) => {
    onChange(trDate(value), hour);
    close();
  };
  const [year, number] = month.split('-').map(Number);
  const shift = (n: number) => setMonth(new Date(Date.UTC(year, number - 1 + n, 1)).toISOString().slice(0, 7));
  const [hour, minute] = clock.split(':');
  return <>
    <IconButton aria-label={translate('{alan} takvimi', { alan: label })} onClick={show} sx={{ minHeight: 44, minWidth: 44 }}><CalendarMonthIcon /></IconButton>
    {month && <Dialog open onClose={close} sx={{ '& .MuiDialog-paper': { m: 1 } }}>
      <DialogTitle>{translate('{alan} takvimi', { alan: label })}</DialogTitle>
      <DialogContent sx={{ px: 1.5 }}>
        <Typography variant="caption" color="text.secondary">{timezone}</Typography>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Button aria-label={translate('Önceki ay')} onClick={() => shift(-1)}>‹</Button>
          <Typography aria-live="polite">{monthName().format(Date.UTC(year, number - 1, 1))}</Typography>
          <Button aria-label={translate('Sonraki ay')} onClick={() => shift(1)}>›</Button>
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 44px))', textAlign: 'center' }}>
          {WEEKDAYS.map(w => <Typography variant="caption" key={w.n}>{w.short}</Typography>)}
          {monthGrid(year, number - 1).flat().map((key, i) => key ?
            <Button key={key} aria-label={trDate(key)} aria-pressed={key === day} disabled={key < min}
              variant={key === day ? 'contained' : 'text'} onClick={() => setDay(key)} sx={{ minWidth: 0, minHeight: 40 }}>
              {Number(key.slice(-2))}
            </Button> : <span key={i} />)}
        </Box>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          {[translate('Saat'), translate('Dakika')].map((part, i) => (
            <TextField select key={part} label={part} size="small" fullWidth value={(i ? minute : hour) ?? ''}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: { 'aria-label': part } }}
              onChange={e => setClock(!e.target.value ? '' : i ? (hour || '00') + ':' + e.target.value : e.target.value + ':' + (minute || '00'))}>
              <option value="">—</option>
              {Array.from({ length: i ? 60 : 24 }, (_, n) => <option key={n} value={pad(n)}>{pad(n)}</option>)}
            </TextField>
          ))}
        </Stack>
        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}>
          <Button disabled={now().date < min} onClick={() => { const t = now(); apply(t.date, t.time); }}>{translate('Şimdi')}</Button>
          <Button disabled={now().date < min} onClick={() => apply(now().date, '')}>{translate('Bugün')}</Button>
          <Button onClick={() => apply('', '')}>{translate('Temizle')}</Button>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!day || day < min} onClick={() => apply(day, clock)}>{translate('Tamam')}</Button>
      </DialogActions>
    </Dialog>}
  </>;
}
