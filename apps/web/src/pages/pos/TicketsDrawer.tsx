/** Bekleyen (açık) adisyonlar ve son satışlar çekmecesi. */
import { useEffect, useRef, useState } from 'react';
import { InputAdornment, MenuItem, TextField } from '@mui/material';
import { useLanguage, terminalDuration } from './terminalLanguage';
import { useOskField } from './OnScreenKeyboard';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Button, Drawer, IconButton, Skeleton, Stack, Typography } from '@mui/material';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney, fmtRecordedMoney, minutesBetween, timeOf } from '../../lib/format';
import type { Ticket } from '../../lib/pos';
import { isOpenQuickSale } from './ticketModel';
import { ticketLabel } from './offline/labels';
import { displayNumberSx } from './ui';
import { HistoryButton } from './HistoryButton';

export type DrawerMode = 'OPEN' | 'RECENT';

const orders = { default: 'NEWEST', old: 'OLDEST', new: 'NEWEST', total: 'TOTAL_DESC', low: 'TOTAL_ASC' } as const;
type Sort = keyof typeof orders;
type LoadPage = (q: string, sort: typeof orders[Sort], skip: number, previous?: Ticket[], namedOnly?: boolean) =>
  Promise<{ tickets: Ticket[]; count: number; previous?: Ticket[] }>;

const fold = (text: string) => text.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').trim();

// Sayfalar çakışabilir. Yanıt sırası adisyonun sürüm sırası değildir.
export function keepLatest(rows: Map<string, Ticket>, ticket: Ticket) {
  const known = rows.get(ticket.id);
  if (!known || ticket.version >= known.version) rows.set(ticket.id, ticket);
}

function matches(t: Ticket, terms: string[]) {
  const values = [ticketLabel(t), t.tableName, t.areaName, t.customerLabel, t.customerName, t.openedByName, t.waiterName, t.ticketNote].filter((v): v is string => !!v).map(fold);
  return terms.every(term => term.startsWith('#') ? ticketLabel(t) === term : values.some(v => v.includes(term)));
}

export function ticketSearchMatch(query: string) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  return (ticket: Ticket) => matches(ticket, terms);
}

export function TicketsDrawer(props: DrawerProps) {
  return <TicketList key={props.mode ?? 'closed'} {...props} />;
}

