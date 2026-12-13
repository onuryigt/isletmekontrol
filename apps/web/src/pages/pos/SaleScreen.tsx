/**
 * Satış ekranı: üst çubuk, kategoriler, ürün ızgarası, adisyon. Hızlı
 * (masasız) satışta ve POS-3 ile masadaki adisyonda aynı ekran kullanılır.
 * Sunucu her zaman esastır; ekran bekleyen komutları iyimser gösterir.
 * POS-3: düzenleme kirası (başkası düzenliyorsa salt okunur + devral),
 * canlı akıştan adisyon ve paket tazeleme, sipariş terminalinde ödeme yok.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { type SaleItem, type SalePackage, type StaffSession, type TerminalHome, type Ticket, type TicketCommand, type UnitSelection } from '../../lib/pos';
import { parseMultiplier } from '../../lib/posCatalog';
import { canTakePayment, DEFAULT_SETTINGS, durationText, minutesSince, type TerminalSettings } from '../../lib/posFloor';
import { type LiveHub } from './floorHooks';
import { LockBanner, TableContext, TableFooter } from './TableContext';
import { GuestDialog, WaiterDialog } from './TableDialogs';
import { StockOutDialog } from './StockOutDialog';
import { useLease } from './useLease';
import {
  itemGroups,
  NEEDS_CHOICE_CODES,
  needsDialog,
  optionSelectionFromChildren,
  readKeepOpen,
  readLastChoice,
  type SelectionPayload,
  setSelectionFromChildren,
  writeKeepOpen,
  writeLastChoice,
} from '../../lib/posOptions';
import { ALL, bestMatch, CatalogPane, catalogNav, CategoryRail, filterItems, matchesBarcode } from './CatalogPane';
import { CustomerDialog } from './CustomerDialog';
import { useClock, useIdleHold, useOnline, useSalePackage } from './hooks';
import { DetailAddDialog } from './DetailAddDialog';
import { methodForKey, payDirectly } from '../../lib/posD1a';
import { NoteDialog } from './NoteEditor';
import { OptionDialog } from './OptionDialog';
import { PaidScreen, PaymentDialog } from './PaymentDialog';
import { conflictTicket, type PosApi } from './posApi';
import { KgDialog, MultiplierDialog } from './QuantityDialogs';
import { SetMenuDialog } from './SetMenuDialog';
import { TicketPanel } from './TicketPanel';
import { type DrawerMode, TicketsDrawer } from './TicketsDrawer';
import { TopBar } from './TopBar';
import { PosShellContext, usePosShell } from './PosShell';
import type { ViewLine } from './ticketModel';
import { isEditableTarget, useBarcode } from './useBarcode';
import { useTicket } from './useTicket';

type Method = SalePackage['paymentMethods'][number];
type Notice = { severity: 'error' | 'warning' | 'success' | 'info'; text: string };
/** Seçim penceresi: yeni kalem ya da adisyondaki kalemin düzenlenmesi. */
type ChoiceDialog = { mode: 'add'; item: SaleItem; seq: number; quantity?: number; flash?: string } | { mode: 'edit'; item: SaleItem; line: ViewLine; seq: number };
/** Kg miktar penceresi: yeni kalem ya da kalemin miktarı. */
type KgState = { mode: 'add'; item: SaleItem } | { mode: 'edit'; item: SaleItem; line: ViewLine };
type ChoiceResult = SelectionPayload & { note: string | null; quantity: number; units?: UnitSelection[] };

let dialogSeq = 0;

const OPEN_POLL_MS = 30_000;

