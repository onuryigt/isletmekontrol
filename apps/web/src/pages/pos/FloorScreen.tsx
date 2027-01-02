import { useOskField } from './OnScreenKeyboard';
import { FiscalBadge } from './FiscalTools';
import { FloorHandover, type FloorHandoverProps } from './FloorHandover';
/**
 * POS-3: masa planı (satış ekranı). Bölüm sekmeleri, kroki ya da liste,
 * "Benim masalarım", masa no ile arama (yaz + Enter), açık adisyonlar
 * paneli. Masa kutusunun dolgusu yalnız durumu söyler (boş, dolu, hesap
 * istedi); kişi, garson, tutar, süre ve sorunlar kutuda yazıyla durur.
 * Masalar düz sıradadır; salon planı "Görünüm" ayarından seçilir. Veri
 * `useFloor`'dan canlı gelir.
 */
import { CallBadge } from './delivery/CallBadge';
import EventSeatIcon from '@mui/icons-material/EventSeat';
import SearchIcon from '@mui/icons-material/Search';
import { Alert, Box, Button, ButtonBase, CircularProgress, Collapse, InputAdornment, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useDs } from '../../design/ds';
import { CallBadge as KitchenCallBadge } from './kds/TerminalKitchen';
import { FONT_DISPLAY, shape, tableFills } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import {
  colorFor,
  type FloorArea,
  type FloorTable,
  type FloorTicket,
  type FloorView,
  footprint,
  isMine,
  lockActive,
  lockedByOther as lockedByOtherFn,
  matchTable,
  minutesSince,
  openMinutes,
  type PosSettingsValues,
  sortTables,
  TABLE_FILTER_LABEL,
  TABLE_FILTERS,
  TABLE_SORT_LABEL,
  TABLE_SORTS,
  TABLE_STATE_LABEL,
  type TableFilter,
  type TableSort,
  type TableState,
  tableState,
  ticketWarnings,
  timerMinutes,
  warningText,
} from '../../lib/posFloor';
import { FloorFixture, floorTracks } from './FloorFurniture';
import { useClock } from './hooks';
import { srOnly, useFocusRing } from './ui';
import { ticketLabel } from './offline/labels';
import { type CardDrag, useCardGesture } from './useLongPress';

/** POS-4b: sürükle-bırak ile masa taşıma / birleştirme. */
export interface FloorMoves {
  /** Boş masaya taşıma yetkisi. */
  dragDisabled?: boolean;
  canMove: boolean;
  /** Dolu masaya bırakınca birleştirme yetkisi. */
  canMerge: boolean;
  onMove?: (table: FloorTable, area: FloorArea) => void;
  onDrop(from: { table: FloorTable; area: FloorArea }, to: { table: FloorTable; area: FloorArea }, mode: 'MOVE_TABLE' | 'MERGE'): void;
}

type DropMark = 'MOVE_TABLE' | 'MERGE' | 'BAD';

import { terminalDuration, useLanguage } from './terminalLanguage';
import { fillWords } from './terminalDictionary';

export const PendingTickets = createContext<ReadonlySet<string>>(new Set());

const MINE = '__mine__';
const VIEW_KEY = 'ik.pos.floorView';

interface ReservationLabel { text: string; details: string; timing: string | null }

export interface FloorScreenProps {
  floor: FloorView | null;
  loading: boolean;
  dayStatusStale?: boolean;
  timeZone?: string;
  reservationsCached?: boolean;
  onSeat?(table: FloorTable): void;
  error: unknown;
  /** Sunucu saatine göre şimdi. */
  now(): number;
  settings: PosSettingsValues;
  membershipId: string;
  sessionArea?: string;
  onAreaChange?(id: string): void;
  onRetry(): void;
  onTable(table: FloorTable, area: FloorArea): void;
  onTicket(ticket: FloorTicket): void;
  onClean(table: FloorTable): void;
  /** Hızlı satış (ayar açıksa). */
  onQuick?(): void;
  // ---- POS-4b ----
  /** Masa menüsü (uzun basış, sağ tık, menü tuşu). */
  onTableMenu?(table: FloorTable, area: FloorArea): void;
  /** Sürükle-bırak taşıma/birleştirme (yetki yoksa verilmez ya da kapalı). */
  moves?: FloorMoves;
  handover?: Omit<FloorHandoverProps, 'tickets'>;
}

const FILTER_ENGLISH = { ALL: 'All', OPEN: 'Occupied', EMPTY: 'Free', BILL: 'Bill requested', ALERT: 'Alerts' } as const;

function readView(): 'plan' | 'list' | null {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'plan' || v === 'list' ? v : null;
  } catch {
    return null;
  }
}

