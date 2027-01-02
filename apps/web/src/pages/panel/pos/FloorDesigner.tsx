/**
 * Salon krokisi tasarımcısı (POS-3): bölümün ızgarasında masalar ve
 * aksesuarlar. Fare ve dokunmatikte sürükle-bırak (pointer olayları, hücreye
 * yapışır), klavyede seçili öğe oklarla hücre hücre taşınır (Shift+ok boyut,
 * R döndür, Delete sil, Ctrl+D çoğalt, Esc seçimi bırakır, Ctrl+Z/Ctrl+Shift+Z
 * geri al/yinele). Yerleşim tek seferde kaydedilir; başkası araya girmişse
 * sunucu 409 POS_LAYOUT_VERSION verir ve güncel hal yüklenir.
 */
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd';
import RedoIcon from '@mui/icons-material/Redo';
import RemoveIcon from '@mui/icons-material/Remove';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import UndoIcon from '@mui/icons-material/Undo';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  FormControlLabel,
  MenuItem,
  Switch,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, type PointerEvent, useEffect, useId, useReducer, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { type AreaAdmin, FIXTURE_KINDS, FIXTURE_LABEL, type FixtureKind, footprint, GRID_MAX, GRID_MIN, GRID_PRESETS, type LayoutFixture } from '../../../lib/posFloor';
import { POS_FLOOR_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { srOnly } from '../srOnly';
import {
  addFixture,
  addTable,
  cellAt,
  cellDelta,
  conflictKeys,
  type Draft as LayoutDraft,
  nextTableName,
  newKey,
  draftOf,
  draftProblem,
  type DraftTable,
  duplicateItem,
  FIXTURE_LABEL_MAX,
  fixtureName,
  getItem,
  type Grid,
  gridProblem,
  itemLabel,
  layoutBody,
  maxSize,
  moveBy,
  moveTo,
  removeItem,
  resizeBy,
  rotate,
  type Rotation,
  rotateTo,
  sameDraft,
  SEATS_MAX,
  type Sel,
  TABLE_NAME_MAX,
  updateItem,
} from './floorLayout';
import { SrOnly } from './Sortable';
import { t as translate } from '../../../i18n';

// ---- Geçmiş (geri al / yinele) ----

// Bekleyen masalar geri al/yinele geçmişinde kalır. Sunucuya eksik masa
// listesi göndermek masayı arşivleyeceği için havuz boşalana kadar kayıt kapalı.
type Draft = LayoutDraft & { waiting?: DraftTable[] };
type Cell = { x: number; y: number };
type Placement = { fixture: FixtureKind } | { table: string };
const coordinates = ({ x, y }: Cell) => translate('sütun {sutun}, satır {satir}', { sutun: x + 1, satir: y + 1 });

interface Hist {
  past: Draft[];
  present: Draft;
  future: Draft[];
  /** Art arda yazılan aynı alan (ör. masa adı) tek adım sayılır. */
  group: string | null;
}
type HistAction =
  | { type: 'set'; draft: Draft; group?: string }
  | { type: 'preview'; draft: Draft }
  | { type: 'commit'; from: Draft }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; draft: Draft };

const HISTORY_MAX = 100;

function histReducer(h: Hist, a: HistAction): Hist {
  switch (a.type) {
    case 'set':
      if (a.draft === h.present) return h;
      if (a.group && a.group === h.group) return { ...h, present: a.draft, future: [] };
      return { past: [...h.past, h.present].slice(-HISTORY_MAX), present: a.draft, future: [], group: a.group ?? null };
    case 'preview':
      return { ...h, present: a.draft };
    case 'commit':
      if (sameDraft(a.from, h.present)) return { ...h, present: a.from, group: null };
      return { past: [...h.past, a.from].slice(-HISTORY_MAX), present: h.present, future: [], group: null };
    case 'undo':
      if (!h.past.length) return h;
      return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], group: null };
    case 'redo':
      if (!h.future.length) return h;
      return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), group: null };
    case 'reset':
      return { past: [], present: a.draft, future: [], group: null };
  }
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

type DragState = { sel: Sel; pointerId: number; startX: number; startY: number; from: Draft; ix: number; iy: number; moved: boolean };
type PaletteDrag = { kind: FixtureKind; pointerId: number; startX: number; startY: number; moved: boolean };
/** D3-2: seçili öğenin sağ alt köşe tutamağıyla boyutlandırma. */
type ResizeDrag = { sel: Sel; pointerId: number; startX: number; startY: number; from: Draft; moved: boolean };

