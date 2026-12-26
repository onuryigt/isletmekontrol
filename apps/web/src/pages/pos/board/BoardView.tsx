import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { POS_BOARD_BADGE_COLORS } from '../../../design/tokens';
import { badgeFor, badgesOf, paletteOf, type BoardColumns, type BoardEntry, type BoardLook } from '../../../lib/boardLook';

const COLUMNS = { queued: 'Sırada', preparing: 'Hazırlanıyor', ready: 'Hazır' } as const;

/**
 * Numaratör çizimi: TV ekranı ve panel önizlemesi aynı bileşeni kullanır,
 * böylece panelde görülen TV'de görülenle aynıdır. `compact` önizleme
 * kutusuna sığacak ölçüler kullanır.
 */
export function BoardView({ title, look, columns, logoUrl, now = Date.now(), compact, top }: {
  title: string; look: BoardLook; columns: BoardColumns; logoUrl?: string; now?: number; compact?: boolean; top?: ReactNode;
}) {
  const { bg, ink, ready } = paletteOf(look);
  const badges = badgesOf(look.badges);
  const live = (rows: BoardEntry[]) => rows.filter(r => !r.expiresAt || Date.parse(r.expiresAt) > now);
  const num = compact ? '28px' : '8vh';
  const entry = (r: BoardEntry, column: 'queued' | 'preparing' | 'ready' | 'delivery') => {
    const badge = badgeFor(r, column, badges);
    return <Box key={r.ticketId} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: compact ? 0.5 : 1.5, py: compact ? 0.25 : 0.5 }}>
      <Box component="span" sx={{ fontSize: num, fontWeight: 800, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{r.number}</Box>
      {r.table && <Box component="span" sx={{ fontSize: compact ? '12px' : '3vh', opacity: 0.85 }}>{r.table}</Box>}
      {badge && <Box component="span" sx={{ fontSize: compact ? '10px' : '2.2vh', fontWeight: 700, px: compact ? 0.75 : 1.25, py: 0.25, borderRadius: '6px', bgcolor: badge.color, color: POS_BOARD_BADGE_COLORS.ink, textShadow: '0 0 2px rgba(0,0,0,.6)' }}>{badge.label}</Box>}
    </Box>;
  };
  return <Box sx={{ bgcolor: bg, color: ink, p: compact ? 1.5 : '3vh', textAlign: 'center', minHeight: compact ? 0 : 'var(--rp-screen-height, 100dvh)', borderRadius: compact ? 1 : 0 }}>
    {top}
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, flexWrap: 'wrap' }}>
      {logoUrl && <Box component="img" src={logoUrl} alt="" sx={{ maxHeight: compact ? 32 : '10vh', maxWidth: compact ? 96 : '25vw', objectFit: 'contain' }} />}
      <Typography variant={compact ? 'subtitle1' : 'h4'} component={compact ? 'p' : 'h1'}>{title}</Typography>
    </Box>
    <Box sx={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(3,minmax(0,1fr))' : { xs: '1fr', sm: 'repeat(3,1fr)' }, gap: compact ? 1 : 2, mt: compact ? 1 : '4vh' }}>
      {(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).map(key => <Box key={key} sx={{ color: key === 'ready' ? ready : ink, minWidth: 0 }}>
        <Typography component="h2" sx={{ fontSize: compact ? '14px' : 'clamp(24px,3vw,72px)', borderBottom: '2px solid', pb: compact ? 0.5 : 1 }}>{COLUMNS[key]}</Typography>
        {live(columns[key]).map(r => entry(r, key))}
      </Box>)}
    </Box>
    {columns.delivery && <Box component="section" aria-label="Hazır paket siparişleri" sx={{ mt: compact ? 1 : '3vh', borderTop: '2px dashed', borderColor: ready, pt: compact ? 0.5 : 1, color: ready, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: compact ? 1 : 3, flexWrap: 'wrap' }}>
      <Typography component="h2" sx={{ fontSize: compact ? '12px' : 'clamp(18px,2vw,40px)' }}>Paket · kuryeye hazır</Typography>
      {live(columns.delivery).map(r => entry(r, 'delivery'))}
      {!live(columns.delivery).length && <Box component="span" sx={{ opacity: 0.7, fontSize: compact ? '12px' : '2.5vh' }}>—</Box>}
    </Box>}
  </Box>;
}