export function FloorScreen({ sessionArea, onAreaChange, floor, timeZone, reservationsCached, onSeat, loading, dayStatusStale, error, now: serverNow, settings, membershipId, onRetry, onTable, onTicket, onClean, onQuick, onTableMenu, moves, handover }: FloorScreenProps) {
  const ds = useDs();
  const theme = useTheme();
  // D3-9: dar ekranda (telefon, el terminali) yan panel yerine "Açık adisyonlar" düğmesi ve çekmece.
  const smallScreen = useMediaQuery(theme.breakpoints.down('md'));
  const narrow = smallScreen || settings.layout === 'PHONE';
  const [ticketsOpen, setTicketsOpen] = useState(false);
  const [pickSource, setPickSource] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  useClock(30_000); // süreler yarım dakikada bir tazelensin
  const { t: tr } = useLanguage();
  const now = serverNow();
  const clock = useMemo(() => {
    if (!timeZone) return null;
    try { return new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
    catch { return null; }
  }, [timeZone]);
  function reservationLabel(table: FloorTable) {
    const r = table.reservation;
    if (!r) return null;
    const start = Date.parse(r.startsAt);
    if (!Number.isFinite(start)) return null;
    const minutes = Math.ceil((start - now) / 60_000);
    // Sunucunun 15 dakikalık toleransı dolmadan gecikme uyarısı verme.
    const timing = reservationsCached ? null : minutes > 0
      ? fillWords(tr('{n} dk kaldı', '{n} min left'), { n: String(minutes) })
      : r.late || minutes <= -15
        ? fillWords(tr('Gecikti · {n} dk', 'Late · {n} min'), { n: String(-minutes) })
        : null;
    const heading = reservationsCached ? tr('Son bilinen rezervasyon', 'Last known reservation') : tr('Rezervasyon', 'Reservation');
    const details = [clock?.format(start), r.partySize + ' ' + tr('kişi', 'guests')].filter(Boolean).join(' · ');
    return { text: [heading, details, timing].filter(Boolean).join(' · '), details, timing };
  }
  const areas = useMemo(() => floor?.areas ?? [], [floor]);
  // Siparişi gönderince garsonun çalıştığı salona dön.
  const areaKey = 'ik.pos.area.' + membershipId;
  const [chosenTab, selectTab] = useState<string>();
  const [remembered] = useState<string | null>(() => {
    try { return sessionStorage.getItem(areaKey); } catch { return null; }
  });
  function setTab(id: string) {
    setQuery('');
    selectTab(id);
    onAreaChange?.(id);
    try {
      if (id === MINE) sessionStorage.removeItem(areaKey);
      else sessionStorage.setItem(areaKey, id);
    } catch { /* Gizli gezinmede yalnızca bu ekran için sakla. */ }
  }
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'plan' | 'list' | null>(() => readView());
  const searchRef = useRef<HTMLInputElement>(null);
  const [sort, setSort] = useState<TableSort>('DEFAULT');
  const [filter, setFilter] = useState<TableFilter>('ALL');

  // ---- POS-4b: sürükle-bırak ----
  type Spot = { table: FloorTable; area: FloorArea };
  const dropLabel = (mark: DropMark | null) => mark === 'MOVE_TABLE' ? tr('Taşı', 'Move') : mark === 'MERGE' ? tr('Birleştir', 'Merge') : tr('Olmaz', 'Not possible');
  const [drag, setDrag] = useState<{ from: Spot; x: number; y: number; over: Spot | null; mark: DropMark | null } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const findSpot = useCallback(
    (id: string | undefined): Spot | null => {
      if (!id) return null;
      for (const a of areas) for (const t of a.tables) if (t.id === id) return { table: t, area: a };
      return null;
    },
    [areas],
  );
  const verdict = useCallback(
    (from: Spot, to: Spot | null): DropMark | null => {
      if (!to || !moves || to.table.id === from.table.id) return null;
      if (to.table.tickets.some(t => t.hidden)) return 'BAD';
      const others = to.table.tickets.filter((x) => !from.table.tickets.some((y) => y.id === x.id));
      if (!others.length) return moves.canMove ? 'MOVE_TABLE' : 'BAD';
      if (!moves.canMerge) return 'BAD';
      if (others.length === 1 && lockedByOtherFn(others[0].lock, membershipId, now)) return 'BAD';
      return 'MERGE';
    },
    [moves, membershipId, now],
  );
  const spotAt = useCallback((x: number, y: number) => findSpot((document.elementFromPoint?.(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-table-id]')?.dataset.tableId), [findSpot]);
  const dragFor = useCallback(
    (t: FloorTable, a: FloorArea): CardDrag | undefined => {
      if (!moves || moves.dragDisabled || (!moves.canMove && !moves.canMerge)) return undefined;
      const one = t.tickets.length === 1 ? t.tickets[0] : null;
      const canDrag = !!one && !one.hidden && !lockedByOtherFn(one.lock, membershipId, now);
      return {
        canDrag,
        onDragStart: (x, y) => setDrag({ from: { table: t, area: a }, x, y, over: null, mark: null }),
        onDragMove: (x, y) =>
          setDrag((d) => {
            if (!d) return d;
            const over = spotAt(x, y);
            return { ...d, x, y, over, mark: verdict(d.from, over) };
          }),
        onDrop: (x, y) => {
          const d = dragRef.current;
          setDrag(null);
          if (!d) return;
          const over = spotAt(x, y);
          const m = verdict(d.from, over);
          if (over && (m === 'MOVE_TABLE' || m === 'MERGE')) moves.onDrop(d.from, over, m);
        },
        onDragCancel: () => setDrag(null),
      };
    },
    [moves, membershipId, now, spotAt, verdict],
  );
  const markOf = (t: FloorTable): DropMark | null => (drag && drag.over?.table.id === t.id ? (drag.mark ?? 'BAD') : null);
  const menuFor = (t: FloorTable, a: FloorArea) => (onTableMenu && !t.tickets.some(x => x.hidden) ? () => onTableMenu(t, a) : undefined);

  // Siparişten dönünce elle seçilen bölüm, yeni oturumda terminalin açılış bölümü önce gelir.
  const showMine = settings.myTablesTab;
  const selected = chosenTab ?? sessionArea;
  const current = showMine && selected === MINE ? MINE
    : [selected, floor?.startAreaId, remembered].find(id => areas.some(a => a.id === id))
      ?? areas[0]?.id ?? (showMine ? MINE : null);
  const area = areas.find((a) => a.id === current) ?? null;
  const shownView: 'plan' | 'list' = query || current === MINE || filter !== 'ALL' ? 'list'
    : view === 'plan' && area?.showPlan ? 'plan' : 'list';
  const planClosed = view === 'plan' && !!area && !area.showPlan && !query && filter === 'ALL';

  const listTables = useMemo(() => {
    const all = areas.flatMap((a) => a.tables.map((t) => ({ t, a })));
    if (query) return all.filter(({ t, a }) => matchTable(t, a, query));
    if (current === MINE) return all.filter(({ t }) => isMine(t, membershipId));
    return area ? area.tables.map((t) => ({ t, a: area })) : [];
  }, [areas, area, current, query, membershipId]);
  const sortedTables = useMemo(() => sortTables(listTables, sort, filter, now, settings.staleMinutes), [listTables, sort, filter, now, settings.staleMinutes]);
  const alertCount = useMemo(() => listTables.filter(({ t }) => t.tickets.some((x) => ticketWarnings(x, now, settings.staleMinutes).length)).length, [listTables, now, settings.staleMinutes]);

  const openTickets = useMemo(() => {
    if (!floor) return [];
    const rows: { ticket: FloorTicket; label: string }[] = [];
    for (const a of floor.areas) for (const t of a.tables) for (const x of t.tickets) rows.push({ ticket: x, label: `${t.name}${x.customerName ? ` · ${x.customerName}` : ''}` });
    for (const x of floor.quickTickets) rows.push({ ticket: x, label: x.customerName ?? tr('Masasız', 'No table') });
    return rows.filter(row => !row.ticket.hidden).sort((p, q) => p.ticket.openedAt.localeCompare(q.ticket.openedAt));
  }, [floor]);
  const handoverTickets = openTickets.map(row => ({ ...row.ticket, label: row.label }));
  const hasOccupied = areas.some(a => a.tables.some(t => t.tickets.some(x => !x.hidden)));
  const summaryTables = listTables.map(({ t }) => t);
  const occupiedCount = summaryTables.filter(t => t.tickets.length > 0).length;
  const emptyCount = summaryTables.length - occupiedCount;
  const hiddenTotal = summaryTables.some(t => t.tickets.some(x => x.hidden));
  const areaTotal = summaryTables.reduce((sum, t) => sum + t.tickets.reduce((n, ticket) => n + ticket.total, 0), 0);
  const restricted = areas.some(a => a.tables.some(t => t.tickets.some(x => x.hidden))) || floor?.quickTickets.some(t => t.hidden);
  const openTotal = restricted ? null : openTickets.reduce((s, r) => s + r.ticket.total, 0);

  // Klavye: rakam/harf yazınca arama kutusuna; F4 hızlı satış.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'F4' && onQuick) {
        e.preventDefault();
        onQuick();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (/^[0-9a-zA-ZçğıöşüÇĞİÖŞÜ]$/.test(e.key)) {
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onQuick]);

  const submitSearch = () => {
    if (query.trim() && sortedTables.length === 1) {
      onTable(sortedTables[0].t, sortedTables[0].a);
      setQuery('');
    }
  };

  const searchKeyboard = useOskField({ value: query, onChange: setQuery, label: tr('Masa ara', 'Search tables'), onEnter: submitSearch });

  if (!floor) {
    if (loading) {
      return (
        <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 0, height: '100%' }} role="status" aria-live="polite">
          <Stack alignItems="center" spacing={1.5}>
            <CircularProgress size={28} />
            <Typography color="text.secondary">{tr('Masalar yükleniyor…', 'Loading tables…')}</Typography>
          </Stack>
        </Box>
      );
    }
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error" action={<Button onClick={onRetry}>{tr('Tekrar dene', 'Try again')}</Button>}>
          {tr('Masa bilgileri alınamadı.', 'Could not load tables.')} {error ? posPhrase(errorText(error), tr) : ''}
        </Alert>
      </Box>
    );
  }

  const normalize = (name: string) => name.trim().toLocaleLowerCase('tr').replace(/\s*\/\s*/g, '/');
  const target = normalize(settings.selfServiceTable ?? 'Self Servis');
  const matches = areas.flatMap(area => area.tables.filter(table => target &&
    [normalize(table.name), normalize(area.name + '/' + table.name)].includes(target)).map(table => ({ table, area })));
  const mineCount = areas.reduce((n, a) => n + a.tables.filter((t) => isMine(t, membershipId)).length, 0);

  return (
    <Box sx={{ minHeight: 0, minWidth: 0, height: '100%', display: 'grid', gridTemplateColumns: settings.showOpenTickets && !narrow ? 'minmax(0,1fr) clamp(268px, 23vw, 340px)' : 'minmax(0,1fr)', gridTemplateRows: 'minmax(0,1fr)' }}>
      <Box component="section" aria-label={tr('Masa planı', 'Tables')} sx={{ minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
        {floor.dayClosed && <Alert severity="warning"
          action={dayStatusStale && <Button color="inherit" sx={{ minHeight: 44 }} onClick={onRetry}>{tr('Yenile', 'Refresh')}</Button>}
          sx={{ position: 'sticky', top: 0, zIndex: 2, flexShrink: 0 }}>
          {dayStatusStale
            ? tr('Son kontrolde iş günü kapalıydı. Güncel durum doğrulanamadı.', 'The business day was closed at last check. Current status is unavailable.')
            : tr('Bu şubede iş günü kapandı. Yeni satış için sonraki iş gününü bekleyin.', 'This branch is closed for the business day. Sales resume next business day.')}
        </Alert>}
        <Typography component="h1" sx={srOnly}>{tr('Masalar', 'Tables')}</Typography>
        <Stack direction="row" useFlexGap alignItems="center" sx={{ px: { xs: 1.5, sm: 3 }, pt: { xs: 0.5, sm: 1.25 }, pb: { xs: 1, sm: 1.5 }, flexWrap: 'wrap', columnGap: 2, rowGap: 0.5 }}>
          {/* Sekmeler sığmazsa alt satıra iner (kesik görünmesin). */}
          <Box role="tablist" aria-label={tr('Bölümler', 'Sections')} onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
            const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
            const index = tabs.indexOf(event.target as HTMLElement);
            if (index < 0) return;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
              : event.key === 'ArrowRight' ? (index + 1) % tabs.length
              : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
            if (next < 0) return;
            event.preventDefault();
            tabs[next].focus();
            tabs[next].click();
          }} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, flex: '1 1 auto', minWidth: 0 }}>
            {areas.map((a) => (
              <AreaTab key={a.id} focusable={current === a.id} selected={!query && current === a.id} onClick={() => setTab(a.id)} label={a.name} total={a.tables.length} count={a.tables.filter((t) => t.tickets.length).length} />
            ))}
            {showMine && <AreaTab focusable={current === MINE} selected={!query && current === MINE} onClick={() => setTab(MINE)} label={tr('Benim masalarım', 'My tables')} count={mineCount} />}
          </Box>
          <Stack direction="row" useFlexGap sx={{ flex: { xs: '1 1 100%', sm: '0 1 auto' }, flexWrap: 'wrap', gap: 1, minWidth: 0,
            '& > .MuiButton-root': { minHeight: 48, px: 2, flex: { xs: '1 1 auto', sm: 'none' }, bgcolor: ds.surface, color: ds.ink, whiteSpace: 'nowrap', '&:hover': { bgcolor: ds.accentSoft }, '&.Mui-disabled': { bgcolor: 'transparent', color: ds.ink2 } } }}>
          <TextField
            inputRef={searchRef}
            size="small"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.repeat) return;
              if (e.key === 'Enter') submitSearch();
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={tr('Masa ara', 'Search tables')}
            inputProps={{ 'aria-label': tr('Masa ara (masa numarası yazıp Enter)', 'Search tables (type a number and press Enter)'), inputMode: 'search', ...searchKeyboard }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
              endAdornment: query && <InputAdornment position="end">
                <IconButton edge="end" aria-label={tr('Masa aramasını temizle', 'Clear table search')} sx={{ minHeight: 44, minWidth: 44 }} onClick={() => setQuery('')}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </InputAdornment>,
            }}
            sx={{ flex: { xs: '1 1 150px', sm: 'none' }, width: { xs: 'auto', sm: 170 }, '& .MuiInputBase-root': { minHeight: 48 }, '& input': { fontSize: 16 } }}
          />
          <Button color="inherit" onClick={() => setToolsOpen(v => !v)} aria-expanded={toolsOpen} aria-controls="floor-tools" aria-label={tr('Görünüm ve filtreler', 'View and filters')}>{tr('Görünüm', 'View')}</Button>
          {!toolsOpen && filter !== 'ALL' && (
            <Button color="inherit" endIcon={<CloseIcon />} onClick={() => setFilter('ALL')} aria-label={tr('Masa filtresini kaldır', 'Clear table filter')}>
              {tr(TABLE_FILTER_LABEL[filter], { OPEN: 'Occupied', EMPTY: 'Free', BILL: 'Bill requested', ALERT: 'With alerts' }[filter])}
            </Button>
          )}
          {handover && <FloorHandover {...handover} show="LEFT" left={floor?.leftWaiters} tickets={handoverTickets} />}
          {matches.map(({ table, area }) => (
            <Button key={table.id} color="inherit" onClick={() => onTable(table, area)}>
              {tr('Self Servis', 'Self service')}{matches.length > 1 ? ' · ' + area.name : ''}
            </Button>
          ))}
          {moves?.canMove && (
            <Button color="inherit" aria-haspopup="dialog" disabled={!moves.onMove || !hasOccupied} onClick={() => setPickSource(true)}>
              {tr('Masa taşı', 'Move table')}
            </Button>
          )}
          {onQuick && <Button color="inherit" onClick={onQuick} aria-keyshortcuts="F4" title="F4">{tr('Hızlı satış', 'Quick sale')}</Button>}
          {settings.showOpenTickets && narrow && (
            <Button color="inherit" onClick={() => setTicketsOpen(true)} aria-haspopup="dialog">
              {tr('Açık adisyonlar', 'Open tickets')} · {openTotal === null ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(openTotal)} ({openTickets.length})
            </Button>
          )}
          </Stack>
        </Stack>
        <Collapse in={toolsOpen} sx={{ flexShrink: 0 }}>
          <Box id="floor-tools" sx={{ px: { xs: 1.5, sm: 3 }, pb: 1.5 }}>
            {areas.length > 0 && (
              <Typography variant="body2" sx={{ color: ds.ink2, mb: 1 }}>
                {query ? tr('Arama sonuçları', 'Search results') : current === MINE ? tr('Benim masalarım', 'My tables') : area?.name} · {occupiedCount}/{summaryTables.length} {tr('dolu', 'occupied')} · {tr('Açık hesap', 'Open balance')} {hiddenTotal ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(areaTotal)}
              </Typography>
            )}
            <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1, mb: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={planClosed ? 'plan' : shownView} onChange={(_, v) => {
                if (!v) return;
                setFilter('ALL');
                setView(v);
                try {
                  localStorage.setItem(VIEW_KEY, v);
                } catch {
                  /* depolama yok */
                }
              }} aria-label={tr('Masa düzeni', 'Table layout')}>
                <ToggleButton value="list" sx={{ minHeight: 44 }}>{tr('Sırayla', 'In order')}</ToggleButton>
                <ToggleButton value="plan" title={query ? tr('Aramada masalar sırayla gösterilir', 'Search results are listed in order') : current === MINE ? tr('Benim masalarım bütün bölümlerden sırayla gelir', 'My tables are listed from all sections') : undefined} disabled={!!query || current === MINE} sx={{ minHeight: 44 }}>{tr('Salon planı', 'Floor plan')}</ToggleButton>
              </ToggleButtonGroup>
              {planClosed && <Typography variant="body2" role="status" sx={{ color: ds.ink2 }}>{tr('Bu bölümün planı panelden kapatılmış.', 'The plan for this area is turned off in the panel.')}</Typography>}
          {handover && <FloorHandover {...handover} show="BUTTON" left={floor?.leftWaiters} tickets={handoverTickets} />}
            </Stack>
        {areas.length > 0 && (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ pb: 1, flexWrap: 'wrap', rowGap: 1 }}>
            <ToggleButtonGroup size="small" exclusive value={filter === 'OPEN' || filter === 'EMPTY' ? filter : null} onChange={(_, value) => setFilter(value ?? 'ALL')} aria-label={tr('Hızlı masa süzgeci', 'Quick table filter')}>
              <ToggleButton value="EMPTY" sx={{ minHeight: 44 }}>{tr('Boş', 'Free')} · {emptyCount}</ToggleButton>
              <ToggleButton value="OPEN" sx={{ minHeight: 44 }}>{tr('Dolu', 'Occupied')} · {occupiedCount}</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}
        {shownView === 'list' && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <TextField select size="small" label={tr('Sırala', 'Sort')} value={sort} onChange={(e) => setSort(e.target.value as TableSort)} sx={{ minWidth: 180 }}>
              {TABLE_SORTS.map((s) => (
                <MenuItem key={s} value={s}>
                  {tr(TABLE_SORT_LABEL[s], { DEFAULT: 'Default', STATE: 'Status', LAST_ORDER: 'Last order', OPEN_LONGEST: 'Oldest first', TOTAL: 'Total' }[s])}
                </MenuItem>
              ))}
            </TextField>
            <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => setFilter(v ?? 'ALL')} aria-label={tr('Diğer masa süzgeçleri', 'More table filters')} sx={{ maxWidth: '100%', overflowX: 'auto', '& button': { flexShrink: 0 } }}>
              {TABLE_FILTERS.filter((f) => f === 'ALL' || f === 'BILL' || f === 'ALERT').map((f) => (
                <ToggleButton key={f} value={f} sx={{ px: 1.5, minHeight: 44 }}>
                  {tr(TABLE_FILTER_LABEL[f], FILTER_ENGLISH[f])}
                  {f === 'ALERT' && alertCount ? ` (${alertCount})` : ''}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
        )}
          </Box>
        </Collapse>
        <Box sx={{ flex: 1, minHeight: 190, overflow: 'auto', px: { xs: 1.5, sm: 3 }, pt: 0.5, pb: 3,
          // Small screens scroll the complete list with the filters, not a narrow nested viewport.
          ...(shownView === 'list' && { '@media(max-width:599px), (max-height:600px)': { flex: 'none', overflow: 'visible' } }), }}>
          {!areas.length ? (
            <EmptyState>
              <Typography variant="h6" fontWeight={700}>
                {tr('Henüz salon tanımlı değil', 'No sections yet')}
              </Typography>
              <Typography color="text.secondary">
                {tr('Bölüm ve masaları Panel › Satış ekranı › Salon ve masalar sayfasından ekleyin.', 'Add sections and tables in the back office.')}
              </Typography>
            </EmptyState>
          ) : shownView === 'plan' && area && area.tables.length ? (
            <PlanGrid onSeat={onSeat} reservationLabel={reservationLabel} area={area} now={now} settings={settings} membershipId={membershipId} onTable={(t) => onTable(t, area)} onClean={onClean} menuFor={(t) => menuFor(t, area)} dragFor={(t) => dragFor(t, area)} markOf={markOf} />
          ) : sortedTables.length ? (
            <Box component="ul" aria-label={tr('Masalar', 'Tables')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: { xs: 1, sm: 1.75 }, py: 1, gridTemplateColumns: { xs: 'repeat(auto-fill, minmax(min(100%, 150px), 1fr))', sm: 'repeat(auto-fill, minmax(168px, 1fr))', lg: 'repeat(auto-fill, minmax(190px, 1fr))' }, alignContent: 'start' }}>
              {sortedTables.map(({ t, a }) => (
                <li key={t.id}>
                  <TableCard onSeat={onSeat} reservation={reservationLabel(t)} table={t} area={a} showArea={!!query || current === MINE} now={now} rules={a.colorRules} settings={settings} membershipId={membershipId} onOpen={() => onTable(t, a)} onClean={() => onClean(t)} onMenu={menuFor(t, a)} drag={dragFor(t, a)} dropMark={markOf(t)} />
                </li>
              ))}
            </Box>
          ) : (
            <EmptyState>
              <Typography color="text.secondary">
                {query && listTables.length > 0 ? tr('Eşleşen masaları filtre gizliyor.', 'Matching tables are hidden by the filter.') : query ? tr('"{query}" ile eşleşen masa yok.', 'No tables match “{query}”.', { query }) : filter !== 'ALL' ? tr('"{filter}" süzgecine uyan masa yok.', 'No tables match the “{filter}” filter.', { filter: tr(TABLE_FILTER_LABEL[filter], FILTER_ENGLISH[filter]) }) : current === MINE ? tr('Garsonu olduğunuz açık masa yok. Masa açınca burada görünür.', 'You have no open tables. Tables you open appear here.') : tr('Bu bölümde masa yok. Panel › Satış ekranı › Salon ve masalar sayfasından ekleyin.', 'No tables in this section. Add them in the back office.')}
              </Typography>
              {toolsOpen && filter !== 'ALL' && <Button onClick={() => setFilter('ALL')} sx={{ minHeight: 44 }}>
                {tr('Masa filtresini kaldır', 'Clear table filter')}
              </Button>}
            </EmptyState>
          )}
        </Box>
      </Box>
      {pickSource && (
        <Dialog open onClose={() => setPickSource(false)} fullWidth maxWidth="sm" aria-labelledby="move-source-title">
          <DialogTitle id="move-source-title">{tr('Hangi masa taşınsın?', 'Which table do you want to move?')}</DialogTitle>
          <DialogContent>
            {!moves?.canMove || !moves.onMove ? (
              <Alert severity="warning">{tr('Bağlantıyı ve taşıma yetkinizi kontrol edin.', 'Check your connection and permission to move tables.')}</Alert>
            ) : !hasOccupied ? (
              <Alert severity="info">{tr('Taşınacak açık masa kalmadı.', 'There are no occupied tables left.')}</Alert>
            ) : areas.map(area => {
              const occupied = area.tables.filter(t => t.tickets.some(x => !x.hidden));
              if (!occupied.length) return null;
              return (
                <Box key={area.id} sx={{ mb: 1.5 }}>
                  <Typography component="h3" sx={{ fontWeight: 700, mb: 1 }}>{area.name}</Typography>
                  <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))' }}>
                    {occupied.map(table => {
                      const ticket = table.tickets[0];
                      const reason = table.tickets.length > 1 ? tr('Adisyondan taşıyın', 'Move from ticket')
                        : lockedByOtherFn(ticket.lock, membershipId, now) ? tr('Başka kullanıcıda', 'In use') : null;
                      return (
                        <Button key={table.id} variant="outlined" disabled={!!reason}
                          onClick={() => { setPickSource(false); moves.onMove?.(table, area); }}
                          sx={{ minHeight: 64, flexDirection: 'column', alignItems: 'flex-start', overflowWrap: 'anywhere' }}>
                          {table.name}
                          <Typography variant="caption">{reason ?? `#${ticket.number} · ${fmtMoney(ticket.total)}`}</Typography>
                        </Button>
                      );
                    })}
                  </Box>
                </Box>
              );
            })}
          </DialogContent>
          <DialogActions><Button onClick={() => setPickSource(false)} sx={{ minHeight: 48 }}>{tr('Vazgeç', 'Cancel')}</Button></DialogActions>
        </Dialog>
      )}
      <Box role="status" aria-live="polite" sx={srOnly}>
        {drag ? `${tr('{masa} sürükleniyor', 'Dragging {masa}', { masa: drag.from.table.name })}${drag.over && drag.over.table.id !== drag.from.table.id ? `; ${drag.over.table.name}: ${dropLabel(drag.mark)}` : ''}` : ''}
      </Box>
      {drag && (
        <Box
          aria-hidden
          sx={{ position: 'fixed', left: drag.x + 14, top: drag.y + 14, zIndex: 1500, pointerEvents: 'none', px: 1.5, py: 1, borderRadius: '10px', bgcolor: ds.button, color: ds.buttonText, fontWeight: 700, fontSize: 14, boxShadow: '0 6px 20px rgba(0,0,0,.25)', whiteSpace: 'nowrap' }}
        >
          {drag.from.table.name}
          {drag.over && drag.over.table.id !== drag.from.table.id ? ` → ${drag.over.table.name} · ${dropLabel(drag.mark)}` : ''}
        </Box>
      )}
      {settings.showOpenTickets && !narrow && (
        <Box component="aside" aria-label={tr('Açık adisyonlar', 'Open tickets')} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderInlineStart: `1px solid ${ds.line}`, bgcolor: ds.surface }}>
          <OpenTicketsPanel rows={openTickets} total={openTotal} now={now} membershipId={membershipId} onTicket={onTicket} staleMin={settings.staleMinutes} />
        </Box>
      )}
      {settings.showOpenTickets && narrow && (
        <Drawer
          anchor="bottom"
          open={ticketsOpen}
          onClose={() => setTicketsOpen(false)}
          PaperProps={{ role: 'dialog', 'aria-label': tr('Açık adisyonlar', 'Open tickets'), sx: { '& button': { minHeight: 48 }, maxHeight: '85dvh', borderTopLeftRadius: 16, borderTopRightRadius: 16, display: 'flex', flexDirection: 'column', bgcolor: ds.surface } } as object}
        >
          <OpenTicketsPanel
            staleMin={settings.staleMinutes}
            rows={openTickets}
            total={openTotal}
            now={now}
            membershipId={membershipId}
            onTicket={(t) => {
              setTicketsOpen(false);
              onTicket(t);
            }}
            onClose={() => setTicketsOpen(false)}
          />
        </Drawer>
      )}
    </Box>
  );
}