export function FloorDesigner({ area, onDirtyChange, onPlanChange, changingPlan }: {
  area: AreaAdmin; onDirtyChange(dirty: boolean): void; onPlanChange(showPlan: boolean): void; changingPlan: boolean;
}) {
  const ds = useDs();
  const grid: Grid = { cols: area.gridCols, rows: area.gridRows };
  const [base, setBase] = useState(() => ({ version: area.layoutVersion, draft: draftOf(area) }));
  const [hist, dispatch] = useReducer(histReducer, base.draft, (d): Hist => ({ past: [], present: d, future: [], group: null }));
  const draft = hist.present;
  const waiting = draft.waiting ?? [];
  const [manual, setManual] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [target, setTarget] = useState<Cell | null>(null);
  const [cursor, setCursor] = useState(0);
  const pending = placement && 'table' in placement ? waiting.find(t => t.key === placement.table) : null;
  const placing = placement && 'fixture' in placement ? translate(FIXTURE_LABEL[placement.fixture]) : pending?.name;
  const [sel, setSel] = useState<Sel | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloadWanted, setReloadWanted] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCheck, setBulkCheck] = useState<'loading' | 'review' | null>(null);
  const [dropCell, setDropCell] = useState<{ x: number; y: number; kind: FixtureKind } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const drag = useRef<DragState | null>(null);
  const paletteDrag = useRef<PaletteDrag | null>(null);
  const resizing = useRef<ResizeDrag | null>(null);
  const suppressClick = useRef(false);
  const helpId = useId();
  const problemId = useId();

  const dirty = waiting.length > 0 || !sameDraft(draft, base.draft);
  const cancelPlacement = () => {
    setTarget(null);
    setPlacement(null);
  };
  useEffect(() => {
    if (placement && 'table' in placement && !pending) setPlacement(null);
  }, [placement, pending]);
  const problem = draftProblem(draft, grid);
  const bad = conflictKeys(draft, grid);
  const openOf = (t: DraftTable) => (t.id ? (area.tables.find((x) => x.id === t.id)?.openTickets ?? 0) : 0);
  const selected = getItem(draft, sel);

  const qc = useQueryClient();
  // Toplu ekleme tekrarlanabilir bir işlem değil. Belirsiz sonuçta yalnızca planı oku.
  const checkBulk = async () => {
    setBulkOpen(false);
    setNotice(null);
    setBulkCheck('loading');
    // Okuma hatasında üst sayfa planı gizler ve yalnız okuma için tekrar deneme sunar.
    // `invalidateQueries` beklemeyi bir süre sonra bırakır; burada plan gerçekten gelmeden kontrol açılmaz.
    await qc.refetchQueries({ queryKey: POS_FLOOR_INVALIDATE, type: 'active' });
    setBulkCheck('review');
  };
  const save = useAccountMutation((api, body: ReturnType<typeof layoutBody>) => api.put<AreaAdmin>(`/pos/areas/${area.id}/layout`, body), POS_FLOOR_INVALIDATE);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const adopt = (a: AreaAdmin) => {
    cancelPlacement();
    const d = draftOf(a);
    setBase({ version: a.layoutVersion, draft: d });
    dispatch({ type: 'reset', draft: d });
    setSel((s) => (s && getItem(d, s) ? s : null));
  };

  // Sunucudaki yerleşim değişti (kayıt, ızgara, toplu masa ya da "güncel hali yükle"): değişiklik yoksa taslak yenilenir.
  useEffect(() => {
    if (area.layoutVersion <= base.version) return;
    if (dirty && !reloadWanted) return;
    adopt(area);
    setReloadWanted(false);
    if (reloadWanted) setNotice(translate('Güncel yerleşim yüklendi.'));
  }, [area, reloadWanted]);

  useEffect(() => {
    if (!focusKey) return;
    itemRefs.current.get(focusKey)?.focus();
    setFocusKey(null);
  }, [focusKey, draft]);

  const set = (d: Draft, group?: string) => dispatch({ type: 'set', draft: d, group });
  const announce = (d: Draft, s: Sel | null, prefix = '') => {
    const it = getItem(d, s);
    if (!it || !s) return;
    setMsg(`${prefix}${itemLabel(it, s.kind, s.kind === 'table' ? openOf(it as DraftTable) : 0)}`);
  };

  const select = (s: Sel | null, focus = false) => {
    setSel(s);
    if (s && focus) setFocusKey(s.key);
  };

  const remove = (s: Sel) => {
    const it = getItem(draft, s);
    if (!it) return;
    if (s.kind === 'table' && openOf(it as DraftTable)) {
      setMsg(translate('{ad} masasında açık adisyon var; silinemez.', { ad: (it as DraftTable).name }));
      setNotice(translate('"{ad}" masasında açık adisyon var; adisyon kapanmadan silinemez.', { ad: (it as DraftTable).name }));
      return;
    }
    set(removeItem(draft, s));
    setSel(null);
    setMsg(translate('{ad} silindi.', { ad: s.kind === 'table' ? (it as DraftTable).name : fixtureName(it as LayoutFixture) }));
    gridRef.current?.focus();
  };

  const avoidWaitingName = (result: { draft: Draft; sel: Sel }) => {
    if (result.sel.kind !== 'table' || !waiting.length) return;
    const table = result.draft.tables.find(t => t.key === result.sel.key);
    if (table && waiting.some(t => t.name === table.name)) {
      table.name = nextTableName([...draft.tables, ...waiting].map(t => t.name));
    }
  };

  const duplicate = (s: Sel) => {
    const r = duplicateItem(draft, s, grid);
    if (!r) {
      setNotice(translate('Izgarada boş yer yok; ızgarayı büyütün.'));
      return;
    }
    avoidWaitingName(r);
    set(r.draft);
    select(r.sel, true);
    announce(r.draft, r.sel, translate('Çoğaltıldı: '));
  };

  const onItemKey = (s: Sel) => (e: KeyboardEvent<HTMLElement>) => {
    const arrow = ARROWS[e.key];
    if (arrow && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const next = e.shiftKey ? resizeBy(draft, s, arrow[0], arrow[1], grid) : moveBy(draft, s, arrow[0], arrow[1], grid);
      if (next !== draft) set(next);
      announce(next, s);
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const next = rotate(draft, s, grid);
      set(next);
      announce(next, s);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(s);
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      duplicate(s);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSel(null);
      setMsg(translate('Seçim bırakıldı.'));
      gridRef.current?.focus();
    }
  };

  const onRootKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && (placement || target)) {
      e.preventDefault();
      cancelPlacement();
      setMsg(translate('Yerleştirme iptal edildi.'));
      gridRef.current?.focus();
      return;
    }
    if (isTyping(e.target) || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (hist.past.length) setMsg(translate('Geri alındı.'));
      dispatch({ type: 'undo' });
    } else if ((k === 'z' && e.shiftKey) || k === 'y') {
      e.preventDefault();
      if (hist.future.length) setMsg('Yinelendi.');
      dispatch({ type: 'redo' });
    }
  };

  // ---- Sürükle-bırak (fare + dokunmatik) ----
  const rect = () => gridRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };

  const onItemPointerDown = (s: Sel) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const it = getItem(draft, s);
    if (!it) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.focus();
    setSel(s);
    drag.current = { sel: s, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, from: draft, ix: it.x, iy: it.y, moved: false };
  };
  const onItemPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const { dx, dy } = cellDelta(e.clientX - d.startX, e.clientY - d.startY, rect(), grid);
    if (!dx && !dy && !d.moved) return;
    d.moved = true;
    dispatch({ type: 'preview', draft: moveTo(d.from, d.sel, d.ix + dx, d.iy + dy, grid) });
  };
  const endDrag = (cancel: boolean) => (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (cancel) {
      dispatch({ type: 'preview', draft: d.from });
      return;
    }
    if (d.moved) {
      dispatch({ type: 'commit', from: d.from });
      const it = getItem(draft, d.sel);
      if (it) setMsg(translate('Taşındı: {itemLabel}', { itemLabel: itemLabel(it, d.sel.kind, d.sel.kind === 'table' ? openOf(it as DraftTable) : 0) }));
    }
  };

  // ---- Boyut tutamağı (D3-2): sürükledikçe hücreye yapışarak büyür/küçülür; klavyede Shift+ok aynı işi yapar ----
  const onResizeDown = (s: Sel) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    resizing.current = { sel: s, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, from: draft, moved: false };
  };
  const onResizeMove = (e: PointerEvent<HTMLElement>) => {
    const r = resizing.current;
    if (!r || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const { dx, dy } = cellDelta(e.clientX - r.startX, e.clientY - r.startY, rect(), grid);
    if (!dx && !dy && !r.moved) return;
    r.moved = true;
    dispatch({ type: 'preview', draft: resizeBy(r.from, r.sel, dx, dy, grid) });
  };
  const endResize = (cancel: boolean) => (e: PointerEvent<HTMLElement>) => {
    const r = resizing.current;
    if (!r || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    resizing.current = null;
    if (cancel) return dispatch({ type: 'preview', draft: r.from });
    if (!r.moved) return;
    dispatch({ type: 'commit', from: r.from });
    const it = getItem(draft, r.sel);
    if (it) setMsg(translate('Boyut: {ad}', { ad: itemLabel(it, r.sel.kind, r.sel.kind === 'table' ? openOf(it as DraftTable) : 0) }));
  };
  const handle = (s: Sel, name: string) => (
    <Box
      component="span"
      data-resize-handle={s.key}
      aria-hidden
      title={translate('{ad}: boyutlandır (klavyede Shift+ok)', { ad: name })}
      onPointerDown={onResizeDown(s)}
      onPointerMove={onResizeMove}
      onPointerUp={endResize(false)}
      onPointerCancel={endResize(true)}
      sx={{
        position: 'absolute',
        right: -2,
        bottom: -2,
        width: 16,
        height: 16,
        borderRadius: '4px',
        bgcolor: ds.accent,
        border: `2px solid ${ds.surface}`,
        cursor: 'nwse-resize',
        touchAction: 'none',
        zIndex: 6,
        // Dokunmatikte parmakla tutulabilsin: görünenden geniş vuruş alanı.
        '&::after': { content: '""', position: 'absolute', inset: -12 },
      }}
    />
  );

  const placeFixture = (kind: FixtureKind, at?: { x: number; y: number }) => {
    const r = addFixture(draft, grid, kind, at);
    if (!r) {
      setNotice(translate('Izgarada boş yer yok; ızgarayı büyütün.'));
      return;
    }
    cancelPlacement();
    set(r.draft);
    select(r.sel, true);
    announce(r.draft, r.sel, translate('Eklendi: '));
  };

  const queue = (table?: DraftTable) => {
    const next = table ?? {
      key: newKey('t'), name: nextTableName([...draft.tables, ...waiting].map(t => t.name)),
      shape: 'RECT' as const, w: 1, h: 1, seats: 4, rotation: 0, x: 0, y: 0,
    };
    set({ ...draft, tables: draft.tables.filter(t => t.key !== next.key), waiting: [...waiting, next] });
    setSel(null);
    cancelPlacement();
    setMsg(translate('{ad} yerleştirme bekliyor.', { ad: next.name }));
  };

  const bind = (table: DraftTable, at: Cell) => {
    const placed = { ...table, ...at };
    const next = { ...draft,
      tables: waiting.includes(table) ? [...draft.tables, placed] : draft.tables.map(t => t.key === table.key ? placed : t),
      waiting: waiting.filter(t => t.key !== table.key),
    };
    const issues = conflictKeys(next, grid);
    if (issues.has(table.key)) {
      setNotice(translate('Masa bu konuma sığmıyor veya adı başka masayla aynı. Başka bir hücre seçin ya da geri alın.'));
      return;
    }
    setNotice(null);
    cancelPlacement();
    set(next);
    select({ kind: 'table', key: table.key }, true);
    setMsg(translate('{ad} yerleştirildi, {coordinates}.', { ad: table.name, coordinates: coordinates(at) }));
  };

  const chooseCell = (at: Cell) => {
    setSel(null);
    if (placement && 'fixture' in placement) placeFixture(placement.fixture, at);
    else if (pending) bind(pending, at);
    else setTarget(at);
  };

  const insideGrid = (x: number, y: number) => {
    const r = rect();
    return r.width > 0 && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
  };
  const onPalettePointerDown = (kind: FixtureKind) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    paletteDrag.current = { kind, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
  };
  const onPalettePointerMove = (e: PointerEvent<HTMLElement>) => {
    const p = paletteDrag.current;
    if (!p || p.pointerId !== e.pointerId) return;
    if (!p.moved && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) < 6) return;
    p.moved = true;
    setDropCell(insideGrid(e.clientX, e.clientY) ? { ...cellAt(e.clientX, e.clientY, rect(), grid), kind: p.kind } : null);
  };
  const onPalettePointerUp = (e: PointerEvent<HTMLElement>) => {
    const p = paletteDrag.current;
    if (!p || p.pointerId !== e.pointerId) return;
    paletteDrag.current = null;
    setDropCell(null);
    if (!p.moved) return;
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
    if (insideGrid(e.clientX, e.clientY)) placeFixture(p.kind, cellAt(e.clientX, e.clientY, rect(), grid));
  };

  // ---- Sunucu işlemleri ----
  const doSave = () => {
    if (!dirty || problem || waiting.length || placement) return;
    setNotice(null);
    save.mutate(layoutBody(draft, base.version), {
      onSuccess: (a) => {
        adopt(a);
        setNotice(translate('Yerleşim kaydedildi.'));
      },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'POS_LAYOUT_VERSION') setConflict(true);
      },
    });
  };
  const saveError = save.error instanceof ApiError && save.error.code === 'POS_LAYOUT_VERSION' ? null : save.error;

  const addOne = () => {
    const r = addTable(draft, grid);
    if (!r) {
      setNotice(translate('Izgarada boş yer yok; ızgarayı büyütün ya da masaları sıkıştırın.'));
      return;
    }
    avoidWaitingName(r);
    cancelPlacement();
    set(r.draft);
    select(r.sel, true);
    announce(r.draft, r.sel, translate('Eklendi: '));
  };

  const cell = (n: number, of: number) => `${(n / of) * 100}%`;
  const tables = draft.tables;
  const occupied = new Set<number>();
  for (const item of [...tables, ...draft.fixtures]) {
    const box = footprint(item);
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++) occupied.add(y * grid.cols + x);
  }
  const cells = Array.from({ length: grid.cols * grid.rows }, (_, n) => n).filter(n => !occupied.has(n));
  const focusCell = cells.includes(cursor) ? cursor : cells[0];
  const seats = tables.reduce((s, t) => s + t.seats, 0);

  return (
    <Box onKeyDown={onRootKey}>
      <SrOnly id={helpId}>
        {translate('Öğeyi seçip oklarla hücre hücre taşıyın. Shift ve ok boyutu değiştirir, R döndürür, Delete siler, Ctrl D çoğaltır, Escape seçimi bırakır. Ctrl Z geri alır, Ctrl Shift Z yineler.')}
      </SrOnly>
      <Box role="status" aria-live="polite" sx={srOnly}>
        {msg}
      </Box>

      {/* Araç çubuğu */}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mb: 1.5 }}>
        <FormControlLabel label={translate('POS’ta tasarım modu')} control={<Switch checked={area.showPlan} disabled={changingPlan}
          onChange={e => onPlanChange(e.target.checked)}/>}/>
        <Button variant="outlined" startIcon={<AddIcon />} onClick={addOne} data-tour="salon-add-table">
          {translate('Masa ekle')}
        </Button>
        <Tooltip title={dirty ? translate('Önce yerleşimi kaydedin ya da vazgeçin.') : ''}>
          <span>
            <Button variant="outlined" startIcon={<PlaylistAddIcon />} disabled={dirty || !!bulkCheck} onClick={() => setBulkOpen(true)} aria-describedby={dirty ? `${helpId}-bulk` : undefined}>
              {translate('Toplu masa ekle')}
            </Button>
          </span>
        </Tooltip>
        {dirty && (
          // Dokunmatikte ipucu görünmez: nedeni düğmenin yanında da yazılı.
          <Typography id={`${helpId}-bulk`} sx={{ fontSize: 12, color: ds.ink3 }}>
            {translate('Toplu ekleme için önce kaydedin.')}
          </Typography>
        )}
        <Tooltip title={translate('Geri al (Ctrl+Z)')}>
          <span>
            <IconButton aria-label={translate('Geri al')} disabled={!hist.past.length} onClick={() => dispatch({ type: 'undo' })}>
              <UndoIcon />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={translate('Yinele (Ctrl+Shift+Z)')}>
          <span>
            <IconButton aria-label={translate('Yinele')} disabled={!hist.future.length} onClick={() => dispatch({ type: 'redo' })}>
              <RedoIcon />
            </IconButton>
          </span>
        </Tooltip>
        <Box sx={{ flex: 1 }} />
        {dirty && <StatusBadge status="behind" label={translate('Kaydedilmemiş değişiklik var')} />}
        <Button disabled={!dirty || save.isPending} onClick={() => { cancelPlacement(); dispatch({ type: 'reset', draft: base.draft }); setSel(null); setMsg(translate('Değişikliklerden vazgeçildi.')); }}>
          {translate('Vazgeç')}
        </Button>
        <Button variant="contained" disabled={!dirty || !!problem || !!waiting.length || !!placement || save.isPending} onClick={doSave} aria-describedby={problem ? problemId : undefined} data-tour="salon-save">
          {save.isPending ? translate('Kaydediliyor') : translate('Kaydet')}
        </Button>
      </Stack>

      <Stack data-tour="bolum-havuz" direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography variant="subtitle2">{translate('Yerleşmemiş masalar ({adet})', { adet: waiting.length })}</Typography>
        <Button size="small" onClick={() => queue()} disabled={waiting.length >= cells.length || tables.length + waiting.length >= 200}>{translate('Bekleyen masa ekle')}</Button>
        {waiting.map(t => <Chip key={t.key} label={t.name} color={pending === t ? 'primary' : 'default'}
          aria-label={translate('{masa} yerleştir', { masa: t.name })} onClick={() => {
            if (target) bind(t, target);
            else { setPlacement({ table: t.key }); setSel(null); }
          }}/>)}
        {!!waiting.length && <Typography variant="caption">{translate('Kaydetmek için her masayı bir hücreye bağlayın.')}</Typography>}
        {placing && <Typography role="status">{translate('{ne} için hücre seçin.', { ne: placing })}</Typography>}
        {target && <TextField select size="small" label={translate('Hücreye masa bağla, {konum}', { konum: coordinates(target) })} value="" sx={{ width: 290, maxWidth: '100%' }}
          onChange={e => {
            const table = [...waiting, ...tables].find(t => t.key === e.target.value);
            if (table) bind(table, target);
          }}>
          {!waiting.length && !tables.length && <MenuItem disabled value="">{translate('Önce bir masa ekleyin')}</MenuItem>}
          {waiting.map(t => <MenuItem key={t.key} value={t.key}>{t.name}</MenuItem>)}
          {tables.map(t => <MenuItem key={t.key} value={t.key}>{t.name} · {coordinates(t)}</MenuItem>)}
        </TextField>}
        {(placement || target) && <Button onClick={cancelPlacement}>{translate('Yerleştirmeyi iptal et')}</Button>}
      </Stack>
      {problem && (
        <Alert severity="error" id={problemId} sx={{ mb: 1.5 }}>
          {translate('Kaydedilemez: {sorun}', { sorun: problem })}
        </Alert>
      )}
      {notice && (
        <Alert severity="info" sx={{ mb: 1.5 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {bulkCheck && (
        <Alert severity="warning" sx={{ mb: 1.5 }} action={
          <Button color="inherit" disabled={dirty || bulkCheck === 'loading'} onClick={() => setBulkCheck(null)}>{translate('Masaları kontrol ettim')}</Button>
        }>
          {translate('Yanıt alınamadı. Masalar eklenmiş olabilir. Yeniden eklemeden önce güncel planı kontrol edin.')}
        </Alert>
      )}
      <ErrorAlert error={saveError} />

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
          <Box sx={{ overflowX: 'auto', pb: 1 }}>
            <Box
              ref={gridRef}
              role="grid"
              tabIndex={-1}
              aria-label={translate('{ad} krokisi: {cols} sütun, {rows} satır', { ad: area.name, cols: grid.cols, rows: grid.rows })}
              aria-describedby={helpId}
              aria-colcount={grid.cols}
              aria-rowcount={grid.rows}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget || (e.target as Element).tagName === 'svg' || (e.target as Element).tagName === 'line') setSel(null);
              }}
              sx={{
                position: 'relative',
                width: '100%',
                minWidth: grid.cols * 44,
                maxWidth: grid.cols * 88,
                aspectRatio: `${grid.cols} / ${grid.rows}`,
                bgcolor: ds.surface2,
                border: `1px solid ${ds.line2}`,
                borderRadius: 2,
                userSelect: 'none',
                outline: 'none',
                '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 2 },
              }}
            >
              <Box component="svg" viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
                {Array.from({ length: grid.cols - 1 }, (_, i) => (
                  <line key={`c${i}`} x1={i + 1} y1={0} x2={i + 1} y2={grid.rows} stroke={ds.line2} strokeWidth={1} vectorEffect="non-scaling-stroke" />
                ))}
                {Array.from({ length: grid.rows - 1 }, (_, i) => (
                  <line key={`r${i}`} x1={0} y1={i + 1} x2={grid.cols} y2={i + 1} stroke={ds.line2} strokeWidth={1} vectorEffect="non-scaling-stroke" />
                ))}
              </Box>
              {dropCell && (
                <Box
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    left: cell(dropCell.x, grid.cols),
                    top: cell(dropCell.y, grid.rows),
                    width: cell(1, grid.cols),
                    height: cell(1, grid.rows),
                    border: `2px dashed ${ds.accent}`,
                    borderRadius: 1,
                    pointerEvents: 'none',
                  }}
                />
              )}
              {Array.from({ length: grid.rows }, (_, y) => (
                <Box key={y} role="row" aria-rowindex={y + 1} sx={{ display: 'contents' }}>
                  {Array.from({ length: grid.cols }, (_, x) => {
                    const n = y * grid.cols + x;
                    if (occupied.has(n)) return null;
                    const active = target?.x === x && target.y === y;
                    return <Box key={n} component="button" type="button" role="gridcell" aria-colindex={x + 1}
                      data-cell={n} tabIndex={n === focusCell ? 0 : -1} aria-selected={active}
                      aria-label={translate('Hücre, {coordinates}', { coordinates: coordinates({ x, y }) })} onClick={() => chooseCell({ x, y })}
                      onFocus={() => setCursor(n)} onKeyDown={e => {
                        const arrow = ARROWS[e.key];
                        if (!arrow) return;
                        e.preventDefault();
                        let col = x + arrow[0], row = y + arrow[1];
                        while (col >= 0 && col < grid.cols && row >= 0 && row < grid.rows) {
                          const next = gridRef.current?.querySelector<HTMLElement>(`[data-cell="${row * grid.cols + col}"]`);
                          if (next) { next.focus(); break; }
                          col += arrow[0];
                          row += arrow[1];
                        }
                      }}
                      sx={{ position: 'absolute', left: cell(x, grid.cols), top: cell(y, grid.rows), width: cell(1, grid.cols), height: cell(1, grid.rows),
                        p: 0, border: 0, cursor: placing ? 'crosshair' : 'pointer', bgcolor: active ? ds.accentSoft : 'transparent',
                        '&:hover': { bgcolor: ds.accentSoft }, '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: -2 } }}/>;
                  })}
                </Box>
              ))}
              {!tables.length && !draft.fixtures.length && !waiting.length && !placing && !target && (
                // C·P3-03: açıklamalı boş durum (ızgaranın üstünde, dokunuşu engellemez).
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', p: 2, pointerEvents: 'none', zIndex: 1 }}>
                  <Box sx={{ textAlign: 'center', maxWidth: 420, bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: 2, px: 2.5, py: 2, pointerEvents: 'auto' }}>
                    <Typography sx={{ fontWeight: 600, fontSize: 15 }}>{translate('Henüz masa yok')}</Typography>
                    <Typography sx={{ fontSize: 13, color: ds.ink2, mt: 0.5 }}>
                      {translate('"Masa ekle" ile tek masa, "Toplu masa ekle" ile birden çok masa ekleyin; sonra sürükleyip yerleştirip kaydedin.')}
                    </Typography>
                    <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 1.5 }}>
                      <Button variant="contained" startIcon={<AddIcon />} onClick={addOne}>
                        {translate('Masa ekle')}
                      </Button>
                      <Button variant="outlined" startIcon={<PlaylistAddIcon />} disabled={dirty || !!bulkCheck} onClick={() => setBulkOpen(true)}>
                        {translate('Toplu ekle')}
                      </Button>
                    </Stack>
                  </Box>
                </Box>
              )}
              <Box role="row" sx={{ display: 'contents' }}>
                {draft.fixtures.map((f) => {
                  const s: Sel = { kind: 'fixture', key: f.id };
                  const fp = footprint(f);
                  const isSel = sel?.kind === 'fixture' && sel.key === f.id;
                  const wrong = bad.has(f.id);
                  return (
                    <Box
                      key={f.id}
                      ref={(el: HTMLDivElement | null) => {
                        if (el) itemRefs.current.set(f.id, el);
                        else itemRefs.current.delete(f.id);
                      }}
                      role="gridcell"
                      tabIndex={0}
                      aria-selected={isSel}
                      aria-label={itemLabel(f, 'fixture')}
                      aria-describedby={helpId}
                      data-item={f.id}
                      onFocus={() => !isSel && setSel(s)}
                      onKeyDown={onItemKey(s)}
                      onPointerDown={onItemPointerDown(s)}
                      onPointerMove={onItemPointerMove}
                      onPointerUp={endDrag(false)}
                      onPointerCancel={endDrag(true)}
                      sx={{
                        position: 'absolute',
                        left: cell(f.x, grid.cols),
                        top: cell(f.y, grid.rows),
                        width: cell(fp.w, grid.cols),
                        height: cell(fp.h, grid.rows),
                        p: '3px',
                        boxSizing: 'border-box',
                        touchAction: 'none',
                        cursor: 'grab',
                        zIndex: isSel ? 3 : 1,
                        outline: 'none',
                        '&:focus-visible > div': { outline: `3px solid ${ds.accent}`, outlineOffset: 1 },
                      }}
                    >
                      {isSel && handle(s, fixtureName(f))}
                      <Box
                        data-shape={f.shape ?? 'RECT'}
                        sx={{
                          width: '100%',
                          height: '100%',
                          borderRadius: f.shape === 'ROUND' ? '50%' : 1,
                          border: `${isSel ? 2 : 1}px dashed ${wrong ? ds.crit : isSel ? ds.accent : ds.ink3}`,
                          bgcolor: wrong ? ds.critSoft : ds.accentSoft,
                          color: wrong ? ds.crit : ds.ink2,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          textAlign: 'center',
                          fontSize: 11,
                          lineHeight: 1.15,
                          overflow: 'hidden',
                          px: 0.25,
                        }}
                      >
                        {fixtureName(f)}
                      </Box>
                    </Box>
                  );
                })}
                {tables.map((t) => {
                  const s: Sel = { kind: 'table', key: t.key };
                  const fp = footprint(t);
                  const isSel = sel?.kind === 'table' && sel.key === t.key;
                  const wrong = bad.has(t.key);
                  const open = openOf(t);
                  return (
                    <Box
                      key={t.key}
                      ref={(el: HTMLDivElement | null) => {
                        if (el) itemRefs.current.set(t.key, el);
                        else itemRefs.current.delete(t.key);
                      }}
                      role="gridcell"
                      tabIndex={0}
                      aria-selected={isSel}
                      aria-invalid={wrong || undefined}
                      aria-label={itemLabel(t, 'table', open)}
                      aria-describedby={helpId}
                      data-item={t.key}
                      onFocus={() => !isSel && setSel(s)}
                      onKeyDown={onItemKey(s)}
                      onPointerDown={onItemPointerDown(s)}
                      onPointerMove={onItemPointerMove}
                      onPointerUp={endDrag(false)}
                      onPointerCancel={endDrag(true)}
                      sx={{
                        position: 'absolute',
                        left: cell(t.x, grid.cols),
                        top: cell(t.y, grid.rows),
                        width: cell(fp.w, grid.cols),
                        height: cell(fp.h, grid.rows),
                        p: '4px',
                        boxSizing: 'border-box',
                        touchAction: 'none',
                        cursor: 'grab',
                        zIndex: isSel ? 4 : 2,
                        outline: 'none',
                        '&:focus-visible > div': { outline: `3px solid ${ds.accent}`, outlineOffset: 1 },
                      }}
                    >
                      {isSel && handle(s, t.name)}
                      <Box
                        sx={{
                          position: 'relative',
                          width: '100%',
                          height: '100%',
                          borderRadius: t.shape === 'ROUND' ? '50%' : 1.5,
                          border: `${isSel || wrong ? 2 : 1}px solid ${wrong ? ds.crit : isSel ? ds.accent : ds.line2}`,
                          bgcolor: wrong ? ds.critSoft : isSel ? ds.accentSoft : ds.surface,
                          color: wrong ? ds.crit : ds.ink,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          textAlign: 'center',
                          overflow: 'hidden',
                        }}
                      >
                        <Typography component="span" sx={{ fontSize: 12, fontWeight: 600, lineHeight: 1.15, px: 0.25, wordBreak: 'break-word' }}>
                          {t.name}
                        </Typography>
                        <Typography component="span" sx={{ fontSize: 11, color: wrong ? ds.crit : ds.ink3, display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
                          <PersonOutlineIcon sx={{ fontSize: 12 }} />
                          {t.seats}
                        </Typography>
                        {open > 0 && (
                          <Box component="span" aria-hidden sx={{ position: 'absolute', top: 2, right: 2, minWidth: 16, height: 16, px: 0.5, borderRadius: '6px', bgcolor: ds.warnSoft, color: ds.warn, fontSize: 10, fontWeight: 600, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                            {open}
                          </Box>
                        )}
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            </Box>
          </Box>
          <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.5 }}>
            {translate('Sürükleyerek taşıyın. Klavyede öğeyi seçip oklarla taşıyın; Shift+ok boyut, R döndür, Delete sil, Ctrl+D çoğalt, Esc seçimi bırakır, Ctrl+Z geri al.')}
          </Typography>

          {/* Aksesuar paleti */}
          <Box sx={{ mt: 2 }} data-tour="bolum-palet">
            <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>{translate('Aksesuar ekle')}</Typography>
            <FormControlLabel label={translate('Hücre seçerek yerleştir')} control={<Switch checked={manual}
              onChange={e => { setManual(e.target.checked); cancelPlacement(); }}/>}/>
            <Typography sx={{ fontSize: 12, color: ds.ink3, mb: 1 }}>{manual ? translate('Önce aksesuarı, sonra boş hücreyi seçin.') : translate('İlk boş yere eklemek için tıklayın. İstediğiniz hücreye de sürükleyebilirsiniz.')}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Aksesuarlar')}>
              {FIXTURE_KINDS.map((k) => (
                <Button
                  key={k}
                  size="small"
                  variant="outlined"
                  aria-label={translate('{aksesuar} ekle', { aksesuar: translate(FIXTURE_LABEL[k]) })}
                  onClick={() => {
                    if (suppressClick.current) return;
                    if (manual) { setTarget(null); setSel(null); setPlacement({ fixture: k }); }
                    else placeFixture(k);
                  }}
                  onPointerDown={onPalettePointerDown(k)}
                  onPointerMove={onPalettePointerMove}
                  onPointerUp={onPalettePointerUp}
                  onPointerCancel={() => {
                    paletteDrag.current = null;
                    setDropCell(null);
                  }}
                  sx={{ touchAction: 'none' }}
                >
                  {translate(FIXTURE_LABEL[k])}
                </Button>
              ))}
            </Stack>
          </Box>
        </Box>

        <Card variant="outlined" sx={{ p: 2, width: { xs: '100%', lg: 300 }, flexShrink: 0 }} component="aside" aria-label={translate('Seçili öğe')}>
          {selected && sel?.kind === 'table' && <Button onClick={() => queue(selected as DraftTable)}>{translate('Masayı beklemeye al')}</Button>}
          {selected && sel ? (
            <Inspector
              key={sel.key}
              sel={sel}
              draft={draft}
              grid={grid}
              openTickets={sel.kind === 'table' ? openOf(selected as DraftTable) : 0}
              onChange={set}
              onDuplicate={() => duplicate(sel)}
              onRemove={() => remove(sel)}
              onClose={() => setSel(null)}
            />
          ) : (
            <AreaSummary area={area} draft={draft} dirty={dirty} seats={seats} onAdopt={adopt} />
          )}
        </Card>
      </Stack>

      {bulkOpen && (
        <BulkDialog
          onUncertain={checkBulk}
          areaId={area.id}
          onClose={() => setBulkOpen(false)}
          onDone={(a, asked) => {
            setBulkOpen(false);
            adopt(a);
            const n = a.created?.length ?? 0;
            setNotice(n < asked ? translate('Izgarada yer kalmadığı için {adet} masa eklendi.', { adet: n }) : n ? translate('{adet} masa eklendi: {masalar}.', { adet: n, masalar: `${a.created![0]}${n > 1 ? ` – ${a.created![n - 1]}` : ''}` }) : translate('{adet} masa eklendi.', { adet: n }));
          }}
        />
      )}

      <Dialog open={conflict} onClose={() => setConflict(false)} maxWidth="xs" fullWidth aria-labelledby="pos-layout-conflict">
        <DialogTitle id="pos-layout-conflict">{translate('Yerleşim başka biri tarafından değiştirildi')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {translate('Siz düzenlerken bu bölümün yerleşimi başka bir yerden kaydedildi. Güncel hali yükleyip değişikliklerinizi yeniden yapın; yüklerseniz kaydedilmemiş değişiklikleriniz kaybolur.')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConflict(false)}>{translate('Vazgeç')}</Button>
          <Button
            variant="contained"
            onClick={() => {
              setConflict(false);
              save.reset();
              setReloadWanted(true);
              void qc.invalidateQueries({ queryKey: POS_FLOOR_INVALIDATE });
            }}
          >
            {translate('Güncel hali yükle')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// ---- Seçili öğe ----

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange(v: number): void }) {
  const ds = useDs();
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
      <Typography sx={{ fontSize: 13, color: ds.ink2 }}>{label}</Typography>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <IconButton size="small" aria-label={translate('{etiket}: azalt', { etiket: label })} disabled={value <= min} onClick={() => onChange(value - 1)} sx={{ minWidth: 44, minHeight: 44 }}>
          <RemoveIcon fontSize="small" />
        </IconButton>
        <TextField
          size="small"
          value={String(value)}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '');
            if (d) onChange(Math.max(min, Math.min(max, Number(d))));
          }}
          slotProps={{ htmlInput: { 'aria-label': label, inputMode: 'numeric', style: { textAlign: 'center', width: 36 } } }}
        />
        <IconButton size="small" aria-label={translate('{etiket}: artır', { etiket: label })} disabled={value >= max} onClick={() => onChange(value + 1)} sx={{ minWidth: 44, minHeight: 44 }}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Stack>
    </Stack>
  );
}

function Inspector({
  sel,
  draft,
  grid,
  openTickets,
  onChange,
  onDuplicate,
  onRemove,
  onClose,
}: {
  sel: Sel;
  draft: Draft;
  grid: Grid;
  openTickets: number;
  onChange(d: Draft, group?: string): void;
  onDuplicate(): void;
  onRemove(): void;
  onClose(): void;
}) {
  const ds = useDs();
  const it = getItem(draft, sel)!;
  const fp = footprint(it);
  const max = maxSize(sel.kind);
  const isTable = sel.kind === 'table';
  const t = it as DraftTable;
  const f = it as LayoutFixture;
  const nameKey = t.name?.trim().toLocaleLowerCase('tr');
  const nameProblem = isTable ? (!nameKey ? translate('Masa adı boş olamaz.') : draft.tables.some((x) => x.key !== t.key && x.name.trim().toLocaleLowerCase('tr') === nameKey) ? translate('Bu ad başka masada var.') : null) : null;
  return (
    <Stack spacing={2}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {isTable ? translate('Masa') : translate(FIXTURE_LABEL[f.kind])}
        </Typography>
        <Button size="small" onClick={onClose}>
          {translate('Seçimi bırak')}
        </Button>
      </Stack>
      {isTable && openTickets > 0 && (
        <Alert severity="warning">
          {translate('Bu masada {adet} açık adisyon var. Taşıyabilir ve adını değiştirebilirsiniz; adisyon kapanmadan silinemez.', { adet: openTickets })}
        </Alert>
      )}
      {isTable ? (
        <>
          <TextField
            size="small"
            label={translate('Masa adı')}
            value={t.name}
            error={!!nameProblem}
            helperText={nameProblem ?? ' '}
            onChange={(e) => onChange(updateItem(draft, sel, { name: e.target.value.slice(0, TABLE_NAME_MAX) }), `name:${sel.key}`)}
            slotProps={{ htmlInput: { maxLength: TABLE_NAME_MAX } }}
          />
          <Box>
            <Typography sx={{ fontSize: 12, fontWeight: 500, color: ds.ink3, mb: 0.5 }}>{translate('Şekil')}</Typography>
            <ToggleButtonGroup exclusive size="small" value={t.shape} onChange={(_, v) => v && onChange(updateItem(draft, sel, { shape: v }))} aria-label={translate('Şekil')}>
              <ToggleButton value="RECT">{translate('Dikdörtgen')}</ToggleButton>
              <ToggleButton value="ROUND">{translate('Daire')}</ToggleButton>
            </ToggleButtonGroup>
          </Box>
          <Stepper label={translate('Sandalye')} value={t.seats} min={0} max={SEATS_MAX} onChange={(v) => onChange(updateItem(draft, sel, { seats: v }), `seats:${sel.key}`)} />
        </>
      ) : (
        <TextField
          size="small"
          label={f.kind === 'LABEL' ? translate('Yazı') : translate('Yazı (isteğe bağlı)')}
          value={f.label ?? ''}
          helperText={f.kind === 'LABEL' ? translate('Krokide görünen metin.') : translate('Ekran okuyucu ve ipucu için.')}
          onChange={(e) => onChange(updateItem(draft, sel, { label: e.target.value.slice(0, FIXTURE_LABEL_MAX) }), `label:${sel.key}`)}
          slotProps={{ htmlInput: { maxLength: FIXTURE_LABEL_MAX } }}
        />
      )}
      {!isTable && (
        // D3-2: aksesuar görünümü (Kardo "Görünüm: Dikdörtgen / Daire").
        <Box>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: ds.ink3, mb: 0.5 }}>{translate('Görünüm')}</Typography>
          <ToggleButtonGroup exclusive size="small" value={f.shape ?? 'RECT'} onChange={(_, v) => v && onChange(updateItem(draft, sel, { shape: v }))} aria-label={translate('Aksesuar görünümü')}>
            <ToggleButton value="RECT">{translate('Dikdörtgen')}</ToggleButton>
            <ToggleButton value="ROUND">{translate('Daire')}</ToggleButton>
          </ToggleButtonGroup>
        </Box>
      )}
      <Stepper label={translate('Genişlik (hücre)')} value={fp.w} min={1} max={Math.min(max, grid.cols)} onChange={(v) => onChange(resizeBy(draft, sel, v - fp.w, 0, grid))} />
      <Stepper label={translate('Yükseklik (hücre)')} value={fp.h} min={1} max={Math.min(max, grid.rows)} onChange={(v) => onChange(resizeBy(draft, sel, 0, v - fp.h, grid))} />
      <Box>
        <Typography sx={{ fontSize: 12, fontWeight: 500, color: ds.ink3, mb: 0.5 }}>{translate('Döndür')}</Typography>
        <ToggleButtonGroup exclusive size="small" value={it.rotation} onChange={(_, v) => v !== null && onChange(rotateTo(draft, sel, v as Rotation, grid))} aria-label={translate('Döndürme açısı')}>
          {[0, 90, 180, 270].map((r) => (
            <ToggleButton key={r} value={r} aria-label={translate('{derece} derece', { derece: r })}>
              {r}°
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>
      <Typography sx={{ fontSize: 12, color: ds.ink3 }}>
        {translate('Konum: {sutun}. sütun, {satir}. satır', { sutun: it.x + 1, satir: it.y + 1 })}
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button size="small" variant="outlined" startIcon={<RotateRightIcon />} onClick={() => onChange(rotate(draft, sel, grid))}>
          {translate('Döndür')}
        </Button>
        <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={onDuplicate}>
          {translate('Çoğalt')}
        </Button>
        <Tooltip title={isTable && openTickets > 0 ? translate('Açık adisyonu olan masa silinemez.') : ''}>
          <span>
            <Button size="small" variant="outlined" color="error" startIcon={<DeleteOutlineIcon />} disabled={isTable && openTickets > 0} onClick={onRemove}>
              {translate('Sil')}
            </Button>
          </span>
        </Tooltip>
      </Stack>
    </Stack>
  );
}

// ---- Bölüm özeti ve ızgara boyutu ----

function AreaSummary({ area, draft, dirty, seats, onAdopt }: { area: AreaAdmin; draft: Draft; dirty: boolean; seats: number; onAdopt(a: AreaAdmin): void }) {
  const ds = useDs();
  const [cols, setCols] = useState(String(area.gridCols));
  const [rows, setRows] = useState(String(area.gridRows));
  const resize = useAccountMutation((api, body: { gridCols: number; gridRows: number }) => api.patch<AreaAdmin>(`/pos/areas/${area.id}`, body), POS_FLOOR_INVALIDATE);
  useEffect(() => {
    setCols(String(area.gridCols));
    setRows(String(area.gridRows));
  }, [area.gridCols, area.gridRows]);
  const c = Number(cols);
  const r = Number(rows);
  const valid = Number.isInteger(c) && Number.isInteger(r) && c >= GRID_MIN && c <= GRID_MAX && r >= GRID_MIN && r <= GRID_MAX;
  const changed = c !== area.gridCols || r !== area.gridRows;
  const problem = valid ? gridProblem({ cols: c, rows: r }, draft) : translate('Sütun ve satır {GRID_MIN} ile {GRID_MAX} arasında olmalı.', { GRID_MIN, GRID_MAX });
  const apply = (gc: number, gr: number) => {
    setCols(String(gc));
    setRows(String(gr));
    if (dirty || (gc === area.gridCols && gr === area.gridRows) || gridProblem({ cols: gc, rows: gr }, draft)) return;
    resize.mutate({ gridCols: gc, gridRows: gr }, { onSuccess: onAdopt });
  };
  return (
    <Stack spacing={2}>
      <Box>
        <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
          {area.name}
        </Typography>
        <Typography sx={{ fontSize: 13, color: ds.ink2, fontVariantNumeric: 'tabular-nums' }}>
          {translate('{masa} masa · {sandalye} sandalye · {aksesuar} aksesuar', { masa: draft.tables.length, sandalye: seats, aksesuar: draft.fixtures.length })}
        </Typography>
        <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.5 }}>{translate('Düzenlemek için krokide bir masaya ya da aksesuara dokunun.')}</Typography>
      </Box>
      <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
        <Typography component="legend" sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>
          {translate('Izgara boyutu (sütun × satır)')}
        </Typography>
        {dirty && <Typography sx={{ fontSize: 12, color: ds.warn, mb: 1 }}>{translate('Izgarayı değiştirmeden önce yerleşimi kaydedin ya da vazgeçin.')}</Typography>}
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {GRID_PRESETS.map((p) => {
            const on = p.cols === area.gridCols && p.rows === area.gridRows;
            const blocked = !!gridProblem(p, draft);
            return (
              <Button
                key={`${p.cols}x${p.rows}`}
                size="small"
                variant={on ? 'contained' : 'outlined'}
                aria-pressed={on}
                aria-label={translate('{cols} sütun, {rows} satır', { cols: p.cols, rows: p.rows })}
                disabled={dirty || resize.isPending || blocked}
                onClick={() => apply(p.cols, p.rows)}
                sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 64 }}
              >
                {p.cols}×{p.rows}
              </Button>
            );
          })}
        </Stack>
        <Stack direction="row" spacing={1} alignItems="flex-start">
          <TextField size="small" label={translate('Sütun')} value={cols} onChange={(e) => setCols(e.target.value.replace(/\D/g, '').slice(0, 2))} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 80 }} disabled={dirty} />
          <TextField size="small" label={translate('Satır')} value={rows} onChange={(e) => setRows(e.target.value.replace(/\D/g, '').slice(0, 2))} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 80 }} disabled={dirty} />
          <Button variant="outlined" disabled={dirty || !changed || !!problem || resize.isPending} onClick={() => apply(c, r)}>
            {translate('Uygula')}
          </Button>
        </Stack>
        {changed && problem && (
          <Typography role="alert" sx={{ fontSize: 12, color: ds.crit, mt: 0.75 }}>
            {problem}
          </Typography>
        )}
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={resize.error} />
        </Box>
      </Box>
    </Stack>
  );
}

