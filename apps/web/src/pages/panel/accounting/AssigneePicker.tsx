/**
 * Zimmet kişi seçicisi: hesaptaki etkin kişilerden seçilir, listede olmayan
 * biri (dış servis, stajyer) için ad elle de yazılabilir. Seçilen kişinin
 * üyeliği zimmete bağlanır; kişi işten ayrılınca demirbaş listesinde uyarı çıkar.
 */
import { Autocomplete, TextField } from '@mui/material';

import { useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';

export interface Assignee {
  name: string;
  membershipId: string | null;
}

export interface AssigneeOption {
  membershipId: string;
  name: string;
  inBranch: boolean;
}

export const NO_ASSIGNEE: Assignee = { name: '', membershipId: null };

/** API gövdesi: ad boşsa zimmet yok. */
export const assigneeBody = (a: Assignee) => (a.name.trim() ? { name: a.name.trim(), membershipId: a.membershipId } : undefined);

export function AssigneePicker({ branchId, value, onChange, label = t('Zimmetlenecek kişi (isteğe bağlı)'), autoFocus }: {
  branchId: string | undefined;
  value: Assignee;
  onChange(v: Assignee): void;
  label?: string;
  autoFocus?: boolean;
}) {
  const people = useAccountQuery<{ items: AssigneeOption[] }>('fixed-asset-assignees', `/accounting/fixed-assets/assignees?branchId=${branchId ?? ''}`, !!branchId, [branchId]);
  const options = people.data?.items ?? [];
  const picked = value.membershipId ? (options.find((o) => o.membershipId === value.membershipId) ?? null) : null;
  return (
    <Autocomplete<AssigneeOption, false, false, true>
      freeSolo
      options={options}
      loading={people.isPending && !!branchId}
      value={picked ?? (value.name || null)}
      inputValue={picked ? picked.name : value.name}
      groupBy={(o) => (o.inBranch ? t('Bu şubede çalışanlar') : t('Diğer şubeler'))}
      getOptionLabel={(o) => (typeof o === 'string' ? o : o.name)}
      isOptionEqualToValue={(o, v) => o.membershipId === v.membershipId}
      onChange={(_, v) => onChange(v === null ? NO_ASSIGNEE : typeof v === 'string' ? { name: v, membershipId: null } : { name: v.name, membershipId: v.membershipId })}
      onInputChange={(_, text, reason) => {
        if (reason === 'input') onChange({ name: text.slice(0, 120), membershipId: null });
        if (reason === 'clear') onChange(NO_ASSIGNEE);
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          autoFocus={autoFocus}
          helperText={value.name.trim() && !value.membershipId ? t('Listede yok: ad elle yazıldı, kişi kaydına bağlanmaz.') : people.error ? t('Kişi listesi alınamadı; adı elle yazın.') : undefined}
        />
      )}
    />
  );
}
