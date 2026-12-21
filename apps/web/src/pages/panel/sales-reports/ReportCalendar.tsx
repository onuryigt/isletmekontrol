import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Box, Button, IconButton, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { t, tx } from '../../../i18n';

const months = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];
const weekdays = [tx('Pt'), tx('Sa'), tx('Ça'), tx('Pe'), tx('Cu'), tx('Ct'), tx('Pz')];
const iso = (date: Date) => date.toISOString().slice(0, 10);
const monthAt = (day: string, shift: number) => {
  const first = new Date(day.slice(0, 7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + shift);
  return first;
};

export function ReportCalendar({ start, end, today, cap, onChange }: {
  start: string; end: string; today: string; cap: number; onChange(from: string, to: string): void;
}) {
  const [anchor, setAnchor] = useState('');
  const count = start && end ? 1 + (Date.parse(end) - Date.parse(start)) / 86_400_000 : 0;
  const pick = (date: string) => {
    if (!start || end) onChange(date, '');
    else if (date < start) onChange(date, start);
    else onChange(start, date);
  };
  return <>
    <Button size="small" aria-expanded={!!anchor} onClick={() => setAnchor(anchor ? '' : start || end || today)}>{t('Çift takvim')}</Button>
    {count > 0 && <Typography role="status" variant="body2" color={count > cap ? 'error' : 'text.secondary'} sx={{ alignSelf: 'center' }}>
      {t('{n} gün seçili · En fazla {sinir} gün', { n: count, sinir: cap })}
    </Typography>}
    {anchor && <Stack direction="row" flexWrap="wrap" useFlexGap spacing={2} sx={{ width: '100%' }} role="group" aria-label={t('Tarih aralığı')}>
      {[0, 1].map(index => {
        const first = monthAt(anchor, index);
        const year = first.getUTCFullYear();
        const month = first.getUTCMonth();
        const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        const setMonth = (y: number, m: number) => setAnchor(iso(new Date(Date.UTC(y, m - index, 1))));
        const title = t(months[month]) + ' ' + year;
        return <Box key={index} role="group" aria-label={title} sx={{ maxWidth: 308, width: '100%', border: 1, borderColor: 'divider', borderRadius: 2, p: 1 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center"
            sx={{ '& select': { bgcolor: 'background.paper', color: 'text.primary', border: 0, font: 'inherit', height: 40 } }}>
            <IconButton aria-label={t('Önceki ay')} onClick={() => setMonth(year, month - 1)}><ChevronLeftIcon/></IconButton>
            <select aria-label={t('Ay')} value={month} onChange={e => setMonth(year, Number(e.target.value))}>
              {months.map((name, i) => <option key={name} value={i}>{t(name)}</option>)}
            </select>
            <select aria-label={t('Yıl')} value={year} onChange={e => setMonth(Number(e.target.value), month)}>
              {Array.from({ length: 101 }, (_, i) => year - 90 + i).map(y => <option key={y}>{y}</option>)}
            </select>
            <IconButton aria-label={t('Sonraki ay')} onClick={() => setMonth(year, month + 1)}><ChevronRightIcon/></IconButton>
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center' }}>
            {weekdays.map(day => <Typography key={day} variant="caption" color="text.secondary">{t(day)}</Typography>)}
            {Array.from({ length }, (_, i) => {
              const date = iso(new Date(Date.UTC(year, month, i + 1)));
              const edge = date === start || date === end;
              const inside = !!start && date > start && date < end;
              return <Button key={date} aria-label={date} aria-pressed={edge || inside} variant={edge ? 'contained' : 'text'}
                onClick={() => pick(date)} sx={{ p: 0, minWidth: 0, height: 38, bgcolor: inside ? 'action.selected' : undefined,
                  gridColumnStart: i === 0 ? (first.getUTCDay() + 6) % 7 + 1 : undefined }}>{i + 1}</Button>;
            })}
          </Box>
        </Box>;
      })}
    </Stack>}
  </>;
}
