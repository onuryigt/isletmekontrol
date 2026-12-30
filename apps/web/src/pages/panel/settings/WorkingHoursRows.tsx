/** Haftanın yedi gününün açılış, kapanış ve kapalı alanları; şube penceresi ve kurulum sihirbazı birlikte kullanır. */
import { Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';

import type { WorkingDay } from '../../../api/phase54';
import { t } from '../../../i18n';
import { minuteToTime, timeToMinute, WEEKDAY_LABELS } from '../../../lib/phase54';

export type Row = { weekday: number; closed: boolean; open: string; close: string };

export function rowsFromDays(days: WorkingDay[]): Row[] {
  return [...days].sort((a, b) => a.weekday - b.weekday).map((d) => ({ weekday: d.weekday, closed: d.closed, open: minuteToTime(d.openMinute), close: minuteToTime(d.closeMinute) }));
}

/** Satırları doğrular; hatasızsa sunucuya gidecek günleri döner. */
export function daysFromRows(rows: Row[]): { days: WorkingDay[] } | { error: string } {
  const days: WorkingDay[] = [];
  for (const r of rows) {
    const open = timeToMinute(r.open);
    const close = timeToMinute(r.close);
    if (!r.closed) {
      if (open === null || close === null) return { error: t('{WEEKDAY_LABELS} için saatleri SS:DD biçiminde yazın.', { WEEKDAY_LABELS: t(WEEKDAY_LABELS[r.weekday]) }) };
      if (open === close) return { error: t('{WEEKDAY_LABELS} için açılış ve kapanış aynı olamaz.', { WEEKDAY_LABELS: t(WEEKDAY_LABELS[r.weekday]) }) };
    }
    days.push({ weekday: r.weekday, closed: r.closed, openMinute: open ?? 540, closeMinute: close ?? 1380 });
  }
  return { days };
}

export function WorkingHoursRows({ rows, disabled, onChange }: { rows: Row[]; disabled: boolean; onChange(rows: Row[]): void }) {
  const first = rows[0];
  const edit = (i: number, patch: Partial<Row>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Stack spacing={1}>
      {rows.map((r, i) => (
        <Stack key={r.weekday} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          <Typography sx={{ width: 100, flexShrink: 0, fontWeight: 500 }}>{t(WEEKDAY_LABELS[r.weekday])}</Typography>
          <TextField
            size="small"
            label={t('Açılış')}
            type="time"
            value={r.open}
            disabled={r.closed || disabled}
            onChange={(e) => edit(i, { open: e.target.value })}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': t('{WEEKDAY_LABELS} açılış', { WEEKDAY_LABELS: t(WEEKDAY_LABELS[r.weekday]) }) } }}
          />
          <TextField
            size="small"
            label={t('Kapanış')}
            type="time"
            value={r.close}
            disabled={r.closed || disabled}
            onChange={(e) => edit(i, { close: e.target.value })}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': t('{WEEKDAY_LABELS} kapanış', { WEEKDAY_LABELS: t(WEEKDAY_LABELS[r.weekday]) }) } }}
          />
          <FormControlLabel
            control={<Checkbox checked={r.closed} disabled={disabled} onChange={(e) => edit(i, { closed: e.target.checked })}
              slotProps={{ input: { 'aria-label': t('{gün} kapalı', { gün: t(WEEKDAY_LABELS[r.weekday]) }) } }} />}
            label={t('Kapalı')}
          />
          {!r.closed && (timeToMinute(r.close) ?? 0) <= (timeToMinute(r.open) ?? 0) && (
            <Typography variant="caption" color="text.secondary">
              {t('ertesi gün kapanır')}
            </Typography>
          )}
        </Stack>
      ))}
      {!disabled && first && !first.closed && rows.some((r) => !r.closed && (r.open !== first.open || r.close !== first.close)) && (
        <Button size="small" sx={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => onChange(rows.map((r) => (r.closed ? r : { ...r, open: first.open, close: first.close })))}>
          {t('Pazartesi saatini her güne uygula')}
        </Button>
      )}
    </Stack>
  );
}
