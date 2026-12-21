/**
 * Elle kurulmuş şube seçimleri için ortak alan: `TextField select` ile aynı
 * kullanım, şubeler hesapta bölge tanımı varsa bölge › alan başlıkları
 * altında listelenir (k-ag). Bölge yoksa düz liste.
 */
import { ListSubheader, MenuItem, TextField, type TextFieldProps } from '@mui/material';

import { regionOptions, useRegionMap } from '../lib/network';

export function BranchTextField<T extends { id: string; name: string }>({
  branches,
  allLabel,
  optionLabel,
  ...rest
}: Omit<TextFieldProps, 'select' | 'children'> & {
  branches: readonly T[];
  /** Verilirse en üstte boş değerli "hepsi" seçeneği. */
  allLabel?: string;
  optionLabel?: (b: T) => string;
}) {
  const regions = useRegionMap(branches.length);
  return (
    <TextField select {...rest}>
      {allLabel !== undefined && <MenuItem value="">{allLabel}</MenuItem>}
      {regionOptions(branches, regions, (b) => (
        <MenuItem key={b.id} value={b.id}>
          {optionLabel ? optionLabel(b) : b.name}
        </MenuItem>
      ), (label) => <ListSubheader key={`h:${label}`}>{label}</ListSubheader>)}
    </TextField>
  );
}
