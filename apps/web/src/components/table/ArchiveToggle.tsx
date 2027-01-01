/**
 * Arşiv deseni (51. aşama, docs/ortak-desenler.md): listeler silmek yerine
 * arşivler; "Etkin / Arşiv" anahtarı arşivdekileri gösterir ve oradan geri
 * alınır. Sayılar verilirse anahtarın yanında yazar.
 */
import { ToggleButton, ToggleButtonGroup } from '@mui/material';
import { currentLocale, t } from '../../i18n';

export type ArchiveView = 'active' | 'archived';

export function ArchiveToggle({
  value,
  onChange,
  counts,
  activeLabel = t('Etkin'),
  archivedLabel = t('Arşiv'),
}: {
  value: ArchiveView;
  onChange(v: ArchiveView): void;
  counts?: { active?: number; archived?: number };
  activeLabel?: string;
  archivedLabel?: string;
}) {
  const withCount = (label: string, n?: number) => (n === undefined ? label : `${label} (${n.toLocaleString(currentLocale())})`);
  return (
    <ToggleButtonGroup size="small" exclusive value={value} onChange={(_, v: ArchiveView | null) => v && onChange(v)} aria-label={t('Liste görünümü')}>
      <ToggleButton value="active">{withCount(activeLabel, counts?.active)}</ToggleButton>
      <ToggleButton value="archived">{withCount(archivedLabel, counts?.archived)}</ToggleButton>
    </ToggleButtonGroup>
  );
}

/** Arşiv anahtarına göre listeyi ayırır (`archivedAt` alanı olan kayıtlar). */
export function splitArchived<T extends { archivedAt?: string | null }>(rows: readonly T[], view: ArchiveView): T[] {
  return rows.filter((r) => (view === 'archived' ? !!r.archivedAt : !r.archivedAt));
}

export const isArchiveView = (v: string): v is ArchiveView => v === 'active' || v === 'archived';
