/** Bekleyen (açık) adisyonlar ve son satışlar çekmecesi. */
import { useState } from 'react';
import { InputAdornment, MenuItem, TextField } from '@mui/material';
import { useLanguage } from './terminalLanguage';
import { useOskField } from './OnScreenKeyboard';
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

type Sort = 'default' | 'old' | 'new' | 'total';
const fold = (text: string) => text.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').trim();

function matches(t: Ticket, terms: string[]) {
  const values = [ticketLabel(t), t.tableName, t.areaName, t.customerLabel, t.customerName, t.openedByName, t.waiterName].filter((v): v is string => !!v).map(fold);
  return terms.every(term => term.startsWith('#') ? ticketLabel(t) === term : values.some(v => v.includes(term)));
}

export function TicketsDrawer(props: DrawerProps) {
  return <TicketList key={props.mode ?? 'closed'} {...props} />;
}

function TicketList({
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
}: DrawerProps) {
  const ds = useDs();
  const open = mode === 'OPEN';
  const title = open ? 'Bekleyen adisyonlar' : 'Son satışlar';
  const { t: tr } = useLanguage();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('default');
  const label = tr('Adisyon, masa, müşteri veya görevli', 'Ticket, table, customer or staff');
  const keyboard = useOskField({ value: query, onChange: setQuery, label });
  const available = (tickets ?? []).filter(t => !open || t.id !== activeId);
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const rows = available.length > 1 && terms.length ? available.filter(t => matches(t, terms)) : available;
  if (sort === 'total') rows.sort((a, b) => b.total - a.total);
  if (sort === 'old' || sort === 'new') rows.sort((a, b) => (sort === 'old' ? 1 : -1) * (Date.parse(a.openedAt) - Date.parse(b.openedAt)));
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
      {open && !error && available.length > 1 && (
        <Stack spacing={1.5} sx={{ px: 1.5, pt: 2 }}>
          <TextField type="text" size="small" label={label} value={query} onChange={e => setQuery(e.target.value)}
            autoComplete="off" inputProps={{ inputMode: 'search', ...keyboard }}
            InputProps={{ endAdornment: query && <InputAdornment position="end">
              <IconButton aria-label={tr('Temizle', 'Clear')} onClick={() => setQuery('')}><CloseIcon /></IconButton>
            </InputAdornment> }} />
          <Stack direction="row" alignItems="center" spacing={2}>
            <TextField select size="small" label={tr('Sırala', 'Sort')} value={sort} onChange={e => setSort(e.target.value as Sort)} sx={{ flex: 1 }}>
              <MenuItem value="default">{tr('Varsayılan sıra', 'Default order')}</MenuItem>
              <MenuItem value="old">{tr('En uzun bekleyen', 'Longest waiting')}</MenuItem>
              <MenuItem value="new">{tr('En yeni', 'Newest first')}</MenuItem>
              <MenuItem value="total">{tr('En yüksek tutar', 'Highest total')}</MenuItem>
            </TextField>
            <Typography role="status">{rows.length} / {available.length}</Typography>
          </Stack>
        </Stack>
      )}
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
            {available.length ? tr('Eşleşen adisyon yok.', 'No matching tickets.') : open ? 'Bekleyen adisyon yok.' : 'Son 24 saatte kapanan satış yok.'}
          </Typography>
        ) : (
          <Stack component="ul" spacing={1} aria-label={title} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((t) => {
              const payment = t.payments.map((p) => p.name).join(', ');
              const cancelled = t.status === 'CANCELLED';
              return (
                <Box component="li" key={t.id} sx={{ bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '12px', p: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
                      <Typography fontWeight={700}>{ticketLabel(t)}</Typography>
                      <Typography sx={{ ...displayNumberSx, fontSize: 18, fontWeight: 600, textDecoration: cancelled ? 'line-through' : 'none' }}>{fmtMoney(t.total)}</Typography>
                      {cancelled && (
                        <Typography variant="caption" sx={{ color: ds.crit, fontWeight: 600 }}>
                          İptal
                        </Typography>
                      )}
                    </Stack>
                    {open && t.tableName && <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{[t.areaName, t.tableName].filter(Boolean).join(' · ')}</Typography>}
                    <Typography variant="body2" color="text.secondary" noWrap={!open}>
                      {open
                        ? `${[t.openedByName, t.waiterName !== t.openedByName && t.waiterName].filter(Boolean).join(' · ')} · ${t.itemCount.toLocaleString('tr-TR')} ürün · ${fmtDuration(minutesBetween(t.openedAt, now))}`
                        : `${t.closedAt ? timeOf(t.closedAt) : ''} · ${t.closedByName ?? ''}${payment ? ` · ${payment}` : ''}${t.changeGiven ? ` · para üstü ${fmtMoney(t.changeGiven)}` : ''}`}
                    </Typography>
                    {(t.customerLabel || t.customerName) && (
                      <Typography variant="caption" sx={{ color: ds.accent }}>
                        {[...new Set([t.customerLabel, t.customerName].filter(Boolean))].join(' · ')}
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

interface DrawerProps {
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
}
