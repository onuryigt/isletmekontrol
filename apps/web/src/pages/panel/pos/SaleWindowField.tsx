/** Ürünün kasada satılabildiği saatler ve günler (şube saatiyle). */
import { Box, FormControlLabel, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

import { t } from '../../../i18n';
import type { SaleWindow } from '../../../lib/pos';
import { WEEKDAYS } from '../../../lib/posPromos';

export interface SaleWindowDraft {
  on: boolean;
  from: string;
  to: string;
  days: number[];
}

export function saleWindowDraft(w?: SaleWindow | null): SaleWindowDraft {
  return { on: !!w, from: w?.from ?? '', to: w?.to ?? '', days: [...(w?.days ?? [])].sort() };
}

/** Kaydedilecek kısıt; kapalıysa null. */
export function saleWindowOf(d: SaleWindowDraft): SaleWindow | null {
  if (!d.on) return null;
  return { ...(d.from && d.to ? { from: d.from, to: d.to } : {}), ...(d.days.length ? { days: d.days } : {}) };
}

export function saleWindowProblem(d: SaleWindowDraft): string | null {
  if (!d.on) return null;
  if (!!d.from !== !!d.to || (d.from && d.from === d.to)) return t('Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.');
  if (!d.from && !d.days.length) return t('Satış saatini ya da en az bir günü seçin.');
  return null;
}

export function saleWindowText(w: SaleWindow): string {
  const days = w.days?.length && w.days.length < 7 ? WEEKDAYS.filter((d) => w.days!.includes(d.n)).map((d) => t(d.short)).join(', ') : t('Her gün');
  return [days, w.from && w.to && w.from !== w.to ? `${w.from}–${w.to}` : ''].filter(Boolean).join(' · ');
}

export function SaleWindowField({ value, onChange }: { value: SaleWindowDraft; onChange: (v: SaleWindowDraft) => void }) {
  return (
    <Box>
      <FormControlLabel
        control={<Switch checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} slotProps={{ input: { 'aria-describedby': 'pos-item-sale-window-hint' } }} />}
        label={t('Yalnız belirli saat ve günlerde sat')}
      />
      <Typography id="pos-item-sale-window-hint" variant="body2" color="text.secondary">
        {t('Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.')}
      </Typography>
      {value.on && (
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          <Stack direction="row" spacing={1.5}>
            <TextField type="time" label={t('Satış başlangıcı')} value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            <TextField type="time" label={t('Satış bitişi')} value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
          <Box>
            <Typography id="pos-item-sale-days" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
              {t('Satıldığı günler (seçilmezse her gün)')}
            </Typography>
            <ToggleButtonGroup size="small" value={value.days} onChange={(_, days: number[]) => onChange({ ...value, days: [...days].sort() })} aria-labelledby="pos-item-sale-days" sx={{ flexWrap: 'wrap' }}>
              {WEEKDAYS.map((d) => (
                <ToggleButton key={d.n} value={d.n} aria-label={t(d.long)} sx={{ minHeight: 40, minWidth: 44 }}>
                  {t(d.short)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        </Stack>
      )}
    </Box>
  );
}
