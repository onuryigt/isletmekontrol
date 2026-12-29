/**
 * Ortak tarih aralığı seçici: solda hazır aralıklar, sağda iki aylık takvim.
 * Üst sınır (ör. 92 gün) aşılırsa neden seçilemediği açıkça yazılır ve
 * Uygula kapanır. Değer "YYYY-MM-DD" çiftidir; adres çubuğuna yazmak
 * useUrlFilters ile sayfanın işidir.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DateRangeIcon from '@mui/icons-material/DateRange';
import { Alert, Box, Button, Divider, IconButton, List, ListItemButton, ListItemText, Popover, Stack, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { useDs } from '../../design/ds';
import { type DayRange, daysInRange, matchPreset, monthGrid, parseDay, presetRange, RANGE_PRESET_LABEL, type RangePreset, rangeError, rangeText } from '../../lib/dateRange';
import { dayKey } from '../../lib/format';
import { currentLocale, dateFormat, t, tx } from '../../i18n';

const WEEKDAYS = [tx('Pt'), tx('Sa'), tx('Ça'), tx('Pe'), tx('Cu'), tx('Ct'), tx('Pz')];
const monthTitle = (d: Date) => dateFormat({ month: 'long', year: 'numeric' }).format(d);

export const DEFAULT_PRESETS: RangePreset[] = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30', 'last60', 'last90'];

/** Sayfanın gün sınırından uzun hazır aralıklar listede hiç gösterilmez (soluk düğme yerine). */
export function fittingPresets(presets: readonly RangePreset[], maxDays?: number, now = new Date()): RangePreset[] {
  if (!maxDays) return [...presets];
  return presets.filter((p) => p === 'custom' || daysInRange(presetRange(p, now)) <= maxDays);
}

export interface DateRangeFieldProps {
  value: DayRange;
  onChange(value: DayRange, preset: RangePreset): void;
  presets?: RangePreset[];
  /** Seçilebilecek en uzun aralık (gün, iki uç dahil). */
  maxDays?: number;
  /** Seçilebilecek en geç gün; verilmezse bugün. */
  maxDay?: string;
  label?: string;
  size?: 'small' | 'medium';
  disabled?: boolean;
  /** Test ve rehber turu için. */
  now?: Date;
}

