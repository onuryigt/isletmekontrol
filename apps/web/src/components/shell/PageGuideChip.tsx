/**
 * Sayfanın rehberi (kabuk): bulunulan sayfanın turu varsa üst çubukta
 * "Rehber · ~N dk" çipi. Bitirilmemişse yanında nokta görünür. Tıklanınca
 * kısa bir kart: ne öğretildiği, süresi, Başlat ve Atla. Atlanan ya da biten
 * rehber Rehberler sayfasından yeniden başlatılabilir.
 */
import PlayArrowIcon from '@mui/icons-material/PlayArrowRounded';
import { Badge, Box, Button, Chip, Divider, IconButton, List, ListItemButton, ListItemText, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { isUnfinished, lockOf, pageTourFor, useGuideMutations, useGuideProgress, type TourDef, toursForPath } from '../../lib/guides';
import type { MenuGroupLike } from '../../lib/navMenu';
import { startTour } from './events';
import { t as translate } from '../../i18n';
import { localizeTour, tourTitle } from './tourText';

/** Rehberin tahmini süresi: adım başına ~20 saniye, en az 1 dakika. */
export function tourMinutes(t: Pick<TourDef, 'steps'>): number {
  return Math.max(1, Math.round((t.steps.length * 20) / 60));
}

export function PageGuideChip({ access, compact, groups }: { access: MyAccess | undefined; compact?: boolean; groups?: readonly MenuGroupLike[] }) {
  const { pathname, search } = useLocation();
  // Elle yazılmış tur yoksa menüden türeyen kısa sayfa tanıtımı: çip her menü sayfasında görünür.
  const source = pageTourFor(access, pathname + search, groups);
  const tour = source && localizeTour(source);
  const progress = useGuideProgress(!!tour);
  const { set } = useGuideMutations();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // Kart açıkken palet ya da geri tuşuyla sayfa değişirse önceki sayfanın kartı kalmaz.
  useEffect(() => setAnchor(null), [pathname]);
  if (!tour) return null;
  const row = progress.data?.items.find((i) => i.guideKey === tour.key);
  const unfinished = isUnfinished(row);
  const lock = lockOf(tour, progress.data);
  const others = toursForPath(access, pathname + search).filter((t) => t.key !== tour.key);
  const minutes = tourMinutes(tour);
  const text = translate('Rehber · ~{n} dk', { n: minutes });
  const label = unfinished
    ? translate('Sayfa rehberi: {ad}, ~{n} dk, bitirilmedi', { ad: tour.title, n: minutes })
    : translate('Sayfa rehberi: {ad}, ~{n} dk', { ad: tour.title, n: minutes });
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
        <Badge variant="dot" color="info" invisible={!unfinished} overlap="rectangular" sx={{ mr: 1, flexShrink: 0 }}>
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
            {translate('Kısa sayfa tanıtımı')}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {tour.summary}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          {translate('~{n} dk · {adim} adım', { n: minutes, adim: tour.steps.length })}
          {row?.status === 'DONE' && (translate(' · tamamlandı'))}
          {row?.status === 'SKIPPED' && (translate(' · atlandı'))}
          {row?.status === 'STARTED' && (translate(' · {v}. adımda kaldı', { v: row.step + 1 }))}
        </Typography>
        {lock && (
          <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>
            {translate('{neden}; rehber ondan sonra başlar.', { neden: translate(lock.text) })}
          </Typography>
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
          {lock ? (
            <Button variant="contained" size="small" component={RouterLink} to={lock.to} onClick={() => setAnchor(null)}>
              {translate(lock.action)}
            </Button>
          ) : (
          <Button variant="contained" size="small" startIcon={<PlayArrowIcon />} onClick={start}>
            {row?.status === 'DONE' || row?.status === 'SKIPPED' ? translate('Tekrar izle') : row?.status === 'STARTED' ? translate('Devam et') : translate('Başlat')}
          </Button>
          )}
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
              {translate('Atla')}
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          <Button size="small" component={RouterLink} to="/panel/rehberler" onClick={() => setAnchor(null)}>
            {translate('Tüm rehberler')}
          </Button>
        </Stack>
        {others.length > 0 && (
          <>
            <Divider sx={{ mt: 1.5 }} />
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
              {translate('Bu sayfanın öbür rehberleri')}
            </Typography>
            <List dense disablePadding sx={{ mx: -2, maxHeight: 220, overflowY: 'auto' }}>
              {others.map((t) => (
                <ListItemButton
                  key={t.key}
                  onClick={() => {
                    const saved = progress.data?.items.find((i) => i.guideKey === t.key);
                    setAnchor(null);
                    startTour(t.key, saved?.status === 'STARTED' ? saved.step : 0);
                  }}
                >
                  <ListItemText primary={tourTitle(t)} secondary={translate('~{n} dk', { n: tourMinutes(t) })} />
                </ListItemButton>
              ))}
            </List>
          </>
        )}
      </Popover>
    </>
  );
}
