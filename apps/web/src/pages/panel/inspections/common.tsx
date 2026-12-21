/**
 * Operasyon denetimi ekranlarının ortak parçaları: bölüm sekmeleri, sonuç
 * rozeti, şube ve form seçicileri. Süzgeç, tarih aralığı, sıralama ve
 * dışa aktarma parçaları stok ekranlarıyla ortaktır.
 */
import { MenuItem, Tab, Tabs, TextField } from '@mui/material';
import { Link, useLocation } from 'react-router-dom';

import { StatusBadge } from '../../../components/ui';
import { INSPECTION_PATHS, type InspectionBranch, type InspectionMeta, type InspectionRow, resultStatus } from '../../../lib/inspections';
import { t as translate } from '../../../i18n';

export { DayField, ExportButtons, Filters, numCell, Pager, RangeFields, ReasonDialog, SearchField, sortRows, SortCell, todayKey, usePage, useSort, useUrlParam, useUrlRange } from '../stock/common';

/** Denetim bölümleri arasında sekme: kişinin göremediği bölüm listelenmez. */
export function InspectionTabs({ meta }: { meta: InspectionMeta | undefined }) {
  const { pathname } = useLocation();
  const tabs = [
    { to: INSPECTION_PATHS.list, label: translate('Denetimler'), show: true },
    { to: INSPECTION_PATHS.report, label: translate('Rapor'), show: !!meta?.canViewReports },
    { to: INSPECTION_PATHS.plan, label: translate('Plan'), show: !!meta?.canPlan },
    { to: INSPECTION_PATHS.forms, label: translate('Formlar'), show: true },
    { to: INSPECTION_PATHS.questions, label: translate('Soru bankası'), show: true },
  ].filter((t) => t.show);
  const current = tabs.find((t) => t.to !== INSPECTION_PATHS.list && pathname.startsWith(t.to))?.to ?? INSPECTION_PATHS.list;
  return (
    <Tabs value={current} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Denetim bölümleri')}>
      {tabs.map((t) => (
        <Tab key={t.to} value={t.to} label={t.label} component={Link} to={t.to} />
      ))}
    </Tabs>
  );
}

export function ResultBadge({ row }: { row: Pick<InspectionRow, 'status' | 'passed' | 'criticalFailed' | 'overdue'> }) {
  const r = resultStatus(row);
  return <StatusBadge status={r.status} label={translate(r.label)} />;
}

export function branchName(b: Pick<InspectionBranch, 'name' | 'businessName' | 'businessId'>, all: Pick<InspectionBranch, 'businessId'>[]) {
  return new Set(all.map((x) => x.businessId)).size > 1 ? `${b.businessName} › ${b.name}` : b.name;
}

export function BranchPicker(props: { branches: InspectionBranch[]; value: string; onChange(id: string): void; allLabel?: string; label?: string; required?: boolean; fullWidth?: boolean }) {
  return (
    <TextField
      select
      size="small"
      label={props.label ?? translate('Şube')}
      value={props.branches.some((b) => b.id === props.value) ? props.value : ''}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      sx={props.fullWidth ? undefined : { minWidth: 170 }}
    >
      {props.allLabel && <MenuItem value="">{props.allLabel}</MenuItem>}
      {props.branches.map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {branchName(b, props.branches)}
        </MenuItem>
      ))}
    </TextField>
  );
}