/** Açık adisyonlar listesi: geniş ekranda yan panel, dar ekranda alttan çekmece. */
function OpenTicketsPanel({ rows, total, now, membershipId, onTicket, onClose, staleMin }: { rows: { ticket: FloorTicket; label: string }[]; total: number | null; now: number; membershipId: string; onTicket(t: FloorTicket): void; onClose?(): void; staleMin?: number }) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  return (
    <>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 17, flex: 1 }}>
          {tr('Açık adisyonlar', 'Open tickets')} ({rows.length})
        </Typography>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', color: ds.ink2 }} aria-label={tr('Açık toplam', 'Open total')}>
          {total === null ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(total)}
        </Typography>
        {onClose && (
          <IconButton onClick={onClose} aria-label={tr('Açık adisyonları kapat', 'Close')} sx={{ width: 48, height: 48 }}>
            <CloseIcon />
          </IconButton>
        )}
      </Stack>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, overflow: 'auto', flex: 1, borderTop: `1px solid ${ds.line}` }}>
        {rows.length ? (
          rows.map(({ ticket, label }) => <OpenTicketRow key={ticket.id} ticket={ticket} label={label} now={now} membershipId={membershipId} onOpen={() => onTicket(ticket)} staleMin={staleMin} />)
        ) : (
          <Box component="li" sx={{ display: 'grid', placeItems: 'center', textAlign: 'center', px: 3, py: 7, color: ds.ink3 }}>
            <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 700 }}>{tr('Açık adisyon yok.', 'No open tickets.')}</Typography>
          </Box>
        )}
      </Box>
    </>
  );
}

