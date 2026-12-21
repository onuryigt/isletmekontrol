/**
 * Sayfanın rehberi (kabuk): bulunulan sayfanın turu varsa üst çubukta
 * "Rehber · ~N dk" çipi. Bitirilmemişse yanında nokta görünür. Tıklanınca
 * kısa bir kart: ne öğretildiği, süresi, Başlat ve Atla. Atlanan ya da biten
 * rehber Rehberler sayfasından yeniden başlatılabilir.
 */
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import { Badge, Box, Button, Chip, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { isUnfinished, pageTourFor, useGuideMutations, useGuideProgress, type TourDef } from '../../lib/guides';
import type { MenuGroupLike } from '../../lib/navMenu';
import { startTour } from './events';

/** Rehberin tahmini süresi: adım başına ~20 saniye, en az 1 dakika. */
export function tourMinutes(t: Pick<TourDef, 'steps'>): number {
  return Math.max(1, Math.round((t.steps.length * 20) / 60));
}

export function PageGuideChip({ access, en, compact, groups }: { access: MyAccess | undefined; en: boolean; compact?: boolean; groups?: readonly MenuGroupLike[] }) {
  const { pathname, search } = useLocation();
  // Elle yazılmış tur yoksa menüden türeyen kısa sayfa tanıtımı: çip her menü sayfasında görünür.
  const tour = pageTourFor(access, pathname + search, groups);
  const progress = useGuideProgress(!!tour);
  const { set } = useGuideMutations();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!tour) return null;
  const row = progress.data?.items.find((i) => i.guideKey === tour.key);
  const unfinished = isUnfinished(row);
  const minutes = tourMinutes(tour);
  const text = `${en ? 'Guide' : 'Rehber'} · ~${minutes} ${en ? 'min' : 'dk'}`;
  const label = `${en ? 'Page guide' : 'Sayfa rehberi'}: ${tour.title}, ~${minutes} ${en ? 'min' : 'dk'}${unfinished ? (en ? ', not finished' : ', bitirilmedi') : ''}`;
  const start = () => {
    setAnchor(null);
    // Yarıda kalan tur kaldığı adımdan sürer.
    startTour(tour.key, row?.status === 'STARTED' ? row.step : 0);
  };
  return (
    <>
      {compact ? (
        <Tooltip title={text}>
          <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label={label} aria-haspopup="dialog" data-testid="page-guide">
            <Badge variant="dot" color="info" invisible={!unfinished}>
              <PlayArrowIcon />
            </Badge>
          </IconButton>
        </Tooltip>
      ) : (
        <Badge variant="dot" color="info" invisible={!unfinished} overlap="circular" sx={{ mr: 1, flexShrink: 0 }}>
          <Chip
            size="small"
            variant="outlined"
            icon={<PlayArrowIcon />}
            label={text}
            onClick={(e) => setAnchor(e.currentTarget)}
            aria-label={label}
            aria-haspopup="dialog"
            data-testid="page-guide"
            sx={{ fontWeight: 600, borderColor: 'divider', '& .MuiChip-icon': { color: 'info.main' } }}
          />
        </Badge>
      )}
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { role: 'dialog', 'aria-label': tour.title, sx: { mt: 1, p: 2, width: 320, maxWidth: 'calc(100vw - 24px)' } } as object }}
      >
        <Typography fontWeight={700}>{tour.title}</Typography>
        {tour.intro && (
          <Typography variant="caption" color="text.secondary" component="p">
            {en ? 'Short page introduction' : 'Kısa sayfa tanıtımı'}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {tour.summary}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          {`~${minutes} ${en ? 'min' : 'dk'} · ${tour.steps.length} ${en ? 'steps' : 'adım'}`}
          {row?.status === 'DONE' && (en ? ' · completed' : ' · tamamlandı')}
          {row?.status === 'SKIPPED' && (en ? ' · skipped' : ' · atlandı')}
          {row?.status === 'STARTED' && (en ? ` · left at step ${row.step + 1}` : ` · ${row.step + 1}. adımda kaldı`)}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
          <Button variant="contained" size="small" startIcon={<PlayArrowIcon />} onClick={start}>
            {row?.status === 'DONE' || row?.status === 'SKIPPED' ? (en ? 'Replay' : 'Tekrar izle') : row?.status === 'STARTED' ? (en ? 'Continue' : 'Devam et') : en ? 'Start' : 'Başlat'}
          </Button>
          {unfinished && (
            <Button
              size="small"
              color="inherit"
              disabled={set.isPending}
              onClick={() => {
                set.mutate({ key: tour.key, status: 'SKIPPED' });
                setAnchor(null);
              }}
            >
              {en ? 'Skip' : 'Atla'}
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          <Button size="small" component={RouterLink} to="/panel/rehberler" onClick={() => setAnchor(null)}>
            {en ? 'All guides' : 'Tüm rehberler'}
          </Button>
        </Stack>
      </Popover>
    </>
  );
}