function MonthView({
  year,
  month,
  draft,
  hover,
  onPick,
  onHover,
  isDisabled,
}: {
  year: number;
  month: number;
  draft: { from: string; to: string | null };
  hover: string | null;
  onPick(day: string): void;
  onHover(day: string | null): void;
  isDisabled(day: string): boolean;
}) {
  const ds = useDs();
  const weeks = useMemo(() => monthGrid(year, month), [year, month]);
  const end = draft.to ?? (hover && hover >= draft.from ? hover : draft.from);
  return (
    <Box sx={{ width: 252 }}>
      <Typography sx={{ textAlign: 'center', fontWeight: 600, fontSize: 14, mb: 1, textTransform: 'capitalize' }}>{monthTitle(new Date(year, month, 1))}</Typography>
      <Box role="grid" aria-label={monthTitle(new Date(year, month, 1))} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 36px)', rowGap: 0.25 }}>
        {WEEKDAYS.map((w) => (
          <Box key={w} role="columnheader" sx={{ textAlign: 'center', fontSize: 11.5, color: 'text.secondary', py: 0.5 }}>
            {t(w)}
          </Box>
        ))}
        {weeks.flat().map((day, i) => {
          if (!day) return <Box key={`e${i}`} />;
          const inRange = day >= draft.from && day <= end;
          const edge = day === draft.from || day === end;
          const disabled = isDisabled(day);
          return (
            <Box
              key={day}
              component="button"
              type="button"
              role="gridcell"
              aria-selected={inRange}
              aria-label={parseDay(day).toLocaleDateString(currentLocale(), { day: 'numeric', month: 'long', year: 'numeric' })}
              disabled={disabled}
              onClick={() => onPick(day)}
              onMouseEnter={() => onHover(day)}
              onMouseLeave={() => onHover(null)}
              sx={{
                height: 34,
                border: 0,
                font: 'inherit',
                fontSize: 13,
                fontVariantNumeric: 'tabular-nums',
                cursor: disabled ? 'default' : 'pointer',
                borderRadius: edge ? 1.5 : 0,
                bgcolor: edge ? ds.ink : inRange ? ds.accentSoft : 'transparent',
                color: edge ? ds.surface : disabled ? ds.ink3 : ds.ink,
                opacity: disabled ? 0.45 : 1,
                '&:hover:not(:disabled)': { outline: `1px solid ${ds.line2}` },
                '&:focus-visible': { outline: `2px solid ${ds.accent}` },
              }}
            >
              {Number(day.slice(8))}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export function DateRangeField({ value, onChange, presets = DEFAULT_PRESETS, maxDays, maxDay, label = t('Tarih aralığı'), size = 'small', disabled, now = new Date() }: DateRangeFieldProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<{ from: string; to: string | null }>({ from: value.from, to: value.to });
  const [hover, setHover] = useState<string | null>(null);
  const last = maxDay ?? dayKey(now);
  const [view, setView] = useState(() => {
    const d = parseDay(value.to);
    return { year: d.getFullYear(), month: d.getMonth() - 1 };
  });
  const current = matchPreset(value, presets, now);

  const open = (el: HTMLElement) => {
    setDraft({ from: value.from, to: value.to });
    const d = parseDay(value.to);
    setView({ year: d.getFullYear(), month: d.getMonth() - 1 });
    setAnchor(el);
  };
  const close = () => setAnchor(null);
  const apply = (r: DayRange, p: RangePreset) => {
    onChange(r, p);
    close();
  };

  const pick = (day: string) => {
    if (draft.to !== null || day < draft.from) setDraft({ from: day, to: null });
    else setDraft({ from: draft.from, to: day });
  };
  // Başlangıç seçildikten sonra üst sınırı aşan günler seçilemez (neden seçilemediği aşağıda yazar).
  const isDisabled = (day: string) => {
    if (day > last) return true;
    if (draft.to === null && maxDays && day >= draft.from && daysInRange({ from: draft.from, to: day }) > maxDays) return true;
    return false;
  };
  const pending = { from: draft.from, to: draft.to ?? draft.from };
  const hoverOver = draft.to === null && hover && maxDays && hover > draft.from ? daysInRange({ from: draft.from, to: hover }) > maxDays : false;
  const error = draft.to === null ? null : rangeError(pending, maxDays, last);
  const first = new Date(view.year, view.month, 1);
  const second = new Date(view.year, view.month + 1, 1);
  const shift = (n: number) => setView((v) => {
    const d = new Date(v.year, v.month + n, 1);
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  return (
    <>
      <Button
        variant="outlined"
        color="inherit"
        size={size}
        disabled={disabled}
        startIcon={<DateRangeIcon />}
        onClick={(e) => open(e.currentTarget)}
        aria-label={`${label}: ${current === 'custom' ? rangeText(value) : t(RANGE_PRESET_LABEL[current])}`}
        aria-haspopup="dialog"
        sx={{ borderColor: 'divider', fontVariantNumeric: 'tabular-nums', maxWidth: '100%', whiteSpace: 'normal', textWrap: 'balance' }}
      >
        {current === 'custom' ? rangeText(value) : `${t(RANGE_PRESET_LABEL[current])} · ${rangeText(value)}`}
      </Button>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { role: 'dialog', 'aria-label': label, sx: { mt: 0.5 } } as object }}
      >
        <Stack direction={{ xs: 'column', md: 'row' }}>
          <List dense sx={{ minWidth: 160, py: 1 }} aria-label={t('Hazır aralıklar')}>
            {fittingPresets(presets, maxDays, now)
              .filter((p) => p !== 'custom')
              .map((p) => {
                const r = presetRange(p as Exclude<RangePreset, 'custom'>, now);
                const blocked = rangeError(r, maxDays, last);
                return (
                  <ListItemButton key={p} selected={current === p} disabled={!!blocked} onClick={() => apply(r, p)}>
                    <ListItemText primary={t(RANGE_PRESET_LABEL[p])} slotProps={{ primary: { sx: { fontSize: 14 } } }} />
                  </ListItemButton>
                );
              })}
          </List>
          <Divider orientation="vertical" flexItem />
          <Box sx={{ p: 2 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
              <IconButton size="small" onClick={() => shift(-1)} aria-label={t('Önceki ay')}>
                <ChevronLeftIcon fontSize="small" />
              </IconButton>
              <Typography variant="body2" color="text.secondary">
                {draft.to === null ? t('Bitiş gününü seçin') : rangeText(pending)}
              </Typography>
              <IconButton size="small" onClick={() => shift(1)} aria-label={t('Sonraki ay')}>
                <ChevronRightIcon fontSize="small" />
              </IconButton>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5}>
              {[first, second].map((m) => (
                <MonthView key={m.toISOString()} year={m.getFullYear()} month={m.getMonth()} draft={draft} hover={hover} onPick={pick} onHover={setHover} isDisabled={isDisabled} />
              ))}
            </Stack>
            {maxDays && (
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }} role={hoverOver ? 'alert' : undefined}>
                {hoverOver ? t('Bu gün seçilemez: en fazla {maxDays} günlük aralık seçilebilir.', { maxDays }) : t('En fazla {maxDays} günlük aralık seçilebilir.', { maxDays })}
              </Typography>
            )}
            {error && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>
                {error}
              </Alert>
            )}
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1.5 }}>
              <Button onClick={close}>{t('Vazgeç')}</Button>
              <Button variant="contained" disabled={draft.to === null || !!error} onClick={() => apply(pending, matchPreset(pending, presets, now))}>
                {t('Uygula')}
              </Button>
            </Stack>
          </Box>
        </Stack>
      </Popover>
    </>
  );
}
