import { ListSubheader, MenuItem, TextField } from '@mui/material';

import type { Branch, Business } from '../../api/types';
import { type BranchRegion, regionOptions, useRegionMap } from '../../lib/network';
import { t } from '../../i18n';

/** For a new record use the selected branch or the sole available branch.
 * List order is not a safe default when several branches are in scope. */
export function initialRecordBranch(branches: readonly Pick<Branch, 'id'>[] = [], selected = '') {
  if (branches.some(b => b.id === selected)) return selected;
  return branches.length === 1 ? branches[0].id : '';
}

/** Şube seçimi; işletme birden fazlaysa adın önüne işletmeyi yazar. */
export function BranchSelect(props: {
  branches: Branch[];
  businesses: Business[];
  value: string;
  onChange(id: string): void;
  allLabel?: string;
  label?: string;
  required?: boolean;
  fullWidth?: boolean;
  /**
   * Bölge kırılımı: verilmezse hesabın bölge tanımı kendiliğinden yüklenir
   * (bölge yoksa düz liste). `null`: kırılım istenmiyor.
   */
  regions?: readonly BranchRegion[] | null;
}) {
  const loaded = useRegionMap(props.regions === undefined ? props.branches.length : 0);
  const regions = props.regions === undefined ? loaded : (props.regions ?? undefined);
  const multi = new Set(props.branches.map((b) => b.businessId)).size > 1;
  const name = (b: Branch) => (multi ? `${props.businesses.find((x) => x.id === b.businessId)?.name ?? ''} · ${b.name}` : b.name);
  const only = props.required && props.branches.length === 1 && props.branches[0].id === props.value;
  if (only) return (
    <TextField label={props.label ?? t('Şube')} value={name(props.branches[0])}
      fullWidth={props.fullWidth} slotProps={{ input: { readOnly: true }, htmlInput: { tabIndex: -1 } }} />
  );
  return (
    <TextField
      select
      label={props.label ?? t('Şube')}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      slotProps={props.allLabel === undefined ? undefined : {
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
      fullWidth={props.fullWidth}
      sx={props.fullWidth ? undefined : { minWidth: 220 }}
    >
      {props.allLabel !== undefined && <MenuItem value="">{props.allLabel}</MenuItem>}
      {regionOptions(props.branches, regions, (b) => (
        <MenuItem key={b.id} value={b.id}>
          {name(b)}
        </MenuItem>
      ), (label) => <ListSubheader key={`h:${label}`}>{label}</ListSubheader>)}
    </TextField>
  );
}

/** Eski ad: `BranchSelect` artık kendiliğinden bölge kırılımlıdır. */
export const RegionBranchSelect = BranchSelect;
