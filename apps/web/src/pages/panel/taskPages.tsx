/**
 * Görev sayfalarının ortak parçaları (43. aşama): sayfalar arası geçiş,
 * adreste tutulan süzgeçler, dışa aktarma düğmeleri ve küçük biçimleyiciler.
 */
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import ChecklistIcon from '@mui/icons-material/ChecklistOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import LibraryIcon from '@mui/icons-material/LibraryBooksOutlined';
import TodayIcon from '@mui/icons-material/TodayOutlined';
import { Alert, Button, Stack } from '@mui/material';
import { type ReactElement, useCallback, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { errorText } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { fmtPct } from '../../lib/format';
import { useSession } from '../../lib/session';
import { t, tx, currentLocale } from '../../i18n';

export type TaskPageKey = 'list' | 'day' | 'calendar' | 'report' | 'library';

const PAGES: { key: TaskPageKey; to: string; label: string; icon: ReactElement }[] = [
  { key: 'list', to: '/panel/gorevler', label: tx('Görevler'), icon: <ChecklistIcon /> },
  { key: 'day', to: '/panel/gorevler/bugun', label: tx('Günün görevleri'), icon: <TodayIcon /> },
  { key: 'calendar', to: '/panel/gorevler/takvim', label: tx('Görev takvimi'), icon: <CalendarIcon /> },
  { key: 'report', to: '/panel/gorevler/rapor', label: tx('Görev raporu'), icon: <AssessmentIcon /> },
  { key: 'library', to: '/panel/gorevler/sablonlar', label: tx('Şablonlar ve madde havuzu'), icon: <LibraryIcon /> },
];

/** Görev sayfaları arasında geçiş. Bulunulan sayfa dolu düğmeyle gösterilir. */
export function TaskSubNav({ current }: { current: TaskPageKey }) {
  return (
    <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap component="nav" aria-label={t('Görev sayfaları')}>
      {PAGES.map((p) => (
        <Button
          key={p.key}
          component={RouterLink}
          to={p.to}
          size="small"
          startIcon={p.icon}
          variant={p.key === current ? 'contained' : 'text'}
          aria-current={p.key === current ? 'page' : undefined}
        >
          {t(p.label)}
        </Button>
      ))}
    </Stack>
  );
}

/**
 * Süzgeçleri adreste tutar: sayfa yenilense ya da bağlantı paylaşılsa da
 * aynı görünüm açılır. Boş değer parametreyi adresten siler.
 */
export function useUrlFilters(): [URLSearchParams, (patch: Record<string, string | null | undefined>) => void] {
  const [params, setParams] = useSearchParams();
  const patch = useCallback(
    (changes: Record<string, string | null | undefined>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v) next.set(k, v);
            else next.delete(k);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return [params, patch];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const validDay = (v: string | null): string => (v && DAY.test(v) ? v : '');
const UUID = /^[0-9a-f-]{36}$/i;
export const validId = (v: string | null): string => (v && UUID.test(v) ? v : '');

/** "%82" ya da veri yoksa tire. */
export const rateText = (v: number | null | undefined): string => (v === null || v === undefined ? '–' : fmtPct(v, 0));

/** "4,3 / 5" ya da puan yoksa tire. */
export const ratingText = (v: number | null | undefined): string =>
  v === null || v === undefined ? '–' : `${v.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} / 5`;

/** Raporu Excel ya da CSV olarak indirir. `path` biçim parametresi olmadan verilir. */
export function ExportButtons({ path, name, disabled }: { path: string; name: string; disabled?: boolean }) {
  const { api } = useSession();
  const [busy, setBusy] = useState<'xlsx' | 'csv' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(format: 'xlsx' | 'csv') {
    setError(null);
    setBusy(format);
    try {
      const out = await api.download(`${path}${path.includes('?') ? '&' : '?'}format=${format}`, `${name}.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Stack spacing={1} alignItems="flex-end">
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={disabled || busy !== null} onClick={() => run('xlsx')}>
          {busy === 'xlsx' ? t('Hazırlanıyor') : t('Excel indir')}
        </Button>
        <Button size="small" disabled={disabled || busy !== null} onClick={() => run('csv')}>
          {busy === 'csv' ? t('Hazırlanıyor') : t('CSV indir')}
        </Button>
      </Stack>
      {error && (
        <Alert severity="error" sx={{ py: 0 }}>
          {error}
        </Alert>
      )}
    </Stack>
  );
}
