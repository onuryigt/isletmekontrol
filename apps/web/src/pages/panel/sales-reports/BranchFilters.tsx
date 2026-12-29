/** Bölge, şube formatı ve rapordan şube çıkarma (`docs/sozlesme/rapor-suzgec-sutun-pdf.md`). */
import { Autocomplete, TextField } from '@mui/material';

import { t } from '../../../i18n';
import { productsParam, productKeys, type ReportOptions } from '../../../lib/salesReports';
import type { Setter } from './ActiveFilters';

interface Choice {
  value: string;
  label: string;
  /** Bağlı olduğu bölge ya da işletme. */
  note?: string;
}

/** Üst bölgenin altında kendi alanları gelecek sırada; üstü görünmeyen alan sonda kalır. */
export function regionChoices(regions: NonNullable<ReportOptions['regions']>): Choice[] {
  const name = new Map(regions.map((r) => [r.value, r.label]));
  const roots = regions.filter((r) => !r.parentId || !name.has(r.parentId));
  return roots.flatMap((root) => [
    { value: root.value, label: root.label },
    ...regions.filter((r) => r.parentId === root.value).map((r) => ({ value: r.value, label: r.label, note: root.label })),
  ]);
}

function Many({ label, empty, value, options, onChange }: { label: string; empty: string; value: string | null; options: Choice[]; onChange(v: string | undefined): void }) {
  const keys = productKeys(value);
  return (
    <Autocomplete
      multiple
      size="small"
      disableCloseOnSelect
      limitTags={1}
      options={options}
      value={keys.map((k) => options.find((o) => o.value === k) ?? { value: k, label: k })}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      getOptionLabel={(o) => o.label}
      getOptionKey={(o) => o.value}
      onChange={(_, next) => onChange(next.length ? productsParam(next.slice(0, 150).map((o) => o.value)) : undefined)}
      renderOption={({ key, ...props }, o) => (
        <li key={key} {...props}>
          {o.note ? `${o.label} · ${o.note}` : o.label}
        </li>
      )}
      renderInput={(p) => <TextField {...p} label={label} placeholder={keys.length ? undefined : empty} />}
      sx={{ width: { xs: '100%', sm: 240 } }}
    />
  );
}

export function BranchFilters({ params, set, options }: { params: URLSearchParams; set: Setter; options?: ReportOptions }) {
  const business = params.get('businessId');
  const branches = options?.branches ?? [];
  const several = new Set(branches.map((b) => b.business)).size > 1;
  return (
    <>
      {!!options?.regions?.length && (
        <Many label={t('Bölge')} empty={t('Bütün bölgeler')} value={params.get('regions')} options={regionChoices(options.regions)} onChange={(v) => set({ regions: v })} />
      )}
      {!!options?.formats?.length && (
        <Many label={t('Şube formatı')} empty={t('Bütün formatlar')} value={params.get('formats')} options={options.formats} onChange={(v) => set({ formats: v })} />
      )}
      {branches.length > 1 && (
        <Many
          label={t('Rapordan çıkar')}
          empty={t('Çıkarılan şube yok')}
          value={params.get('excludeBranches')}
          options={branches.map((b) => ({ value: b.value, label: b.label, note: [several && !business && b.business, b.archived && t('Arşivli')].filter(Boolean).join(' · ') || undefined }))}
          onChange={(v) => set({ excludeBranches: v })}
        />
      )}
    </>
  );
}
