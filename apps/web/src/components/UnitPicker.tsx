import { Autocomplete, Chip, TextField } from '@mui/material';

import type { Branch, Business, Unit } from '../api/types';
import { unitLabel } from '../lib/queries';
import { t } from '../i18n';

interface Option {
  key: string;
  unit: Unit;
  group: string;
  label: string;
}

export function unitOptions(businesses: Business[], branches: Branch[]): Option[] {
  const out: Option[] = [];
  for (const biz of businesses) {
    out.push({ key: `b:${biz.id}`, unit: { businessId: biz.id }, group: biz.name, label: t('{name} (bütün şubeler)', { name: biz.name }) });
    for (const br of branches.filter((b) => b.businessId === biz.id)) {
      out.push({ key: `s:${br.id}`, unit: { branchId: br.id }, group: biz.name, label: `${biz.name} › ${br.name}` });
    }
  }
  // İşletmesini göremediği şubeler (dar kapsamlı yöneticiler için).
  for (const br of branches.filter((b) => !businesses.some((biz) => biz.id === b.businessId))) {
    out.push({ key: `s:${br.id}`, unit: { branchId: br.id }, group: t('Şubeler'), label: br.name });
  }
  return out;
}

const keyOf = (u: Unit) => (u.branchId ? `s:${u.branchId}` : `b:${u.businessId}`);

/** Kişinin çalıştığı işletme ve şubeleri seçer. */
export function UnitPicker(props: {
  readOnly?: boolean;
  value: Unit[];
  onChange(units: Unit[]): void;
  businesses: Business[];
  branches: Branch[];
  label?: string;
  helperText?: string;
  error?: boolean;
}) {
  const options = unitOptions(props.businesses, props.branches);
  const selected = props.value.map((u) => options.find((o) => o.key === keyOf(u)) ?? { key: keyOf(u), unit: u, group: '', label: unitLabel(u, props.businesses, props.branches) });
  return (
    <Autocomplete
      readOnly={props.readOnly}
      multiple
      options={options}
      groupBy={(o) => o.group}
      value={selected}
      isOptionEqualToValue={(a, b) => a.key === b.key}
      getOptionLabel={(o) => o.label}
      onChange={(_, v) => props.onChange(v.map((o) => o.unit))}
      noOptionsText={t('Seçilebilecek birim yok')}
      renderValue={(value, getItemProps) =>
        value.map((o, index) => {
          const { key, ...rest } = getItemProps({ index });
          return <Chip key={key} label={o.label} size="small" {...rest} />;
        })
      }
      renderInput={(params) => (
        <TextField {...params} label={props.label ?? t('Çalıştığı yerler')} helperText={props.helperText} error={props.error} />
      )}
    />
  );
}