export function SaleScreen({
  api,
  session,
  terminal,
  onFatal,
  onLock,
  retryDelays,
  cfg,
  live,
  staff = [],
  initialTicket = null,
  onFloor,
}: {
  api: PosApi;
  session: StaffSession;
  terminal: { id: string; name: string; branchName: string };
  /** Eşleme düştü / oturum düştü / modül kapalı: true dönerse üst katman ele aldı. */
  onFatal(err: unknown): boolean;
  onLock(): void;
  retryDelays?: number[];
  // ---- POS-3 ----
  cfg?: TerminalSettings;
  live?: LiveHub;
  staff?: TerminalHome['staff'];
  /** Masa planından açılan adisyon. */
  initialTicket?: Ticket | null;
  /** Masa planına dön (masalı satış açıksa). */
  onFloor?(): void;
}) {
  const settings = cfg?.settings ?? DEFAULT_SETTINGS;
  const role = cfg?.role ?? 'CASHIER';
  const payAllowed = canTakePayment(role);
  const liveHub = useMemo<LiveHub>(() => live ?? { status: 'polling', subscribe: () => () => undefined }, [live]);
  const ds = useDs();
  const online = useOnline();
  const now = useClock(30_000);
  const { pkg, error: pkgError, loading: pkgLoading, refresh: refreshPkg } = useSalePackage(api.menu, terminal.id, onFatal);

  const items = useMemo(() => pkg?.items ?? [], [pkg]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const nav = useMemo(() => catalogNav(pkg?.categories ?? []), [pkg]);
  const colors = nav.colors;
  const categoryNames = useMemo(() => new Map((pkg?.categories ?? []).map((c) => [c.id, c.name])), [pkg]);
  const methods = useMemo(() => pkg?.paymentMethods ?? [], [pkg]);
  const groupMap = useMemo(() => new Map((pkg?.optionGroups ?? []).map((g) => [g.id, g])), [pkg]);
  const notePresets = useMemo(() => pkg?.notePresets ?? [], [pkg]);

  const ticket = useTicket(api, itemMap, retryDelays ? { retryDelays } : undefined, groupMap, initialTicket);
  const view = ticket.view;
  const lines = view?.lines ?? [];

  // ---- POS-3: masadan açılan adisyon, düzenleme kirası, canlı tazeleme ----
  const lease = useLease(api, ticket.server, liveHub, { terminalId: terminal.id, onTicket: ticket.adopt, onFatal });
  const readOnly = !!lease.readOnly;
  const serverRef = useRef(ticket.server);
  serverRef.current = ticket.server;
  const busyRef = useRef(ticket.busy);
  busyRef.current = ticket.busy;
  useEffect(
    () =>
      liveHub.subscribe((e) => {
        if (e.type === 'menu') void refreshPkg();
        const cur = serverRef.current;
        if (!cur) return;
        // Başka bir terminal bu adisyonu değiştirdi (ya da bağlantı yeniden kuruldu): güncel hal okunur.
        if ((e.type === 'ticket' && e.ticketId === cur.id && (e.version ?? 0) > cur.version) || e.type === 'reconnected') {
          if (busyRef.current) return;
          api.getTicket(cur.id).then(ticket.adopt, () => undefined);
        }
      }),
    [liveHub, api, ticket.adopt, refreshPkg],
  );
  const tableMode = !!ticket.server?.tableId;
  const [guestOpen, setGuestOpen] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [waiterOpen, setWaiterOpen] = useState(false);
  const [waiterBusy, setWaiterBusy] = useState(false);
  const [waiterError, setWaiterError] = useState<string | null>(null);
  const [stockOpen, setStockOpen] = useState(false);

  const [category, setCategory] = useState<string>(ALL);
  const [sub, setSub] = useState<string | null>(null);
  // Toplu kalem: yazılmakta olan sayı ve onaylanmış çarpan (sonraki ürüne uygulanır).
  const [multDraft, setMultDraftState] = useState('');
  // Taslak önce ref'te tutulur, ekrana kısa gecikmeyle yansır: barkod okuyucunun
  // hızlı rakam dizisi her tuşta yeniden çizim yapmaz (okuma bitince silinir).
  const draftRef = useRef('');
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setMultDraft = useCallback((next: string) => {
    draftRef.current = next;
    clearTimeout(draftTimer.current);
    if (!next) setMultDraftState('');
    else draftTimer.current = setTimeout(() => setMultDraftState(draftRef.current), 120);
  }, []);
  useEffect(() => () => clearTimeout(draftTimer.current), []);
  const [multiplier, setMultiplier] = useState<number | null>(null);
  const multRef = useRef<number | null>(null);
  multRef.current = multiplier;
  const [multDialog, setMultDialog] = useState(false);
  const [kg, setKg] = useState<KgState | null>(null);
  const [kgBusy, setKgBusy] = useState(false);
  const [kgError, setKgError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<Method | null>(null);
  const [paid, setPaid] = useState<Ticket | null>(null);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [drawer, setDrawer] = useState<DrawerMode | null>(null);
  const [drawerTickets, setDrawerTickets] = useState<Ticket[] | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<unknown>(null);
  const [openTickets, setOpenTickets] = useState<Ticket[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [choice, setChoice] = useState<ChoiceDialog | null>(null);
  const [choiceBusy, setChoiceBusy] = useState(false);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  // POS-2b: "Eklemeden sonra açık kalsın" (bu terminalde hatırlanır).
  const [keepOpen, setKeepOpenState] = useState(readKeepOpen);
  const setKeepOpen = useCallback((on: boolean) => {
    setKeepOpenState(on);
    writeKeepOpen(on);
  }, []);
  // D1-8: seçeneksiz ürünü ayrıntıyla (not, adet) ekleme penceresi.
  const [detail, setDetail] = useState<{ item: SaleItem; quantity: number } | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [noteLine, setNoteLine] = useState<ViewLine | null>(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => filterItems(items, category, query, { sub, hidden: nav.hidden }), [items, category, query, sub, nav]);
  const inTicket = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) if (l.menuItemId) m.set(l.menuItemId, (m.get(l.menuItemId) ?? 0) + l.quantity);
    return m;
  }, [lines]);

  // Seçili kalem silinince seçim düşer.
  useEffect(() => {
    if (selectedLineId && !lines.some((l) => l.id === selectedLineId)) setSelectedLineId(null);
  }, [lines, selectedLineId]);

  const fail = useCallback(
    (err: unknown) => {
      if (onFatal(err)) return;
      if (lease.markLocked(err)) {
        setNotice({ severity: 'warning', text: err instanceof ApiError ? err.message : 'Adisyonu başka biri düzenliyor.' });
        return;
      }
      if (conflictTicket(err)) setNotice({ severity: 'warning', text: err instanceof ApiError ? err.message : 'Adisyon güncellendi.' });
      else setNotice({ severity: 'error', text: errorText(err) });
    },
    [onFatal, lease],
  );

  const send = useCallback((cmd: TicketCommand) => ticket.run(cmd), [ticket]);

  // ---- Bekleyen adisyon sayısı ----
  const loadOpen = useCallback(async () => {
    try {
      setOpenTickets(await api.listTickets('OPEN'));
    } catch (err) {
      onFatal(err);
    }
  }, [api, onFatal]);
  useEffect(() => {
    void loadOpen();
    const t = setInterval(() => void loadOpen(), OPEN_POLL_MS);
    return () => clearInterval(t);
  }, [loadOpen]);
  const activeId = ticket.server?.id ?? null;
  const openCount = openTickets.filter((t) => t.id !== activeId).length;

  // ---- Eylemler ----
  const openChoice = useCallback((item: SaleItem, quantity?: number) => {
    setChoiceError(null);
    setChoice({ mode: 'add', item, seq: ++dialogSeq, ...(quantity && quantity !== 1 ? { quantity } : {}) });
  }, []);

  /** Bekleyen çarpanı alır ve sıfırlar. */
  const takeMultiplier = useCallback((): number | null => {
    const m = multRef.current;
    if (m !== null) {
      multRef.current = null;
      setMultiplier(null);
    }
    setMultDraft('');
    return m;
  }, [setMultDraft]);

  /** Yeni eklenen kalemi seçer (kg kalemleri birleşmediği için en sondaki yeni satır). */
  const selectAdded = useCallback((t: Ticket, itemId: string, before: Set<string>) => {
    const line = t.lines.find((l) => !before.has(l.id) && l.menuItemId === itemId) ?? [...t.lines].reverse().find((l) => l.menuItemId === itemId);
    if (line) setSelectedLineId(line.id);
  }, []);

  /**
   * Seçimsiz ürün doğrudan eklenir; seçimli ürün ve menü pencere açar; kg
   * ürünü miktar sorar. Bekleyen çarpan varsa ürün o adetle (kg ürününde o
   * kg ile, pencere açılmadan) eklenir.
   */
  const addItem = useCallback(
    (item: SaleItem) => {
      if (readOnly) return setNotice({ severity: 'warning', text: 'Adisyon salt okunur; önce devralın.' });
      if (item.soldOut) return setNotice({ severity: 'warning', text: `${item.name} tükendi.` });
      const m = takeMultiplier();
      const isKg = item.saleUnit === 'KG';
      if (m !== null && !isKg && !Number.isInteger(m)) {
        setNotice({ severity: 'warning', text: `${item.name} adetle satılır; çarpan tam sayı olmalı.` });
        return;
      }
      if (needsDialog(item)) return openChoice(item, m ?? undefined);
      if (isKg && m === null) {
        setKgError(null);
        setKg({ mode: 'add', item });
        return;
      }
      const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
      send({ type: 'ADD_ITEM', menuItemId: item.id, ...(m !== null && (m !== 1 || isKg) ? { quantity: m } : {}) }).then((t) => selectAdded(t, item.id, before), fail);
    },
    [send, fail, openChoice, takeMultiplier, selectAdded, ticket.server, readOnly],
  );

  const submitKg = useCallback(
    async (q: number) => {
      const d = kg;
      if (!d || kgBusy) return;
      setKgBusy(true);
      setKgError(null);
      try {
        if (d.mode === 'add') {
          const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
          const t = await send({ type: 'ADD_ITEM', menuItemId: d.item.id, quantity: q });
          selectAdded(t, d.item.id, before);
        } else {
          await send({ type: 'SET_QUANTITY', lineId: d.line.id, quantity: q });
          setSelectedLineId(d.line.id);
        }
        setKg(null);
      } catch (err) {
        if (onFatal(err)) return setKg(null);
        setKgError(errorText(err));
      } finally {
        setKgBusy(false);
      }
    },
    [kg, kgBusy, ticket.server, send, selectAdded, onFatal],
  );

  const scan = useCallback(
    (code: string) => {
      const item = items.find((i) => matchesBarcode(i, code));
      // Barkodla gelen seçimli ürün varsayılanlarla eklenir; zorunlu seçim eksikse pencere açılır.
      if (item && needsDialog(item)) {
        const m = takeMultiplier();
        if (m !== null && !Number.isInteger(m)) {
          setNotice({ severity: 'warning', text: `${item.name} adetle satılır; çarpan tam sayı olmalı.` });
          return;
        }
        send({ type: 'ADD_ITEM', menuItemId: item.id, ...(m && m !== 1 ? { quantity: m } : {}) }).then(
          (t) => setSelectedLineId([...t.lines].reverse().find((l) => l.menuItemId === item.id)?.id ?? null),
          (err) => {
            if (err instanceof ApiError && err.code && NEEDS_CHOICE_CODES.has(err.code)) openChoice(item, m ?? undefined);
            else fail(err);
          },
        );
        return;
      }
      if (item) return addItem(item);
      // Porsiyon barkodu: sunucu ürünü o boyla ekler; başka zorunlu seçim eksikse ürünün penceresi açılır.
      const m = takeMultiplier();
      send({ type: 'ADD_ITEM', barcode: code, ...(m && m !== 1 ? { quantity: m } : {}) }).then(
        (t) => setSelectedLineId(t.lines[t.lines.length - 1]?.id ?? null),
        (err) => {
          const target = err instanceof ApiError && err.code && NEEDS_CHOICE_CODES.has(err.code) ? (err.details as { menuItemId?: string } | undefined)?.menuItemId : undefined;
          const found = target ? items.find((i) => i.id === target) : undefined;
          if (found) openChoice(found);
          else fail(err);
        },
      );
    },
    [items, addItem, send, fail, openChoice, takeMultiplier],
  );

  const closeChoice = useCallback(() => {
    setChoice(null);
    setChoiceError(null);
  }, []);

  const submitChoice = useCallback(
    async (r: ChoiceResult) => {
      const d = choice;
      if (!d || choiceBusy) return;
      const selection: SelectionPayload = r.components ? { components: r.components } : { options: r.options ?? [] };
      setChoiceBusy(true);
      setChoiceError(null);
      try {
        if (d.mode === 'add') {
          const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
          // POS-2b: adet boyunca dağıtılmış seçim tek komutta (`units`); aynı seçimli adetleri sunucu birleştirir.
          const cmd: TicketCommand = r.units?.length
            ? { type: 'ADD_ITEM', menuItemId: d.item.id, units: r.units }
            : { type: 'ADD_ITEM', menuItemId: d.item.id, ...(r.quantity !== 1 ? { quantity: r.quantity } : {}), ...selection, ...(r.note ? { note: r.note } : {}) };
          const t = await send(cmd);
          const line = t.lines.find((l) => !before.has(l.id)) ?? [...t.lines].reverse().find((l) => l.menuItemId === d.item.id);
          if (line) setSelectedLineId(line.id);
        } else {
          const quantity = r.quantity !== d.line.quantity ? { quantity: r.quantity } : {};
          await send({ type: 'UPDATE_LINE', lineId: d.line.id, ...selection, ...quantity, note: r.note });
          setSelectedLineId(d.line.id);
        }
        writeLastChoice(d.item.id, selection);
        // Açık kalsın: aynı ürün varsayılanlarla yeniden (yeni anahtar pencereyi sıfırlar).
        if (d.mode === 'add' && keepOpen) {
          const added = r.units?.length ?? r.quantity;
          setChoice({ mode: 'add', item: d.item, seq: ++dialogSeq, flash: `${added > 1 ? `${added} × ` : ''}${d.item.name} eklendi. Yeni seçim yapabilirsiniz.` });
          return;
        }
        setChoice(null);
      } catch (err) {
        if (onFatal(err)) {
          setChoice(null);
          return;
        }
        // Seçim hatası (400) ya da çatışma: pencere açık kalır, sunucunun Türkçe mesajı gösterilir.
        setChoiceError(errorText(err));
      } finally {
        setChoiceBusy(false);
      }
    },
    [choice, choiceBusy, ticket.server, send, onFatal, keepOpen],
  );

  // Pencere açılırken bir kez: son seçim ve düzenlenen kalemin seçimi.
  const lastChoice = useMemo(() => (choice?.mode === 'add' ? readLastChoice(choice.item.id) : null), [choice]);
  const editInitial = useMemo(() => {
    if (choice?.mode !== 'edit') return undefined;
    const { item, line } = choice;
    const base = { note: line.note, quantity: line.quantity };
    return item.kind === 'SET'
      ? { ...base, set: setSelectionFromChildren(item, line.children ?? [], groupMap), options: undefined }
      : { ...base, set: undefined, options: optionSelectionFromChildren(itemGroups(item, groupMap), line.children ?? []) };
    // Kalem değişse de açık pencerenin başlangıcı değişmez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);

  const unitOf = useCallback((line: ViewLine) => (line.menuItemId ? (itemMap.get(line.menuItemId)?.saleUnit ?? 'PIECE') : 'PIECE'), [itemMap]);

  /** Kg kaleminde +/− yerine miktar penceresi. */
  const editKg = useCallback(
    (line: ViewLine) => {
      const item = line.menuItemId ? itemMap.get(line.menuItemId) : undefined;
      if (!item || line.pending) return;
      setKgError(null);
      setSelectedLineId(line.id);
      setKg({ mode: 'edit', item: { ...item, price: line.unitPrice }, line });
    },
    [itemMap],
  );

  const isEditable = useCallback((line: ViewLine) => {
    const item = line.menuItemId ? itemMap.get(line.menuItemId) : undefined;
    return !!item && needsDialog(item);
  }, [itemMap]);

  const editLine = useCallback(
    (line: ViewLine) => {
      const item = line.menuItemId ? itemMap.get(line.menuItemId) : undefined;
      if (!item || line.pending) return;
      setChoiceError(null);
      setChoice({ mode: 'edit', item, line, seq: ++dialogSeq });
    },
    [itemMap],
  );

  const saveNote = useCallback(
    async (note: string | null) => {
      const line = noteLine;
      if (!line || noteBusy) return;
      setNoteBusy(true);
      setNoteError(null);
      try {
        await send({ type: 'SET_NOTE', lineId: line.id, note });
        setNoteLine(null);
      } catch (err) {
        if (onFatal(err)) return setNoteLine(null);
        setNoteError(errorText(err));
      } finally {
        setNoteBusy(false);
      }
    },
    [noteLine, noteBusy, send, onFatal],
  );

  const searchEnter = useCallback(() => {
    const raw = query.trim();
    if (!raw) return;
    const hit = bestMatch(items, raw);
    if (hit) addItem(hit);
    else if (/^\d{4,}$/.test(raw)) scan(raw);
    else {
      setNotice({ severity: 'warning', text: `"${raw}" ile eşleşen ürün yok.` });
      return;
    }
    setQuery('');
  }, [query, items, addItem, scan]);

  const changeQty = useCallback(
    (line: ViewLine, delta: number) => {
      if (line.pending) return;
      const next = line.quantity + delta;
      void (next <= 0 ? send({ type: 'REMOVE_LINE', lineId: line.id }) : send({ type: 'SET_QUANTITY', lineId: line.id, quantity: next })).catch(fail);
    },
    [send, fail],
  );
  const removeLine = useCallback((line: ViewLine) => void send({ type: 'REMOVE_LINE', lineId: line.id }).catch(fail), [send, fail]);

  const paidDone = useCallback(
    (res: Ticket) => {
      if (res.status !== 'PAID') return;
      setPaid(res);
      ticket.switchTo(null);
      setSelectedLineId(null);
      void loadOpen();
    },
    [ticket, loadOpen],
  );

  const openPay = useCallback(
    (m: Method | undefined) => {
      const t = ticket.server;
      if (!m || ticket.busy || !lines.length || !t || t.status !== 'OPEN' || readOnly || !payAllowed) return;
      // D1-10: hızlı ödeme yöntemi, onay kapalıyken hesaplayıcısız yöntem ya da
      // (POS-1b) hesaplayıcısı kapalı nakit: tam tutar tek dokunuşla alınır.
      if (payDirectly(m, settings.confirmPayment)) {
        send({ type: 'PAY', paymentMethodId: m.id, amount: t.total }).then(paidDone, fail);
        return;
      }
      setPayMethod(m);
      // Masada: diğer terminallere "ödeme alınıyor" görünsün.
      if (t.tableId && !t.payingAt) void send({ type: 'SET_STAGE', stage: 'PAYING' }).catch(() => undefined);
    },
    [ticket.busy, ticket.server, lines.length, readOnly, payAllowed, send, paidDone, fail, settings.confirmPayment],
  );
  const cancelPay = useCallback(() => {
    setPayMethod(null);
    const t = ticket.server;
    if (t?.tableId && t.status === 'OPEN' && t.payingAt) void send({ type: 'SET_STAGE', stage: t.billRequestedAt ? 'BILL' : 'ORDERING' }).catch(() => undefined);
  }, [ticket.server, send]);

  const confirmPay = useCallback(
    async (tendered: number | undefined) => {
      const t = ticket.server;
      if (!payMethod || !t) return;
      try {
        const res = await send({ type: 'PAY', paymentMethodId: payMethod.id, amount: t.total, ...(tendered !== undefined ? { tendered } : {}) });
        setPayMethod(null);
        paidDone(res);
      } catch (err) {
        if (onFatal(err)) return;
        // Adisyon başka cihazda değişti ya da kapandı: pencere kapanır, güncel hal ekranda.
        if (conflictTicket(err)) {
          setPayMethod(null);
          fail(err);
          return;
        }
        throw err;
      }
    },
    [payMethod, ticket, send, onFatal, fail, paidDone],
  );

  const newSale = useCallback(() => {
    const fromTable = !!paid?.tableId;
    setPaid(null);
    // A·S-14: ödeme sonrası yönlendirme (işletme/terminal ayarı).
    if (settings.afterPayment === 'PIN') return onLock();
    if ((settings.afterPayment === 'TABLES' || fromTable) && onFloor) return onFloor();
    setTimeout(() => searchRef.current?.focus(), 0);
  }, [paid, onFloor, onLock, settings.afterPayment]);

  // D1-3: ⋮ menüde "Ürün satış durumu" (yetkiliyse).
  const parentShell = usePosShell();
  const shell = useMemo(() => (parentShell ? { ...parentShell, onStockOut: cfg?.can?.stockOut ? () => setStockOpen(true) : undefined } : null), [parentShell, cfg?.can?.stockOut]);

  // D1-14: ödeme penceresi açıkken ya da kuyrukta komut varken hareketsizlik kilidi bekler.
  useIdleHold(!!payMethod || ticket.busy);

  const openDetail = useCallback(
    (item: SaleItem) => {
      if (readOnly) return setNotice({ severity: 'warning', text: 'Adisyon salt okunur; önce devralın.' });
      const m = takeMultiplier();
      setDetailError(null);
      setDetail({ item, quantity: m !== null && Number.isInteger(m) ? m : 1 });
    },
    [readOnly, takeMultiplier],
  );
  const submitDetail = useCallback(
    async (v: { quantity: number; note: string | null }) => {
      const item = detail?.item;
      if (!item || detailBusy) return;
      setDetailBusy(true);
      setDetailError(null);
      try {
        const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
        const t = await send({ type: 'ADD_ITEM', menuItemId: item.id, ...(v.quantity !== 1 ? { quantity: v.quantity } : {}), ...(v.note ? { note: v.note } : {}) });
        selectAdded(t, item.id, before);
        setDetail(null);
      } catch (err) {
        if (onFatal(err)) return setDetail(null);
        setDetailError(errorText(err));
      } finally {
        setDetailBusy(false);
      }
    },
    [detail, detailBusy, ticket.server, send, selectAdded, onFatal],
  );

  /** Masada "Kaydet": komutlar zaten kayıtlı; ayara göre PIN, masa planı ya da adisyonda kal. */
  const saveAndLeave = useCallback(async () => {
    if (ticket.busy) return;
    if (settings.afterOrder === 'STAY') return setNotice({ severity: 'success', text: 'Kaydedildi.' });
    await lease.release();
    if (settings.afterOrder === 'PIN') onLock();
    else onFloor?.();
  }, [ticket.busy, settings.afterOrder, lease, onLock, onFloor]);

  const requestBill = useCallback(() => {
    const t = ticket.server;
    if (!t || readOnly) return;
    void send({ type: 'SET_STAGE', stage: t.billRequestedAt ? 'ORDERING' : 'BILL' })
      .then((r) => setNotice({ severity: 'info', text: r.billRequestedAt ? 'Hesap istendi; kasada görünür.' : 'Hesap isteği geri alındı.' }))
      .catch(fail);
  }, [ticket.server, readOnly, send, fail]);

  const saveGuests = useCallback(
    async (v: { guestCount: number | null; customerName: string | null }) => {
      setGuestBusy(true);
      setGuestError(null);
      try {
        await send({ type: 'SET_INFO', guestCount: v.guestCount, ...(settings.askCustomerName || ticket.server?.customerName ? { customerName: v.customerName } : {}) });
        setGuestOpen(false);
      } catch (err) {
        if (onFatal(err)) return setGuestOpen(false);
        setGuestError(errorText(err));
      } finally {
        setGuestBusy(false);
      }
    },
    [send, settings.askCustomerName, ticket.server, onFatal],
  );

  const pickWaiter = useCallback(
    async (membershipId: string) => {
      setWaiterBusy(true);
      setWaiterError(null);
      try {
        await send({ type: 'SET_WAITER', membershipId });
        setWaiterOpen(false);
      } catch (err) {
        if (onFatal(err)) return setWaiterOpen(false);
        setWaiterError(errorText(err));
      } finally {
        setWaiterBusy(false);
      }
    },
    [send, onFatal],
  );

  const toggleStockOut = useCallback(
    async (target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null) => {
      try {
        await api.setStockOut(target, out, remaining);
      } catch (err) {
        if (onFatal(err)) return;
        throw err;
      }
      await refreshPkg();
    },
    [api, onFatal, refreshPkg],
  );

  const hold = useCallback(() => {
    const t = ticket.server;
    if (!t || !lines.length || ticket.busy) return;
    ticket.switchTo(null);
    setSelectedLineId(null);
    setNotice({ severity: 'info', text: `Adisyon #${t.number} bekletildi. Bekleyenler'den devam edebilirsiniz.` });
    void loadOpen();
  }, [ticket, lines.length, loadOpen]);

  const clear = useCallback(async () => {
    setConfirmClear(false);
    const current = ticket.server;
    if (!current) {
      ticket.switchTo(null);
      return;
    }
    try {
      for (const l of current.lines) await send({ type: 'REMOVE_LINE', lineId: l.id });
      await send({ type: 'DISCARD' });
      ticket.switchTo(null);
      setSelectedLineId(null);
      void loadOpen();
    } catch (err) {
      fail(err);
    }
  }, [ticket, send, fail, loadOpen]);

  const showDrawer = useCallback(
    async (mode: DrawerMode) => {
      setDrawer(mode);
      setDrawerTickets(null);
      setDrawerError(null);
      setDrawerLoading(true);
      try {
        const rows = await api.listTickets(mode);
        setDrawerTickets(rows);
        if (mode === 'OPEN') setOpenTickets(rows);
      } catch (err) {
        if (!onFatal(err)) setDrawerError(err);
      } finally {
        setDrawerLoading(false);
      }
    },
    [api, onFatal],
  );

  const resume = useCallback(
    async (t: Ticket) => {
      setDrawer(null);
      try {
        const fresh = await api.getTicket(t.id);
        if (fresh.status !== 'OPEN') {
          setNotice({ severity: 'warning', text: `Adisyon #${fresh.number} artık açık değil.` });
          void loadOpen();
          return;
        }
        ticket.switchTo(fresh);
        setSelectedLineId(null);
      } catch (err) {
        fail(err);
      }
    },
    [api, ticket, fail, loadOpen],
  );

  const saveCustomer = useCallback(async (customer: string | null) => {
    await send({ type: 'SET_CUSTOMER', customer }).catch((err) => {
      if (onFatal(err)) return;
      throw err;
    });
  }, [send, onFatal]);

  // ---- Klavye ----
  const dialogOpen = !!payMethod || !!paid || customerOpen || confirmClear || !!drawer || !!choice || !!noteLine || !!kg || multDialog || guestOpen || waiterOpen || stockOpen || !!detail;
  useBarcode(scan, !dialogOpen && !!pkg);

  const clearMultiplier = useCallback(() => {
    multRef.current = null;
    setMultiplier(null);
    setMultDraft('');
  }, [setMultDraft]);
  const commitMultiplier = useCallback((text: string) => {
    const m = parseMultiplier(text);
    if (m === null) {
      setMultDraft('');
      setNotice({ severity: 'warning', text: 'Adet 1 ile 9999 arasında olmalı (kg için en çok 3 ondalık).' });
      return;
    }
    multRef.current = m;
    setMultiplier(m);
    setMultDraft('');
  }, [setMultDraft]);

  const backToFloor = useMemo(() => (onFloor && settings.tableSales ? () => void lease.release().then(onFloor) : undefined), [onFloor, settings.tableSales, lease]);
  const keyState = useRef({ dialogOpen, selectedLineId, lines, methods, openPay, changeQty, removeLine, unitOf, editKg, multiplier, commitMultiplier, clearMultiplier, setMultDraft, onFloor: backToFloor });
  keyState.current = { dialogOpen, selectedLineId, lines, methods, openPay, changeQty, removeLine, unitOf, editKg, multiplier, commitMultiplier, clearMultiplier, setMultDraft, onFloor: backToFloor };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if (s.dialogOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === 'Escape' && s.onFloor) {
        e.preventDefault();
        s.onFloor();
        return;
      }
      // D1-10: yöntem kısayolları (F1–F12, F2 arama); verilmemişse F8 nakit, F9 kart.
      if (/^F([1-9]|1[0-2])$/.test(e.key)) {
        const m = methodForKey(s.methods, e.key);
        if (m) {
          e.preventDefault();
          s.openPay(m);
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      // Toplu kalem: rakamlar yazılır, × ya da * ile çarpan olur, Esc iptal eder.
      // Barkod okuyucunun rakamları da buraya düşer; okuma bitince (scan) taslak silinir.
      const draft = draftRef.current;
      if (/^[0-9]$/.test(e.key) || ((e.key === ',' || e.key === '.') && draft && !/[.,]/.test(draft))) {
        if (draft.length < 8) s.setMultDraft(draft + e.key);
        return;
      }
      if ((e.key === '*' || e.key === 'x' || e.key === 'X' || e.key === '×') && draft) {
        e.preventDefault();
        s.commitMultiplier(draft);
        return;
      }
      if (e.key === 'Backspace' && draft) {
        e.preventDefault();
        s.setMultDraft(draft.slice(0, -1));
        return;
      }
      if (e.key === 'Escape' && (draft || s.multiplier !== null)) {
        e.preventDefault();
        s.clearMultiplier();
        return;
      }
      if (!s.selectedLineId) return;
      const line = s.lines.find((l) => l.id === s.selectedLineId);
      if (!line) return;
      const isKg = s.unitOf(line) === 'KG';
      if ((e.key === '+' || e.key === 'Add' || e.key === '-' || e.key === 'Subtract') && isKg) s.editKg(line);
      else if (e.key === '+' || e.key === 'Add') s.changeQty(line, 1);
      else if (e.key === '-' || e.key === 'Subtract') s.changeQty(line, -1);
      else if (e.key === 'Delete') s.removeLine(line);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Box sx={{ height: '100dvh', display: 'grid', gridTemplateRows: 'auto 1fr', gridTemplateColumns: 'minmax(0,1fr)', bgcolor: ds.bg, color: ds.ink, overflow: 'hidden' }}>
      <PosShellContext.Provider value={shell}>
      <TopBar
        branchName={terminal.branchName}
        terminalName={terminal.name}
        staffName={session.staff.name}
        staffInitials={session.staff.initials}
        openCount={openCount}
        online={online}
        onOpenTickets={() => void showDrawer('OPEN')}
        onRecent={() => void showDrawer('RECENT')}
        onLock={onLock}
        modeLabel={tableMode ? 'Masa' : 'Hızlı satış'}
        liveStatus={live?.status}
        onFloor={backToFloor}
        onStockOut={cfg?.can?.stockOut ? () => setStockOpen(true) : undefined}
      />
      </PosShellContext.Provider>
      <Box
        component="main"
        sx={{
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '176px minmax(0,1fr) 360px', lg: '208px minmax(0,1fr) 420px' },
          gridTemplateRows: { xs: 'auto minmax(0,1fr) auto', md: 'minmax(0,1fr)' },
        }}
      >
        <CategoryRail
          categories={nav.roots}
          colors={colors}
          value={query ? ALL : category}
          onChange={(id) => {
            setCategory(id);
            setSub(null);
            setQuery('');
          }}
        />
        <CatalogPane
          items={visible}
          allItems={items}
          colors={colors}
          categoryNames={categoryNames}
          query={query}
          onQuery={setQuery}
          onAdd={addItem}
          onSearchEnter={searchEnter}
          searchRef={searchRef}
          inTicket={inTicket}
          loading={pkgLoading}
          error={pkgError}
          nav={nav}
          category={category}
          sub={sub}
          onSub={setSub}
          multiplier={multiplier}
          multiplierDraft={multDraft}
          onClearMultiplier={clearMultiplier}
          onOpenMultiplier={() => setMultDialog(true)}
          onDetail={openDetail}
        />
        <TicketPanel
          ticket={view}
          methods={methods}
          selectedLineId={selectedLineId}
          onSelectLine={setSelectedLineId}
          onQuantity={changeQty}
          onRemove={removeLine}
          onEdit={editLine}
          onNote={(l) => {
            setNoteError(null);
            setNoteLine(l);
          }}
          isEditable={isEditable}
          unitOf={unitOf}
          onEditQuantity={editKg}
          onPay={openPay}
          onCustomer={() => setCustomerOpen(true)}
          onHold={hold}
          onClear={() => (lines.length ? setConfirmClear(true) : void clear())}
          busy={ticket.busy}
          readOnly={readOnly}
          canPay={payAllowed}
          title={tableMode && ticket.server ? `${ticket.server.tableName ?? 'Masa'} · #${ticket.server.number}` : undefined}
          context={
            <>
              {lease.readOnly && (
                <LockBanner reason={lease.readOnly} canTakeover={!!cfg?.can?.takeover} busy={lease.takingOver} onTakeover={() => void lease.takeover().catch(fail)} onRetry={() => void lease.retry()} />
              )}
              {tableMode && ticket.server && (
                <TableContext
                  ticket={ticket.server}
                  readOnly={readOnly}
                  showWaiter
                  sinceText={durationText(minutesSince(ticket.server.openedAt, Date.now()))}
                  onGuests={() => {
                    setGuestError(null);
                    setGuestOpen(true);
                  }}
                  onWaiter={() => {
                    setWaiterError(null);
                    setWaiterOpen(true);
                  }}
                />
              )}
            </>
          }
          footer={
            tableMode ? (
              <TableFooter
                busy={ticket.busy}
                readOnly={readOnly}
                billRequested={!!ticket.server?.billRequestedAt}
                hasLines={lines.length > 0}
                canClear={!!ticket.server}
                afterOrder={settings.afterOrder}
                onBill={requestBill}
                onSave={() => void saveAndLeave()}
                onClear={() => (lines.length ? setConfirmClear(true) : void clear())}
              />
            ) : undefined
          }
        />
      </Box>

      {choice &&
        (choice.item.kind === 'SET' ? (
          <SetMenuDialog
            key={choice.seq}
            item={choice.item}
            groups={groupMap}
            notePresets={notePresets}
            mode={choice.mode}
            initial={editInitial ? { selection: editInitial.set, note: editInitial.note, quantity: editInitial.quantity } : choice.mode === 'add' && choice.quantity ? { quantity: choice.quantity } : undefined}
            lastChoice={lastChoice}
            busy={choiceBusy}
            error={choiceError}
            keepOpen={keepOpen}
            onKeepOpen={setKeepOpen}
            flash={choice.mode === 'add' ? choice.flash : null}
            onClose={closeChoice}
            onSubmit={(r) => void submitChoice(r)}
          />
        ) : (
          <OptionDialog
            key={choice.seq}
            item={choice.item}
            groups={groupMap}
            notePresets={notePresets}
            mode={choice.mode}
            initial={editInitial ? { selection: editInitial.options, note: editInitial.note, quantity: editInitial.quantity } : choice.mode === 'add' && choice.quantity ? { quantity: choice.quantity } : undefined}
            lastChoice={lastChoice}
            busy={choiceBusy}
            error={choiceError}
            keepOpen={keepOpen}
            onKeepOpen={setKeepOpen}
            flash={choice.mode === 'add' ? choice.flash : null}
            onClose={closeChoice}
            onSubmit={(r) => void submitChoice(r)}
          />
        ))}
      {kg && (
        <KgDialog
          key={kg.mode === 'edit' ? kg.line.id : kg.item.id}
          item={kg.item}
          mode={kg.mode}
          initial={kg.mode === 'edit' ? kg.line.quantity : undefined}
          busy={kgBusy}
          error={kgError}
          onClose={() => setKg(null)}
          onSubmit={(q) => void submitKg(q)}
        />
      )}
      {multDialog && (
        <MultiplierDialog
          initial={multDraft || (multiplier !== null ? String(multiplier).replace('.', ',') : '')}
          onClose={() => setMultDialog(false)}
          onSubmit={(m) => {
            multRef.current = m;
            setMultiplier(m);
            setMultDraft('');
            setMultDialog(false);
          }}
        />
      )}
      {detail && (
        <DetailAddDialog
          key={detail.item.id}
          item={detail.item}
          presets={notePresets}
          initialQuantity={detail.quantity}
          busy={detailBusy}
          error={detailError}
          onClose={() => setDetail(null)}
          onSubmit={(v) => void submitDetail(v)}
        />
      )}
      {noteLine && (
        <NoteDialog
          lineName={noteLine.name}
          initial={noteLine.note}
          presets={notePresets}
          busy={noteBusy}
          error={noteError}
          onClose={() => setNoteLine(null)}
          onSave={(n) => void saveNote(n)}
        />
      )}
      <PaymentDialog method={payMethod} total={ticket.server?.total ?? 0} onClose={cancelPay} onConfirm={confirmPay} />
      <GuestDialog
        open={guestOpen}
        title="Kişi sayısı ve müşteri"
        askGuests
        guestsRequired={settings.guestCountRequired}
        askName={settings.askCustomerName || !!ticket.server?.customerName}
        initial={{ guestCount: ticket.server?.guestCount ?? null, customerName: ticket.server?.customerName ?? null }}
        busy={guestBusy}
        error={guestError}
        submitLabel="Kaydet"
        onClose={() => setGuestOpen(false)}
        onSubmit={(v) => void saveGuests(v)}
      />
      <WaiterDialog
        open={waiterOpen}
        staff={cfg?.can?.assignWaiter ? staff : staff.filter((s) => s.membershipId === session.staff.membershipId)}
        current={ticket.server?.waiterMembershipId ?? null}
        busy={waiterBusy}
        error={waiterError}
        onClose={() => setWaiterOpen(false)}
        onPick={(id) => void pickWaiter(id)}
      />
      {cfg?.can?.stockOut && <StockOutDialog open={stockOpen} pkg={pkg} onClose={() => setStockOpen(false)} onToggle={toggleStockOut} />}
      <PaidScreen ticket={paid} onNew={newSale} />
      <CustomerDialog open={customerOpen} current={view?.customerLabel ?? null} onClose={() => setCustomerOpen(false)} onSave={saveCustomer} />
      <TicketsDrawer
        mode={drawer}
        tickets={drawerTickets}
        loading={drawerLoading}
        error={drawerError}
        activeId={activeId}
        now={now}
        onClose={() => setDrawer(null)}
        onResume={(t) => void resume(t)}
      />
      <Dialog open={confirmClear} onClose={() => setConfirmClear(false)} aria-labelledby="pos-clear-title">
        <DialogTitle id="pos-clear-title" fontWeight={700}>
          Adisyon temizlensin mi?
        </DialogTitle>
        <DialogContent>Tüm kalemler çıkarılır ve adisyon iptal edilir. Bu işlem kayda geçer.</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmClear(false)}>Vazgeç</Button>
          <Button color="error" variant="contained" onClick={() => void clear()} autoFocus>
            Temizle
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={!!notice} autoHideDuration={notice?.severity === 'error' ? 8000 : 4000} onClose={(_, r) => r !== 'clickaway' && setNotice(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        {notice ? (
          <Alert severity={notice.severity} variant="filled" onClose={() => setNotice(null)} sx={{ minWidth: 320, fontSize: 15 }}>
            {notice.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
