import { FormControlLabel, MenuItem, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';

import type { QuietMode } from '../api/types';

/** Gece yarısını geçen aralığı da okunur yazar: "22:00 – 08:00 (ertesi gün)". */
export function describeRange(start: string, end: string): string {
  return start > end ? `${start} – ${end} (ertesi gün)` : `${start} – ${end}`;
}

const COMMON_ZONES = ['Europe/Istanbul', 'Europe/London', 'Europe/Berlin', 'Europe/Moscow', 'Asia/Dubai', 'Asia/Baku', 'America/New_York'];

export function timeZoneOptions(current: string): string[] {
  let browser = '';
  try {
    browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    browser = '';
  }
  return [...new Set([current, browser, ...COMMON_ZONES].filter(Boolean))];
}

/** Başlangıç ve bitiş saati ile kip (sabah toplu / hiç gönderme). */
export function QuietRangeFields(props: {
  start: string;
  end: string;
  mode: QuietMode;
  disabled?: boolean;
  onChange: (v: { start?: string; end?: string; mode?: QuietMode }) => void;
  labelPrefix?: string;
}) {
  const { start, end, mode, disabled, onChange, labelPrefix = 'Sessiz saat' } = props;
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={2}>
        <TextField
          fullWidth
          type="time"
          label={`${labelPrefix} başlangıcı`}
          value={start}
          disabled={disabled}
          onChange={(e) => onChange({ start: e.target.value })}
          slotProps={{ inputLabel: { shrink: true } }}
        />
        <TextField
          fullWidth
          type="time"
          label={`${labelPrefix} bitişi`}
          value={end}
          disabled={disabled}
          onChange={(e) => onChange({ end: e.target.value })}
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </Stack>
      <QuietModeField mode={mode} disabled={disabled} onChange={(m) => onChange({ mode: m })} />
    </Stack>
  );
}

export function QuietModeField({ mode, disabled, onChange }: { mode: QuietMode; disabled?: boolean; onChange: (m: QuietMode) => void }) {
  return (
    <div>
      <Typography variant="body2" color="text.secondary">
        Bu saatlerde gelen bildirimler
      </Typography>
      <RadioGroup row value={mode} onChange={(e) => onChange(e.target.value as QuietMode)} aria-label="Sessiz saatte gelen bildirimler">
        <FormControlLabel value="DIGEST" control={<Radio size="small" />} label="Bitince toplu gönderilsin" disabled={disabled} />
        <FormControlLabel value="SKIP" control={<Radio size="small" />} label="Hiç gönderilmesin" disabled={disabled} />
      </RadioGroup>
    </div>
  );
}

export function TimeZoneField({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (tz: string) => void }) {
  return (
    <TextField select fullWidth label="Saat dilimi" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {timeZoneOptions(value).map((z) => (
        <MenuItem key={z} value={z}>
          {z}
        </MenuItem>
      ))}
    </TextField>
  );
}
