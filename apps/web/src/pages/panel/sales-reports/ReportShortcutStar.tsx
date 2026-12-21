/**
 * "Kısayola ekle" yıldızı (rapor3): sayfanın adresini süzgeçleriyle birlikte
 * kişinin kısayollarına ekler ya da çıkarır. Kısayollar panodaki
 * Kısayollar ızgarasında önce gelir.
 */
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { IconButton, Tooltip } from '@mui/material';
import { useLocation } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { MAX_SHORTCUTS, shortcutPath, useReportShortcuts, useShortcutMutations } from '../../../lib/reportShortcuts';
import { t } from '../../../i18n';

export function ReportShortcutStar({ title }: { title: string }) {
  const location = useLocation();
  const path = shortcutPath(location.pathname, location.search);
  const list = useReportShortcuts();
  const { add, remove } = useShortcutMutations();
  const mine = list.data?.find((s) => s.path === path);
  const full = !mine && (list.data?.length ?? 0) >= MAX_SHORTCUTS;
  const busy = add.isPending || remove.isPending || list.isLoading;
  const label = mine ? t('Kısayollardan çıkar: {title}', { title }) : full ? t('En çok {MAX_SHORTCUTS} kısayol eklenebilir', { MAX_SHORTCUTS }) : t('Kısayola ekle: {title}', { title });
  return (
    <>
      <Tooltip title={mine ? t('Kısayollardan çıkar') : full ? t('En çok {MAX_SHORTCUTS} kısayol', { MAX_SHORTCUTS }) : t('Kısayola ekle (Genel bakışta görünür)')}>
        <span>
          <IconButton
            size="small"
            aria-label={label}
            aria-pressed={!!mine}
            disabled={busy || full || !!list.error}
            onClick={() => (mine ? remove.mutate(mine.id) : add.mutate({ path, title }))}
            sx={{ color: mine ? 'warning.main' : undefined }}
          >
            {mine ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
          </IconButton>
        </span>
      </Tooltip>
      {(add.error || remove.error) && <ErrorAlert error={add.error ?? remove.error} />}
    </>
  );
}
