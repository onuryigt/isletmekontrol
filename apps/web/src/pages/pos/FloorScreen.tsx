import { useOskField } from './OnScreenKeyboard';
import { FiscalBadge } from './FiscalTools';
import { FloorHandover, type FloorHandoverProps } from './FloorHandover';
/**
 * POS-3: masa planı (satış ekranı). Bölüm sekmeleri, kroki ya da liste,
 * "Benim masalarım", masa no ile arama (yaz + Enter), açık adisyonlar
 * paneli ve renk zamanlayıcısı. Masa kartında durum, tutar, kişi, geçen
 * süre, son siparişten beri süre, garson ve kalıcı rozetler (düzenleniyor /
 * kilitli, temizlenecek, hesap istendi). Veri `useFloor`'dan canlı gelir.
 */
import { CallBadge } from './delivery/CallBadge';
import CleaningServicesOutlinedIcon from '@mui/icons-material/CleaningServicesOutlined';
import GridViewIcon from '@mui/icons-material/GridView';
import TuneIcon from '@mui/icons-material/Tune';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import MapOutlinedIcon from '@mui/icons-material/MapOutlined';
import { Alert, Box, Button, ButtonBase, CircularProgress, Collapse, InputAdornment, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { Badge, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { CallBadge as KitchenCallBadge } from './kds/TerminalKitchen';
import { FONT_DISPLAY, darkTokens, floorPalette, floorTiles } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import {
  colorFor,
  durationText,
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
import { Chairs, FloorFixture, floorTracks } from './FloorFurniture';
import { useClock } from './hooks';
import { Kbd, srOnly, useFocusRing } from './ui';
import { ticketLabel } from './offline/labels';
import { type CardDrag, useCardGesture } from './useLongPress';

/** POS-4b: sürükle-bırak ile masa taşıma / birleştirme. */
export interface FloorMoves {
  /** Boş masaya taşıma yetkisi. */
  canMove: boolean;
  /** Dolu masaya bırakınca birleştirme yetkisi. */
  canMerge: boolean;
  onMove?: (table: FloorTable, area: FloorArea) => void;
  onDrop(from: { table: FloorTable; area: FloorArea }, to: { table: FloorTable; area: FloorArea }, mode: 'MOVE_TABLE' | 'MERGE'): void;
}

type DropMark = 'MOVE_TABLE' | 'MERGE' | 'BAD';

import { useLanguage } from './terminalLanguage';

export const PendingTickets = createContext<ReadonlySet<string>>(new Set());

const MINE = '__mine__';
const VIEW_KEY = 'ik.pos.floorView';

export interface FloorScreenProps {
  floor: FloorView | null;
  loading: boolean;
  dayStatusStale?: boolean;
  error: unknown;
  /** Sunucu saatine göre şimdi. */
  now(): number;
  settings: PosSettingsValues;
  membershipId: string;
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

function readView(): 'plan' | 'list' | null {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'plan' || v === 'list' ? v : null;
  } catch {
    return null;
  }
}

export function FloorScreen({ floor, loading, dayStatusStale, error, now: serverNow, settings, membershipId, onRetry, onTable, onTicket, onClean, onQuick, onTableMenu, moves, handover }: FloorScreenProps) {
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
  const areas = useMemo(() => floor?.areas ?? [], [floor]);
  // Siparişi gönderince garsonun çalıştığı salona dön.
  const areaKey = 'ik.pos.area.' + membershipId;
  const [tab, selectTab] = useState<string | null>(() => {
    try { return sessionStorage.getItem(areaKey); } catch { return null; }
  });
  function setTab(id: string) {
    setQuery('');
    selectTab(id);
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
      if (!moves || (!moves.canMove && !moves.canMerge)) return undefined;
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

  // Geçerli sekme: seçili bölüm yoksa ilki.
  const current = tab === MINE ? MINE : (areas.find((a) => a.id === tab)?.id ?? areas[0]?.id ?? null);
  const area = areas.find((a) => a.id === current) ?? null;
  const shownView: 'plan' | 'list' = query || current === MINE || filter !== 'ALL' ? 'list' : (view ?? (area?.showPlan ? 'plan' : 'list'));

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
    for (const x of floor.quickTickets) rows.push({ ticket: x, label: x.customerName ?? 'Masasız' });
    return rows.filter(row => !row.ticket.hidden).sort((p, q) => p.ticket.openedAt.localeCompare(q.ticket.openedAt));
  }, [floor]);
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

  const searchKeyboard = useOskField({ value: query, onChange: setQuery, label: 'Masa ara', onEnter: submitSearch });

  if (!floor) {
    if (loading) {
      return (
        <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 0, height: '100%' }} role="status" aria-live="polite">
          <Stack alignItems="center" spacing={1.5}>
            <CircularProgress size={28} />
            <Typography color="text.secondary">Masalar yükleniyor…</Typography>
          </Stack>
        </Box>
      );
    }
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error" action={<Button onClick={onRetry}>Tekrar dene</Button>}>
          Masa bilgileri alınamadı. {error ? errorText(error) : ''}
        </Alert>
      </Box>
    );
  }

  const normalize = (name: string) => name.trim().toLocaleLowerCase('tr').replace(/\s*\/\s*/g, '/');
  const target = normalize(settings.selfServiceTable ?? 'Self Servis');
  const matches = areas.flatMap(area => area.tables.filter(table => target &&
    [normalize(table.name), normalize(area.name + '/' + table.name)].includes(target)).map(table => ({ table, area })));
  const showMine = settings.myTablesTab;
  const mineCount = areas.reduce((n, a) => n + a.tables.filter((t) => isMine(t, membershipId)).length, 0);

  return (
    <Box sx={{ minHeight: 0, minWidth: 0, height: '100%', display: 'grid', gridTemplateColumns: settings.showOpenTickets && !narrow ? 'minmax(0,1fr) clamp(268px, 23vw, 340px)' : 'minmax(0,1fr)', gridTemplateRows: 'minmax(0,1fr)' }}>
      <Box component="section" aria-label="Masa planı" sx={{ minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
        {floor.dayClosed && <Alert severity="warning"
          action={dayStatusStale && <Button color="inherit" sx={{ minHeight: 44 }} onClick={onRetry}>{tr('Yenile', 'Refresh')}</Button>}
          sx={{ position: 'sticky', top: 0, zIndex: 2, flexShrink: 0 }}>
          {dayStatusStale
            ? tr('Son kontrolde iş günü kapalıydı. Güncel durum doğrulanamadı.', 'The business day was closed at last check. Current status is unavailable.')
            : tr('Bu şubede iş günü kapandı. Yeni satış için sonraki iş gününü bekleyin.', 'This branch is closed for the business day. Sales resume next business day.')}
        </Alert>}
        <Stack direction="row" alignItems="center" spacing={1} useFlexGap sx={{ px: 2, pt: { xs: 1, sm: 2 }, pb: 1, flexWrap: 'wrap', rowGap: 1 }}>
          <Box sx={{ flex: 1, minWidth: 110 }}>
            <Typography component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 800, fontSize: 25, color: ds.ink }}>{tr('Masalar', 'Tables')}</Typography>
            {areas.length > 0 && (
              <Typography variant="body2" sx={{ color: ds.ink2, fontSize: 13, fontWeight: 500 }}>
                {query ? tr('Arama sonuçları', 'Search results') : current === MINE ? tr('Benim masalarım', 'My tables') : area?.name} · {occupiedCount}/{summaryTables.length} {tr('dolu', 'occupied')} · {tr('Açık hesap', 'Open balance')} {hiddenTotal ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(areaTotal)}
              </Typography>
            )}
          </Box>
          {matches.map(({ table, area }) => (
            <Button key={table.id} variant="outlined" sx={{ minHeight: 48 }} onClick={() => onTable(table, area)}>
              {tr('Self Servis', 'Self service')}{matches.length > 1 ? ' · ' + area.name : ''}
            </Button>
          ))}
          {moves?.canMove && (
            <Button variant="outlined" startIcon={<DriveFileMoveOutlinedIcon />} aria-haspopup="dialog"
              disabled={!moves.onMove || !hasOccupied}
              onClick={() => setPickSource(true)} sx={{ minHeight: 48, whiteSpace: 'nowrap' }}>
              {tr('Masa taşı', 'Move table')}
            </Button>
          )}
          {onQuick && <Button variant="contained" startIcon={<ShoppingBagOutlinedIcon />} onClick={onQuick} aria-keyshortcuts="F4" sx={{ minHeight: 48, px: 2.5, bgcolor: ds.button, color: ds.buttonText, fontWeight: 700, '&:hover': { bgcolor: ds.button, opacity: .9 } }}>{tr('Hızlı satış', 'Quick sale')} <Box component="span" aria-hidden sx={{ display: { xs: 'none', md: 'inline-flex' }, ml: 1 }}><Kbd>F4</Kbd></Box></Button>}
        </Stack>
        <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ px: 2, pt: { xs: 0, sm: 1.5 }, pb: 1, flexWrap: 'wrap', rowGap: 1 }}>
          {/* Sekmeler sığmazsa alt satıra iner (kesik görünmesin). */}
          <Box role="tablist" aria-label="Bölümler" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, flex: '1 1 260px', minWidth: 0, pb: 0.25 }}>
            {areas.map((a) => (
              <AreaTab key={a.id} selected={!query && current === a.id} onClick={() => setTab(a.id)} label={a.name} total={a.tables.length} count={a.tables.filter((t) => t.tickets.length).length} />
            ))}
            {showMine && <AreaTab selected={!query && current === MINE} onClick={() => setTab(MINE)} label={tr('Benim masalarım', 'My tables')} count={mineCount} />}
          </Box>
          <TextField
            inputRef={searchRef}
            size="small"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitSearch();
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={tr('Masa ara', 'Search tables')}
            inputProps={{ 'aria-label': 'Masa ara (masa numarası yazıp Enter)', inputMode: 'search', ...searchKeyboard }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
              endAdornment: query && <InputAdornment position="end">
                <IconButton edge="end" aria-label={tr('Masa aramasını temizle', 'Clear table search')} sx={{ minHeight: 44, minWidth: 44 }} onClick={() => setQuery('')}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </InputAdornment>,
            }}
            sx={{ width: { xs: '100%', sm: 200 }, '& .MuiInputBase-root': { minHeight: 44 }, '& input': { fontSize: 16 } }}
          />
          <ToggleButtonGroup size="small" exclusive value={shownView} onChange={(_, v) => {
            if (!v) return;
            setFilter('ALL');
            setView(v);
            try {
              localStorage.setItem(VIEW_KEY, v);
            } catch {
              /* depolama yok */
            }
          }} aria-label="Görünüm">
            <ToggleButton value="plan" aria-label={query || current === MINE ? 'Kroki (aramada ve Benim masalarım sekmesinde liste gösterilir)' : 'Kroki'} title={query ? 'Aramada liste gösterilir' : current === MINE ? 'Benim masalarım bütün bölümlerden liste' : undefined} disabled={!!query || current === MINE} sx={{ minWidth: 44, minHeight: 44 }}>
              <MapOutlinedIcon fontSize="small" />
            </ToggleButton>
            <ToggleButton value="list" aria-label="Liste" sx={{ minWidth: 44, minHeight: 44 }}>
              <GridViewIcon fontSize="small" />
            </ToggleButton>
          </ToggleButtonGroup>
          <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setToolsOpen(v => !v)} aria-expanded={toolsOpen} aria-controls="floor-tools" sx={{ minHeight: 44, px: { xs: 1, sm: 1.75 }, '@media(max-width:359px)': { '& .MuiButton-startIcon': { display: 'none' } } }}>{tr('Görünüm ve filtreler', 'View and filters')}</Button>
          {!toolsOpen && filter !== 'ALL' && (
            <Button variant="outlined" endIcon={<CloseIcon />} onClick={() => setFilter('ALL')}
              aria-label={tr('Masa filtresini kaldır', 'Clear table filter')} sx={{ minHeight: 44 }}>
              {tr(TABLE_FILTER_LABEL[filter], { OPEN: 'Occupied', EMPTY: 'Free', BILL: 'Bill requested', ALERT: 'With alerts' }[filter])}
            </Button>
          )}
          {settings.showOpenTickets && narrow && (
            <Button
              variant="contained"
              color="inherit"
              onClick={() => setTicketsOpen(true)}
              aria-haspopup="dialog"
              startIcon={
                <Badge color="warning" badgeContent={openTickets.length} max={99}>
                  <ReceiptLongOutlinedIcon />
                </Badge>
              }
              sx={{ minHeight: 48, flex: { xs: '1 1 100%', sm: 'none' } }}
            >
              {tr('Açık adisyonlar', 'Open tickets')} · {openTotal === null ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(openTotal)}
            </Button>
          )}
        </Stack>
        <Collapse in={toolsOpen} sx={{ flexShrink: 0 }}>
          <Box id="floor-tools" sx={{ px: 2, pb: 1 }}>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1, mb: 1 }}>
          {handover && <FloorHandover {...handover} tickets={openTickets.map(row => row.ticket)} />}
            </Stack>
        {areas.length > 0 && (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pb: 1, flexWrap: 'wrap', rowGap: 1 }}>
            <ToggleButtonGroup size="small" exclusive value={filter === 'OPEN' || filter === 'EMPTY' ? filter : null} onChange={(_, value) => setFilter(value ?? 'ALL')} aria-label={tr('Hızlı masa süzgeci', 'Quick table filter')}>
              <ToggleButton value="EMPTY" sx={{ minHeight: 44 }}>{tr('Boş', 'Free')} · {emptyCount}</ToggleButton>
              <ToggleButton value="OPEN" sx={{ minHeight: 44 }}>{tr('Dolu', 'Occupied')} · {occupiedCount}</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}
        <Legend />
        {shownView === 'list' && (
          <Stack direction="row" spacing={1} sx={{ px: 2, pb: 1, flexWrap: 'wrap', rowGap: 1 }}>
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
                  {tr(TABLE_FILTER_LABEL[f], { ALL: 'All', OPEN: 'Occupied', EMPTY: 'Free', BILL: 'Bill requested', ALERT: 'Alerts' }[f])}
                  {f === 'ALERT' && alertCount ? ` (${alertCount})` : ''}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
        )}
          </Box>
        </Collapse>
        <Box sx={{ flex: 1, minHeight: 190, overflow: 'auto', px: 2, pb: 2,
          // Small screens scroll the complete list with the filters, not a narrow nested viewport.
          ...(shownView === 'list' && { '@media(max-width:599px), (max-height:600px)': { flex: 'none', overflow: 'visible' } }), }}>
          {!areas.length ? (
            <EmptyState>
              <Typography variant="h6" fontWeight={700}>
                Henüz salon tanımlı değil
              </Typography>
              <Typography color="text.secondary">
                Bölüm ve masaları <b>Panel › Satış ekranı › Salon ve masalar</b> sayfasından ekleyin.
              </Typography>
            </EmptyState>
          ) : shownView === 'plan' && area && area.tables.length ? (
            <PlanGrid area={area} now={now} settings={settings} membershipId={membershipId} onTable={(t) => onTable(t, area)} onClean={onClean} menuFor={(t) => menuFor(t, area)} dragFor={(t) => dragFor(t, area)} markOf={markOf} />
          ) : sortedTables.length ? (
            <Box component="ul" aria-label="Masalar" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 168px), 1fr))', alignContent: 'start' }}>
              {sortedTables.map(({ t, a }) => (
                <li key={t.id}>
                  <TableCard table={t} area={a} showArea={!!query || current === MINE} now={now} rules={a.colorRules} settings={settings} membershipId={membershipId} onOpen={() => onTable(t, a)} onClean={() => onClean(t)} onMenu={menuFor(t, a)} drag={dragFor(t, a)} dropMark={markOf(t)} />
                </li>
              ))}
            </Box>
          ) : (
            <EmptyState>
              <Typography color="text.secondary">
                {query && listTables.length > 0 ? tr('Eşleşen masaları filtre gizliyor.', 'Matching tables are hidden by the filter.') : query ? `"${query}" ile eşleşen masa yok.` : filter !== 'ALL' ? `"${TABLE_FILTER_LABEL[filter]}" süzgecine uyan masa yok.` : current === MINE ? 'Garsonu olduğunuz açık masa yok. Masa açınca burada görünür.' : 'Bu bölümde masa yok. Panel › Satış ekranı › Salon ve masalar sayfasından ekleyin.'}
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
        {drag ? `${drag.from.table.name} sürükleniyor${drag.over && drag.over.table.id !== drag.from.table.id ? `; ${drag.over.table.name}: ${drag.mark === 'MOVE_TABLE' ? 'bırakınca taşınır' : drag.mark === 'MERGE' ? 'bırakınca birleştirilir' : 'buraya bırakılamaz'}` : ''}` : ''}
      </Box>
      {drag && (
        <Box
          aria-hidden
          sx={{ position: 'fixed', left: drag.x + 14, top: drag.y + 14, zIndex: 1500, pointerEvents: 'none', px: 1.5, py: 1, borderRadius: '10px', bgcolor: ds.button, color: ds.buttonText, fontWeight: 700, fontSize: 14, boxShadow: '0 6px 20px rgba(0,0,0,.25)', whiteSpace: 'nowrap' }}
        >
          {drag.from.table.name}
          {drag.over && drag.over.table.id !== drag.from.table.id ? ` → ${drag.over.table.name} · ${drag.mark === 'MOVE_TABLE' ? 'Taşı' : drag.mark === 'MERGE' ? 'Birleştir' : 'Olmaz'}` : ''}
        </Box>
      )}
      {settings.showOpenTickets && !narrow && (
        <Box component="aside" aria-label={tr('Açık adisyonlar', 'Open tickets')} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderLeft: `1px solid ${ds.line}`, bgcolor: ds.surface }}>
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
            <ReceiptLongOutlinedIcon sx={{ fontSize: 32, mb: 1.5 }} />
            <Typography variant="body2" sx={{ color: ds.ink2, fontWeight: 700 }}>{tr('Açık adisyon yok.', 'No open tickets.')}</Typography>
          </Box>
        )}
      </Box>
    </>
  );
}