function AreaTab({ selected, focusable, onClick, label, count, total }: { selected: boolean; focusable: boolean; onClick(): void; label: string; count: number; total?: number }) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const ring = useFocusRing();
  const busy = `${count} ${tr('dolu', 'occupied')}`;
  const text = total === undefined ? (count ? String(count) : '') : selected ? `${busy}, ${total - count} ${tr('boş', 'free')}` : busy;
  return (
    <ButtonBase
      role="tab"
      tabIndex={focusable ? 0 : -1}
      aria-selected={selected}
      onClick={onClick}
      sx={{
        maxWidth: '100%', minHeight: 48, px: 2, gap: 0.75, textAlign: 'start', borderRadius: shape.pill, overflowWrap: 'anywhere',
        fontWeight: selected ? 700 : 500, fontSize: { xs: 15, sm: 16 }, color: selected ? ds.buttonText : ds.ink,
        bgcolor: selected ? ds.button : 'transparent',
        '&:hover': { bgcolor: selected ? ds.buttonPressed : ds.surface2 }, ...ring,
      }}
    >
      {label}
      {text && <Box component="span" sx={{ fontWeight: 500, color: selected ? 'inherit' : ds.ink2 }}>{text}</Box>}
    </ButtonBase>
  );
}

type TableFill = 'empty' | 'busy' | 'bill';
/** Üç dolgu vardır; ödeme, bekleme ve temizlik gibi ayrıntı yazıyla söylenir. Yeni basılan hesap artık istek değildir. */
const fillOf = (state: TableState, printed: boolean): TableFill =>
  state === 'EMPTY' || state === 'DIRTY' ? 'empty' : state === 'BILL' && !printed ? 'bill' : 'busy';

