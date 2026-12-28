/** Şube ağı raporlarının görünüm seçimleri (`docs/sozlesme/ag-raporlari.md`); sunucunun bildirmediği seçim çizilmez. */
import { Checkbox, FormControlLabel, MenuItem, TextField } from '@mui/material';

import { t } from '../../../i18n';

interface Props {
  filters: string[];
  params: URLSearchParams;
  set(patch: Record<string, string | undefined>): void;
}

export function NetworkFilters({ filters, params, set }: Props) {
  const check = (key: string, label: string) => filters.includes(key) && (
    <FormControlLabel label={label} control={<Checkbox checked={params.get(key) === 'yes'} onChange={(e) => set({ [key]: e.target.checked ? 'yes' : undefined })} />} />
  );
  const pick = (filter: string, param: string, label: string, first: string, second: [string, string]) => filters.includes(filter) && (
    <TextField select size="small" label={label} value={params.get(param) === second[0] ? second[0] : ''} onChange={(e) => set({ [param]: e.target.value || undefined })} sx={{ minWidth: 130 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{first}</MenuItem>
      <MenuItem value={second[0]}>{second[1]}</MenuItem>
    </TextField>
  );
  return (
    <>
      {check('bundle', t('Menü içi adet ve ek ücret'))}
      {check('byBranch', t('Şubeler sütunda'))}
      {pick('side', 'side', t('Fatura türü'), t('Alış'), ['sales', t('Satış')])}
      {pick('countMeasure', 'measure', t('Ölçü'), t('Tutar'), ['quantity', t('Miktar')])}
    </>
  );
}