function AreaTab({ selected, onClick, label, count, total }: { selected: boolean; onClick(): void; label: string; count: number; total?: number }) {
  const ds = useDs();
  const ring = useFocusRing();
  return (
    <ButtonBase
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      sx={{
        flex: 'none', maxWidth: '100%', px: { xs: 1.25, sm: 1.75 }, minHeight: 46, borderRadius: '10px',
        fontWeight: 700, fontSize: 14, gap: 1, overflowWrap: 'anywhere',
        bgcolor: selected ? ds.surface : 'transparent', color: selected ? ds.ink : ds.ink2,
        border: `1px solid ${selected ? ds.button : ds.line2}`,
        boxShadow: selected ? `inset 0 -3px ${ds.button}` : undefined,
        '&:hover': { bgcolor: ds.surface }, ...ring,
      }}
    >
      {label}
      {(total !== undefined || count > 0) && (
        <Box component="span" aria-label={`${count} dolu`} sx={{ fontSize: 12, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>
          {count}{total !== undefined && `/${total}`}
        </Box>
      )}
    </ButtonBase>
  );
}

export function stateColors(ds: ReturnType<typeof useDs>, s: TableState) {
  switch (s) {
    case 'EMPTY':
      return { bg: ds.ink === darkTokens.ink ? ds.surface2 : ds.accentSoft, fg: ds.ink2, border: ds.line2 };
    case 'DIRTY':
      return { bg: ds.surface2, fg: ds.ink2, border: ds.ink3 };
    case 'WAITING':
      return { bg: ds.warnSoft, fg: ds.warn, border: ds.button };
    case 'OPEN':
      return { bg: ds.surface, fg: ds.ink, border: ds.line2 };
    case 'BILL':
      return floorPalette[ds.ink === darkTokens.ink ? 'dark' : 'light'].bill;
    case 'PAYING':
      return { bg: ds.surface, fg: ds.ink, border: ds.ink };
  }
}

function Legend() {
  const { tableState: label } = useLanguage();
  const ds = useDs();
  const states: TableState[] = ['EMPTY', 'WAITING', 'OPEN', 'BILL', 'PAYING', 'DIRTY'];
  return (
    <Stack direction="row" spacing={1.5} sx={{ px: 2, pb: 1, flexWrap: 'wrap', rowGap: 0.5 }} aria-label="Masa durumları">
      {states.map((s) => {
        const c = stateColors(ds, s);
        return (
          <Stack key={s} direction="row" spacing={0.5} alignItems="center">
            <Box aria-hidden sx={{ width: 12, height: 12, borderRadius: '3px', bgcolor: c.bg, border: `2px ${s === 'DIRTY' ? 'dashed' : 'solid'} ${c.border}` }} />
            <Typography variant="caption" color="text.secondary">
              {label(s, TABLE_STATE_LABEL[s])}
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

/** Kroki: bölüm ızgarası, masalar konumunda, aksesuarlar silik. */
function PlanGrid({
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
  onTable(t: FloorTable): void;
  onClean(t: FloorTable): void;
  menuFor?(t: FloorTable): (() => void) | undefined;
  dragFor?(t: FloorTable): CardDrag | undefined;
  markOf?(t: FloorTable): DropMark | null;
}) {
  const columns = floorTracks(area, true);
  const rows = floorTracks(area, false);
  const colors = floorPalette[useTheme().palette.mode];
  return (
    <Box
      role="group"
      aria-label={`${area.name} krokisi`}
      sx={{
        display: 'grid',
        gridTemplateColumns: columns.template,
        gridTemplateRows: rows.template,
        minWidth: columns.minimum + 26, minHeight: '100%', p: '8px',
        borderRadius: '16px', border: `5px solid ${colors.wall}`,
        bgcolor: colors.floor,
        backgroundImage: floorTiles(colors.grout),
        backgroundSize: '42px 42px', boxShadow: `inset 0 3px 8px ${floorPalette.edgeShadow}`,
      }}
    >
      {area.fixtures.map(f => <FloorFixture key={f.id} fixture={f} />)}
      {area.tables.map((t) => {
        const b = footprint(t);
        return (
          <Box key={t.id} sx={{ gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}`, minWidth: 0, display: 'grid', placeItems: 'center', p: '20px' }}>
            <Box sx={{ width: '100%', maxWidth: (t.shape === 'ROUND' ? 122 : 164) * b.w, minWidth: 0, position: 'relative' }}>
              <Chairs table={t} />
              <TableCard
                table={t}
                area={area}
                now={now}
                rules={area.colorRules}
                settings={settings}
                membershipId={membershipId}
                onOpen={() => onTable(t)}
                onClean={() => onClean(t)}
                round={t.shape === 'ROUND'}
                compact
                onMenu={menuFor?.(t)}
                drag={dragFor?.(t)}
                dropMark={markOf?.(t) ?? null}
              />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

export function TableCard({
  table: t,
  area,
  showArea,
  now,
  rules,
  settings,
  membershipId,
  onOpen,
  onClean,
  round,
  compact,
  onMenu,
  drag,
  dropMark,
}: {
  table: FloorTable;
  area: FloorArea;
  showArea?: boolean;
  now: number;
  rules: FloorArea['colorRules'];
  settings: PosSettingsValues;
  membershipId: string;
  onOpen(): void;
  onClean(): void;
  round?: boolean;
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
  const c = stateColors(ds, state);
  const minutes = openMinutes(t.tickets, now);
  const printed = t.tickets.some(ticket => {
    const age = now - Date.parse(ticket.billPrintedAt ?? '');
    return age >= 0 && age < 5 * 60_000;
  });
  const timer = colorFor(timerMinutes(t.tickets, area.colorBase, now), rules);
  const recentBill = state === 'BILL' && t.tickets.some(x => x.billPrintedAt && now - Date.parse(x.billPrintedAt) < 5 * 60_000);
  const hidden = t.tickets.some(x => x.hidden);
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
  // Safran masada her iki görünümde mürekkep yazı; hesap basılınca zemin nötrdür, yazı temadan gelir.
  const onSaffron = state === 'BILL' && !printed && !recentBill;
  const stateInk = state === 'BILL' && !onSaffron ? ds.ink : c.fg;
  const label = [
    `${showArea ? `${area.name}, ` : ''}${t.name}`,
    stateLabel(state, TABLE_STATE_LABEL[state]),
    t.tickets.length > 1 ? `${t.tickets.length} adisyon` : null,
    hidden ? tr('Tutar gizli', 'Amount hidden') : total ? fmtMoney(total) : null,
    state === 'EMPTY' && t.seats ? `${t.seats} ${tr('kişilik', 'seats')}` : null,
    guests ? `${guests} kişi` : null,
    minutes !== null ? `${durationText(minutes)} açık` : null,
    settings.showWaiterOnCard && waiters ? `garson ${waiters}` : null,
    locked ? `${locked.name ?? 'başka biri'} düzenliyor` : null,
    ...warnings.map((w) => `uyarı: ${warningText(w, settings.staleMinutes)}`),
    sinceLast !== null ? `son sipariş ${durationText(sinceLast)} önce` : null,
    timer ? 'renk eşiği aşıldı' : null,
    recentBill ? tr('Hesap yazdırıldı', 'Bill printed') : null,
    approval,
  ]
    .filter(Boolean)
    .join(', ');
  const badge = (children: ReactNode, tone: 'warn' | 'crit' | 'info', aria?: string) => (
    <Box
      component="span"
      aria-label={aria}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.6, height: 20, borderRadius: '6px', fontSize: 11, fontWeight: 700, bgcolor: tone === 'warn' ? ds.warnSoft : tone === 'crit' ? ds.critSoft : ds.surface2, color: tone === 'warn' ? ds.warn : tone === 'crit' ? ds.crit : ds.ink2 }}
    >
      {children}
    </Box>
  );
  return (
    <Box sx={{ position: 'relative', height: '100%' }}>
      <ButtonBase
        {...gesture}
        onClick={onOpen}
        aria-label={label}
        title={label}
        aria-haspopup={onMenu ? 'dialog' : undefined}
        aria-keyshortcuts={onMenu ? 'Shift+F10' : undefined}
        data-state={state}
        data-timer={timer ?? undefined}
        data-table-id={t.id}
        data-drop={dropMark ?? undefined}
        sx={{
          touchAction: 'manipulation',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          minWidth: 0,
          overflow: 'hidden',
          ...(dropMark ? { outline: `3px ${dropMark === 'BAD' ? 'dashed' : 'solid'} ${dropMark === 'BAD' ? ds.crit : dropMark === 'MERGE' ? ds.button : ds.good}`, outlineOffset: 2 } : {}),
          width: '100%',
          height: compact ? 'auto' : '100%',
          minHeight: compact ? 104 : 134,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          justifyContent: 'space-between',
          textAlign: 'left',
          p: compact ? 1 : 2,
          gap: 0.5,
          borderRadius: round ? '50%' : '16px',
          ...(compact ? { alignItems: 'center', textAlign: 'center', justifyContent: 'center', py: round ? 2 : 1.25, gap: 0.25 } : {}),
          bgcolor: printed ? ds.surface2 : c.bg,
          color: onSaffron ? c.fg : ds.ink,
          ...(onSaffron ? { '& .MuiTypography-root, & .MuiStack-root': { color: c.fg } } : {}),
          border: `${timer ? 2 : 1}px ${state === 'DIRTY' ? 'dashed' : 'solid'} ${timer ?? (state === 'EMPTY' ? ds.line2 : c.border)}`,
          boxShadow: timer ? `inset 0 4px 0 ${timer}`
            : compact ? `0 2px 0 ${c.border}, 0 5px 8px ${floorPalette.planShadow}` : `0 2px 4px ${floorPalette.cardShadow}`,
          ...(recentBill ? { bgcolor: ds.surface2, borderColor: 'grey.500' } : {}),
          transition: 'transform .08s, box-shadow .12s',
          '@media (hover: hover)': { '&:hover': { borderColor: ds.button, boxShadow: `0 0 0 2px ${ds.button}, 0 0 0 6px ${ds.accentSoft}` } },
          '&:active': { transform: 'scale(0.98)' },
          ...ring,
        }}
      >
        {compact && (
          <Box component="span" sx={{ color: stateInk, fontSize: 11, fontWeight: 700, lineHeight: 1.2 }}>
            <Box component="span" sx={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', bgcolor: 'currentColor', mr: .5 }} />
            {stateLabel(state, TABLE_STATE_LABEL[state])}
          </Box>
        )}
        <Stack direction="row" alignItems="center" useFlexGap sx={{ width: '100%', gap: .5, flexWrap: 'wrap', justifyContent: compact ? 'center' : 'space-between' }}>
          <Typography sx={{ fontFamily: FONT_DISPLAY, fontWeight: 800, fontSize: compact ? (t.name.length <= 3 ? 30 : 19) : 20, lineHeight: 1.12, maxWidth: '100%', overflowWrap: 'anywhere' }}>
            {showArea ? `${area.name} · ` : ''}
            {t.name}
          </Typography>
          <KitchenCallBadge id={t.id} />
          <CallBadge tableId={t.id} />
          {approval && badge(approval, 'warn')}
          <Stack direction="row" spacing={0.5} aria-hidden sx={{ '&:empty': { display: 'none' } }}>
            {warnings.length > 0 && badge(<WarningAmberIcon sx={{ fontSize: 13 }} />, 'warn')}
            {lockedByOther && badge(<LockOutlinedIcon sx={{ fontSize: 13 }} />, 'crit')}
            {mine && !compact && badge('Benim', 'info')}
            {t.tickets.length > 1 && badge(`${t.tickets.length}×`, 'info')}
          </Stack>
        </Stack>
        {t.tickets.filter(row => !row.hidden).map(row => <FiscalBadge key={row.id} id={row.id} />)}
        {printed && badge(tr('Hesap basıldı', 'Bill printed'), 'info')}
        {state === 'EMPTY' ? (
          <Stack spacing={0.25} sx={{ maxWidth: '100%' }}>
            {!compact && <Typography variant="caption" sx={{ color: ds.ink2, fontWeight: 700, display: 'flex', alignItems: 'center', gap: .75 }}><Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: ds.ink3 }} />{tr('Boş', 'Free')}</Typography>}
            {t.seats ? <Typography variant="caption" noWrap sx={{ color: ds.ink3, display: 'flex', alignItems: 'center', gap: .5 }}>{!compact && <PeopleOutlineIcon sx={{ fontSize: 15 }} />}{t.seats} {tr('kişilik', 'seats')}</Typography> : null}
          </Stack>
        ) : state === 'DIRTY' ? (
          !compact && <Typography variant="caption" sx={{ color: ds.ink2, fontWeight: 600 }}>{stateLabel(state, TABLE_STATE_LABEL[state])}</Typography>
        ) : (
          <>
            <Typography noWrap sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', fontSize: compact ? 14 : 16, maxWidth: '100%' }}>
              {hidden ? tr('Tutar gizli', 'Amount hidden') : fmtMoney(total)}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ color: ds.ink2, fontSize: 12, flexWrap: 'wrap' }} component="span">
              {guests > 0 && (
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
                  <PeopleOutlineIcon sx={{ fontSize: 14 }} />
                  {guests}
                </Box>
              )}
              {minutes !== null && <span>{durationText(minutes)}</span>}
              {!compact && sinceLast !== null && sinceLast !== minutes && <span>son sipariş {durationText(sinceLast)}</span>}
            </Stack>
            {!compact && (
              <Typography variant="caption" sx={{ color: stateInk, fontWeight: 700, display: 'flex', alignItems: 'center', gap: .75 }}><Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: 'currentColor' }} />
                {stateLabel(state, TABLE_STATE_LABEL[state])}
                {settings.showWaiterOnCard && waiters ? <Box component="span" sx={{ color: ds.ink3, fontWeight: 500 }}> · {waiters}</Box> : null}
              </Typography>
            )}
            {!compact && warnings.length > 0 && (
              <Typography variant="caption" sx={{ color: ds.warn, fontWeight: 700 }} noWrap>
                {warnings.map((w) => warningText(w, settings.staleMinutes)).join(' · ')}
              </Typography>
            )}
            {!compact && locked && (
              <Typography variant="caption" sx={{ color: lockedByOther ? ds.crit : ds.ink3, display: 'flex', alignItems: 'center', gap: 0.25 }} noWrap>
                <LockOutlinedIcon sx={{ fontSize: 13 }} />
                {lockedByOther ? `${locked.name ?? 'Başkası'}${locked.terminalName ? ` · ${locked.terminalName}` : ''}` : 'Sizde açık'}
              </Typography>
            )}
          </>
        )}
      </ButtonBase>
      {state === 'DIRTY' && !compact && (
        <Button size="small" variant="contained" color="inherit" onClick={onClean} startIcon={<CleaningServicesOutlinedIcon />} aria-label={`${t.name} temizlendi`} sx={{ position: 'absolute', right: 8, bottom: 8, minHeight: 36 }}>
          Temizlendi
        </Button>
      )}
    </Box>
  );
}

function OpenTicketRow({ ticket, label, now, membershipId, onOpen, staleMin }: { ticket: FloorTicket; label: string; now: number; membershipId: string; onOpen(): void; staleMin?: number }) {
  const ds = useDs();
  const ring = useFocusRing();
  const minutes = minutesSince(ticket.openedAt, now);
  const other = lockActive(ticket.lock, now) && ticket.lock!.membershipId !== membershipId;
  const warnings = ticketWarnings(ticket, now, staleMin);
  return (
    <li>
      <ButtonBase onClick={onOpen} aria-label={`Adisyon ${ticketLabel(ticket)}, ${label}, ${fmtMoney(ticket.total)}, ${durationText(minutes)}`} sx={{ width: '100%', justifyContent: 'stretch', textAlign: 'left', px: 2, py: 1.25, borderBottom: `1px solid ${ds.line}`, display: 'grid', gridTemplateColumns: '1fr auto', gap: 0.25, ...ring }}>
        <Typography fontWeight={700} noWrap>
          {label}
        </Typography>
        <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {fmtMoney(ticket.total)}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <ReceiptLongOutlinedIcon sx={{ fontSize: 13 }} />{ticketLabel(ticket)} · {durationText(minutes)}
          {ticket.waiterName ? ` · ${ticket.waiterName}` : ''}
        </Typography>
        <Typography variant="caption" sx={{ color: other ? ds.crit : ds.ink3, textAlign: 'right' }}>
          {other ? (
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
              <LockOutlinedIcon sx={{ fontSize: 13 }} />
              {ticket.lock!.name}
            </Box>
          ) : warnings.length ? (
            <Box component="span" sx={{ color: ds.warn, fontWeight: 700 }}>
              {warningText(warnings[0], staleMin)}
            </Box>
          ) : ticket.billRequestedAt ? (
            'Hesap istendi'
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