/** Kroki: bölüm ızgarası, masalar yerinde ve listedekiyle aynı sade kutularda. */
function PlanGrid({
  onSeat,
  reservationLabel,
  area,
  now,
  settings,
  membershipId,
  onTable,
  onClean,
  menuFor,
  dragFor,
  markOf,
}: {
  area: FloorArea;
  now: number;
  settings: PosSettingsValues;
  membershipId: string;
  onSeat?: FloorScreenProps['onSeat'];
  reservationLabel(t: FloorTable): ReservationLabel | null;
  onTable(t: FloorTable): void;
  onClean(t: FloorTable): void;
  menuFor?(t: FloorTable): (() => void) | undefined;
  dragFor?(t: FloorTable): CardDrag | undefined;
  markOf?(t: FloorTable): DropMark | null;
}) {
  const { t: tr } = useLanguage();
  const columns = floorTracks(area, true);
  const rows = floorTracks(area, false);
  return (
    <Box
      role="group"
      aria-label={tr('{name} krokisi', 'Floor plan: {name}', { name: area.name })}
      sx={{
        display: 'grid',
        gridTemplateColumns: columns.template,
        gridTemplateRows: rows.template,
        minWidth: columns.minimum, m: '-7px',
      }}
    >
      {area.fixtures.map(f => <FloorFixture key={f.id} fixture={f} />)}
      {area.tables.map((t) => {
        const b = footprint(t);
        return (
          <Box key={t.id} sx={{ gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}`, minWidth: 0, p: '7px' }}>
            <TableCard
              table={t}
              onSeat={onSeat}
              reservation={reservationLabel(t)}
              area={area}
              now={now}
              rules={area.colorRules}
              settings={settings}
              membershipId={membershipId}
              onOpen={() => onTable(t)}
              onClean={() => onClean(t)}
              compact
              onMenu={menuFor?.(t)}
              drag={dragFor?.(t)}
              dropMark={markOf?.(t) ?? null}
            />
          </Box>
        );
      })}
    </Box>
  );
}

export function TableCard({
  onSeat,
  reservation,
  table: t,
  area,
  showArea,
  now,
  rules,
  settings,
  membershipId,
  onOpen,
  onClean,
  compact,
  onMenu,
  drag,
  dropMark,
}: {
  table: FloorTable;
  area: FloorArea;
  onSeat?: FloorScreenProps['onSeat'];
  reservation?: ReservationLabel | null;
  showArea?: boolean;
  now: number;
  rules: FloorArea['colorRules'];
  settings: PosSettingsValues;
  membershipId: string;
  onOpen(): void;
  onClean(): void;
  compact?: boolean;
  /** POS-4b: masa menüsü (uzun basış, sağ tık, menü tuşu). */
  onMenu?(): void;
  /** POS-4b: sürükle-bırak. */
  drag?: CardDrag;
  /** Sürüklenen kart bu kartın üstünde: taşı / birleştir / olmaz. */
  dropMark?: DropMark | null;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const gesture = useCardGesture(onMenu, drag);
  const { t: tr, tableState: stateLabel } = useLanguage();
  const state = tableState(t.tickets, t.dirtyAt);
  const minutes = openMinutes(t.tickets, now);
  const printed = t.tickets.some(ticket => {
    const age = now - Date.parse(ticket.billPrintedAt ?? '');
    return age >= 0 && age < 5 * 60_000;
  });
  const fill = fillOf(state, printed);
  const c = tableFills[useTheme().palette.mode][fill];
  const timer = colorFor(timerMinutes(t.tickets, area.colorBase, now), rules);
  const hidden = t.tickets.some(x => x.hidden);
  const masked = t.tickets.some(x => x.hidden && !x.amountUnknown)
    ? tr('Tutar gizli', 'Amount hidden') : tr('Tutar bilinmiyor', 'Amount unavailable');
  const total = t.tickets.reduce((s, x) => s + x.total, 0);
  const guests = t.tickets.reduce((s, x) => s + (x.guestCount ?? 0), 0);
  const last = t.tickets.map((x) => x.lastOrderAt).filter(Boolean).sort().pop() ?? null;
  const sinceLast = minutesSince(last, now);
  const waiters = [...new Set(t.tickets.map((x) => x.waiterName).filter(Boolean))].join(', ');
  const locked = t.tickets.map((x) => x.lock).find((l) => lockActive(l, now));
  const pending = useContext(PendingTickets);
  const approval = t.tickets.some(x => pending.has(x.id)) ? tr('Onay bekliyor', 'Pending approval') : null;
  const lockedByOther = locked && locked.membershipId !== membershipId;
  const mine = isMine(t, membershipId);
  const warnings = [...new Set(t.tickets.flatMap((x) => ticketWarnings(x, now, settings.staleMinutes)))];
  const label = [
    `${showArea ? `${area.name}, ` : ''}${t.name}`,
    stateLabel(state, TABLE_STATE_LABEL[state]),
    reservation?.text,
    t.tickets.length > 1 ? tr('{n} adisyon', 'Tickets: {n}', { n: t.tickets.length }) : null,
    hidden ? masked : total ? fmtMoney(total) : null,
    state === 'EMPTY' && t.seats ? `${t.seats} ${tr('kişilik', 'seats')}` : null,
    guests ? `${guests} ${tr('kişi', 'guests')}` : null,
    minutes !== null ? tr('{time} açık', 'open for {time}', { time: terminalDuration(tr, minutes) }) : null,
    settings.showWaiterOnCard && waiters ? `${tr('garson', 'waiter')} ${waiters}` : null,
    locked ? tr('{name} düzenliyor', 'being edited by {name}', { name: locked.name ?? tr('başka biri', 'someone else') }) : null,
    ...warnings.map((w) => `${tr('uyarı', 'warning')}: ${warningText(w, settings.staleMinutes)}`),
    sinceLast !== null ? tr('son sipariş {time} önce', 'last order {time} ago', { time: terminalDuration(tr, sinceLast) }) : null,
    timer ? tr('bekleme sınırı aşıldı', 'waiting limit exceeded') : null,
    printed ? tr('Hesap basıldı', 'Bill printed') : null,
    approval,
  ]
    .filter(Boolean)
    .join(', ');
  const empty = fill === 'empty';
  const seatInPlan = compact && onSeat && reservation && state !== 'DIRTY';
  const people = [
    guests ? `${guests} ${tr('kişi', 'guests')}` : null,
    settings.showWaiterOnCard && waiters ? waiters : mine ? tr('Benim', 'Mine') : null,
  ].filter(Boolean).join(', ');
  /** Durumu renk değil yazı söyler; olağan dolu masada kişi ve garson yeter. */
  const status = printed && state !== 'PAYING' ? null
    : state === 'OPEN' ? (people ? null : stateLabel(state, TABLE_STATE_LABEL[state]))
    : stateLabel(state, TABLE_STATE_LABEL[state]);
  const waited = timerMinutes(t.tickets, area.colorBase, now);
  const alerts = [
    approval,
    timer ? (area.colorBase === 'LAST_ORDER' && last ? `${terminalDuration(tr, waited)} ${tr('sipariş yok', 'without an order')}` : tr('Bekleme sınırı aşıldı', 'Waiting limit passed')) : null,
    ...warnings.map((w) => warningText(w, settings.staleMinutes)),
  ].filter(Boolean);
  return (
    <Box sx={{ position: 'relative', height: '100%', display: 'grid', containerType: 'inline-size',
      // Alçak ekranda dört sıra masa kaydırmadan görünsün.
      minHeight: 124, ...(!compact && { '@media (min-width: 600px) and (min-height: 900px)': { minHeight: 150 } }) }}>
      <ButtonBase
        {...gesture}
        onClick={onOpen}
        aria-label={label}
        title={label}
        aria-haspopup={onMenu ? 'dialog' : undefined}
        aria-keyshortcuts={onMenu ? 'Shift+F10' : undefined}
        data-state={state}
        data-fill={fill}
        data-timer={timer ?? undefined}
        data-table-id={t.id}
        data-drop={dropMark ?? undefined}
        sx={{
          touchAction: 'manipulation',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          minWidth: 0,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          px: compact ? 1.5 : { xs: 1.5, sm: 2 },
          py: seatInPlan ? 0.5 : compact ? 1.25 : { xs: 1.25, sm: 1.75 },
          pb: state === 'DIRTY' ? 8 : undefined,
          borderRadius: shape.table + 'px',
          ...(seatInPlan && { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }),
          border: `1px solid ${empty ? ds.line2 : c.border}`,
          bgcolor: c.bg,
          color: c.fg,
          fontSize: compact ? 14 : 15,
          lineHeight: 1.35,
          overflowWrap: 'anywhere',
          // Mali kayıt yazısı kutunun kendi yazı rengini alır.
          '& .MuiTypography-caption': { color: 'inherit' },
          // Sürüklerken hedef: kesik çizgi "olmaz", düz çizgi "bırakılabilir"; ne olacağı sürüklenen etikette yazar.
          ...(dropMark ? { outline: `3px ${dropMark === 'BAD' ? 'dashed' : 'solid'} ${ds.ink}`, outlineOffset: 2 } : {}),
          '@media (hover: hover)': { '&:hover': { borderColor: c.fg } },
          '&:active': {
            transform: 'scale(0.98)', bgcolor: ds.button, color: ds.buttonText,
            '& > span, & > span > span': { color: 'inherit' },
          },
          ...ring,
        }}
      >
        <Typography component="span" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: compact ? 19 : { xs: 19, sm: 21 }, lineHeight: 1.3 }}>
          {showArea ? `${area.name} · ` : ''}
          {t.name}
        </Typography>
        {status && <Box component="span" sx={{ color: c.sub }}><span>{status}</span>{state === 'EMPTY' && !!t.seats && <>, <span>{t.seats} {tr('kişilik', 'seats')}</span></>}</Box>}
        {reservation && !seatInPlan && <Box component="span" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{reservation.text}</Box>}
        {!empty && people && <Box component="span" sx={{ color: c.sub }}>{people}</Box>}
        {t.tickets.length > 1 && <Box component="span" sx={{ color: c.sub }}>{t.tickets.length} {tr('adisyon', 'tickets')}</Box>}
        {locked && <Box component="span" sx={{ color: c.sub }}>{lockedByOther
          ? `${locked.name ?? tr('Başkası', 'Someone else')}${locked.terminalName ? ` (${locked.terminalName})` : ''} ${tr('düzenliyor', 'is editing')}`
          : tr('Sizde açık', 'Open on your side')}</Box>}
        {printed && <Box component="span" sx={{ fontWeight: 700 }}>{tr('Hesap basıldı', 'Bill printed')}</Box>}
        {alerts.map((text) => <Box component="span" key={text} sx={{ fontWeight: 700 }}>{text}</Box>)}
        <KitchenCallBadge id={t.id} />
        <CallBadge tableId={t.id} />
        {t.tickets.filter(row => !row.hidden).map(row => <FiscalBadge key={row.id} id={row.id} />)}
        {!empty && (
          <Box component="span" sx={{ pt: 0.5, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'center', maxWidth: '100%', columnGap: 1 }}>
            <Box component="span" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: compact ? 18 : { xs: 18, sm: 21 }, lineHeight: 1.3, whiteSpace: 'nowrap', '@container (max-width: 130px)': { fontSize: 16 } }}>
              {hidden ? masked : fmtMoney(total)}
            </Box>
            {minutes !== null && <Box component="span" sx={{ color: c.sub, whiteSpace: 'nowrap' }}>{terminalDuration(tr, minutes)}</Box>}
          </Box>
        )}
      </ButtonBase>
      {onSeat && reservation && state !== 'DIRTY' && (
        <Button onClick={() => onSeat(t)} title={tr('Misafiri oturt', 'Seat guests')}
          sx={compact ? { minHeight: 48, px: 0.25, py: 0.25, gap: 0.5, fontSize: 13, lineHeight: 1.25,
            fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere', bgcolor: ds.button, color: ds.buttonText,
            borderRadius: '0 0 ' + shape.table + 'px ' + shape.table + 'px',
            '&:hover': { bgcolor: ds.button, color: ds.buttonText }, ...ring } : { minHeight: 48 }}
          aria-label={t.name + ' · ' + tr('Misafiri oturt', 'Seat guests')}>
          {compact ? <>
            <EventSeatIcon sx={{ fontSize: 18 }} />
            <span>{reservation.details}{reservation.timing && <><br />{reservation.timing}</>}</span>
          </> : tr('Misafiri oturt', 'Seat guests')}
        </Button>
      )}
      {state === 'DIRTY' && (
        <Button variant="contained" color="inherit" onClick={onClean} aria-label={tr('{name} temizlendi', '{name}: cleaned', { name: t.name })} sx={{ position: 'absolute', insetInline: compact ? 12 : { xs: 12, sm: 16 }, bottom: compact ? 10 : { xs: 10, sm: 14 }, minHeight: 48, px: 1 }}>
          {tr('Temizlendi', 'Cleaned')}
        </Button>
      )}
    </Box>
  );
}

function OpenTicketRow({ ticket, label, now, membershipId, onOpen, staleMin }: { ticket: FloorTicket; label: string; now: number; membershipId: string; onOpen(): void; staleMin?: number }) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const ring = useFocusRing();
  const minutes = minutesSince(ticket.openedAt, now);
  const other = lockActive(ticket.lock, now) && ticket.lock!.membershipId !== membershipId;
  const warnings = ticketWarnings(ticket, now, staleMin);
  return (
    <li>
      <ButtonBase onClick={onOpen} aria-label={`${tr('Adisyon', 'Ticket')} ${ticketLabel(ticket)}, ${label}, ${fmtMoney(ticket.total)}, ${terminalDuration(tr, minutes)}${ticket.paymentConflict && !ticket.hidden ? ', ' + warningText('PAYMENT_CONFLICT') : ''}`} sx={{ width: '100%', justifyContent: 'stretch', textAlign: 'start', px: 2, py: 1.25, borderBottom: `1px solid ${ds.line}`, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 1.5, rowGap: 0.25, alignItems: 'baseline', ...ring }}>
        <Typography fontWeight={700} noWrap>
          {label}
        </Typography>
        <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {fmtMoney(ticket.total)}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {ticketLabel(ticket)} · {terminalDuration(tr, minutes)}
          {ticket.waiterName ? ` · ${ticket.waiterName}` : ''}
        </Typography>
        <Typography variant="caption" sx={{ color: other ? ds.crit : ds.ink3, textAlign: 'end' }}>
          {other ? (
            `${ticket.lock!.name ?? tr('Başkası', 'Someone else')} ${tr('düzenliyor', 'is editing')}`
          ) : warnings.length ? (
            <Box component="span" sx={{ color: ds.warn, fontWeight: 700 }}>
              {warningText(warnings[0], staleMin)}
            </Box>
          ) : ticket.billRequestedAt ? (
            tr('Hesap istedi', 'Bill requested')
          ) : null}
        </Typography>
      </ButtonBase>
    </li>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 240, textAlign: 'center' }}>
      <Stack spacing={1} sx={{ maxWidth: 480 }}>
        {children}
      </Stack>
    </Box>
  );
}
