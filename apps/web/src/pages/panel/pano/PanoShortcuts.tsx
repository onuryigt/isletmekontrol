/**
 * Panodaki Kısayollar ızgarası (rapor3). Kişinin kendi eklediği rapor
 * kısayolları önce gelir (rapor sayfalarındaki yıldızla eklenir); ardından
 * yetkiye göre süzülmüş sabit kısayollar. Kişinin kısayolları buradan da
 * kaldırılabilir.
 */
import CloseIcon from '@mui/icons-material/Close';
import StarIcon from '@mui/icons-material/Star';
import { Box, Grid, IconButton, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { useReportShortcuts, useShortcutMutations } from '../../../lib/reportShortcuts';
import { t } from '../../../i18n';

export interface FixedShortcut {
  to: string;
  label: string;
  icon: ReactNode;
}

/** Izgarada en çok bu kadar kutu gösterilir (kişinin kendi kısayolları hepsi görünür). */
const FIXED_SLOTS = 8;

export function PanoShortcuts({ fixed }: { fixed: FixedShortcut[] }) {
  const ds = useDs();
  const mine = useReportShortcuts();
  const { remove } = useShortcutMutations();
  const own = mine.data ?? [];
  const ownPaths = new Set(own.map((s) => s.path));
  const rest = fixed.filter((i) => !ownPaths.has(i.to)).slice(0, Math.max(0, FIXED_SLOTS - own.length));
  if (!own.length && !rest.length) return null;
  const tile = {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
    px: 1.5,
    py: 1.25,
    minWidth: 0,
    borderRadius: 2,
    border: `1px solid ${ds.line}`,
    bgcolor: ds.surface,
    color: ds.ink,
    textDecoration: 'none',
    fontSize: 14,
    '& svg': { fontSize: 18, color: ds.ink3 },
    '&:hover': { borderColor: ds.line2, bgcolor: ds.surface2 },
    '&:focus-visible': { outline: `2px solid ${ds.accent}` },
  } as const;
  const text = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
  return (
    <Grid size={{ xs: 12 }}>
      <SectionCard title={t('Kısayollar')} padding={2}>
        <Box data-tour="pano-shortcuts" component="nav" aria-label={t('Kısayollar')} sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' } }}>
          {own.map((s) => (
            <Box key={s.id} sx={{ position: 'relative', display: 'flex', minWidth: 0 }}>
              <Box component={RouterLink} to={s.path} title={s.title} sx={{ ...tile, flex: 1, pr: 4.5, '& svg': { fontSize: 18, color: 'warning.main' } }}>
                <StarIcon aria-hidden />
                <Box component="span" sx={text}>
                  {s.title}
                </Box>
              </Box>
              <IconButton
                size="small"
                aria-label={t('Kısayolu kaldır: {title}', { title: s.title })}
                disabled={remove.isPending}
                onClick={() => remove.mutate(s.id)}
                sx={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)' }}
              >
                <CloseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Box>
          ))}
          {rest.map((i) => (
            <Box key={i.to} component={RouterLink} to={i.to} sx={tile}>
              {i.icon}
              <Box component="span" sx={text}>
                {t(i.label)}
              </Box>
            </Box>
          ))}
        </Box>
        {!own.length && !mine.isLoading && !mine.error && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {t('Rapor sayfalarındaki yıldızla kendi kısayollarınızı ekleyin; burada önce görünürler.')}
          </Typography>
        )}
        <ErrorAlert error={remove.error} />
      </SectionCard>
    </Grid>
  );
}
