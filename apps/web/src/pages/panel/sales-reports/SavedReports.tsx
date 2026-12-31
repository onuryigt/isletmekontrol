/** Satış raporları sayfasının başındaki kayıtlı raporlar. */
import EditIcon from '@mui/icons-material/EditOutlined';
import StarIcon from '@mui/icons-material/Star';
import { Box, Card, CardActionArea, IconButton, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { type ReportShortcut, useReportShortcuts } from '../../../lib/reportShortcuts';
import type { CatalogEntry } from '../../../lib/salesReports';
import { savedSlug, savedSummary } from '../../../lib/savedReports';
import { SavedReportDialog } from './SavedReportDialog';
import { t } from '../../../i18n';

export function SavedReports({ catalog, matches, grid }: { catalog: CatalogEntry[]; matches(text: string): boolean; grid: object }) {
  const list = useReportShortcuts();
  const [editing, setEditing] = useState<ReportShortcut | null>(null);
  const rows = (list.data ?? []).flatMap((s) => {
    const slug = savedSlug(s.path);
    if (!slug) return [];
    const entry = catalog.find((e) => e.slug === slug);
    // Adında yazan rapor ve dönem ikinci kez yazılmaz.
    const parts = [...(entry ? [entry.title] : []), ...savedSummary(s.path)].filter((x) => !s.title.includes(x));
    const text = [...(entry ? [] : [t('Bu rapor artık açılamıyor')]), ...parts].join(' · ');
    return matches(`${s.title} ${text}`) ? [{ s, entry, text }] : [];
  });
  if (list.error) return <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />;
  if (!rows.length) return null;
  const current = editing && rows.find((r) => r.s.id === editing.id);
  return (
    <Box component="section" aria-label={t('Kayıtlı raporlar')} data-tour="c-satis-rapor-kayitli">
      <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mb: 1.25 }}>
        {t('Kayıtlı raporlar')}
      </Typography>
      <Box sx={grid}>
        {rows.map(({ s, text }) => (
          <Card key={s.id} sx={{ position: 'relative' }}>
            <CardActionArea component={RouterLink} to={s.path} sx={{ p: 2, paddingInlineEnd: 7, height: '100%', minHeight: 64, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.25 }}>
              <StarIcon aria-hidden sx={{ color: 'warning.main', fontSize: 18 }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography component="h3" sx={{ fontWeight: 600, fontSize: 15, overflowWrap: 'anywhere' }}>{s.title}</Typography>
                {text && <Typography sx={{ color: 'text.secondary', fontSize: 13.5 }}>{text}</Typography>}
              </Box>
            </CardActionArea>
            <IconButton
              aria-label={t('Kayıtlı raporu düzenle: {title}', { title: s.title })}
              onClick={() => setEditing(s)}
              sx={{ position: 'absolute', insetInlineEnd: 6, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44 }}
            >
              <EditIcon fontSize="small" />
            </IconButton>
          </Card>
        ))}
      </Box>
      {current && <SavedReportDialog path={current.s.path} entry={current.entry ?? { slug: '', title: current.s.title, filters: [] }} saved={current.s} onClose={() => setEditing(null)} />}
    </Box>
  );
}