function TicketList({
  currency,
  mode,
  loadPage,
  namedPaging,
  onCompleteCount,
  displayTicket,
  transferred,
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
  const { t: tr } = useLanguage();
  const title = open ? tr('Bekleyen adisyonlar', 'Tickets on hold') : tr('Son satışlar', 'Recent sales');
  const [namedOnly, setNamedOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('default');
  const label = tr('Adisyon, masa, müşteri veya görevli', 'Ticket, table, customer or staff');
  const changeQuery = (v: string) => setQuery(v.slice(0, 60));
  const keyboard = useOskField({ value: query, onChange: changeQuery, label });
  const pageSize = open ? 100 : 30;
  const term = query.trim();
  // Bağlantı kesilince sayfalama kapanır. Yerel listeyi etkileyen seçimi gizleme.
  const showFilters = open || !!loadPage || !!term || sort !== 'default';
  const order = orders[sort];
  // Genel listenin ilk yüz kaydı isim sekmesinin ilk sayfası değildir.
  const namedQuery = open && namedOnly && !!namedPaging && !!loadPage;
  const key = JSON.stringify([term, order, !!loadPage, namedQuery]);
  const loader = useRef(loadPage);
  loader.current = namedQuery && loadPage
    ? (q, sort, skip, previous) => loadPage(q, sort, skip, previous, true)
    : loadPage;
  const generation = useRef(0);
  const [page, setPage] = useState<{ key: string; rows: Ticket[]; skip: number; more: boolean; busy: boolean; error?: unknown; superseded?: Map<string, number> }>();
  const current = page?.key === key ? page : undefined;
  const fetchPage = async (skip: number, initial: Ticket[], serial: number) => {
    if (!loader.current || serial !== generation.current) return;
    // İlk sayfayı satış ekranı yükler. Yerel hesaplar sunucudaki satır sırasına dahil değildir.
    if (open && !namedQuery && !term && order === 'NEWEST' && skip === pageSize && !initial.length) {
      const first = (tickets ?? []).filter(row => !('localOnly' in row && row.localOnly));
      // Kesintide bu kasada kapananlar ilk yüzden düşer. Sayfa tümüyle
      // boşaldığında da sunucunun yeni ilk satırından devam et.
      if (first.length <= pageSize) {
        initial = first;
        skip = first.length;
      }
    }
    let superseded = current?.superseded;
    setPage({ key, rows: initial, skip, more: true, busy: true, superseded });
    try {
      // Önceki sayfadan bir hesap kapanırsa sıradaki satır bir basamak öne kayar.
      // Sınırdaki kaydı tekrar oku. Aynı kimlik geldiyse keepLatest tek sürümü tutar.
      let start = open && skip > 0 ? skip - 1 : skip;
      let result = open && initial.length
        ? await loader.current(term, order, start, initial)
        : await loader.current(term, order, start);
      if (serial !== generation.current) return;
      // Diğer kasadaki kapanış henüz bu cihaza gelmediyse yerel liste eksilmeyebilir.
      // Sınır satırı da yoksa eski sayfaya eklemek hesap atlar. Tek sefer baştan oku.
      const boundary = initial.at(-1);
      if (open && boundary && initial.length === skip && start > 0 &&
          result.previous?.length === initial.length &&
          result.previous.every((row, i) => row.id === initial[i].id && row.version === initial[i].version) &&
          !result.tickets.some(row => row.id === boundary.id)) {
        result = await loader.current(term, order, 0);
        if (serial !== generation.current) return;
        // İlk liste aynı hesapları içerebilir. Yalnız bu aramada eski sürümleri
        // gizle, daha yeni kayıtları ve cihazın yerel siparişlerini koru.
        superseded = new Map(superseded);
        for (const row of initial) superseded.set(row.id, row.version);
        start = 0;
        initial = [];
      }
      // Önceki arama sonuçlarından aynı anda birkaç hesap düşmüşse sınırı
      // bir kez düzelt. Yoğun serviste arka arkaya sorgu döngüsüne girme.
      if (open && result.previous && initial.length - result.previous.length > 1 && start > 0) {
        start = Math.max(0, skip - (initial.length - result.previous.length));
        initial = result.previous;
        skip = start + 1; // Yeniden denemede bir satır geri gidilince aynı sınırdan başla.
        result = await loader.current(term, order, start, initial);
        if (serial !== generation.current) return;
      }
      const unique = new Map((result.previous ?? initial).map(row => [row.id, row]));
      for (const row of result.tickets) keepLatest(unique, row);
      setPage({ key, rows: [...unique.values()], skip: start + result.count, more: result.count === pageSize, busy: false, superseded });
    } catch (error) {
      if (serial === generation.current) setPage({ key, rows: initial, skip, more: true, busy: false, error, superseded });
    }
  };
  useEffect(() => {
    const serial = ++generation.current;
    setPage(undefined);
    const timer = loader.current && (term || namedQuery || order !== 'NEWEST')
      ? setTimeout(() => void fetchPage(0, [], serial), 250) : undefined;
    return () => { generation.current++; clearTimeout(timer); };
  }, [key]);
  const available = (tickets ?? []).filter(t => !open || t.id !== activeId);
  const matchesTerm = ticketSearchMatch(term);
  const byId = new Map(available.filter(t => {
    const old = current?.superseded?.get(t.id);
    return ('localOnly' in t && t.localOnly) || old === undefined || t.version > old;
  }).map(t => [t.id, t]));
  const remote = new Set<string>();
  for (const row of current?.rows ?? []) {
    if (open && row.id === activeId) continue;
    keepLatest(byId, row);
    if (byId.get(row.id) === row) remote.add(row.id);
  }
  const matches = [...byId.values()].map(row => open && displayTicket ? displayTicket(row) : row)
    .filter(row => !transferred?.has(row.id) &&
      (!term || (remote.has(row.id) && row === byId.get(row.id)) || matchesTerm(row)));
  const rows = open && namedOnly ? matches.filter(row => isOpenQuickSale(row) && row.customerName?.trim()) : matches;
  // Yalnız son sayfası gelen süzülmemiş açık liste genel sayacı günceller.
  const complete = open && !namedQuery && !term && current && !current.more && !current.busy && !current.error;
  useEffect(() => {
    if (complete) onCompleteCount?.(matches.length);
  }, [complete, onCompleteCount, matches.length]);
  const searching = !!loadPage && !current && (!!term || namedQuery || order !== 'NEWEST');
  const time = (row: Ticket) => Date.parse(open ? row.openedAt : row.closedAt ?? row.openedAt);
  if (sort === 'total' || sort === 'low') rows.sort((a, b) => sort === 'low' ? a.total - b.total : b.total - a.total);
  if (sort === 'old' || sort === 'new') rows.sort((a, b) => (sort === 'old' ? 1 : -1) * (time(a) - time(b)));
  return (
    <Drawer anchor="right" open={!!mode} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 440 }, bgcolor: ds.bg }, 'aria-labelledby': 'pos-drawer-title' } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id="pos-drawer-title" component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {title}
        </Typography>
        <IconButton onClick={onClose} aria-label={tr('Kapat', 'Close')}>
          <CloseIcon />
        </IconButton>
      </Stack>
      {showFilters && !error && (available.length > 0 || loadPage) && (
        <Stack spacing={1.5} sx={{ px: 1.5, pt: 2 }}>
          {open && <Stack direction="row" spacing={1}>
            {[false, true].map(named => <Button key={String(named)} fullWidth aria-pressed={namedOnly === named}
              variant={namedOnly === named ? 'contained' : 'outlined'} sx={{ minHeight: 44 }}
              onClick={() => setNamedOnly(named)}>
              {named ? tr('İsme açılanlar', 'Named tickets') : tr('Tümü', 'All')}
            </Button>)}
          </Stack>}
          <TextField type="text" size="small" label={label} value={query} onChange={e => changeQuery(e.target.value)}
            autoComplete="off" inputProps={{ inputMode: 'search', ...keyboard }}
            InputProps={{ endAdornment: query && <InputAdornment position="end">
              <IconButton aria-label={tr('Temizle', 'Clear')} onClick={() => setQuery('')}><CloseIcon /></IconButton>
            </InputAdornment> }} />
          <Stack direction="row" alignItems="center" spacing={2}>
            <TextField select size="small" label={tr('Sırala', 'Sort')} value={sort} onChange={e => setSort(e.target.value as Sort)} sx={{ flex: 1 }}>
              <MenuItem value="default">{tr('Varsayılan sıra', 'Default order')}</MenuItem>
              <MenuItem value="old">{tr('En uzun bekleyen', 'Longest waiting')}</MenuItem>
              <MenuItem value="new">{tr('En yeni', 'Newest first')}</MenuItem>
              <MenuItem value="low">{tr('En düşük tutar', 'Lowest total')}</MenuItem>
              <MenuItem value="total">{tr('En yüksek tutar', 'Highest total')}</MenuItem>
            </TextField>
            <Typography role="status">{rows.length}{!loadPage && ' / ' + available.length}</Typography>
          </Stack>
        </Stack>
      )}
      <Box sx={{ p: 1.5, overflow: 'auto', minHeight: 144 }}>
        {error ? (
          <Alert severity="warning">{posPhrase(errorText(error), tr)}</Alert>
        ) : loading && !tickets ? (
          <Stack spacing={1}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} variant="rounded" height={84} />
            ))}
          </Stack>
        ) : !rows.length && (searching || current?.busy || current?.error) ? null : !rows.length ? (
          <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
            {open && namedOnly && loadPage && (current?.more ?? true) ? tr('Yüklenen adisyonlarda eşleşme yok.', 'No match in the tickets loaded so far.') :
              available.length ? tr('Eşleşen adisyon yok.', 'No matching tickets.') : open ? tr('Bekleyen adisyon yok.', 'No tickets on hold.') : tr('Son 24 saatte kapanan satış yok.', 'No sales closed in the last 24 hours.')}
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
                      <Typography sx={{ ...displayNumberSx, fontSize: 18, fontWeight: 600, textDecoration: cancelled ? 'line-through' : 'none' }}>{open ? t !== byId.get(t.id) ? tr('Taşındı', 'Moved') : fmtMoney(t.total, currency) : fmtRecordedMoney(t.total, t.currency)}</Typography>
                      {cancelled && (
                        <Typography variant="caption" sx={{ color: ds.crit, fontWeight: 600 }}>
                          {tr('İptal', 'Cancelled')}
                        </Typography>
                      )}
                    </Stack>
                    {open && t.tableName && <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{[t.areaName, t.tableName].filter(Boolean).join(' · ')}</Typography>}
                    <Typography variant="body2" color="text.secondary">
                      {open
                        ? `${[t.openedByName, t.waiterName !== t.openedByName && t.waiterName].filter(Boolean).join(' · ')} · ${tr('{n} ürün', '{n} items', { n: t.itemCount.toLocaleString('tr-TR') })} · ${terminalDuration(tr, minutesBetween(t.openedAt, now))}`
                        : `${t.closedAt ? timeOf(t.closedAt) : ''} · ${t.closedByName ?? ''}${payment ? ` · ${payment}` : ''}${t.changeGiven ? ` · ${tr('para üstü', 'Change')} ${fmtRecordedMoney(t.changeGiven, t.currency)}` : ''}`}
                    </Typography>
                    {(t.customerLabel || t.customerName) && (
                      <Typography variant="caption" sx={{ color: ds.accent }}>
                        {[...new Set([t.customerLabel, t.customerName].filter(Boolean))].join(' · ')}
                      </Typography>
                    )}
                  </Box>
                  {open && (
                    <Button variant="contained" onClick={() => onResume(byId.get(t.id) ?? t)} aria-label={tr('Adisyon {ticket} devam et', 'Resume ticket {ticket}', { ticket: ticketLabel(t) })}>
                      {tr('Devam et', 'Continue')}
                    </Button>
                  )}
                  {!open && t.status === 'PAID' && (onRefund || onReopen) && (
                    <Stack spacing={0.5}>
                      {onRefund && (
                        <Button size="small" variant="outlined" color="inherit" onClick={() => onRefund(t)} aria-label={tr('Adisyon #{n} iade', 'Refund ticket #{n}', { n: t.number })} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                          {tr('İade', 'Refund')}
                        </Button>
                      )}
                      {onReopen && (
                        <Button size="small" variant="outlined" color="inherit" onClick={() => onReopen(t)} aria-label={tr('Adisyon #{n} yeniden aç', 'Reopen ticket #{n}', { n: t.number })} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                          {tr('Yeniden aç', 'Reopen')}
                        </Button>
                      )}
                    </Stack>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
        {!!current?.error && <Alert severity="warning">{posPhrase(errorText(current.error), tr)}</Alert>}
        {loadPage && (current?.more ?? true) && <Button fullWidth disabled={searching || current?.busy}
          onClick={() => void fetchPage(current?.skip ?? pageSize, current?.rows ?? [], ++generation.current)}>
          {current?.error ? tr('Yeniden dene', 'Retry') : searching || current?.busy ? tr('Yükleniyor…', 'Loading…') : tr('Daha fazla göster', 'Show more')}
        </Button>}
      </Box>
      {mode === 'RECENT' && <HistoryButton onLeave={onClose} />}
    </Drawer>
  );
}

interface DrawerProps {
  currency?: string | null;
  loadPage?: LoadPage;
  namedPaging?: boolean;
  onCompleteCount?: (count: number) => void;
  transferred?: ReadonlySet<string>;
  mode: DrawerMode | null;
  tickets: Ticket[] | null;
  displayTicket?(t: Ticket): Ticket;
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
