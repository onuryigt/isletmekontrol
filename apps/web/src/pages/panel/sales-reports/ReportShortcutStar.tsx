/**
 * Rapor sayfasındaki yıldız (rapor3): açık görünümü adı, süzgeçleri ve
 * dönemiyle kaydeder; kayıtlıysa düzenler ya da kaldırır. Kayıtlı raporlar
 * Satış raporları sayfasında ve panodaki Kısayollar ızgarasında önce gelir.
 */
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { IconButton, Tooltip } from '@mui/material';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';

import { MAX_SHORTCUTS, shortcutPath, useReportShortcuts } from '../../../lib/reportShortcuts';
import type { CatalogEntry } from '../../../lib/salesReports';
import { findSaved } from '../../../lib/savedReports';
import { SavedReportDialog } from './SavedReportDialog';
import { t } from '../../../i18n';

export function ReportShortcutStar({ entry, businessDay, chosen }: {
  entry: CatalogEntry;
  businessDay?: string | null;
  /** Tarihler hazır bir dönemden seçildiyse adı. */
  chosen?: string;
}) {
  const location = useLocation();
  const path = shortcutPath(location.pathname, location.search);
  const list = useReportShortcuts();
  const [open, setOpen] = useState(false);
  const mine = findSaved(list.data, path, businessDay, chosen);
  const full = !mine && (list.data?.length ?? 0) >= MAX_SHORTCUTS;
  const label = mine ? t('Kayıtlı raporu düzenle: {title}', { title: mine.title }) : full ? t('En çok {MAX_SHORTCUTS} rapor kaydedilebilir', { MAX_SHORTCUTS }) : t('Raporu kaydet: {title}', { title: entry.title });
  return (
    <>
      <Tooltip title={mine ? t('Kayıtlı raporu düzenle') : full ? t('En çok {MAX_SHORTCUTS} rapor kaydedilebilir', { MAX_SHORTCUTS }) : t('Bu görünümü kaydet')}>
        <span>
          <IconButton
            aria-label={label}
            aria-pressed={!!mine}
            disabled={full || list.isLoading || !!list.error}
            onClick={() => setOpen(true)}
            sx={{ width: 44, height: 44, color: mine ? 'warning.main' : undefined }}
          >
            {mine ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
          </IconButton>
        </span>
      </Tooltip>
      {open && <SavedReportDialog path={mine?.path ?? path} entry={entry} saved={mine} businessDay={businessDay} chosen={chosen} onClose={() => setOpen(false)} />}
    </>
  );
}