// ---- Toplu masa ----

const BULK_MAX = 200;

function BulkDialog({ areaId, onClose, onDone, onUncertain }: { areaId: string; onUncertain(): void; onClose(): void; onDone(a: AreaAdmin & { created?: string[] }, asked: number): void }) {
  const [count, setCount] = useState('6');
  const [prefix, setPrefix] = useState('Masa'); // i18n-ignore kaydedilen masa adı öneki (veri)
  const [seats, setSeats] = useState('4');
  const bulk = useAccountMutation(async (api, body: { count: number; prefix?: string; seats: number }) => {
    try {
      return await api.post<AreaAdmin & { created?: string[] }>(`/pos/areas/${areaId}/tables`, body);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 0 || error.status === 408 || error.status >= 500) onUncertain();
      throw error;
    }
  }, POS_FLOOR_INVALIDATE);
  const create = useOnce(bulk);
  const n = Number(count);
  const s = Number(seats);
  const countValid = /^\d+$/.test(count) && n >= 1 && n <= BULK_MAX;
  const seatsValid = /^\d+$/.test(seats) && s <= SEATS_MAX;
  const valid = countValid && seatsValid && prefix.trim().length <= 12;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    create({ count: n, seats: s, ...(prefix.trim() ? { prefix: prefix.trim() } : {}) }, a => onDone(a, n));
  };
  return (
    <Dialog open onClose={bulk.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-bulk-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-bulk-title">{translate('Toplu masa ekle')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{translate('Masalar ızgaradaki ilk boş hücrelere eklenir; numara şubede kaldığı yerden devam eder (ör. Masa 7, Masa 8).')}</DialogContentText>
          <Stack spacing={2}>
            <TextField autoFocus label={translate('Adet')} value={count} onChange={(e) => setCount(e.target.value)} error={!countValid} disabled={bulk.isPending} helperText={`1–${BULK_MAX}`} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            <TextField label={translate('Ad öneki')} disabled={bulk.isPending} value={prefix} onChange={(e) => setPrefix(e.target.value.slice(0, 12))} helperText={translate('Örn. "Masa", "B", "Bahçe"')} />
            <TextField label={translate('Sandalye')} value={seats} onChange={(e) => setSeats(e.target.value)} error={!seatsValid} disabled={bulk.isPending} helperText={`0–${SEATS_MAX}`} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            <ErrorAlert error={bulk.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={bulk.isPending} onClick={onClose}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!valid || bulk.isPending}>
            {translate('Masaları ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
