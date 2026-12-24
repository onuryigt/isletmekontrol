/** Bekleyen (açık) adisyonlar ve son satışlar çekmecesi. */
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Drawer, IconButton, Skeleton, Stack, Typography } from '@mui/material';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtDuration, fmtMoney, minutesBetween, timeOf } from '../../lib/format';
import type { Ticket } from '../../lib/pos';
import { ticketLabel } from './offline/labels';
import { displayNumberSx } from './ui';
import { HistoryButton } from './HistoryButton';

export type DrawerMode = 'OPEN' | 'RECENT';

export function TicketsDrawer({
  mode,
  tickets,
  loading,
  error,
  activeId,
  now,
  onClose,
  onResume,
  onRefund,
  onReopen,
}: {
  mode: DrawerMode | null;
  tickets: Ticket[] | null;
  loading: boolean;
  error: unknown;
  activeId: string | null;
  now: Date;
  onClose(): void;
  onResume(t: Ticket): void;
  /** POS-5: kapanmış (ödenmiş) adisyonda iade ve yeniden açma. */
  onRefund?(t: Ticket): void;
  onReopen?(t: Ticket): void;
}) {
  const ds = useDs();
  const open = mode === 'OPEN';
  const title = open ? 'Bekleyen adisyonlar' : 'Son satışlar';
  const rows = (tickets ?? []).filter((t) => !(open && t.id === activeId));
  return (
    <Drawer anchor="right" open={!!mode} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 440 }, bgcolor: ds.bg }, 'aria-labelledby': 'pos-drawer-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-drawer-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {title}
        </Typography>
        <IconButton onClick={onClose} aria-label="Kapat">
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 1.5, overflow: 'auto' }}>
        {error ? (
          <Alert severity="warning">{errorText(error)}</Alert>
        ) : loading && !tickets ? (
          <Stack spacing={1}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="rounded" height={84} />
            ))}
          </Stack>
        ) : !rows.length ? (
          <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
            {open ? 'Bekleyen adisyon yok.' : 'Son 24 saatte kapanan satış yok.'}
          </Typography>
        ) : (
          <Stack component="ul" spacing={1} aria-label={title} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((t) => {
              const payment = t.payments.map((p) => p.name).join(', ');
              const cancelled = t.status === 'CANCELLED';
              return (
                <Box component="li" key={t.id} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="baseline">
                      <Typography fontWeight={700}>{ticketLabel(t)}</Typography>
                      <Typography sx={{ ...displayNumberSx, fontSize: 18, fontWeight: 600, textDecoration: cancelled ? 'line-through' : 'none' }}>{fmtMoney(t.total)}</Typography>
                      {cancelled && (
                        <Typography variant="caption" sx={{ color: ds.crit, fontWeight: 600 }}>
                          İptal
                        </Typography>
                      )}
                    </Stack>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {open
                        ? `${t.openedByName} · ${t.itemCount.toLocaleString('tr-TR')} ürün · ${fmtDuration(minutesBetween(t.openedAt, now))}`
                        : `${t.closedAt ? timeOf(t.closedAt) : ''} · ${t.closedByName ?? ''}${payment ? ` · ${payment}` : ''}${t.changeGiven ? ` · para üstü ${fmtMoney(t.changeGiven)}` : ''}`}
                    </Typography>
                    {t.customerLabel && (
                      <Typography variant="caption" sx={{ color: ds.accent }}>
                        {t.customerLabel}
                      </Typography>
                    )}
                  </Box>
                  {open && (
                    <Button variant="contained" onClick={() => onResume(t)} aria-label={`Adisyon ${ticketLabel(t)} devam et`}>
                      Devam et
                    </Button>
                  )}
                  {!open && t.status === 'PAID' && (onRefund || onReopen) && (
                    <Stack spacing={0.5}>
                      {onRefund && (
                        <Button size="small" variant="outlined" color="inherit" onClick={() => onRefund(t)} aria-label={`Adisyon #${t.number} iade`} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                          İade
                        </Button>
                      )}
                      {onReopen && (
                        <Button size="small" variant="outlined" color="inherit" onClick={() => onReopen(t)} aria-label={`Adisyon #${t.number} yeniden aç`} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                          Yeniden aç
                        </Button>
                      )}
                    </Stack>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
      {mode === 'RECENT' && <HistoryButton onLeave={onClose} />}
    </Drawer>
  );
}
