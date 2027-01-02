import { tmpOwner } from './offline/outbox';
import { lineUnchanged } from './offline/rebase';
import { CashWarning } from './drawer/CashWarning';
import { ItemCurrency } from './itemCurrency';
import { useLegacyMenu } from './useLegacyMenu';
import { touchKeyboardDevice } from './keyboardPolicy';
import { fmtMoney, fmtRecordedMoney } from '../../lib/format';
import { lineNet } from './TicketOpsView';
import { FiscalBadge, FiscalTools } from './FiscalTools';
/**
 * Satış ekranı: üst çubuk, kategoriler, ürün ızgarası, adisyon. Hızlı
 * (masasız) satışta ve POS-3 ile masadaki adisyonda aynı ekran kullanılır.
 * Sunucu her zaman esastır; ekran bekleyen komutları iyimser gösterir.
 * POS-3: düzenleme kirası (başkası düzenliyorsa salt okunur + devral),
 * canlı akıştan adisyon ve paket tazeleme, sipariş terminalinde ödeme yok.
 */
import { useMediaQuery } from '@mui/material';
import { TerminalTools, type Tool } from './TerminalTools';
import { SaleScanner, useMarketScan } from './SaleScanner';
import { localize, useLanguage, useSharedText } from './terminalLanguage';
import AddIcon from '@mui/icons-material/Add';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Snackbar, Tooltip, Typography } from '@mui/material';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useDs } from '../../design/ds';
import { notesForMenuItem } from '../../lib/noteScope';
import { type SaleItem, type StaffSession, type TerminalHome, type Ticket, type TicketCommand, type TicketResult, type UnitSelection } from '../../lib/pos';
import { assistantDestination, PanelMember } from './assistantAccess';
import { lockedByOther, canTakePayment, DEFAULT_SETTINGS, durationText, minutesSince, type TerminalSettings } from '../../lib/posFloor';
import { errorCode } from '../../lib/posTicketOps';
import { OPEN_PAGE_SIZE, readOpenTickets, watchOpenTickets } from './openTickets';
import { type LiveHub } from './floorHooks';
import { footerButtonSx, LockBanner, TableContext } from './TableContext';
import { guestMode, type TableInfo } from './guestMix';
import { GuestDialog, WaiterDialog } from './TableDialogs';
import { StockOutDialog } from './StockOutDialog';
import type { StockOutReason } from '../../lib/stockOutReasons';
import { lockedReason, useLease } from './useLease';
import {
  defaultOptionSelection,
  itemGroups,
  optionSelectionFromPicks,
  localizeGroups,
  localizeSlots,
  type OptionSelection,
  toggleOption,
  NEEDS_CHOICE_CODES,
  needsDialog,
  optionSelectionFromChildren,
  readKeepOpenPref,
  readLastChoice,
  type SelectionPayload,
  setSelectionFromChildren,
  writeKeepOpen,
  writeLastChoice,
} from '../../lib/posOptions';
import { ProductInfo } from './ProductInfo';
import { ALL, BEST_SELLERS, bestSellers, bestMatch, CatalogPane, CatalogSearch, catalogNav, CategoryRail, FAVORITES, filterItems, matchesBarcode, navDescendants } from './CatalogPane';
import { CustomItemDialog } from './CustomItemDialog';
import { ProductPackages } from './ProductPackages';
import { CustomerDialog } from './CustomerDialog';
import { canReviewPrices, useClock, useIdleHold, type useTerminalMenus } from './hooks';
import { DetailAddDialog } from './DetailAddDialog';
import { ConnectionIndicator } from './ConnectionIndicator';
import { ticketLabel } from './offline/labels';
import { checkOfflineMove, offlineMoveRoute, pendingTableId } from './offline/tableMove';
import { moneyRoute, prepareMoney } from './offline/moneyAccess';
import { offlineWaiterRoute, waiterChoices } from './offline/waiter';
import { useOffline } from './offline/OfflineContext';
import { KITCHEN_SENT_TEXT, kitchenSend } from './offline/kitchenGuard';
import { localPrintReady, printedAtTill } from './offline/localPrint';
import { NoteDialog } from './NoteEditor';
import { droppedNotesText } from './droppedNotes';
import { OptionDialog } from './OptionDialog';
import { PaidScreen } from './PaymentDialog';
import { amountsOf, lastChange } from './payment/paymentModel';
import { usePayments } from './payment/usePayments';
import { isRetryable, canReadSnapshot, conflictTicket, newOpId, type PosApi } from './posApi';
import { entryQuantity, MAX_ENTRY, KgDialog, MultiplierDialog } from './QuantityDialogs';
import { SetMenuDialog } from './SetMenuDialog';
import { branchClock } from './saleHours';
import { saleSuggestions } from './saleSuggestions';
import { useReward } from './rewardHint';
import { addRound, lastRound, type Round } from './repeatRound';
import { leftText, parseTypedOrder, type TypedRow } from '../../lib/typedOrder';
import { closedItem } from './saleHours';
import { TypedOrderPanel } from './TypedOrderPanel';
import { useBirthday } from './birthdayHint';
import { usualRounds, useUsual } from './usualItems';
import { TicketPanel } from './TicketPanel';
import { type DrawerMode, keepLatest, ticketSearchMatch, TicketsDrawer } from './TicketsDrawer';
import { OpsRetry } from './OpsRetry';
import { TopBar } from './TopBar';
import { PosShellContext, shellNav, usePosShell } from './PosShell';
import { applyOptimistic, isOpenQuickSale, sameChoices, type ViewLine } from './ticketModel';
import { usePosBarHeight } from './usePosBarHeight';
import { ambiguousMultiplier, quantityText } from '../../lib/posCatalog';
import { isEditableTarget, SCAN_GAP_MS, useBarcode } from './useBarcode';
import { type BoardingPass, flightText, isBoardingPass, readBoardingPass } from '../../lib/boardingPass';
import { BoardingPassDialog } from './BoardingPassDialog';
import FlightTakeoffOutlinedIcon from '@mui/icons-material/FlightTakeoffOutlined';
import { SaleCamera } from './SaleCamera';
import { useTicket } from './useTicket';
import { type BarcodeChoice, BarcodeChoiceDialog, barcodeCandidatesOf } from './BarcodeChoiceDialog';
import type { BarcodeCandidate } from '../../lib/pos';
import { ClosedBanner } from './TicketOpsView';
import { DailyLimitDialog } from './DailyLimitDialog';
import { useTicketOps } from './useTicketOps';

type Notice = { severity: 'error' | 'warning' | 'success' | 'info'; text: string; sticky?: boolean; reviewOpId?: string };
/** Seçim penceresi: yeni kalem ya da adisyondaki kalemin düzenlenmesi. */
type ChoiceDialog = { mode: 'add'; item: SaleItem; seq: number; quantity?: number; flash?: string; selection?: OptionSelection; note?: string; /** Yazarak siparişteki satırın yazısı: eklenince kutudan silinir. */ typed?: string; /** POS-4: açık fiyatlı ürünün girilen fiyatı. */ unitPrice?: number } | { mode: 'edit'; ticketId: string; item: SaleItem; line: ViewLine; seq: number };
/** Kg miktar penceresi: yeni kalem ya da kalemin miktarı. */
type KgState = { mode: 'add'; item: SaleItem; unitPrice?: number; note?: string; typed?: string } | { mode: 'edit'; item: SaleItem; line: ViewLine };
type ChoiceResult = SelectionPayload & { note: string | null; quantity: number; units?: UnitSelection[] };

let dialogSeq = 0;

/** Adisyon yokken kalem listesi: her çizimde yeni dizi olmasın (ürün ızgarası `memo`su için). */
const NO_LINES: ViewLine[] = [];

/** Fiyat penceresi için yer tutucu ürün (pakette bulunamayan açık fiyatlı ürün). */
const EMPTY_ITEM: SaleItem = { id: '', categoryId: null, name: '', code: null, barcode: null, price: 0, taxRateBp: 0, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] };

import { KitchenTools, useKitchenTicket, useStationEvents } from './kds/TerminalKitchen';

import { locateTable, tableArea, ticketPrices, ticketRates, ticketRules } from './ticketPrices';

export function SaleScreen({
  floor,
  refreshFloor,
  opsState,
  menus,
  initialTool,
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
  moveFrom,
  onFloor,
  onFloorNotice,
  onPinRestoreNotice,
  onRefundDone,
  onOccupied,
  onTableTicket,
}: {
  floor?: import('../../lib/posFloor').FloorView | null;
  refreshFloor?(): Promise<void>;
  opsState: import('./opsHooks').OpsState;
  menus: ReturnType<typeof useTerminalMenus>;
  onOccupied?(value: boolean): void;
  /** Ekrandaki masa adisyonu (yoksa null): sayfa yenilenince adresten aynı masaya dönülür. */
  onTableTicket?(id: string | null): void;
  initialTool?: Tool;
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
  moveFrom?: string;
  /** Masa planına dön (masalı satış açıksa). */
  onFloor?(): void;
  /** Masa planına dönerken kaybolmaması gereken sonuç (iade tutarı, verilecek nakit). */
  onFloorNotice?(n: Notice): void;
  onPinRestoreNotice?(message: string): void;
  /** Bu ekrandan iade yapıldı, onaya gönderildi ya da adisyon yeniden açıldı. */
  onRefundDone?(): void;
}) {
  const settings = cfg?.settings ?? DEFAULT_SETTINGS;
  const role = cfg?.role ?? 'CASHIER';
  const payAllowed = canTakePayment(role);
  const liveHub = useMemo<LiveHub>(() => live ?? { status: 'polling', subscribe: () => () => undefined }, [live]);
  const ds = useDs();
  const off = useOffline();
  const rt = off.rt;
  const online = !off.offline;
  const now = useClock(30_000);
  const [place, setPlace] = useState({ tableId: initialTicket?.tableId ?? null, typeName: initialTicket?.typeName ?? null });
  const [unknownHubType, setUnknownHubType] = useState(!!initialTicket?.hubTypeUnknown);
  const tablePrices = !!place.tableId;
  const { pkg: verifiedMenu, menuReady, error: pkgError, loading: pkgLoading, refresh: refreshPkg } = tablePrices ? menus.table : menus.quick;
  const legacy = useLegacyMenu(terminal.id, tablePrices ? 'DINE_IN' : 'TAKEAWAY',
    !verifiedMenu && rt.policy.enabled && canReviewPrices(pkgError, off.offline));
  const baseMenu = verifiedMenu ?? legacy.pkg;
  const areaId = useMemo(() => tableArea(floor, place.tableId), [floor, place.tableId]);
  const unknownArea = tablePrices && !!baseMenu?.areaPrices?.length && !areaId;
  const unknownTypePrice = unknownHubType && !!baseMenu?.typePrices?.length;
  const pkg = useMemo(() => {
    if (!baseMenu || unknownArea || unknownTypePrice) return null;
    const priced = ticketPrices(baseMenu, areaId, place.typeName);
    const menus = priced.centerMenus;
    // Bölümün boş listesi de bir karardır. Cihaz kısıtlarını yeniden uygulama.
    const closed = new Set(menus?.areas.find(a => a.areaId === areaId)?.categoryIds ?? menus?.terminal);
    if (!closed.size) return priced;
    // Eski menü paketlerinde yalnız üst kategori ve doğrudan çocukları bulunabilir.
    // Set'e eklenen alt dallar da işlenir, döngü varsa aynı kimlik tekrar eklenmez.
    const children = new Map<string, string[]>();
    for (const category of priced.categories) {
      if (!category.parentId) continue;
      const ids = children.get(category.parentId) ?? [];
      ids.push(category.id);
      children.set(category.parentId, ids);
    }
    for (const id of closed) {
      for (const child of children.get(id) ?? []) closed.add(child);
    }
    return { ...priced, items: priced.items.map(item => item.categoryId && closed.has(item.categoryId)
      ? { ...item, centerClosed: true } : item) };
  }, [baseMenu, unknownArea, unknownTypePrice, areaId, place.typeName]);
  const narrow = useMediaQuery('(max-width:599px)');
  const wide = useMediaQuery('(min-width:900px)');
  const phone = settings.layout === 'PHONE' || (settings.layout === 'AUTO' && narrow);
  const saleBar = usePosBarHeight('--pos-sale-bar', phone);
  const [receipt, setReceipt] = useState(false);
  const sendHintId = useId();
  const [pendingLines, setPendingLines] = useState<string[]>([]);
  const { t: tr, language } = useLanguage();
  const shared = useSharedText();
  const items = useMemo(() => {
    const list = localize(pkg?.items ?? [], language).map((item) =>
      localizeSlots(item.isPackage ? { ...item, saleUnit: 'PIECE' as const } : item, language));
    return settings.showImages === false ? list.map(item => ({ ...item, imageUrl: null })) : list;
  }, [pkg, language, settings.showImages]);
  const categories = useMemo(() => localize(pkg?.categories ?? [], language), [pkg, language]);
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const nav = useMemo(() => catalogNav(categories), [categories]);
  const colors = nav.colors;
  const topItems = useMemo(() => bestSellers(pkg?.topSellingItemIds, itemMap, nav.hidden),
    [pkg?.topSellingItemIds, itemMap, nav.hidden]);
  // M33: favori ürün varsa "Favoriler" sekmesi.
  const hasFavorites = useMemo(() => items.some((i) => i.favorite), [items]);
  const categoryNames = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const allMethods = useMemo(() => pkg?.paymentMethods ?? [], [pkg]);
  const groupMap = useMemo(() => new Map(localizeGroups(pkg?.optionGroups ?? [], language).map((g) => [g.id, g])), [pkg, language]);
  const notePresets = useMemo(() => pkg?.notePresets ?? [], [pkg]);
  // u-sadakat-qr 9: kapsamlı not yalnız kendi ürün/kategorisinde; adisyon geneli notunda kapsamsızlar.
  const notesFor = useCallback((menuItemId: string | null | undefined) =>
    notesForMenuItem(notePresets, items, categories, menuItemId), [notePresets, items, categories]);
  const ticketNotes = useMemo(() => notesFor(null), [notesFor]);
  useEffect(() => rt.setItemNames(items), [rt, items]);

  // POS-4b: ADD_ITEM yanıtında ürünü kapsayan elle kampanyalar varsa "Kampanya seçiniz" (bkz. opsCtl.offerCampaigns).
  const onResultRef = useRef<(cmd: TicketCommand, res: TicketResult) => void>(() => undefined);
  const ticketOpts = useMemo(() => ({ currency: pkg?.terminal?.currency, timezone: pkg?.terminal?.timezone, ...(retryDelays ? { retryDelays } : {}), onResult: (cmd: TicketCommand, res: TicketResult) => onResultRef.current(cmd, res), onLocalPrint: (text: string) => setNotice({ severity: 'warning', text }) }), [retryDelays, pkg?.terminal?.timezone, pkg?.terminal?.currency]);
  const catalog = useMemo(() => {
    if (!baseMenu) return undefined;
    const translated = (source: typeof baseMenu) => ({ ...source,
      items: localize(source.items, language).map(item => localizeSlots(item, language)),
      optionGroups: localizeGroups(source.optionGroups, language),
    });
    const menu = translated(baseMenu);
    const other = tablePrices ? menus.quick.pkg : menus.table.pkg;
    return { areaId, menu, locate: (id: string) => locateTable(floor, id),
      byChannel: (table: boolean) => table === tablePrices ? menu : other ? translated(other) : undefined };
  }, [baseMenu, areaId, language, tablePrices, floor, menus.quick.pkg, menus.table.pkg]);
  const ticket = useTicket(api, itemMap, ticketOpts, groupMap, initialTicket, catalog);
  // Geçici sunucu hatasında sonucu belirsiz ödemeyi yerel ödeme gibi kaydetme.
  const directServer = opsState.canRetry && online && rt.hub.route !== 'hub' && !ticket.queued && !ticket.server?.localOnly;
  const restricted = opsState.paymentRestrictions;
  const waitingForAccess = restricted == null;
  const methods = useMemo(() => {
    if (waitingForAccess) return [];
    if (!restricted?.length) return allMethods;
    const closed = new Set(restricted);
    return allMethods.filter(m => !closed.has(m.id));
  }, [allMethods, restricted, waitingForAccess]);
  const view = ticket.view;
  const rules = ticketRules(baseMenu, settings, areaId, view?.centerRules);
  const lines = view?.lines ?? NO_LINES;

  // POS-10a: sayfa yenilenince (ya da kesikken yeniden açılınca) yarım kalan hızlı satış adisyonu geri gelir.
  // Yalnız masasız hızlı satış saklanır: masadan çıkıp Hızlı satış'a basınca masanın adisyonu açılmaz.
  const visibleCached = useCallback((items: Ticket[]) =>
    rt.snapshots.visibleCached(terminal.id, session.staff.membershipId, items.map(t => rt.withWaiter(t))),
  [rt, terminal.id, session.staff.membershipId]);
  const activeKey = `ik.pos.active.${terminal.id}`;
  const isQuick = (t: Ticket | null | undefined): t is Ticket =>
    !!t && isOpenQuickSale(t) && (!t.terminalName || t.terminalName === terminal.name) &&
    !(t as { fromHub?: true }).fromHub && !rt.outbox.closedTickets().has(t.id);
  const restored = useRef(false);
  const restoringId = useRef<string | null>(null);
  const occupiedRef = useRef(false);
  occupiedRef.current = !!(ticket.server ?? view);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    // Kullanıcı hızlı satış seçtiğinde önceki masayı geri yükleme.
    if (initialTicket) return;
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(activeKey);
    } catch {
      id = null;
    }
    if (!id) return;
    const want = id;
    restoringId.current = want;
    void (async () => {
      await rt.waitForTicketHistory();
      if (restoringId.current !== want) return;
      const open = rt.outbox.entries().find((e) => e.ticketId === want && e.kind === 'OPEN');
      let known: Ticket | null = null;
      let confirmed = false;
      if (open) known = rt.localTicket(open);
      else if (rt.offline) known = await rt.latestCachedTicket(want, undefined, { requireListed: true });
      else {
        // Yerel kayıt eksik ya da eski olabilir. Açık listeyi beklemeden bu satışı doğrula.
        try {
          known = await api.getTicket(want);
          confirmed = true;
        } catch (err) {
          if (onFatal(err)) return;
          // İstek beklerken başka sekme bu hesabı devretmiş olabilir. Son kaydı şimdi oku.
          known = isRetryable(err) ? await rt.latestCachedTicket(want, undefined, { requireListed: true }) : null;
        }
      }
      if (known && !confirmed && !(await visibleCached([known])).length) known = null;
      if (restoringId.current !== want) return;
      if (isQuick(known)) {
        if (known.id === want && !occupiedRef.current && sessionStorage.getItem(activeKey) === want) ticket.switchTo(known);
      } else if (sessionStorage.getItem(activeKey) === want) sessionStorage.removeItem(activeKey);
    })().catch(() => undefined);
    // yalnız açılışta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const activeTicketId = ticket.server?.id ?? null;
  const locationTicket = view ?? ticket.server;
  const quickId = isQuick(locationTicket) ? locationTicket.id : null;
  const tableTicketId = locationTicket?.tableId ? locationTicket.id : null;
  const lastQuick = useRef<string | null>(null);
  useEffect(() => {
    try {
      if (quickId) sessionStorage.setItem(activeKey, quickId);
      // Bitirilen, bekletilen ya da masaya aktarılan hızlı satışın kaydı silinir; masaya bakmak yarım satışın kaydını silmez.
      else if (sessionStorage.getItem(activeKey) === (activeTicketId ?? lastQuick.current)) sessionStorage.removeItem(activeKey);
    } catch {
      /* depolama kapalı */
    }
    lastQuick.current = quickId;
  }, [activeTicketId, quickId, activeKey]);
  useEffect(() => onTableTicket?.(tableTicketId), [tableTicketId, onTableTicket]);

  // ---- POS-3: masadan açılan adisyon, düzenleme kirası, canlı tazeleme ----
  // POS-10a: sunucuya henüz ulaşmamış (çevrimdışı açılmış) adisyonda kira yok.
  const lease = useLease(api, ticket.server?.localOnly ? null : ticket.server, liveHub, { terminalId: terminal.id, onTicket: ticket.adopt, onFatal });
  // POS-4: birleştirilmiş ya da iptal edilmiş adisyon salt okunur açılır.
  const closed = !!ticket.server && ticket.server.status !== 'OPEN' && ticket.server.status !== 'PAID';
  const [sending, setSending] = useState(false);
  const [leave, setLeave] = useState<{ next(): void; id: string; version: number; asked: boolean }>();
  const [unpaid, setUnpaid] = useState<{ next(): void; id: string; sent?: true }>();
  const movePending = !!activeTicketId && rt.hub.movePending(activeTicketId);
  const readOnly = !!lease.readOnly || closed || movePending;
  const basket = lines.filter(l => l.sent === false || ((l.pending || l.queued) && !l.sent));
  const warnOnExit = !!basket.length && !readOnly && !sending && ticket.server?.status === 'OPEN';
  useEffect(() => {
    if (!warnOnExit) return;
    // Tarayıcı kendi uyarısını gösterir. Buradan sipariş veya iptal gönderilmez.
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [warnOnExit]);
  const heldLines = (course: number) => lines.filter(line => kitchen?.lines.some(k =>
    k.course === course && k.status === 'HELD' && (k.parentLineId || k.lineId) === line.id));
  const refreshing = useRef('');
  const serverRef = useRef(ticket.server);
  serverRef.current = ticket.server;
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);
  // Geç gelen yanıt, kapanmış ekranda ya da başka adisyona geçilmişken yönlendirme yapmasın.
  const stillOn = (id: string) => openRef.current && serverRef.current?.id === id;
  const busyRef = useRef(ticket.busy);
  busyRef.current = ticket.busy;
  useEffect(
    () =>
      liveHub.subscribe((e) => {
        const cur = serverRef.current;
        if (!cur || cur.localOnly) return;
        // Başka bir terminal bu adisyonu değiştirdi (ya da bağlantı yeniden kuruldu): güncel hal okunur.
        if ((e.type === 'ticket' && e.ticketId === cur.id && (e.version ?? 0) > cur.version) || e.type === 'reconnected') {
          if (busyRef.current) return;
          const key = cur.id + ':' + e.version;
          if (refreshing.current === key) return;
          refreshing.current = key;
          api.getTicket(cur.id).then(fresh => {
            if (serverRef.current?.id === fresh.id && fresh.version > serverRef.current.version) ticket.adopt(fresh);
          }, () => undefined).finally(() => { if (refreshing.current === key) refreshing.current = ''; });
        }
      }),
    [liveHub, api, ticket.adopt],
  );
  const tableMode = !!locationTicket?.tableId;
  // Bekleyen hesaba geçişte eski kanalın fiyatlarıyla bir kare bile gösterme.
  const tableId = locationTicket?.tableId ?? null;
  const typeName = (view ?? ticket.server)?.typeName ?? null;
  if (place.tableId !== tableId || place.typeName !== typeName) setPlace({ tableId, typeName });
  if (unknownHubType !== !!ticket.server?.hubTypeUnknown) setUnknownHubType(!!ticket.server?.hubTypeUnknown);
  const occupied = ticket.busy || (ticket.server?.status === 'OPEN' && !!lines.length);
  useEffect(() => { onOccupied?.(occupied); }, [occupied, onOccupied]);
  const [guestOpen, setGuestOpen] = useState<boolean | 'name' | { remove: string }>(false);
  const removing = typeof guestOpen === 'object';
  const naming = guestOpen === 'name' || removing;
  const allowName = settings.namedTickets !== false || !!view?.tableId;
  const canName = (!view || isOpenQuickSale(view)) && (allowName || !!view?.customerName);
  const validNameAction = canName && (removing ? !allowName && guestOpen.remove === view?.customerName : allowName);
  const [guestBusy, setGuestBusy] = useState(false);
  const nameTarget = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (naming && !guestBusy && (!validNameAction || readOnly || activeTicketId !== nameTarget.current)) setGuestOpen(false);
  }, [naming, guestBusy, validNameAction, readOnly, activeTicketId]);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [waiterOpen, setWaiterOpen] = useState(false);
  const [waiterBusy, setWaiterBusy] = useState(false);
  const [waiterError, setWaiterError] = useState<string | null>(null);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);

  const [categoryState, setCategory] = useState<string>(ALL);
  // Favoriler boşalınca sekme kalkar; seçim "Tümü"ne döner.
  const category = (categoryState === FAVORITES && !hasFavorites)
    || (categoryState === BEST_SELLERS && !topItems.length) ? ALL : categoryState;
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
  const measurement = lines.find(line => line.id === selectedLineId)?.measuredKg;
  const [paid, setPaid] = useState<Ticket | null>(null);
  const [afterChange, setAfterChange] = useState<'QUICK' | 'TABLES'>();
  const station = useStationEvents();
  const [kitchenOpen, setKitchenOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [packageCustomer, setPackageCustomer] = useState<string | null>(null);
  const [customerOpen, setCustomerOpen] = useState(false);
  useEffect(() => { setPackageOpen(false); setPackageCustomer(null); setCustomerOpen(false); }, [ticket.server?.id, session.staff.membershipId]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [drawer, setDrawerMode] = useState<DrawerMode | null>(null);
  // Aynı görünüm yeniden açılsa bile eski isteğin sonucu yeni listeye ait değildir.
  const drawerRequest = useRef(0);
  const setDrawer = useCallback((mode: DrawerMode | null) => {
    drawerRequest.current += 1;
    setDrawerMode(mode);
  }, []);
  useEffect(() => () => { drawerRequest.current += 1; }, []);
  const [transferred, setTransferred] = useState<ReadonlySet<string>>(() => new Set());
  const [canPage, setCanPage] = useState(false);
  const [drawerTickets, setDrawerTickets] = useState<Ticket[] | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<unknown>(null);
  const openRead = useRef({ asked: 0, shown: 0 });
  const openingId = useRef<string | null>(null);
  const resumeRequest = useRef(0);
  const [opening, setOpening] = useState<string | null>(null);
  const [openTickets, setOpenTickets] = useState<Ticket[]>([]);
  const [openCountLimited, setOpenCountLimited] = useState(false);
  // Aynı metin peş peşe gelse de her bildirim kendi süresiyle görünür.
  const [{ notice, sequence }, setNotice] = useReducer(
    (state: { notice: Notice | null; sequence: number }, action: React.SetStateAction<Notice | null>) => {
      const next = typeof action === 'function' ? action(state.notice) : action;
      return next === state.notice ? state : { notice: next, sequence: state.sequence + 1 };
    },
    { notice: null, sequence: 0 },
  );
  // Eski bildirimin son anda çalışan zamanlayıcısı yenisini kapatamaz.
  const dismissNotice = () => setNotice(current => current === notice ? null : current);
  useEffect(() => rt.onUi(event => {
    if (event.type === 'paymentTransferred') {
      // Açılış sorgusu da bekliyor olabilir. Yalnız devredilen hesabın dönüşünü iptal et.
      if (restoringId.current === event.ticketId) restoringId.current = null;
      try {
        if (sessionStorage.getItem(activeKey) === event.ticketId) sessionStorage.removeItem(activeKey);
      } catch { /* Depolama kapalı olsa da ekran ve bekleyen istekler temizlenir. */ }
      // Devirden önce yola çıkan liste ve detay, eski hesabı geri getirmesin.
      openRead.current.shown = ++openRead.current.asked;
      setOpenTickets(rows => rows.filter(t => t.id !== event.ticketId));
      if (drawer) setTransferred(ids => new Set(ids).add(event.ticketId));
      setDrawerTickets(rows => rows?.filter(t => t.id !== event.ticketId) ?? null);
      if (drawer && drawerLoading) setDrawer(null);
      if (openingId.current === event.ticketId) {
        resumeRequest.current += 1;
        openingId.current = null;
        setOpening(null);
        lease.restoreReleased();
      }
      if (serverRef.current?.id === event.ticketId) ticket.switchTo(null);
      setNotice(current => current?.reviewOpId === event.opId ? null : current);
      return;
    }
    if (event.type !== 'paymentReviewed' || event.terminalId !== rt.terminalId) return;
    setNotice(current => current?.reviewOpId === event.opId ? null : current);
  }), [rt, activeKey, ticket.switchTo, drawer, drawerLoading, setDrawer, lease.restoreReleased]);
  // Kesikte mutfak fişi kasadan basılabilir mi (kasa uygulaması açık ve yazdırma paketi alınmış).
  const [localKitchen, setLocalKitchen] = useState(false);
  const [sendingLocal, setSendingLocal] = useState(false);
  useEffect(() => {
    if (online) return setLocalKitchen(false);
    const check = () => setLocalKitchen(localPrintReady());
    check();
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [online]);
  const sendLocal = async () => {
    setSendingLocal(true);
    try {
      const { warning, queuedForHub } = await ticket.sendLocal();
      if (queuedForHub) {
        setNotice({ severity: 'info', text: tr('Ana kasadan baskı onayı bekleniyor. Fiş henüz doğrulanmadı.', 'Waiting for the main till to confirm printing.') });
        return;
      }
      setNotice(warning ? { severity: 'warning', text: posPhrase(warning, tr) } : { severity: 'success', text: tr('Mutfak fişi kasadan basıldı. Bağlantı gelince sunucuya işlenecek.', 'Kitchen ticket printed at the till.') });
    } catch (err) {
      setNotice({ severity: 'error', text: err instanceof ApiError ? posPhrase(err.message, tr) : tr('Mutfak fişi basılamadı.', 'Kitchen ticket could not be printed.') });
    } finally {
      setSendingLocal(false);
    }
  };
  const [choice, setChoice] = useState<ChoiceDialog | null>(null);
  const [choiceBusy, setChoiceBusy] = useState(false);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  // POS-2b: "Eklemeden sonra açık kalsın" (bu terminalde hatırlanır). d1c: kasiyer değiştirmediyse terminal profilinin varsayılanı.
  const [keepPref, setKeepPref] = useState(readKeepOpenPref);
  const keepOpen = keepPref ?? !!settings.keepChoiceOpen;
  const setKeepOpen = useCallback((on: boolean) => {
    setKeepPref(on);
    writeKeepOpen(on);
  }, []);
  // D1-8: seçeneksiz ürünü ayrıntıyla (not, adet) ekleme penceresi.
  const [detail, setDetail] = useState<{ item: SaleItem; quantity: number } | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  // d1c: çoklu barkod eşleşmesinde seçim listesi.
  const [barcodeChoice, setBarcodeChoice] = useState<BarcodeChoice | null>(null);
  const [noteTarget, setNoteTarget] = useState<{ ticketId: string; line: ViewLine } | null>(null);
  const noteLine = noteTarget?.line;
  // Çatışma sonrası eski taslak yeni adisyon sürümüne uygulanmamalı.
  function editStale({ ticketId, line }: { ticketId: string; line: ViewLine }) {
    if (!view || readOnly || rt.engine.ticketAlias(ticketId) !== rt.engine.ticketAlias(view.id)) return true;
    // Eşitleme sırasında yalnızca motorun doğruladığı kimlik eşlemesini kabul et.
    const id = rt.engine.alias(line.id);
    const current = lines.find(l => l.id === id) ?? lines.find(l => l.id === line.id);
    if (!current || current.menuItemId !== line.menuItemId) return true;
    // Geçici satırda sunucunun seçim anahtarı henüz yoktur.
    const mapped = current.id !== line.id && line.localAdd && line.configKey == null;
    const changed = mapped ? current.unitPrice !== line.unitPrice ||
      !sameChoices(line.children ?? [], current.children ?? []) : current.configKey !== line.configKey;
    return changed ||
      !lineUnchanged({ quantity: line.quantity, note: line.note ?? null, sent: !!line.sent }, current);
  }
  const noteStale = !!noteTarget && editStale(noteTarget);
  const choiceStale = choice?.mode === 'edit' && editStale(choice);
  const editWarning = tr('Adisyon değişti. Sepeti yeniden kontrol edin.', 'Ticket changed. Check the basket again.');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => {
    if (category === BEST_SELLERS && !query.trim()) return topItems;
    const direct = filterItems(items, category, query, { sub, hidden: nav.hidden });
    if (direct.length || query.trim() || category === ALL || category === FAVORITES) return direct;
    // A category serving only as a folder should open its visible products immediately (every depth, M11).
    const children = new Set(navDescendants(nav, sub ?? category));
    return children.size ? items.filter(i => i.categoryId && children.has(i.categoryId)) : direct;
  }, [items, category, query, sub, nav, topItems]);
  const inTicket = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) if (l.menuItemId) m.set(l.menuItemId, (m.get(l.menuItemId) ?? 0) + l.quantity);
    return m;
  }, [lines]);

  const suggestedFor = lines.find(l => l.id === selectedLineId)?.menuItemId;
  const suggestions = saleSuggestions(suggestedFor ? itemMap.get(suggestedFor) : undefined, itemMap, inTicket, branchClock(pkg?.terminal?.timezone, new Date()), nav.hidden);

  // Seçili kalem silinince seçim düşer.
  useEffect(() => {
    if (selectedLineId && !lines.some((l) => l.id === selectedLineId)) setSelectedLineId(null);
  }, [lines, selectedLineId]);

  const opsRef = useRef<ReturnType<typeof useTicketOps> | null>(null);
  const fail = useCallback(
    (err: unknown) => {
      if (onFatal(err)) return;
      // POS-4: kayda geçmiş kalem serbestçe çıkmaz: iptal/zayi penceresi.
      if (errorCode(err) === 'POS_LINE_SENT' && opsRef.current?.available) {
        const id = ((err as ApiError).details as { lineId?: string } | undefined)?.lineId;
        const line = serverRef.current?.lines.find((l) => l.id === id);
        if (line) return opsRef.current.openRemove(line);
      }
      if (lease.markLocked(err)) {
        setNotice({ severity: 'warning', text: err instanceof ApiError ? posPhrase(err.message, tr) : tr('Adisyonu başka biri düzenliyor.', 'Another user is editing this ticket.') });
        return;
      }
      const code = errorCode(err);
      if (code === 'POS_LEASE_CHANGED') return setNotice({ severity: 'warning', text: tr('Gönderim durdu. Adisyonu yeniden açıp gönderilen ürünleri kontrol edin.', 'Sending stopped. Reopen the ticket and check which items were sent.') });
      if (code === 'POS_CLOSED_ELSEWHERE') return setNotice({ severity: 'warning', text: tr('Bu adisyonun ödemesi alındı ve kapandı. Yeni satış açın.', 'This ticket is paid and closed. Start a new sale.') });
      if (code === 'POS_ORDER_NOT_SAVED') return setNotice({ severity: 'error', text: tr('Sipariş kayda geçmedi. Adisyonu yeniden açın.', 'The order was not saved. Reopen the ticket.') });
      if (conflictTicket(err)) setNotice({ severity: 'warning', text: err instanceof ApiError ? posPhrase(err.message, tr) : tr('Adisyon güncellendi.', 'Ticket updated.') });
      else setNotice({ severity: 'error', text: posPhrase(errorText(err), tr) });
    },
    [onFatal, lease, tr],
  );

  const send = useCallback((cmd: TicketCommand) => ticket.run(cmd), [ticket]);

  // ---- POS-4: adisyon işlemleri ----
  const loadOpenRef = useRef<() => Promise<void>>(async () => undefined);
  // Sepet ve adisyon menüsü aynı müşteri doğrulama ve ödeme akışını açar.
  const payable = payAllowed && ticket.server?.status === 'OPEN' && lines.length > 0 && (ticket.server.remaining ?? 1) > 0;
  const loyalty = payable ? methods.find(m => m.kind === 'LOYALTY') : undefined;
  const moveAccess = () => {
    const hub = rt.hub.snapshot();
    const ops = opsState.ops;
    if (!menus.table.pkg || !view || view.status !== 'OPEN' || !rt.offline || !rt.db.persistent || !settings.tableSales ||
        rt.staff?.membershipId !== session.staff.membershipId || rt.terminalId !== terminal.id ||
        ticket.busy || readOnly || view.payingAt || rt.hub.needsPaymentCheck || hub.role !== rt.hub.role ||
        rt.outbox.forTicket(view.id).some(e => e.state === 'conflict' || e.cmd?.type === 'PAY')) return false;
    // Hızlı satışta sipariş türü değişir. Kampanya ve servis tutarını tahmin etme.
    if (!view.tableId && (!ops?.policy || ops.policy.serviceChargeAuto || !ops.autoPromotions ||
        ops.autoPromotions.items.length || view.promoTotal || view.serviceCharge || view.selectedPromotionIds?.length)) return false;
    const route = offlineMoveRoute({ hub, ops, enabled: rt.policy.enabled });
    if (route !== 'hub') return route === 'local';
    // Ana kasa adisyonu henüz görmediyse başka bir masanın yerini kullanma.
    const known = rt.hub.mirror.get(view.id);
    return known && !known.priceIncomplete && known.tableId === (view.tableId ?? null) &&
      rt.hub.route === 'hub' && !rt.outbox.forTicket(view.id).some(e => e.relay?.relayState !== 'relayed');
  };
  // Kesintide başka bir hesabın nakdini de bu hesapla birlikte alma.
  const together = floor && !floor.dayClosed && view?.status === 'OPEN' && !readOnly && view.orderType !== 'DELIVERY' && rt.canPayTogether ? {
    name: rt.ticketName(view.id),
    load: async () => {
      const rows = [...floor.areas.flatMap(a => a.tables.flatMap(table => table.tickets.map(t => ({ t, place: table.name })))), ...floor.quickTickets.map(t => ({ t, place: t.customerName ?? '' }))]
        .filter(({ t }, i, all) => t.id !== view.id && !t.hidden && all.findIndex(x => x.t.id === t.id) === i);
      return Promise.all(rows.map(async ({ t, place }) => {
        const due = t.paymentConflict ? { reason: 'PAYMENT' as const } : t.payingAt || lockedByOther(t.lock, session.staff.membershipId, Date.now()) ? { reason: 'BUSY' as const }
          : await rt.togetherDue(t.id, t.fromHub ? 0 : t.version);
        return { ticketId: t.id, member: !!t.customerLabel, version: t.fromHub ? 0 : t.version, name: [place, t.number ? `#${t.number}` : t.tempNumber ? `Ç-${t.tempNumber}` : ''].filter(Boolean).join(' · '), ...due };
      }));
    },
  } : undefined;
  const activeMove = useRef<{ scope: string; check: typeof moveAccess; floor: NonNullable<typeof floor> } | null>(null);
  const moveScope = JSON.stringify([terminal.id, session.staff.membershipId, view?.id, view?.tableId, cfg?.version, off.hub.role, settings.multiTicket]);
  const offlineMove = floor && !floor.dayClosed && view && moveAccess() ? {
    floor, current: view,
    scope: moveScope,
    submit: async (tableId: string) => {
      const cmd = { type: 'MOVE_TABLE' as const, fromTableId: view.tableId ?? null, tableId };
      const staff = rt.staff;
      if (!staff || !moveAccess()) throw new ApiError(409, 'Bağlantı ya da yetki değişti. Adisyonu yeniden açın.');
      const reason = checkOfflineMove(floor, cmd, view.id, staff.membershipId, Date.now(), settings.multiTicket);
      if (reason) throw new ApiError(409, reason === 'TABLE_OCCUPIED' ? 'Masada açık adisyon var. Boş masa seçin.' :
        'Masa ya da adisyon değişti. Planı yeniden kontrol edin.', reason);
      const draft = { kind: 'COMMAND' as const, opId: newOpId(), ticketId: view.id, cmd,
        terminalId: terminal.id, membershipId: staff.membershipId, staffName: staff.name,
        createdAt: new Date().toISOString(), offline: true };
      const commit = () => {
        // Ana kasanın işlem sırası beklenirken kullanıcı, izin veya hedef değişebilir.
        const latest = activeMove.current;
        if (!latest || latest.scope !== moveScope || !latest.check() || off.hub.role !== rt.hub.role ||
            checkOfflineMove(latest.floor, cmd, view.id, staff.membershipId, Date.now(), settings.multiTicket)) throw new ApiError(409, 'Kasa değişti. Masa seçimini yenileyin.');
        return rt.submit(draft);
      };
      const { outcome } = off.hub.role === 'hub' ? await rt.hub.localTable(draft, settings.multiTicket, commit) : await commit();
      await outcome;
    },
  } : undefined;
  useLayoutEffect(() => {
    activeMove.current = offlineMove ? { scope: moveScope, check: moveAccess, floor: offlineMove.floor } : null;
    return () => { activeMove.current = null; };
  });
  // Kesintide indirim, ikram, iptal ve zayi. Pencere açıkken bağlantı, kasiyer ya da adisyon değişebilir:
  // gönderirken aynı denetim en güncel ekranla yeniden yapılır.
  const money = opsState.ops && view && view.status === 'OPEN' && rt.offline && rt.db.persistent && !readOnly &&
    rt.staff?.membershipId === session.staff.membershipId && rt.terminalId === terminal.id && !rt.hub.needsPaymentCheck &&
    moneyRoute({ ops: opsState.ops, hub: rt.hub.snapshot(), enabled: rt.policy.enabled }) ? { ops: opsState.ops, view } : null;
  // Kesintide garson değiştirme. Pencere açıkken bağlantı ya da yetki değişebilir: gönderirken yeniden denetlenir.
  const waiterReady = !!view && view.status === 'OPEN' && rt.offline && rt.db.persistent && !readOnly && !view.payingAt &&
    rt.staff?.membershipId === session.staff.membershipId && rt.terminalId === terminal.id && !rt.hub.needsPaymentCheck &&
    !rt.outbox.forTicket(view.id).some(e => e.state === 'conflict') &&
    !!offlineWaiterRoute({ ops: opsState.ops, hub: rt.hub.snapshot(), enabled: rt.policy.enabled });
  const waiterStaff = waiterChoices(staff, session.staff.membershipId, !!cfg?.can?.assignWaiter, rt.offline ? opsState.ops?.can.viewAllTickets : true);
  const activeWaiter = useRef<{ id?: string; staff: typeof waiterStaff } | null>(null);
  activeWaiter.current = waiterReady ? { id: view?.id, staff: waiterStaff } : null;
  const usageScope = () => ({ timezone: pkg?.terminal.timezone ?? '', membershipId: session.staff.membershipId, pending: rt.outbox.entries() });
  const activeMoney = useRef(money);
  activeMoney.current = money;
  const sendMoney = async (cmd: TicketCommand): Promise<Ticket> => {
    const now = activeMoney.current;
    const staff = rt.staff;
    if (!now || !staff || !rt.offline || ticket.busy) throw new ApiError(409, tr('Bağlantı ya da yetki değişti. İşlemi yeniden açın.', 'The connection or permissions changed. Open the action again.'));
    const input = rt.engine.aliasCmd(cmd);
    const createdAt = new Date().toISOString();
    const opId = newOpId();
    const ready = prepareMoney(input, {
      ops: now.ops, view: now.view, entries: rt.outbox.forTicket(now.view.id), scope: usageScope(), currency: pkg?.terminal.currency,
      preview: (next, discountRule) => applyOptimistic(now.view, [{ opId, cmd: next, createdAt, queued: true, outbox: true, discountRule }],
        itemMap, groupMap, rt.pricing),
    });
    if ('reason' in ready) throw new ApiError(409, ready.reason, 'POS_OFFLINE_OPS');
    const line = 'lineId' in ready.cmd ? now.view.lines.find(l => l.id === ready.cmd.lineId) : undefined;
    if (rt.hub.role === 'client') {
      // Ana kasa bu ekrandaki hesabı aynı tutarla görmeden tutarı değiştirme.
      if (rt.outbox.forTicket(now.view.id).some(e => e.relay?.relayState !== 'relayed')) {
        throw new ApiError(409, tr('Son işlemler ana kasaya iletiliyor. Birkaç saniye sonra yeniden deneyin.', 'The last changes are still being sent to the main register. Try again in a few seconds.'), 'POS_OFFLINE_OPS');
      }
      if (rt.hub.mirror.get(now.view.id)?.net !== now.view.total) {
        throw new ApiError(409, tr('Hesap ana kasadakiyle aynı değil. İşlemi ana kasada yapın.', 'This bill differs from the main register. Use the main register for this action.'), 'POS_OFFLINE_OPS');
      }
    }
    const draft = {
      opId, terminalId: terminal.id, ticketId: now.view.id, kind: 'COMMAND' as const, cmd: ready.cmd,
      ...(ready.rule ? { discountRule: ready.rule } : {}),
      ...(line ? { base: { lineId: line.id, quantity: line.quantity, note: line.note, sent: line.sent, name: line.name } } : {}),
      membershipId: staff.membershipId, staffName: staff.name, createdAt, offline: true, paymentCurrency: pkg?.terminal.currency ?? 'TRY',
    };
    const commit = () => rt.submit(draft);
    const { outcome } = rt.hub.role === 'hub' ? await rt.hub.localMoney(draft, commit) : await commit();
    const res = await outcome;
    return res.status === 'ok' ? res.ticket : now.view;
  };
  const offlineMoney = money ? {
    current: money.view,
    submit: sendMoney,
    note: (type: TicketCommand['type']) => [
      type === 'VOID_LINE' || type === 'WASTE_LINE' ? tr('Mutfağa sözlü haber verin.', 'Tell the kitchen in person.') : '',
      money.ops.offlineOps?.soleTerminal || rt.hub.role !== 'none' ? tr('İnternet gelince kaydedilecek.', 'It will be saved when the internet returns.')
        : tr('Öbür kasalarda görünmez, hesabı bu kasadan alın.', 'Other registers cannot see it. Take the payment on this one.'),
    ].filter(Boolean).join(' '),
  } : undefined;
  const ownUnsent = useCallback((line: ViewLine) => {
    const first = tmpOwner(line.id);
    return !line.sent && !!first && [first, ...(line.mergedAdds ?? []).map((a) => a.opId)].every((op) => {
      const add = rt.outbox.byOp(op);
      return add?.cmd?.type === 'ADD_ITEM' && add.membershipId === session.staff.membershipId;
    });
  }, [rt, session.staff.membershipId]);
  const opsCtl = useTicketOps({
    ownUnsent,
    offlineWaiter: waiterReady ? view : undefined,
    offlineMoney,
    offlineMove,
    pendingCount: ticket.pendingCount,
    discountMenu: pkg,
    settingsVersion: cfg?.version,
    currency: pkg?.terminal?.currency,
    opsState,
    usageScope,
    notePresets: ticketNotes,
    api,
    server: ticket.server,
    run: ticket.run,
    switchTo: (t) => {
      ticket.switchTo(t);
      setSelectedLineId(null);
    },
    membershipId: session.staff.membershipId,
    settings,
    live: liveHub,
    online,
    readOnly,
    tableSales: settings.tableSales,
    canAssignWaiter: !!cfg?.can?.assignWaiter,
    onFatal,
    markLocked: lease.markLocked,
    notify: setNotice,
    removeDraft: (line) => void send({ type: 'REMOVE_LINE', lineId: line.id }).catch(fail),
    onLoyalty: loyalty && online && !readOnly && !ticket.busy && !ticket.queued && !ticket.server?.localOnly ? openLoyalty : undefined,
    onGuests: () => {
      setGuestError(null);
      setGuestOpen(true);
    },
    onWaiter: () => {
      setWaiterError(null);
      setWaiterOpen(true);
    },
    onCancelled: (t) => {
      ticket.switchTo(null);
      setSelectedLineId(null);
      void loadOpenRef.current();
      if (t.tableId && onFloor) onFloor();
    },
  });
  opsRef.current = opsCtl;
  const requestedMove = useRef(moveFrom);
  useEffect(() => {
    if (!requestedMove.current || !view || ticket.busy) return;
    const from = requestedMove.current;
    requestedMove.current = undefined;
    if (offlineMove && view.id === initialTicket?.id && view.tableId === from && !opsCtl.dialogOpen) {
      opsCtl.openOfflineMove();
    } else {
      setNotice({ severity: 'warning', text: tr('Taşıma için adisyonu ve bağlantıyı kontrol edin.', 'Check the ticket and connection before moving.') });
    }
  }, [view, ticket.busy, initialTicket, offlineMove, opsCtl, tr]);

  // Pencereler açıldığı andaki ürün ve fiyatı taşır. Eski seçim yeni hesaba geçmesin.
  const priceScope = JSON.stringify([baseMenu?.version, unknownTypePrice, areaId, place.tableId, place.typeName]);
  const lastScope = useRef(priceScope);
  useLayoutEffect(() => {
    if (lastScope.current === priceScope) return;
    lastScope.current = priceScope;
    if (!kg && !choice && !detail && !barcodeChoice && !opsCtl.cancelOpenPrice) return;
    setKg(null);
    setChoice(null);
    setDetail(null);
    setBarcodeChoice(null);
    opsCtl.cancelOpenPrice?.();
    setNotice({ severity: 'warning', text: tr('Menü güncellendi. Ürünü yeniden seçin.', 'Menu updated. Select the item again.') });
  }, [priceScope, kg, choice, detail, barcodeChoice, opsCtl.cancelOpenPrice, tr]);
  onResultRef.current = (cmd, res) => {
    opsRef.current?.onResult(cmd, res);
    // k5-kapanis (9): sunucu kapsam dışı hazır notu ayıkladıysa kısa bilgi.
    const dropped = droppedNotesText(res.droppedNotes, shared);
    if (dropped) setNotice({ severity: 'info', text: dropped });
    if (cmd.type !== 'ADD_ITEM' || !res.campaignChoices?.length || !opsRef.current?.available) return;
    const name = (cmd.menuItemId && itemMap.get(cmd.menuItemId)?.name) || [...res.ticket.lines].reverse().find((l) => l.menuItemId)?.name || tr('Ürün', 'Product');
    opsRef.current.offerCampaigns(name, res.campaignChoices);
  };

  // POS-10a: ödeme neden şu an alınamaz.
  const ticketConflict = !!ticket.server && off.conflicts.some((e) => e.ticketId === ticket.server!.id);
  // POS-10b: kesikken, adisyonun kuyruğu doluyken ya da adisyon henüz yerelken ödeme kalıcı kuyruğa yazılır
  // (yalnız nakit; ayarla kart "sonra eşle"). Çakışmalı adisyonda ödeme alınmaz.
  const queueActive = payAllowed && rt.policy.enabled && !ticketConflict && (!online || ticket.queued > 0 || !!ticket.server?.localOnly);
  // POS-8: sunucu nakdi açık kasa olmadan almaz. Kesikken nakit yalnız son eşitlemede kasa açıksa (ya da sunucuda kasa kuralı yoksa).
  const cashWarning = useSyncExternalStore(rt.onDrawer, () => rt.cashWarning);
  const drawerState = useSyncExternalStore(rt.onDrawer, () => rt.drawer.state);
  const drawerOk = drawerState === 'open' || drawerState === 'none';
  const cashBlock = !drawerOk ? (drawerState === 'closed' ? tr('Kasa başlatılmamış: çevrimdışıyken nakit alınamaz. Bağlantı gelince kasayı başlatın.', 'Register closed. Reconnect to open it.') : tr('Kasa durumu bilinmiyor (bu cihaz bağlantı varken kasayı görmedi): çevrimdışıyken nakit alınamaz.', 'Register status unknown. No offline cash payments.')) : null;
  const priceIssue = view?.localPriceIssue;
  const typeBlocked = rt.hub.lacksOrderTypes && (!online || rt.hub.route === 'hub');
  const typeHintId = useId();
  const typeHint = tr('Ana kasa sipariş türünü desteklemiyor. Bağlantıyı bekleyin veya ana kasayı güncelleyin.', 'Order types require a newer main register. Reconnect or update it.');
  const missingPrice = unknownTypePrice ? typeHint : queueActive && view?.needsGuestCount && !unknownArea
    ? tr('Servis bedeli için kişi sayısını girin.', 'Enter the guest count for the service charge.')
    : priceIssue && view?.localClockIssue
    ? tr('Kampanya tutarı doğrulanamadı. Kasa saatini kontrol edin ve bağlantı gelene kadar ödeme almayın.', 'Promotion amount could not be verified. Check the register clock and reconnect before taking payment.')
    : priceIssue === 'OLD_HUB'
    ? tr('Ana kasa net tutarı bildirmiyor. Hesabı ana kasadan alın veya ana kasayı güncelleyin.', 'The main register did not send the final amount. Take payment there or update it.')
    : unknownArea || priceIssue ? tr('Hesap tutarı doğrulanamadı. Bağlantı gelene kadar ödeme almayın.', 'The total could not be verified. Wait for the connection before taking payment.') : null;
  const cashQueued = queueActive && rt.policy.allowCash && drawerOk && !missingPrice;
  const packageSale = lines.some(l => !!l.menuItemId && itemMap.get(l.menuItemId)?.isPackage === true);
  const packageHint = queueActive && (packageSale || ticket.server?.requiresPackageMember || view?.requiresPackageMember)
    ? tr('Paket satışı için bağlantıyı ve adisyonun eşitlenmesini bekleyin.', 'Wait for connection and ticket sync before selling a package.')
    : null;
  const payHint = missingPrice ?? packageHint ?? (!payAllowed
    ? null
    : ticketConflict
      ? tr('Bu adisyonda çakışma var: önce çakışmayı çözün (üstteki bağlantı göstergesi).', 'Resolve the ticket conflict in the connection panel.')
      : !online
        ? cashQueued
          ? tr(`Çevrimdışı: yalnız nakit${rt.policy.cardLater ? ' ve "sonra eşle" kart' : ''} alınır; ödeme cihazda kuyruğa yazılır, bağlantı gelince gönderilir.`, rt.policy.cardLater ? 'Offline. Cash and deferred card payments will be queued.' : 'Offline. Cash payments will be queued.')
          : rt.policy.allowCash && queueActive && cashBlock
            ? tr('İnternet gerekli', 'Internet required') + ': ' + cashBlock
            : tr('İnternet gerekli: ödeme bağlantı gelince alınır. Ürün eklemeye devam edebilirsiniz.', 'Reconnect to pay. You can still add products.')
        : ticket.queued > 0 || ticket.server?.localOnly
          ? cashQueued
            ? tr('Kuyruktaki işlemler gönderiliyor: nakit ödeme kuyruğa yazılır; diğer yöntemler gönderim bitince.', 'Syncing. Only cash can be queued.')
            : tr('Kuyruktaki işlemler gönderiliyor; ödeme ardından alınır.', 'Pay after sync.')
          : null);
  useEffect(() => {
    rt.autoCloseOnPaid = settings.autoCloseOnPaid !== false;
  }, [rt, settings.autoCloseOnPaid]);
  const payHintRef = useRef(payHint);
  payHintRef.current = payHint;

  /** Açık fiyatlı ürün: sunucu fiyat isterse (barkod, eski paket) fiyat sorulur ve aynı ekleme fiyatla yeniden gönderilir. */
  const failOrPrice = useCallback(
    (cmd: TicketCommand) => (err: unknown) => {
      if (errorCode(err) === 'POS_PRICE_REQUIRED' && cmd.type === 'ADD_ITEM' && opsRef.current) {
        const d = ((err as ApiError).details ?? {}) as { menuItemId?: string; suggested?: number };
        const item = (d.menuItemId && itemMap.get(d.menuItemId)) || (cmd.menuItemId ? itemMap.get(cmd.menuItemId) : undefined);
        void opsRef.current.askPrice(item ?? { ...EMPTY_ITEM, name: tr('Ürün', 'Product') }, d.suggested).then((price) => {
          if (price !== null) send({ ...cmd, unitPrice: price }).then((t) => setSelectedLineId(t.lines[t.lines.length - 1]?.id ?? null), fail);
        });
        return;
      }
      fail(err);
    },
    [itemMap, send, fail],
  );

  // ---- Bekleyen adisyon sayısı ----
  /** POS-10a: kesikken son bilinen açık adisyonlar + kuyruktaki yerel adisyonlar. */
  /** POS-10b: ödemesi kuyrukta olup cihazda kapanan adisyonlar açık listelerde görünmez. */
  const stillOpen = useCallback((list: Ticket[]) => {
    const closedHere = rt.outbox.closedTickets();
    // Sunucu listesindeki adisyon ana kasa yayınında da bulunabilir.
    // Ekran numarası tekrar edebilir. Aynı kimlikte ilk (sunucu) kayıt öncelikli.
    const seen = new Set<string>();
    return list.filter(t => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return t.status === 'OPEN' && !closedHere.has(t.id);
    });
  }, [rt]);
  const lastKnownOpen = useCallback(async (): Promise<Ticket[]> => {
    const snap = await rt.snapshots.openTickets();
    const ids = new Set(snap.map((t) => t.id));
    const latest = snap.map(t => {
      const known = rt.engine.knownTicket(t.id);
      return known && (known.version > t.version || (known.version === t.version && known.status !== 'OPEN')) ? known : t;
    });
    return stillOpen(await visibleCached([...latest, ...rt.localTickets().filter((t) => !ids.has(t.id))]));
  }, [rt, stillOpen, visibleCached]);
  /** Art arda okumalarda geç gelen eski yanıt yeni listenin (ve kesinti kopyasının) üstüne yazmasın. */
  const recentAllowed = opsState.ops?.can.viewClosedTickets === true;
  const pastAllowed = opsState.ops?.can.viewPastTickets === true;
  const limitedTo = opsCtl.ops?.can.viewAllTickets === true ? undefined : session.staff.membershipId;
  // Kapanan ekranın veya önceki yetki kapsamının yanıtı yeni kasanın kopyasını değiştirmesin.
  const scope = useMemo(() => ({ rt, limitedTo, member: session.staff.membershipId }), [rt, limitedTo, session.staff.membershipId]);
  const openScope = useRef<typeof scope | null>(null);
  useLayoutEffect(() => {
    openScope.current = scope;
    setOpenTickets([]);
    return () => {
      openScope.current = null;
      openRead.current.shown = ++openRead.current.asked;
    };
  }, [scope]);
  const loadOpen = useCallback(async () => {
    if (openScope.current !== scope) return;
    const n = ++openRead.current.asked;
    const current = () => openScope.current === scope && n >= openRead.current.shown;
    try {
      if (rt.offline) throw new TypeError('Çevrimdışı');
      const before = await rt.snapshots.openVersions();
      if (!current()) return;
      const list = await readOpenTickets(api, current);
      if (!list || !current()) return;
      const local = await visibleCached(rt.localTickets());
      if (!current()) return;
      openRead.current.shown = n;
      const accepted = await rt.snapshots.saveOpenTickets(list, limitedTo, before);
      if (current()) {
        setOpenCountLimited(false);
        setOpenTickets(stillOpen([...accepted, ...local]));
      }
    } catch (err) {
      if (!current() || onFatal(err)) return;
      if (canReadSnapshot(err)) {
        const rows = await lastKnownOpen();
        if (current()) {
          openRead.current.shown = n;
          setOpenCountLimited(rows.length >= OPEN_PAGE_SIZE);
          setOpenTickets(rows);
        }
      }
    }
  }, [api, onFatal, rt, lastKnownOpen, visibleCached, stillOpen, limitedTo, scope]);
  loadOpenRef.current = loadOpen;
  // Kesintide diğer kasanın açtığı hesabı göstermek için 30 saniyelik sorguyu bekleme.
  const hubList = off.offline && rt.hub.role === 'client' ? rt.hub.mirror : null;
  const hubBoot = hubList?.boot;
  const hubVersion = hubList?.version;
  useEffect(() => {
    if (hubBoot) void loadOpenRef.current();
  }, [hubBoot, hubVersion]);
  useEffect(() => watchOpenTickets(liveHub, loadOpen), [loadOpen, liveHub]);
  const activeId = ticket.server?.id ?? null;
  const [completeCount, setCompleteCount] = useState<number | null>(null);
  useLayoutEffect(() => { setCompleteCount(null); }, [openTickets, activeId]);
  // Sunucu yerel hesapları ve etkin hesabın listede olup olmadığını bilemez.
  // Eksik veya eski sayım tam listeyle doğrulanan toplamın önüne geçmesin.
  useEffect(() => {
    if (!online || !openCountLimited || openTickets.length !== 100 || completeCount !== null) return;
    if (activeId && !openTickets.some(t => t.id === activeId)) return;
    if (rt.localTickets().length || rt.outbox.closedTickets().size) return;
    let current = true;
    void api.countOpenTickets().then(({ count }) => {
      if (!current || rt.offline || !Number.isSafeInteger(count) || count < openTickets.length) return;
      setCompleteCount(known => known ?? count - (activeId ? 1 : 0));
    }).catch(() => { /* Eski sunucuda veya kesintide alt sınır görünür. */ });
    return () => { current = false; };
  }, [activeId, api, completeCount, online, openCountLimited, openTickets, rt]);
  const openCount = completeCount ?? openTickets.filter((t) => t.id !== activeId).length;

  // ---- Eylemler ----
  const openChoice = useCallback((item: SaleItem, quantity?: number, unitPrice?: number, typed?: TypedRow) => {
    setChoiceError(null);
    setChoice({ mode: 'add', item, seq: ++dialogSeq, ...(typed?.choices?.options ? { selection: optionSelectionFromPicks(itemGroups(item, groupMap), typed.choices.options) } : {}), ...(typed?.note ? { note: typed.note } : {}), ...(typed ? { typed: typed.source } : {}), ...(quantity && quantity !== 1 ? { quantity } : {}), ...(unitPrice !== undefined ? { unitPrice } : {}) });
  }, [groupMap]);

  // Adet tuşları okuyucu hızından az uzun bekletilir: okuma çıkarsa bırakılır,
  // koddaki rakam, X, + ve - çarpanı ya da seçili ürünün adedini değiştirmez.
  const typed = useRef<{ keys: string[]; at: number; timer?: ReturnType<typeof setTimeout> }>({ keys: [], at: 0 });
  const typeKey = useRef<(key: string) => boolean>(() => false);
  const dropKeys = useCallback(() => {
    clearTimeout(typed.current.timer);
    typed.current.keys = [];
  }, []);
  const flushKeys = useCallback(() => {
    const { keys } = typed.current;
    dropKeys();
    // Her tuş bir öncekinin sonucunu görür: art arda iki + iki adet ekler.
    for (const key of keys) flushSync(() => { typeKey.current(key); });
  }, [dropKeys]);
  const holdKey = useCallback((key: string, at: number) => {
    // Okuyucudan yavaş gelen önceki tuş elle yazılmıştır, sonraki okumayla düşmez.
    if (at - typed.current.at > SCAN_GAP_MS) flushKeys();
    clearTimeout(typed.current.timer);
    typed.current.at = at;
    typed.current.keys.push(key);
    typed.current.timer = setTimeout(flushKeys, 50);
  }, [flushKeys]);
  useEffect(() => dropKeys, [dropKeys]);

  /** Bekleyen çarpanı alır ve sıfırlar. */
  const takeMultiplier = useCallback((): number | null => {
    flushKeys();
    const m = multRef.current;
    if (m !== null) {
      multRef.current = null;
      setMultiplier(null);
    }
    setMultDraft('');
    return m;
  }, [setMultDraft, flushKeys]);

  /** Yeni eklenen kalemi seçer (kg kalemleri birleşmediği için en sondaki yeni satır). */
  const selectAdded = useCallback((t: Ticket, itemId: string, before: Set<string>) => {
    const line = t.lines.find((l) => !before.has(l.id) && l.menuItemId === itemId) ?? [...t.lines].reverse().find((l) => l.menuItemId === itemId);
    if (line) setSelectedLineId(line.id);
  }, []);

  const [typedPicks, setTypedPicks] = useState<ReadonlyMap<string, string>>(new Map());
  const typedNow = useRef<readonly TypedRow[] | null>(null);
  /** Yazarak siparişte eklenen satırın yazısı kutudan kalkar; vazgeçilen ya da eklenemeyen kalır. */
  const typedDone = useCallback((source: string) => {
    const rows = typedNow.current, row = rows?.find((r) => r.source === source);
    if (!row) return;
    setTypedPicks(new Map());
    setQuery(leftText(rows!.filter((r) => r !== row)));
  }, []);
  /** Eklenemeyenler kutuya döner. Eklendiği bilinmeyen (`unknown`) "?" ile döner, sorulmadan yeniden eklenmez. */
  const typedBack = useCallback((rows: readonly TypedRow[], unknown?: TypedRow) =>
    setQuery((q) => [q.trim(), ...rows.map((r) => (r === unknown && !r.source.startsWith('?') ? '? ' : '') + r.source)].filter(Boolean).join(', ')), []);

  /**
   * Seçimsiz ürün doğrudan eklenir; seçimli ürün ve menü pencere açar; kg
   * ürünü miktar sorar. Bekleyen çarpan varsa ürün o adetle (kg ürününde o
   * kg ile, pencere açılmadan) eklenir.
   */
  const addItem = useCallback(
    (item: SaleItem, typed?: TypedRow) => {
      if (readOnly) return setNotice({ severity: 'warning', text: tr('Adisyon salt okunur; önce devralın.', 'Read only') });
      if (item.centerClosed) return setNotice({ severity: 'warning', text: item.name + ' · ' + tr('Bu bölümde satılmıyor', 'Not sold in this section') });
      if (item.soldOut) return setNotice({ severity: 'warning', text: item.name + ' · ' + tr('tükendi.', 'Sold out') });
      const isKg = item.saleUnit === 'KG';
      const m = typed ? (isKg ? null : typed.quantity) : takeMultiplier();
      if (m !== null && !isKg && !Number.isInteger(m)) {
        setNotice({ severity: 'warning', text: item.name + ' ' + tr('adetle satılır; çarpan tam sayı olmalı.', 'Whole units only') });
        return;
      }
      const proceed = (unitPrice?: number) => {
        const price = unitPrice !== undefined ? { unitPrice } : {};
        if (needsDialog(item) || (typed?.unsure && !isKg)) return openChoice(item, m ?? undefined, unitPrice, typed);
        if (isKg && m === null) {
          setKgError(null);
          setKg({ mode: 'add', item, ...price, ...(typed ? { typed: typed.source, note: typed.note } : {}) });
          return;
        }
        const before = new Set((serverRef.current?.lines ?? []).map((l) => l.id));
        const cmd: TicketCommand = { type: 'ADD_ITEM', menuItemId: item.id, ...(m !== null && (m !== 1 || isKg) ? { quantity: m } : {}), ...(typed?.note ? { note: typed.note } : {}), ...price };
        if (typed) typedDone(typed.source);
        send(cmd).then((t) => selectAdded(t, item.id, before), (err) => {
          if (typed) typedBack([typed], err instanceof ApiError && err.status >= 400 && err.status < 500 ? undefined : typed);
          failOrPrice(cmd)(err);
        });
      };
      // POS-4: açık fiyatlı ürün: önce fiyat (katalog fiyatı önerilir).
      if (item.openPrice && opsRef.current) {
        void opsRef.current.askPrice(item).then((p) => {
          if (p !== null && lastScope.current === priceScope) proceed(p);
        });
        return;
      }
      proceed();
    },
    [send, failOrPrice, openChoice, takeMultiplier, selectAdded, readOnly, priceScope, typedDone, typedBack],
  );

  // Bir tur daha: masaya en son gönderilen ürünler sırayla sepete eklenir.
  const round = ticket.server?.tableId ? lastRound(lines, itemMap, groupMap, pkg?.terminal?.timezone, new Date(), nav.hidden) : null;
  const [customerSaved, setCustomerSaved] = useState(0);
  // Müşteri bağlanan ve henüz sipariş gönderilmeyen adisyonda her zamankileri.
  const usualItems = useUsual(api, online && !readOnly && ticket.server?.status === 'OPEN' && !ticket.server.localOnly && ticket.server.customerLabel && !lines.some((l) => l.sent || l.sentAt) ? ticket.server : null, customerSaved);
  const birthday = useBirthday(api, online && !readOnly && ticket.server?.status === 'OPEN' && !ticket.server.localOnly && ticket.server.customerLabel ? ticket.server : null, customerSaved);
  const usual = usualRounds(usualItems, itemMap, groupMap, pkg?.terminal?.timezone, new Date(), nav.hidden);
  // Puanı bu adisyonda kullanıldıysa yeniden hatırlatılmaz. Kazanacağı, puanla ödeme kapalıyken de söylenir.
  const { reward, next: nextReward } = useReward(api, payable && online && !readOnly && !ticket.queued && ticket.server?.customerLabel && !ticket.server.localOnly &&
    !ticket.server.payments.some((p) => p.kind === 'LOYALTY' && p.status === 'SUCCESS') ? ticket.server : null, customerSaved);
  const repeating = useRef(false);
  /** `onStop`: yazılan sipariş. Kutudan alındığı için iki kez eklenemez, süren turun ardına girer; yarıda kalırsa kalanı geri verilir. */
  const repeatRound = async (round: Round | null | undefined, onStop?: (from: number, unknown: boolean, rejected: number[]) => void) => {
    if (!round || readOnly || (!onStop && repeating.current)) return;
    if (!onStop) repeating.current = true;
    try {
      // Adisyonun kendisiyle ilgili ret (kilit, kapanma, değişiklik) kalan ürünlerde de aynı olur: orada durulur.
      const { missing, reason } = await addRound(round, send, (e) => [400, 404, 409, 422].includes(e.status) && !lockedReason(e) && !conflictTicket(e) &&
        !['POS_LEASE_CHANGED', 'POS_CLOSED_ELSEWHERE', 'POS_ORDER_NOT_SAVED'].includes(e.code ?? ''), onStop);
      if (missing.length) setNotice({ severity: 'warning', text: tr('Eklenemedi: {items}. Gerekirse menüden ekleyin.', 'Not added: {items}. Add them from the menu if needed.', { items: missing.join(', ') }) + (reason ? ' ' + posPhrase(reason.message, tr) : '') });
    } catch (err) {
      fail(err);
    } finally {
      if (!onStop) repeating.current = false;
    }
  };

  useLayoutEffect(() => { addRoundRef.current = repeatRound; });

  const submitKg = useCallback(
    async (q: number, measuredKg?: number) => {
      const d = kg;
      if (!d || kgBusy) return;
      setKgBusy(true);
      setKgError(null);
      try {
        if (d.mode === 'add') {
          const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
          const t = await send({ type: 'ADD_ITEM', menuItemId: d.item.id, quantity: q, measuredKg, ...(d.note ? { note: d.note } : {}), ...(d.unitPrice !== undefined ? { unitPrice: d.unitPrice } : {}) });
          selectAdded(t, d.item.id, before);
          if (d.typed) typedDone(d.typed);
        } else {
          await send({ type: 'SET_QUANTITY', lineId: d.line.id, quantity: q, measuredKg });
          setSelectedLineId(d.line.id);
        }
        setKg(null);
      } catch (err) {
        if (onFatal(err)) return setKg(null);
        // POS-4: kayda geçmiş kalemin miktarı düşürülemez: iptal/zayi penceresi.
        if (errorCode(err) === 'POS_LINE_SENT' && d.mode === 'edit' && opsRef.current?.available) {
          setKg(null);
          return opsRef.current.openRemove(d.line);
        }
        setKgError(posPhrase(errorText(err), tr));
      } finally {
        setKgBusy(false);
      }
    },
    [kg, kgBusy, ticket.server, send, selectAdded, onFatal, typedDone],
  );

  // Barkoddan sonra başka bir zorunlu seçim sorulursa okutulan boyu ve adedi koru.
  const barcodeFailure = useCallback((cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>, err: unknown) => {
    if (err instanceof ApiError && err.code && NEEDS_CHOICE_CODES.has(err.code)) {
      const details = err.details as { menuItemId?: string; portionPick?: string } | undefined;
      const item = itemMap.get(details?.menuItemId ?? cmd.menuItemId ?? '');
      if (item) {
        const groups = itemGroups(item, groupMap);
        const pick = details?.portionPick;
        const group = pick && groups.find((g) => g.kind === 'PORTION' && g.options.some((o) => o.id === pick));
        const selection = group ? toggleOption(defaultOptionSelection(groups), group, pick, groups) : undefined;
        const open = (unitPrice?: number) => {
          setChoiceError(null);
          setChoice({ mode: 'add', item, quantity: cmd.quantity, seq: ++dialogSeq, selection, unitPrice });
        };
        if (item.openPrice && opsRef.current) {
          void opsRef.current.askPrice(item).then((price) => {
            if (price !== null) open(price);
          });
        } else open(cmd.unitPrice);
        return;
      }
    }
    failOrPrice(cmd)(err);
  }, [itemMap, groupMap, failOrPrice]);

  const scan = useCallback(
    (code: string) => {
      const item = items.find((i) => matchesBarcode(i, code));
      // Barkodla gelen seçimli ürün varsayılanlarla eklenir; zorunlu seçim eksikse pencere açılır.
      if (item?.centerClosed) return addItem(item);
      if (item && needsDialog(item) && !item.openPrice) {
        const m = takeMultiplier();
        if (m !== null && !Number.isInteger(m)) {
          setNotice({ severity: 'warning', text: item.name + ' ' + tr('adetle satılır; çarpan tam sayı olmalı.', 'Whole units only') });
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
      const cmd: TicketCommand = { type: 'ADD_ITEM', barcode: code, ...(m && m !== 1 ? { quantity: m } : {}) };
      send(cmd).then(
        (t) => setSelectedLineId(t.lines[t.lines.length - 1]?.id ?? null),
        (err) => {
          // d1c: boy barkodu birden çok üründe → "Hangi ürün?" listesi.
          const candidates = err instanceof ApiError && err.code === 'POS_BARCODE_AMBIGUOUS' ? barcodeCandidatesOf(err.details) : [];
          if (candidates.length) return setBarcodeChoice({ code, candidates, quantity: m && m !== 1 ? m : undefined });
          barcodeFailure(cmd, err);
        },
      );
    },
    [items, addItem, send, fail, barcodeFailure, openChoice, takeMultiplier],
  );

  const pickBarcode = useCallback(
    (c: BarcodeCandidate) => {
      const bc = barcodeChoice;
      if (!bc) return;
      setBarcodeChoice(null);
      const cmd: TicketCommand = { type: 'ADD_ITEM', menuItemId: c.menuItemId, barcode: bc.code, ...(bc.quantity ? { quantity: bc.quantity } : {}) };
      send(cmd).then(
        (t) => setSelectedLineId([...t.lines].reverse().find((l) => l.menuItemId === c.menuItemId)?.id ?? null),
        (err) => barcodeFailure(cmd, err),
      );
    },
    [barcodeChoice, send, barcodeFailure],
  );

  const closeChoice = useCallback(() => {
    setChoice(null);
    setChoiceError(null);
  }, []);

  const submitChoice = useCallback(
    async (r: ChoiceResult) => {
      const d = choice;
      if (!d || choiceBusy || choiceStale) return;
      const selection: SelectionPayload = r.components ? { components: r.components } : { options: r.options ?? [] };
      setChoiceBusy(true);
      setChoiceError(null);
      try {
        if (d.mode === 'add') {
          const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
          // POS-2b: adet boyunca dağıtılmış seçim tek komutta (`units`); aynı seçimli adetleri sunucu birleştirir.
          const price = d.unitPrice !== undefined ? { unitPrice: d.unitPrice } : {};
          const cmd: TicketCommand = r.units?.length
            ? { type: 'ADD_ITEM', menuItemId: d.item.id, units: r.units, ...price }
            : { type: 'ADD_ITEM', menuItemId: d.item.id, ...(r.quantity !== 1 ? { quantity: r.quantity } : {}), ...selection, ...(r.note ? { note: r.note } : {}), ...price };
          const t = await send(cmd);
          const line = t.lines.find((l) => !before.has(l.id)) ?? [...t.lines].reverse().find((l) => l.menuItemId === d.item.id);
          if (line) setSelectedLineId(line.id);
          if (d.typed) typedDone(d.typed);
        } else {
          const quantity = r.quantity !== d.line.quantity ? { quantity: r.quantity } : {};
          const lineId = rt.engine.alias(d.line.id);
          await send({ type: 'UPDATE_LINE', lineId, ...selection, ...quantity, note: r.note });
          setSelectedLineId(lineId);
        }
        writeLastChoice(d.item.id, selection);
        // Açık kalsın: aynı ürün varsayılanlarla yeniden (yeni anahtar pencereyi sıfırlar).
        if (lastScope.current !== priceScope) return;
        if (d.mode === 'add' && keepOpen) {
          const added = r.units?.length ?? r.quantity;
          setChoice({ mode: 'add', item: d.item, seq: ++dialogSeq, flash: `${added > 1 ? `${added} × ` : ''}${d.item.name} ` + tr('eklendi. Yeni seçim yapabilirsiniz.', 'Added. Choose again.'), ...(d.unitPrice !== undefined ? { unitPrice: d.unitPrice } : {}) });
          return;
        }
        setChoice(null);
      } catch (err) {
        if (onFatal(err)) {
          setChoice(null);
          return;
        }
        if (r.components && ['POS_SET_INVALID', 'POS_SET_PAUSED', 'POS_OPTION_UNAVAILABLE', 'POS_ITEM_UNAVAILABLE'].includes(errorCode(err) ?? '')) {
          closeChoice();
          fail(err);
          await refreshPkg();
          return;
        }
        // Seçim hatası (400) ya da çatışma: pencere açık kalır, sunucunun Türkçe mesajı gösterilir.
        setChoiceError(posPhrase(errorText(err), tr));
      } finally {
        setChoiceBusy(false);
      }
    },
    [choice, choiceBusy, choiceStale, rt, ticket.server, send, onFatal, keepOpen, priceScope, closeChoice, fail, refreshPkg, typedDone],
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

  const localCategory = useCallback((id: string) => {
    const categoryId = itemMap.get(id)?.categoryId;
    return categoryId ? categoryNames.get(categoryId) : undefined;
  }, [itemMap, categoryNames]);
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
      if (view?.id) setChoice({ mode: 'edit', ticketId: view.id, item, line, seq: ++dialogSeq });
    },
    [itemMap, view?.id],
  );

  const saveNote = useCallback(
    async (note: string | null) => {
      const line = noteLine;
      if (!line || noteBusy || noteStale) return;
      setNoteBusy(true);
      setNoteError(null);
      try {
        await send({ type: 'SET_NOTE', lineId: rt.engine.alias(line.id), note });
        setNoteTarget(null);
      } catch (err) {
        if (onFatal(err)) return setNoteTarget(null);
        setNoteError(posPhrase(errorText(err), tr));
      } finally {
        setNoteBusy(false);
      }
    },
    [noteLine, noteBusy, noteStale, send, onFatal, rt],
  );

  const scanAnyRef = useRef<(code: string) => void>(() => undefined);
  // Yazarak sipariş: aramaya uyan ürün yoksa metin "2 çay, 1 tost" diye okunur.
  const typedRows = useMemo(() => {
    if (!query.trim() || visible.length || readOnly || bestMatch(items, query)) return null;
    const now = new Date();
    return parseTypedOrder(query, items.filter((i) => !i.categoryId || !nav.hidden?.has(i.categoryId)), groupMap, (i) => !!closedItem({ type: 'ADD_ITEM', menuItemId: i.id }, itemMap, groupMap, undefined, pkg?.terminal?.timezone, now), typedPicks);
  }, [query, visible, readOnly, items, nav, groupMap, itemMap, pkg?.terminal?.timezone, typedPicks]);
  useLayoutEffect(() => { typedNow.current = typedRows; });
  // "Hangisi?" yanıtı yalnız o satıra aittir: satır kutudan kalkınca unutulur.
  useEffect(() => setTypedPicks((now) => {
    const kept = [...now].filter(([key]) => typedRows?.some((r) => r.key === key));
    return kept.length === now.size ? now : new Map(kept);
  }), [typedRows]);
  const addRoundRef = useRef<typeof repeatRound>(async () => undefined);
  const addTyped = useCallback(() => {
    const ready = typedRows?.filter((r) => r.state === 'READY') ?? [];
    if (!ready.length) return;
    // Eklenemeyen ürün bildirimde adıyla yazılır; kutuda yalnız sorulacaklar kalır.
    setTypedPicks(new Map());
    setQuery(leftText(typedRows!.filter((r) => r.state !== 'READY')));
    void addRoundRef.current({ text: '', skipped: [], names: ready.map((r) => r.item!.name),
      commands: ready.map((r) => ({ type: 'ADD_ITEM', menuItemId: r.item!.id, quantity: r.quantity, ...r.choices, ...(r.note ? { note: r.note } : {}) })) },
      // Adisyon ya da bağlantı durdurdu: eklenmeyenler kutuya döner. Eklendiği bilinmeyen "?" ile döner, sorulmadan yeniden eklenmez.
      (from, unknown, rejected) => typedBack([...rejected.map((i) => ready[i]), ...ready.slice(from)], unknown ? ready[from] : undefined));
  }, [typedRows, typedBack]);
  const openTyped = (row: TypedRow) => addItem(row.item!, row);
  const pickTyped = (row: TypedRow, item: SaleItem) => setTypedPicks((now) => new Map(now).set(row.key, item.id));
  const searchEnter = useCallback(() => {
    const raw = query.trim();
    if (!raw) return;
    if (isBoardingPass(raw)) {
      setQuery('');
      return scanAnyRef.current(raw);
    }
    const hit = bestMatch(items, raw);
    if (hit) addItem(hit);
    else if (typedRows) {
      if (typedRows.some((r) => r.state === 'READY')) addTyped();
      else setNotice({ severity: 'info', text: tr('Listeden seçin.', 'Choose from the list.') });
      return;
    }
    else if (visible.length > 1) {
      setNotice({ severity: 'info', text: tr('Birden fazla ürün bulundu. Listeden bir ürün seçin.', 'Multiple products found. Choose one from the list.') });
      return;
    }
    else if (/^\d{4,}$/.test(raw)) scan(raw);
    else {
      setNotice({ severity: 'warning', text: `"${raw}" ` + tr('ile eşleşen ürün yok.', 'No matching product') });
      return;
    }
    setQuery('');
  }, [query, items, visible, typedRows, addTyped, addItem, scan, tr]);

  const changeQty = useCallback(
    (line: ViewLine, delta: number) => {
      if (line.pending) return;
      // POS-4: kayda geçmiş kalemin adedi azaltılamaz: iptal/zayi penceresi (1 adet).
      const o = opsRef.current;
      if (delta < 0 && o?.available && !o.isDraft(line)) return o.openRemove(line, Math.min(-delta, line.quantity));
      const next = line.quantity + delta;
      if (delta > 0 && !line.menuItemId && line.unitPrice * next > 100_000_000) {
        return setNotice({ severity: 'warning', text: tr('Satır sınırı', 'Line limit') + ' · ' + fmtMoney(100_000_000, pkg?.terminal.currency) });
      }
      void (next <= 0 ? send({ type: 'REMOVE_LINE', lineId: line.id }) : send({ type: 'SET_QUANTITY', lineId: line.id, quantity: next })).catch(fail);
    },
    [send, fail, tr],
  );
  const removeLine = useCallback(
    (line: ViewLine) => {
      const o = opsRef.current;
      if (o?.available && !line.pending && !o.isDraft(line)) return o.openRemove(line);
      void send({ type: 'REMOVE_LINE', lineId: line.id }).catch(fail);
    },
    [send, fail],
  );
  const clearRef = useRef<() => Promise<void>>(async () => undefined);
  /** Temizle: kayda geçmiş kalem varsa adisyon iptali (sebep), yoksa eski akış (kalemleri çıkar, boş adisyonu kapat). */
  const clearBlocked = useCallback(() => {
    if (sendingLocal) return tr('Mutfak fişi basılıyor. Lütfen bekleyin.', 'Printing the kitchen ticket. Please wait.');
    const id = ticket.server?.id;
    if (!id) return null;
    const own = rt.outbox.forTicket(id);
    if (own.some(e => e.cmd?.type === 'PAY')) {
      return tr('Bekleyen ödeme var. Ödeme sonucu gelmeden adisyon temizlenemez.', 'Wait for the pending payment before clearing the ticket.');
    }
    if (own.some(e => kitchenSend(e.cmd)) || printedAtTill(id) || (rt.offline && lines.some(l => l.sent))) {
      return tr(KITCHEN_SENT_TEXT, 'This item was sent to the kitchen. Reconnect to void it.');
    }
    return null;
  }, [rt, ticket.server?.id, lines, sendingLocal, tr]);

  const askClear = useCallback(() => {
    const blocked = clearBlocked();
    if (blocked) return setNotice({ severity: 'warning', text: blocked });
    const o = opsRef.current;
    if (o?.available && lines.some((l) => !l.pending && !o.isDraft(l))) {
      // Kayda geçmiş kalem varken temizlemek adisyon iptalidir; yetkisi olmayana iptal akışı açılmaz.
      if (o.ops?.can.cancelTicket === false) return setNotice({ severity: 'error', text: tr('Kayda geçmiş ürünü olan adisyonu iptal etme yetkiniz yok.', 'You are not allowed to cancel a ticket with recorded items.') });
      return o.cancelTicket();
    }
    if (lines.length) setConfirmClear(true);
    else void clearRef.current();
  }, [lines, clearBlocked, tr]);

  const paidDone = useCallback(
    (res: Ticket, destination?: 'PIN' | 'QUICK' | 'TABLES', restored = false) => {
      if (res.status !== 'PAID') return;
      // Eşik son nakit ödemeyle aşılmış olabilir. Kesintide eşitleme zaten yeniler.
      if (!restored && !res.queuedClose && res.payments?.some(p => p.kind === 'CASH')) void rt.refreshDrawer();
      setNotice(current => current?.sticky ? null : current);
      // Para üstünü teslim etmeden yeni satışa geçme. PIN kilidi daima öncelikli.
      const showChange = !restored && destination && destination !== 'PIN' && settings.afterPayment !== 'PIN' && lastChange(res) > 0;
      setAfterChange(showChange ? destination : undefined);
      setPaid(destination && !showChange ? null : res);
      // POS-10b: kuyrukta kapanan adisyon: açık listelerden çıkar, masa yerelde boşalır.
      if (res.queuedClose) setOpenTickets((list) => list.filter((x) => x.id !== res.id));
      ticket.switchTo(null);
      setSelectedLineId(null);
      void loadOpen();
      if (destination && (destination === 'PIN' || settings.afterPayment === 'PIN')) onLock();
      else if (!showChange && destination === 'TABLES') onFloor?.();
    },
    [ticket, loadOpen, onLock, onFloor, settings.afterPayment, rt],
  );

  // ---- POS-5: ödeme ----
  const lineImage = useCallback((id: string) => itemMap.get(id)?.imageUrl, [itemMap]);
  const orderTypes = settings.orderTypes ?? [];
  const [typePromptId, setTypePromptId] = useState<string | null>(null);
  const typePrompt = !typeBlocked && !unknownTypePrice && !!typePromptId && typePromptId === activeId && !typeName && !!orderTypes.length;
  useEffect(() => { if (!typePrompt) setTypePromptId(null); }, [typePrompt]);
  const requestOrderType = () => {
    if (!activeId || serverRef.current?.id !== activeId) return;
    if (typeBlocked || unknownTypePrice) return setNotice({ severity: 'warning', text: typeHint });
    if (orderTypes.length && !typeName) setTypePromptId(activeId);
    else setNotice({ severity: 'warning', text: tr('Sipariş türü ayarlarını kontrol edin.', 'Check the order type settings.') });
  };
  // Havalimanı satışı: uçuş yalnız bağlıyken yazılır; kesintide alınan nakit bunu beklemez.
  const flightOn = (settings.boardingPass ?? 'OFF') !== 'OFF' && !view?.orderTypeExempt;
  const [flightAsk, setFlightAsk] = useState<{ id: string; legs?: BoardingPass[] } | null>(null);
  const flightOpen = flightOn && !!flightAsk && flightAsk.id === activeId;
  const saveFlight = (boardingPass: BoardingPass | null) => send({ type: 'SET_INFO', boardingPass })
    .then(() => setFlightAsk(null), err => { setFlightAsk(null); fail(err); });
  const directCard = online && !ticket.queued && ticket.server && !ticket.server.localOnly &&
    rt.hub.directCard && !rt.hub.unsettledTicket(ticket.server);
  const payments = usePayments({
    discountMenu: verifiedMenu,
    // Yeni sunucuda adisyon üyelik gereksinimini bildirir. Kayıt izni kapalı olsa da alan gelir.
    cardMenuPending: !menuReady && typeof opsCtl.ops?.can.addMember !== 'boolean',
    retryCardMenu: pkgError ? refreshPkg : undefined,
    packageSale,
    currency: pkg?.terminal.currency,
    currencyRates: ticketRates(verifiedMenu, tablePrices, areaId),
    refreshRates: refreshPkg,
    onOrderTypeRequired: requestOrderType,
    onPackageMemberRequired: id => {
      if (stillOn(id)) setPackageCustomer(id);
    },
    cashierId: session.staff.membershipId,
    lineImage: settings.showImages === false ? undefined : lineImage,
    api,
    server: ticket.server,
    methods,
    shortcutCatalog: allMethods,
    methodNotice: waitingForAccess
      ? tr('Ödeme yetkileri doğrulanamadı. Bağlantıyı kontrol edin.', 'Payment permissions unavailable. Check the connection.')
      : allMethods.length && !methods.length
        ? tr('Bu hesapla kullanabileceğiniz bir ödeme yöntemi yok.', 'No payment method is available for this account.')
        : undefined,
    settings: cfg?.version === 'yerel' ? undefined : settings,
    ops: opsCtl.ops,
    can: cfg?.can as Record<string, unknown> | undefined,
    staff,
    online,
    busy: ticket.busy,
    readOnly,
    payAllowed,
    isDraft: (l) => (opsCtl.available ? opsCtl.isDraft(l) : false),
    run: async cmd => {
      const result = await ticket.run(cmd);
      // Yöntem düzeltmesinde eski veya yeni yöntem nakit olabilir.
      if (cmd.type === 'PAYMENT_VOID' || cmd.type === 'PAYMENT_RETURN' ||
          cmd.type === 'PAYMENT_EDIT' || cmd.type === 'PAYMENT_RESTORE') void rt.refreshDrawer();
      return result;
    },
    runPay: async (cmd, opts) => {
      const result = await ticket.runPay(cmd, directServer ? { ...opts, cashFallback: false } : opts);
      // Tam kapanışta paidDone, kuyrukta eşitleme yeniler.
      if (opts.cashMethod && !result.queued && result.ticket.status === 'OPEN') void rt.refreshDrawer();
      return result;
    },
    prepareExternal: ticket.prepareExternal, cancelExternal: ticket.cancelExternal,
    hubOutdated: rt.hub.route === 'hub' && rt.hub.mirror.hub?.cloudReservations !== true,
    resolveTicket: id => rt.engine.ticketAlias(id),
    resolveLine: id => rt.engine.alias(id),
    queue: { active: queueActive, hubCash: rt.hub.route === 'hub', onlineHold: rt.hub.onlineHoldReady, cardCheckPending: rt.hub.needsPaymentCheck || (rt.hub.role === 'client' && !directCard), shared: rt.hub.role === 'hub' || rt.hub.route === 'hub', allowCash: rt.policy.allowCash && drawerOk && !missingPrice, cardLater: !directServer && rt.policy.enabled && rt.policy.cardLater && !missingPrice && rt.hub.role !== 'client' && !rt.hub.needsPaymentCheck, cashBlock: missingPrice ?? cashBlock },
    ...(together ? { together } : {}),
    onDrawerStatus: (open: boolean) => rt.noteDrawer(open ? 'open' : 'closed'),
    view: queueActive ? (view as Ticket | null) : null,
    adopt: ticket.adopt,
    onFatal,
    notify: setNotice,
    onPaid: paidDone,
    onRestored: (res, notice) => {
      paidDone(res, res.tableId ? 'TABLES' : 'QUICK', true);
      if (settings.afterPayment === 'PIN') onPinRestoreNotice?.(notice.text);
      else if (res.tableId && onFloor) onFloorNotice?.(notice);
      else setNotice(notice);
    },
    onRequested: onRefundDone,
    onRefunded: (t, result) => {
      onRefundDone?.();
      void rt.refreshDrawer();
      if (paid?.id !== t.id) return;
      if (settings.afterPayment !== 'PIN' && (settings.afterPayment === 'TABLES' || t.tableId) && onFloor) onFloorNotice?.(result);
      newSale();
    },
    onReopened: (t) => {
      onRefundDone?.();
      void rt.refreshDrawer();
      setPaid(null);
      setDrawer(null);
      ticket.switchTo(t);
      setSelectedLineId(null);
    },
    onOpenTicket: (id) => requestLeave(() => void resume(id)),
    retryDelays,
  });
  const kitchen = useKitchenTicket(api, ticket.server, payments.paying, paid, pkg?.terminal.currency);
  const held = kitchen?.courses.find(c => c.status === 'HELD' && c.pending);

  // Marş başka terminalden gönderilirse pencereyle birlikte kilit beklemesi de biter.
  useEffect(() => {
    if (!held) setWaiting(false);
  }, [held]);

  const newSale = useCallback(() => {
    const fromTable = !!paid?.tableId;
    setAfterChange(undefined);
    setPaid(null);
    // A·S-14: ödeme sonrası yönlendirme (işletme/terminal ayarı).
    if (settings.afterPayment === 'PIN') return onLock();
    if ((afterChange ? afterChange === 'TABLES' : settings.afterPayment === 'TABLES' || fromTable) && onFloor) return onFloor();
    if (!touchKeyboardDevice()) setTimeout(() => searchRef.current?.focus(), 0);
  }, [paid, afterChange, onFloor, onLock, settings.afterPayment]);

  // D1-3: ⋮ menüde "Ürün satış durumu" (yetkiliyse).
  const parentShell = usePosShell();
  const panelMember = useContext(PanelMember);
  const queued = ticket.pendingCount ?? 0;
  const orderBlocked = sending || ticket.busy || queued > 0 || !!ticket.server?.localOnly || !online;
  /** Kesintide mutfak fişi kasadan basılabiliyor ("Mutfağa gönder" düğmesi). */
  const canSendLocal = !online && localKitchen && !readOnly && lines.some((l) => l.sent === false || (l.sent === undefined && (l.queued || l.pending)));
  /** Kesintide kapalı "Gönder" düğmesinin nedeni. */
  const sendHint = !online && lines.length && !readOnly && !canSendLocal ? tr('Bağlantı yok. Siparişi bağlantı gelince gönderebilirsiniz.', 'No connection. You can send the order once reconnected.') : null;
  // POS-4: açık adisyonda ⋮ menüde "Adisyon işlemleri" (F6), işlem yetkisi varsa.
  const opsCan = opsCtl.ops?.can;
  const addMember = online && !readOnly && !ticket.server?.localOnly && opsCan?.addMember === true
    ? api.addMember : undefined;
  const anyOpsRight = !!opsCan && (opsCan.treat || opsCan.void || opsCan.waste || opsCan.discount || opsCan.priceOverride || opsCan.moveTable || opsCan.mergeTable || opsCan.moveLines);
  const ticketOpsOn = opsCtl.available && anyOpsRight && ticket.server?.status === 'OPEN' && !readOnly;
  const shell = useMemo(
    () =>
      parentShell
        ? {
            ...parentShell,
            onLimits: cfg?.can?.stockOut ? () => setLimitsOpen(true) : undefined,
            onStockOut: cfg?.can?.stockOut ? () => setStockOpen(true) : undefined,
            onTicketOps: ticketOpsOn ? () => opsRef.current?.openTicketMenu() : undefined,
            ...(parentShell.status ? { status: { ...parentShell.status, queued } } : {}),
          }
        : null,
    [parentShell, cfg?.can?.stockOut, queued, ticketOpsOn],
  );

  const openDetail = useCallback(
    async (item: SaleItem) => {
      if (readOnly) return setNotice({ severity: 'warning', text: tr('Adisyon salt okunur; önce devralın.', 'Read only') });
      const m = takeMultiplier();
      if (m !== null && !Number.isInteger(m)) return setNotice({ severity: 'warning', text: item.name + ' ' + tr('adetle satılır. Çarpan tam sayı olmalı.', 'Whole units only') });
      const price = item.openPrice ? await opsRef.current?.askPrice(item) : item.price;
      if (price == null || lastScope.current !== priceScope) return;
      setDetailError(null);
      setDetail({ item: { ...item, price }, quantity: m ?? 1 });
    },
    [readOnly, takeMultiplier, priceScope],
  );
  const submitDetail = useCallback(
    async (v: { quantity: number; note: string | null }) => {
      const item = detail?.item;
      if (!item || detailBusy) return;
      setDetailBusy(true);
      setDetailError(null);
      try {
        const before = new Set((ticket.server?.lines ?? []).map((l) => l.id));
        const t = await send({ type: 'ADD_ITEM', menuItemId: item.id, ...(item.openPrice ? { unitPrice: item.price } : {}), ...(v.quantity !== 1 ? { quantity: v.quantity } : {}), ...(v.note ? { note: v.note } : {}) });
        selectAdded(t, item.id, before);
        setDetail(null);
      } catch (err) {
        if (onFatal(err)) return setDetail(null);
        setDetailError(posPhrase(errorText(err), tr));
      } finally {
        setDetailBusy(false);
      }
    },
    [detail, detailBusy, ticket.server, send, selectAdded, onFatal],
  );

  function saveAndLeave() {
    if (ticket.busy || sending) return;
    if (ticket.server && lines.length && !readOnly) return sendOrder();
    if (settings.afterOrder === 'STAY') return;
    requestLeave(settings.afterOrder === 'PIN' ? onLock : onFloor);
  }

  const requestBill = useCallback(() => {
    const t = ticket.server;
    if (!t || readOnly) return;
    void send({ type: 'SET_STAGE', stage: t.billRequestedAt ? 'ORDERING' : 'BILL' })
      .then((r) => setNotice({ severity: 'info', text: r.billRequestedAt ? tr('Hesap istendi; kasada görünür.', 'Bill requested.') : tr('Hesap isteği geri alındı.', 'Bill request cancelled.') }))
      .catch(fail);
  }, [ticket.server, readOnly, send, fail]);

  const saveGuests = useCallback(
    async (v: TableInfo) => {
      // Başka kasanın güncellediği kuver veya adı, kuyruktaki eski değerle ezme.
      if (naming && (readOnly || !validNameAction || activeTicketId !== nameTarget.current)) return setGuestOpen(false);
      const countChanged = !naming && (v.guestCount !== (view?.guestCount ?? null) || !!v.guests);
      const nameChanged = (allowName || removing) && v.customerName !== (view?.customerName?.trim() || null);
      if (!countChanged && !nameChanged) return setGuestOpen(false);
      setGuestBusy(true);
      setGuestError(null);
      try {
        await send({
          type: 'SET_INFO',
          ...(countChanged ? { guestCount: v.guestCount } : {}),
          ...(v.guests ? { guests: v.guests } : {}),
          ...(nameChanged ? { customerName: v.customerName } : {}),
        });
        setGuestOpen(false);
      } catch (err) {
        if (onFatal(err)) return setGuestOpen(false);
        setGuestError(posPhrase(errorText(err), tr));
      } finally {
        setGuestBusy(false);
      }
    },
    [send, onFatal, view?.guestCount, view?.customerName, naming, readOnly, validNameAction, allowName, removing, activeTicketId],
  );

  const pickWaiter = useCallback(
    async (membershipId: string) => {
      setWaiterBusy(true);
      setWaiterError(null);
      try {
        const cmd = { type: 'SET_WAITER' as const, membershipId };
        if (rt.offline) {
          const now = activeWaiter.current;
          const picked = now?.staff.find(s => s.membershipId === membershipId);
          const by = rt.staff;
          if (!now?.id || !picked || !by || ticket.busy) throw new ApiError(409, tr('Bağlantı ya da yetki değişti. İşlemi yeniden açın.', 'The connection or permissions changed. Open the action again.'));
          const { outcome } = await rt.submit({ kind: 'COMMAND', opId: newOpId(), ticketId: now.id, cmd, waiterName: picked.name,
            terminalId: terminal.id, membershipId: by.membershipId, staffName: by.name, createdAt: new Date().toISOString(), offline: true });
          await outcome;
        } else await send(cmd);
        setWaiterOpen(false);
      } catch (err) {
        if (onFatal(err)) return setWaiterOpen(false);
        setWaiterError(posPhrase(errorText(err), tr));
      } finally {
        setWaiterBusy(false);
      }
    },
    [send, onFatal, rt, ticket.busy, terminal.id, tr],
  );

  const toggleStockOut = useCallback(
    async (target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null, reason?: StockOutReason | null) => {
      try {
        await api.setStockOut(target, out, remaining, reason);
      } catch (err) {
        if (onFatal(err)) return;
        throw err;
      }
      await refreshPkg();
    },
    [api, onFatal, refreshPkg],
  );

  const canHoldEmpty = !!ticket.server && view?.id === ticket.server.id && isOpenQuickSale(view) &&
    !!view.customerName?.trim() && !readOnly && !view.queuedClose;
  const hold = useCallback(() => {
    const t = ticket.server;
    if (!t || (!lines.length && !canHoldEmpty) || ticket.busy) return;
    ticket.switchTo(null);
    setSelectedLineId(null);
    setNotice({ severity: 'info', text: tr(`Adisyon ${ticketLabel(t)} bekletildi. Bekleyenler'den devam edebilirsiniz.`, 'Ticket {id} on hold.').replace('{id}', ticketLabel(t)) });
    void loadOpen();
  }, [ticket, lines.length, canHoldEmpty, loadOpen]);

  const clear = useCallback(async () => {
    setConfirmClear(false);
    // Onay penceresi açıkken ödeme veya mutfak kaydı eklenmiş olabilir.
    const blocked = clearBlocked();
    if (blocked) return setNotice({ severity: 'warning', text: blocked });
    const current = ticket.server;
    if (!current) {
      ticket.switchTo(null);
      return;
    }
    // Toplu çıkarmada kalem kalem "Geri al" önerilmez.
    opsRef.current?.suppressRemoveUndo(true);
    try {
      // POS-10a: sunucuya hiç ulaşmamış adisyon: kuyruktaki işlemleri gönderilmeden çıkar (kayda geçer).
      const own = rt.outbox.entries().filter((e) => e.ticketId === current.id);
      // Hiçbiri gönderilmemişse (gönderilmiş olabilecek kayıt yoksa) sunucuya hiç gitmez.
      if (current.localOnly && own.every((e) => !e.maybeSent && e.state !== 'sending')) {
        await rt.outbox.remove(own.map((e) => e.seq));
        void rt.log.add('discarded', `Temizlendi (${session.staff.name}): ${ticketLabel(current)} · ${own.length} kuyruk işlemi gönderilmeden silindi.`, own.length);
        ticket.switchTo(null);
        setSelectedLineId(null);
        return;
      }
      for (const l of lines) await send({ type: 'REMOVE_LINE', lineId: l.id });
      await send({ type: 'DISCARD' });
      ticket.switchTo(null);
      setSelectedLineId(null);
      void loadOpen();
    } catch (err) {
      fail(err);
    } finally {
      opsRef.current?.suppressRemoveUndo(false);
    }
  }, [ticket, send, fail, loadOpen, lines, rt, session.staff.name, clearBlocked]);
  clearRef.current = clear;

  const showDrawer = useCallback(
    async (mode: DrawerMode) => {
      if (mode === 'RECENT' && !recentAllowed) return;
      if (openScope.current !== scope) return;
      setDrawer(mode);
      const request = drawerRequest.current;
      const current = () => request === drawerRequest.current && openScope.current === scope;
      setDrawerTickets(null);
      setCanPage(false);
      setTransferred(new Set());
      setDrawerError(null);
      setDrawerLoading(true);
      try {
        if (rt.offline) throw new TypeError('Çevrimdışı');
        const n = mode === 'OPEN' ? ++openRead.current.asked : 0;
        const before = mode === 'OPEN' ? await rt.snapshots.openVersions() : undefined;
        if (!current()) return;
        const rows = await api.listTickets(mode);
        if (!current()) return;
        const local = mode === 'OPEN' ? await visibleCached(rt.localTickets()) : [];
        if (!current()) return;
        setCanPage(rows.length === (mode === 'OPEN' ? OPEN_PAGE_SIZE : 30));
        if (mode !== 'OPEN') {
          setDrawerTickets(rows);
          return;
        }
        let accepted: Ticket[] | undefined;
        if (n >= openRead.current.shown) {
          openRead.current.shown = n;
          accepted = await rt.snapshots.saveOpenTickets(rows, limitedTo, before, rows.length < OPEN_PAGE_SIZE);
          if (!current()) return;
        }
        if (!accepted || n < openRead.current.shown) {
          const latest = await lastKnownOpen();
          if (current()) setDrawerTickets(latest);
          return;
        }
        const all = stillOpen([...accepted, ...local]);
        setDrawerTickets(all);
        setOpenCountLimited(rows.length >= OPEN_PAGE_SIZE);
        setOpenTickets(all);
      } catch (err) {
        if (!current() || onFatal(err)) return;
        if (canReadSnapshot(err)) {
          if (mode === 'OPEN') {
            const rows = await lastKnownOpen();
            if (!current()) return;
            setDrawerTickets(rows);
            setOpenCountLimited(rows.length >= 100);
            setOpenTickets(rows);
          } else setDrawerError(new ApiError(0, tr('İnternet gerekli: son satışlar bağlantı gelince listelenir.', 'Internet required'), 'OFFLINE'));
        } else setDrawerError(err);
      } finally {
        if (current()) setDrawerLoading(false);
      }
    },
    [api, onFatal, rt, lastKnownOpen, visibleCached, stillOpen, setDrawer, limitedTo, scope, recentAllowed],
  );

  const previousPast = useRef(pastAllowed);
  useLayoutEffect(() => {
    const narrowed = previousPast.current && !pastAllowed;
    previousPast.current = pastAllowed;
    if (drawer === 'RECENT' && (!recentAllowed || narrowed)) {
      setDrawer(null);
      setDrawerTickets(null);
      setDrawerLoading(false);
      setDrawerError(null);
    }
  }, [drawer, recentAllowed, pastAllowed, setDrawer]);

  const drawerScope = useRef(scope);
  useLayoutEffect(() => {
    const previous = drawerScope.current;
    if (previous === scope) return;
    drawerScope.current = scope;
    // İlk izin yanıtı gecikebilir. Yalnız aynı görevlinin kapsamı genişlediyse
    // açık pencereyi koru ve eski isteğin yerine yeni yetkiyle tekrar oku.
    if (drawer && previous.rt === scope.rt && previous.member === scope.member &&
        previous.limitedTo !== undefined && scope.limitedTo === undefined) {
      void showDrawer(drawer);
      return;
    }
    setDrawer(null);
    setDrawerTickets(null);
    setDrawerLoading(false);
    setDrawerError(null);
  }, [scope, drawer, setDrawer, showDrawer]);

  const [closedPreview, setClosedPreview] = useState<Ticket | null>(null);
  useEffect(() => () => { resumeRequest.current += 1; }, []);
  const cancelOpening = () => {
    resumeRequest.current += 1;
    openingId.current = null;
    setOpening(null);
    lease.restoreReleased();
  };

  const resume = useCallback(
    async (target: Ticket | string) => {
      const id = typeof target === 'string' ? target : target.id;
      const t = typeof target === 'string' ? null : target;
      setDrawer(null);
      const request = ++resumeRequest.current;
      const previous = serverRef.current?.id;
      const stale = () => request !== resumeRequest.current || previous !== serverRef.current?.id;
      const local = t && rt.outbox.entries().find((e) => e.ticketId === id && e.kind === 'OPEN');
      let restore = true;
      openingId.current = id;
      setOpening([tr('Adisyon açılıyor', 'Opening ticket'), t && ticketLabel(t)].filter(Boolean).join(' '));
      try {
        // Yerel yetki okuması da beklerken hesap devredilebilir veya açılış iptal edilebilir.
        if (local) {
          const [allowed] = await visibleCached([rt.localTicket(local)]);
          if (!allowed || stale()) return;
          ticket.switchTo(allowed);
          restore = false;
          setSelectedLineId(null);
          return;
        }
        if (rt.offline) throw new TypeError('Çevrimdışı');
        const fresh = await api.getTicket(id);
        if (stale()) return;
        if (!t && fresh.status !== 'OPEN') {
          if (fresh.id === previous) {
            ticket.adopt(fresh);
            restore = false;
          }
          setClosedPreview(fresh);
          void loadOpen();
          return;
        }
        if (fresh.status !== 'OPEN' || rt.outbox.closedTickets().has(fresh.id)) {
          setNotice({ severity: 'warning', text: tr(`Adisyon #${fresh.number} artık açık değil.`, 'Ticket #{n} is closed.').replace('{n}', String(fresh.number)) });
          void loadOpen();
          return;
        }
        if (fresh.id === previous) {
          ticket.adopt(fresh);
          return;
        }
        ticket.switchTo(fresh);
        restore = false;
        setSelectedLineId(null);
      } catch (err) {
        if (onFatal(err)) {
          restore = false;
          return;
        }
        if (stale()) return;
        if (!local && t && canReadSnapshot(err)) {
          // Liste açıkken başka sekme hesabı devretmiş olabilir. Ekrandaki eski satır kanıt değildir.
          // Kesintide yalnız ana kasada açılan hesap bu cihazın deposunda yoktur. Güncel yayından doğrula.
          const known = (await rt.latestCachedTicket(t.id, t, { requireListed: true })) ?? rt.hub.hubTicket(t.id);
          if (stale()) return;
          if (!known) {
            setNotice({ severity: 'warning', text: tr('Hesap tutarı doğrulanamadı. Bağlantı gelene kadar ödeme almayın.', 'The total could not be verified. Wait for the connection before taking payment.') });
            void loadOpen();
            return;
          }
          if (!(await visibleCached([known])).length || stale()) return;
          if (known.status !== 'OPEN' || rt.outbox.closedTickets().has(known.id)) {
            setNotice({ severity: 'warning', text: tr(`Adisyon #${known.number} artık açık değil.`, 'Ticket #{n} is closed.').replace('{n}', String(known.number)) });
            void loadOpen();
            return;
          }
          ticket.switchTo(known);
          restore = false;
          setSelectedLineId(null);
          setNotice({ severity: 'info', text: tr(`Çevrimdışı: Adisyon ${ticketLabel(known)} son bilinen haliyle açıldı.`, 'Last saved ticket') + (language === 'tr' ? '' : ' ' + ticketLabel(known)) });
          return;
        }
        // Hata hedef hesaba ait. Kaynak hesabın kilit durumunu değiştirme.
        setNotice({ severity: 'error', text: posPhrase(errorText(err), tr) });
      } finally {
        if (restore && !stale()) lease.restoreReleased();
        if (request === resumeRequest.current) {
          openingId.current = null;
          setOpening(null);
        }
      }
    },
    [api, ticket, loadOpen, rt, setDrawer, language, tr, onFatal, lease.restoreReleased, visibleCached],
  );

  const saveCustomer = useCallback(async (customer: string | null) => {
    await send({ type: 'SET_CUSTOMER', customer }).catch((err) => {
      if (onFatal(err)) return;
      throw err;
    });
    setCustomerSaved((n) => n + 1);
  }, [send, onFatal]);

  // ---- Klavye ----
  const [customScope, setCustomScope] = useState<{ context: string; id: string | null; opening?: boolean } | null>(null);
  const saleContext = JSON.stringify([priceScope, session.staff.membershipId]);
  const canCustom = !!settings.customItems && !!pkg && !readOnly && !unknownArea && !unknownTypePrice && !legacy.notice;
  const oldHub = rt.hub.lacksCustomItems && (!online || rt.hub.route === 'hub');
  // İlk ürün gönderiminde boş satış önce yerel, sonra sunucu kimliği alır.
  // Yalnız aynı adisyonun doğrulanmış kimlik geçişinde taslağı koru.
  const firstCustom = customScope?.opening && !customScope.id && !!activeId;
  const customOpen = canCustom && !oldHub && customScope?.context === saleContext &&
    (customScope.id === activeId || !!firstCustom || (!!customScope.id && rt.engine.ticketAlias(customScope.id) === activeId));
  useLayoutEffect(() => {
    if (!customOpen) setCustomScope(null);
    else if (firstCustom) setCustomScope({ context: saleContext, id: activeId });
  }, [customOpen, firstCustom, saleContext, activeId]);
  const [infoOpen, setInfoOpen] = useState(false);
  const dialogOpen = flightOpen || infoOpen || customOpen || typePrompt || legacy.open || !!closedPreview || !!opening || sending || !!leave || kitchenOpen || waiting || payments.dialogOpen || !!paid || customerOpen || packageOpen || !!packageCustomer || confirmClear || !!drawer || !!choice || !!noteLine || !!kg || multDialog || !!guestOpen || waiterOpen || stockOpen || opsCtl.dialogOpen || !!detail || limitsOpen || !!barcodeChoice;
  // D1-14: açık pencere / giden komut kilidi bekletir; POS-10a: kesikte kuyruk boşalamaz, kilit yine düşer.
  useIdleHold((dialogOpen && !opening) || ticket.busy || (queued > 0 && online));
  // POS-4: F4 seçili kalemin işlemleri, F6 adisyon işlemleri.
  const prompted = useRef<string | null>(null);
  useEffect(() => {
    const current = queueActive ? view : ticket.server;
    if (!current?.needsGuestCount) { prompted.current = null; return; }
    if (current.status !== 'OPEN' || current.serviceCharge?.type !== 'PER_GUEST' || prompted.current === current.id
      || (queueActive && !current.lines.length) || dialogOpen || ticket.busy || readOnly || (!queueActive && !opsCtl.available)) return;
    prompted.current = current.id;
    if (queueActive) { setGuestError(null); setGuestOpen(true); }
    else opsCtl.askGuestCount();
  }, [ticket.server, ticket.busy, queueActive, view, dialogOpen, readOnly, opsCtl]);

  const opsOn = opsCtl.available && !!ticket.server && ticket.server.status === 'OPEN';
  const lineActions = useCallback(
    (line?: ViewLine) => {
      const l = line ?? lines.find((x) => x.id === selectedLineId);
      if (!l || l.pending || !opsRef.current?.available) return;
      setSelectedLineId(l.id);
      opsRef.current.openLine(l);
    },
    [lines, selectedLineId],
  );
  // Adisyondaki kalem listesi `memo`lu: ona giden değerler çizimler arasında aynı kalsın.
  const openNote = useCallback((l: ViewLine) => {
    setNoteError(null);
    if (view?.id) setNoteTarget({ ticketId: view.id, line: l });
  }, [view?.id]);
  const panelTicket = useMemo(
    () => (language !== 'tr' && view ? { ...view, lines: view.lines.map(l => ({ ...l, name: l.menuItemId && itemMap.get(l.menuItemId)?.name || l.name })) } : view),
    [language, view, itemMap],
  );
  const ticketMenu = useCallback(() => {
    if (opsOn) opsRef.current?.openTicketMenu();
  }, [opsOn]);
  const scanEnabled = !dialogOpen && !!pkg && !readOnly;
  // Biniş kartı hiçbir durumda ürün aramaya gitmez: yolcunun adı kuyruğa ya da sunucuya yazılmasın.
  const scanAny = useCallback((code: string) => {
    if (!isBoardingPass(code)) return scan(code);
    if (!flightOn) return setNotice({ severity: 'warning', text: tr('Bu bir biniş kartı, ürün olarak eklenmez.', 'This is a boarding pass, not a product.') });
    if (!online || queueActive) return setNotice({ severity: 'warning', text: tr('Biniş kartını bağlantı gelip kuyruk boşalınca yeniden okutun.', 'Scan the boarding pass again once you are back online.') });
    const legs = readBoardingPass(code);
    if (!legs.length) return setNotice({ severity: 'warning', text: tr('Uçuş okunamadı. Uçuş numarasını TK2134 gibi yazın.', 'Flight not recognised. Enter it like TK2134.') });
    if (!activeId || !lines.length) return setNotice({ severity: 'warning', text: tr('Önce ürün ekleyin, sonra biniş kartını okutun.', 'Add an item before scanning the boarding pass.') });
    if (legs.length > 1) return setFlightAsk({ id: activeId, legs });
    void send({ type: 'SET_INFO', boardingPass: legs[0] }).catch(fail);
  }, [flightOn, online, queueActive, scan, activeId, lines.length, tr, send, fail]);
  scanAnyRef.current = scanAny;
  const scanner = useMarketScan(scanAny, scanEnabled);
  // Klavye okuyucusu satırları kendi tamponunda birleştirir.
  useBarcode(scanAny, scanEnabled, scanner.market, { onRead: dropKeys });
  useEffect(() => {
    if (!scanEnabled) return;
    const read = (e: Event) => {
      if (document.visibilityState !== 'visible' || document.querySelector('[role="dialog"], [role="menu"]')) return;
      scanner.read((e as CustomEvent<string>).detail);
    };
    window.addEventListener('pos-barkod', read);
    return () => window.removeEventListener('pos-barkod', read);
  }, [scanEnabled, scanner.read]);

  const clearMultiplier = useCallback(() => {
    multRef.current = null;
    setMultiplier(null);
    setMultDraft('');
  }, [setMultDraft]);
  const commitMultiplier = useCallback((text: string) => {
    if (ambiguousMultiplier(text)) {
      // Hızlı klavyede son rakam henüz ekrana yansımamış olabilir.
      clearMultiplier();
      setMultDraftState(text);
      setMultDialog(true);
      return;
    }
    const m = entryQuantity(text);
    if (m === null) {
      setMultDraft('');
      setNotice({ severity: 'warning', text: tr(`Tek seferde en fazla ${MAX_ENTRY} ürün girilebilir.`, 'Maximum per entry: {n}').replace('{n}', String(MAX_ENTRY)) });
      return;
    }
    multRef.current = m;
    setMultiplier(m);
    setMultDraft('');
  }, [clearMultiplier, setMultDraft, tr]);

  function requestLeave(next?: () => void, asked = false, after?: Promise<unknown>) {
    if (!next || sending) return;
    if (ticket.busy || (queued && online)) {
      setNotice({ severity: 'warning', text: tr('Önce bekleyen işlemin tamamlanmasını bekleyin.', 'Wait for the pending operation.') });
      return;
    }
    // Kesikken taslaklar kalıcı kuyrukta kalır. Sunucudan onay ya da silme istenmez.
    if (!online || readOnly || !ticket.server) {
      setUnpaid(undefined);
      return next();
    }
    if (basket.length) return setLeave({ next, id: ticket.server.id, version: ticket.server.version, asked });
    const id = ticket.server.id;
    // Beklet düğmesi ve ekranı kilitlemek satışı bilerek açık bırakır; onlar buradan geçmez ya da `asked` gelir.
    if (!asked && asksUnpaid(lines.length)) return setUnpaid({ next, id });
    setUnpaid(undefined);
    setSending(true);
    void lease.release().then(() => after).then(() => { if (stillOn(id)) next(); }, fail).finally(() => setSending(false));
  }

  const asksUnpaid = (left: number) => settings.askQuickExit && !!view && isOpenQuickSale(view) && left > 0 && !view.customerName?.trim();
  // "Onayla ve çık" kilidi bırakmıştır; satışta kalınırsa düzenleme yeniden başlar.
  function staySelling() {
    setUnpaid(undefined);
    lease.restoreReleased();
  }

  function leaveOpen() {
    if (!unpaid || sending) return;
    const { next, id, sent } = unpaid;
    // Çift dokunuşun ikincisi kapanan pencerenin altındaki masaya geçmesin: ekran bir an örtülü kalır.
    const uncovered = new Promise(resolve => setTimeout(resolve, 400));
    if (!sent) return requestLeave(next, true, uncovered);
    // Sipariş az önce gönderildi ve kilit bırakıldı; ekrandaki kopya bunu henüz bilmeyebilir, yeniden sorulmaz.
    setUnpaid(undefined);
    setSending(true);
    void uncovered.then(() => { if (stillOn(id)) next(); }).finally(() => setSending(false));
  }

  async function decideLeave(discard: boolean) {
    if (!leave || orderBlocked || readOnly) return;
    if (ticket.server?.id !== leave.id || ticket.server.version !== leave.version) {
      setLeave(undefined);
      setNotice({ severity: 'warning', text: tr('Adisyon değişti. Sepeti yeniden kontrol edin.', 'Ticket changed. Check the basket again.') });
      return;
    }
    setSending(true);
    try {
      if (discard) {
        opsCtl.suppressRemoveUndo(true);
        for (const line of basket) await send({ type: 'REMOVE_LINE', lineId: line.id });
      }
      await lease.sendOrder(leave.id);
      if (!stillOn(leave.id)) return;
      if (!leave.asked && asksUnpaid(discard ? lines.length - basket.length : lines.length)) setUnpaid({ next: leave.next, id: leave.id, sent: true });
      else leave.next();
    } catch (err) { fail(err); }
    finally {
      opsCtl.suppressRemoveUndo(false);
      setSending(false);
      setLeave(undefined);
    }
  }
  // Parası alınmış ya da sonucu beklenen satış iptal edilemez.
  const unpaidPart = !!view && amountsOf(view).paid + amountsOf(view).pending > 0;
  const backToFloor = onFloor && settings.tableSales ? () => requestLeave(onFloor) : undefined;
  const delivery = () => requestLeave(() => shellNav.go('/satis/paket'));
  // Marş seçimi hızlı ödeme, klavye ve elle kapatma için ortaktır.
  // POS-10a: ödeme (POS-5'in bütün ödeme akışları) yalnız çevrimiçi ve adisyonun kuyruğu boşken; nedeni söylenir.
  // POS-10b: kuyruk kipinde nakit (ve ayarla kart "sonra eşle") geçer; usePayments yöntemi ayrıca denetler.
  const payGate = (m?: Parameters<typeof payments.offlineOk>[0], offlineSplit = false): boolean => {
    if (unknownTypePrice) return false;
    // Eski ana kasa tür seçemez. Kesintide yalnız tutarı doğrulanmış satış
    // normal ödeme denetimlerine devam eder, kuyruğa tür komutu eklenmez.
    if (!typeBlocked && rules.orderTypeRequired && orderTypes.length && !view?.orderTypeExempt && !typeName && lines.length && !readOnly) {
      requestOrderType();
      return false;
    }
    if (flightOn && settings.boardingPass === 'REQUIRED' && online && !queueActive && activeId && !view?.boardingPass && lines.length && !readOnly) {
      setFlightAsk({ id: activeId });
      return false;
    }
    if (offlineSplit) return true;
    if (!payHintRef.current) return true;
    if (m && payments.offlineOk(m)) return true;
    setNotice({ severity: 'warning', text: payHintRef.current });
    return false;
  };
  /** POS-10a: sunucu kararı isteyen ödeme işlemleri (iade, yeniden açma, bekleyen ödemeler, cari) kesikken açılmaz. */
  const netGate = (what: string, fn: () => void) => () => {
    if (online) return fn();
    setNotice({ severity: 'warning', text: tr(`İnternet gerekli: ${what} bağlantı gelince yapılabilir.`, 'Internet required') });
  };
  function openAssistant() {
    const href = assistantDestination(panelMember, session.staff.membershipId);
    if (!href) {
      setNotice({ severity: 'warning', text: tr('Panel üyeliği eşleşmedi. Kendi hesabınızla giriş yapın.', 'Sign in to the panel with your own account.') });
      return;
    }
    requestLeave(() => {
      onLock();
      shellNav.go(href);
    });
  }
  const quickPay: typeof payments.quick = (...args) => (!payGate(args[0] ?? null) ? undefined : held ? setWaiting(true) : payments.quick(...args));
  function openLoyalty() {
    if (!loyalty || readOnly || ticket.busy || !payGate()) return;
    if (view?.customerLabel) quickPay(loyalty);
    else setCustomerOpen(true);
  }
  const showPayment = (split = false) => {
    if (!payGate(null, split && payments.offlineSplit)) return;
    if (held) return setWaiting(true);
    if (split) payments.openSplit();
    else payments.openScreen();
  };
  // An item-level minus must unambiguously address a single plain draft.
  const subtract = useMemo(() => {
    if (!view || view.status !== 'OPEN' || readOnly || orderBlocked || multiplier != null || multDraft ||
        view.discount || view.discountTotal || view.promoTotal || view.paidTotal || view.pendingTotal) return;
    const actions = new Map<string, () => void>();
    for (const line of lines) {
      const id = line.menuItemId;
      if (!id || inTicket.get(id) !== line.quantity || line.pending || line.queued || !opsCtl.isDraft(line) ||
          line.note || line.configKey || line.children?.length || line.treat || line.discount || line.promo ||
          line.listUnitPrice != null || line.paidQuantity || line.refundedQuantity || pendingLines.includes(line.id)) continue;
      const item = itemMap.get(id);
      if (!item || item.openPrice || item.price !== line.unitPrice || item.kind !== 'ITEM' ||
          item.groupIds?.length || (item.saleUnit && item.saleUnit !== 'PIECE')) continue;
      actions.set(id, () => changeQty(line, -1));
    }
    return actions;
  }, [view, readOnly, orderBlocked, multiplier, multDraft, lines, inTicket, opsCtl.isDraft, pendingLines, itemMap, changeQty]);

  const typeLabel = tr('Sipariş türü', 'Order type');
  const flightRow = flightOn && !!view && (
    <Button variant="outlined" startIcon={<FlightTakeoffOutlinedIcon />} disabled={!online || queueActive || !activeId || !lines.length || readOnly || ticket.busy || sending}
      onClick={() => activeId && setFlightAsk({ id: activeId })} sx={{ minHeight: 48, mx: { xs: 1.5, lg: 3 }, mb: 1, justifyContent: 'flex-start' }}>
      {view.boardingPass ? <bdi dir="ltr">{flightText(view.boardingPass)}</bdi> : tr('Biniş kartı', 'Boarding pass')}
    </Button>
  );
  const typeSelector = orderTypes.length > 0 && !view?.orderTypeExempt && (<>
    <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mx: { xs: 1.5, lg: 3 }, mb: 1,
      color: ds.ink2, fontSize: 14, '& select': { flex: 1, minWidth: 0, maxWidth: 320, minHeight: 48, px: 1.5,
        color: ds.ink, bgcolor: ds.surface, font: 'inherit', fontWeight: 600, borderRadius: '10px', border: '1px solid ' + ds.line } }}>
      {typeLabel}
      <select aria-label={typeLabel} aria-describedby={typeBlocked || unknownTypePrice ? typeHintId : undefined}
        value={unknownTypePrice ? '__unknown__' : typeName ?? ''} disabled={typeBlocked || readOnly || ticket.busy || sending || !!missingPrice}
        onChange={e => {
          const next = e.currentTarget.value || null;
          if (next !== typeName) void send({ type: 'SET_INFO', typeName: next }).catch(fail);
        }}>
        {unknownTypePrice && <option value="__unknown__" disabled>—</option>}
        <option value="">{tr('Standart', 'Standard')}</option>
        {typeName && !orderTypes.includes(typeName) && <option value={typeName} disabled>{typeName}</option>}
        {orderTypes.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </Box>
    {(typeBlocked || unknownTypePrice) && <Alert severity="warning" id={typeHintId}>{typeHint}</Alert>}
  </>);
  const displayTicket = useMemo(() => {
    const moves = new Map<string, typeof off.entries>();
    for (const e of off.entries) {
      if (e.cmd?.type !== 'MOVE_TABLE') continue;
      const list = moves.get(e.ticketId);
      if (list) list.push(e);
      else moves.set(e.ticketId, [e]);
    }
    return (row: Ticket): Ticket => {
      const t = rt.withWaiter(row);
      const entries = moves.get(t.id);
      if (!entries) return t;
      const dest = pendingTableId(t.tableId, entries);
      if (!dest || dest === t.tableId) return t;
      const place = locateTable(floor, dest);
      return { ...t, tableId: dest, tableName: place?.tableName ?? null, areaName: place?.areaName ?? null, orderType: 'DINE_IN' };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- garson, ana kasanın yayınından da okunur
  }, [floor, off.entries, off.hub.tickets, rt]);
  const activeTables = tableMode && view ? [view, ...openTickets.filter(t => t.id !== activeId && displayTicket(t).tableId)] : [];
  const tabs = tableMode && (
    <Box role="group" aria-label={tr('Açık masalar', 'Open tables')}
      sx={{ display: 'flex', gap: 1, px: { xs: 1.5, lg: 3 }, pb: { xs: 1, lg: 2 }, minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 1, flex: 1, overflowX: 'auto', scrollbarWidth: 'thin' }}>
        {activeTables.map(original => {
          const t = original.id === activeId ? original : displayTicket(original);
          const current = t.id === activeId;
          const numbered = t.tableName?.match(/^(.+?\s+)(\d+)$/);
          const label = [t.areaName, t.tableName, ticketLabel(t)].filter(Boolean).join(' · ');
          return (
            <Button key={t.id} aria-current={current ? 'page' : undefined} title={label} aria-label={label}
              disabled={ticket.busy || sending} onClick={() => { if (!current) requestLeave(() => void resume(original)); }}
              sx={{ minHeight: 44, flexShrink: 0, px: { xs: 1.25, lg: 2 }, borderRadius: '10px', gap: 1.5, whiteSpace: 'nowrap',
                border: '1px solid ' + (current ? ds.surface : ds.line),
                bgcolor: current ? ds.surface : 'transparent', color: current ? ds.ink : ds.ink2 }}>
              {numbered ? <span>{numbered[1]}<strong>{numbered[2]}</strong></span> : t.tableName || ticketLabel(t)}
              {!phone && <Typography component="span" sx={{ fontSize: 13 }}>{t === original ? fmtMoney(t.total, pkg?.terminal.currency) : tr('Taşındı', 'Moved')}</Typography>}
            </Button>
          );
        })}
      </Box>
      {backToFloor && <Button onClick={backToFloor} disabled={ticket.busy || sending} startIcon={<AddIcon />}
        sx={{ bgcolor: ds.surface, color: ds.ink, border: '1px solid ' + ds.line, borderRadius: '10px', px: 1.75, minHeight: 44 }}>
        {tr('Yeni', 'New')}
      </Button>}
    </Box>
  );
  const keyState = useRef({ dialogOpen, selectedLineId, lines, fKeys: payments.fKeys, quick: quickPay, payScreen: showPayment, changeQty, removeLine, unitOf, editKg, multiplier, commitMultiplier, clearMultiplier, setMultDraft, onFloor: backToFloor, lineActions, ticketMenu, readOnly });
  keyState.current = { dialogOpen, selectedLineId, lines, fKeys: payments.fKeys, quick: quickPay, payScreen: showPayment, changeQty, removeLine, unitOf, editKg, multiplier, commitMultiplier, clearMultiplier, setMultDraft, onFloor: backToFloor, lineActions, ticketMenu, readOnly };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if (s.dialogOpen || document.querySelector('[role="dialog"], [role="menu"]') || e.ctrlKey || e.metaKey || e.altKey) return;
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
      if ((e.key === 'F4' || e.key === 'F6') && !s.readOnly) {
        e.preventDefault();
        if (e.key === 'F4') s.lineActions();
        else s.ticketMenu();
        return;
      }
      // POS-5: F7 ödeme ekranı; F1–F12 yöntem kısayolu (varsayılan F8 nakit, F9 kart) tek dokunuşla tam ödeme.
      if (e.key === 'F7' && !s.readOnly) {
        e.preventDefault();
        s.payScreen();
        return;
      }
      const fm = s.fKeys.get(e.key);
      if (fm) {
        e.preventDefault();
        s.quick(fm, true);
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.key.length === 1 && !e.repeat) return holdKey(e.key, e.timeStamp);
      if (e.key === 'Shift') return;
      flushKeys();
      if (typeKey.current(e.key)) e.preventDefault();
    };
    typeKey.current = (key) => {
      const s = keyState.current;
      // Toplu kalem: rakamlar yazılır, × ya da * ile çarpan olur, Esc iptal eder.
      // Barkod okuyucunun rakamları da buraya düşer; okuma bitince (scan) taslak silinir.
      const draft = draftRef.current;
      if (/^[0-9]$/.test(key) || ((key === ',' || key === '.') && draft && !/[.,]/.test(draft))) {
        if (draft.length < 8) s.setMultDraft(draft + key);
        return false;
      }
      if ((key === '*' || key === 'x' || key === 'X' || key === '×') && draft) {
        s.commitMultiplier(draft);
        return true;
      }
      if (key === 'Backspace' && draft) {
        s.setMultDraft(draft.slice(0, -1));
        return true;
      }
      if (key === 'Escape' && (draft || s.multiplier !== null)) {
        s.clearMultiplier();
        return true;
      }
      if (!s.selectedLineId) return false;
      const line = s.lines.find((l) => l.id === s.selectedLineId);
      if (!line) return false;
      const isKg = s.unitOf(line) === 'KG';
      if ((key === '+' || key === 'Add' || key === '-' || key === 'Subtract') && isKg) s.editKg(line);
      else if (key === '+' || key === 'Add') s.changeQty(line, 1);
      else if (key === '-' || key === 'Subtract') s.changeQty(line, -1);
      else if (key === 'Delete') s.removeLine(line);
      else return false;
      return true;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flushKeys, holdKey]);

  async function sendOrder() {
    if (!ticket.server || orderBlocked || readOnly || !lines.length) return;
    const id = ticket.server.id;
    setSending(true);
    try {
      // Kira bırakılınca sunucu taslakları kayda geçirir.
      const saved = await lease.sendOrder(id);
      if (!stillOn(id)) return;
      if (!saved) {
        ticket.switchTo(null);
        setNotice({ severity: 'warning', text: tr('Adisyon başka bir görevliye geçti.', 'Another staff member now has the ticket.') });
        if (settings.afterOrder === 'PIN') onLock();
        return;
      }
      ticket.adopt(saved);
      if (settings.afterOrder === 'PIN') onLock();
      else if (settings.afterOrder === 'STAY' || !onFloor || !tableMode) {
        await lease.retry();
        setNotice({ severity: 'success', text: tr('Sipariş kayda geçti.', 'Order saved.') });
      } else onFloor?.();
    } catch (e) { fail(e); }
    finally { setSending(false); }
  }

  return (
    // Kök kapsayıcı: mutlak konumlu (ekran okuyucu) öğeler sayfayı yana genişletmesin.
    <Box sx={{ position: 'relative', height: 'var(--rp-screen-height, 100dvh)', display: 'grid', gridTemplateRows: opsCtl.opsState.canRetry ? 'auto auto minmax(0,1fr) auto auto' : 'auto minmax(0,1fr) auto auto', gridTemplateColumns: 'minmax(0,1fr)', bgcolor: ds.bg, color: ds.ink, overflow: 'hidden',
      ...(!phone && {
        '--rail-width': { xs: '88px', lg: '112px' },
        '& > main': {
          gridTemplateColumns: [
            wide && 'var(--rail-width)', 'minmax(0,1fr)',
            settings.layout === 'TABLET' ? 'min(42vw, 360px)' : 'clamp(280px, 28vw, 418px)',
          ].filter(Boolean).join(' '),
          gridTemplateRows: wide ? 'minmax(0,1fr)' : 'auto minmax(0,1fr)',
        },
        '& > main > nav': { gridColumn: 1, gridRow: 1, minWidth: 0 },
        '& > main > section': { gridColumn: wide ? 2 : 1, gridRow: wide ? 1 : 2, minWidth: 0 },
        '& > main > aside': { gridColumn: wide ? 3 : 2, gridRow: '1 / -1', minWidth: 0 },
      }),
      ...(phone && {
        '& button': { minHeight: 48, minWidth: 48 },
        '& > header': { flexWrap: 'wrap', gap: 0.5, px: 1, '& button': { whiteSpace: 'nowrap' } },
        '& > main': { gridTemplateColumns: 'minmax(0,1fr)', gridTemplateRows: receipt ? 'minmax(0,1fr)' : 'auto minmax(0,1fr)' },
        '& > main > nav': { display: receipt ? 'none' : 'flex', flexDirection: 'row', overflowX: 'auto', maxHeight: 76, '& button': { flexShrink: 0 } },
        '& > main > section': { display: receipt ? 'none' : 'flex' },
        '& > main > aside': { display: receipt ? 'flex' : 'none', overflowY: 'auto' },
      }),
    }}>
      <PosShellContext.Provider value={shell}>
      <TopBar
        search={
          <CatalogSearch
            onInfo={pkg ? () => setInfoOpen(true) : undefined}
            camera={<SaleCamera disabled={dialogOpen || !pkg || readOnly} market={scanner.market} onScan={scanAny} />}
            query={query}
            onQuery={setQuery}
            onSearchEnter={searchEnter}
            searchRef={searchRef}
            multiplier={multiplier}
            multiplierDraft={multDraft}
            onClearMultiplier={clearMultiplier}
            onOpenMultiplier={() => setMultDialog(true)}
            readOnly={readOnly}
          />
        }
        branchName={terminal.branchName}
        terminalName={terminal.name}
        staffName={session.staff.name}
        staffInitials={session.staff.initials}
        openCount={openCount}
        openCountLimited={completeCount === null && openCountLimited}
        online={online}
        onOpenTickets={() => void showDrawer('OPEN')}
        onRecent={recentAllowed ? () => void showDrawer('RECENT') : undefined}
        onDelivery={delivery}
        onLock={() => !online || queued ? onLock() : requestLeave(onLock, true)}
        modeLabel={tableMode ? tr('Masalar', 'Tables') : tr('Hızlı satış', 'Quick sale')}
        scanner={pkg && !readOnly && <SaleScanner {...scanner} />}
        trail={{ area: locationTicket?.areaName, table: locationTicket?.tableName, ticket: ticketLabel(ticket.server) }}
        liveStatus={live?.status}
        onFloor={backToFloor}
        onStockOut={cfg?.can?.stockOut ? () => (online ? setStockOpen(true) : setNotice({ severity: 'warning', text: tr('İnternet gerekli: tükendi işaretleme diğer cihazları etkiler. Bağlantı gelince yeniden deneyin.', 'Internet required') })) : undefined}
        connection={<ConnectionIndicator />}
        menu={[
          ...(canCustom ? [{ label: tr('Menü dışı ürün', 'Off-menu item'), onClick: () => {
            if (oldHub) return setNotice({ severity: 'warning', text: tr('Ana kasayı güncelleyin veya bağlantıyı bekleyin.', 'Update the main register or reconnect.') });
            setCustomScope({ context: saleContext, id: activeId });
          } }] : []),
          ...(cfg?.can?.assistant ? [{ label: tr('Asistan', 'Assistant'), onClick: netGate('asistan', openAssistant) }] : []),
          ...(payAllowed ? [{ label: tr('Bekleyen ödemeler', 'Pending payments'), onClick: netGate('bekleyen ödemeler', payments.openPending) }] : []),
          ...(payments.can.accountManage ? [{ label: tr('Cari hesaplar', 'Customer accounts'), onClick: netGate('cari hesaplar', payments.openAccounts) }] : []),
        ]}
      />
      </PosShellContext.Provider>
      {opsCtl.opsState.canRetry && <OpsRetry refresh={opsCtl.opsState.refresh} />}
      <Box
        component="main"
        sx={{
          minHeight: 0,
          display: 'grid',
          minWidth: 0,
        }}
      >
        <CategoryRail
          vertical={wide && !phone}
          categories={nav.roots}
          favorites={hasFavorites}
          hasBestSellers={topItems.length > 0}
          colors={colors}
          value={query ? ALL : category}
          onChange={(id) => {
            setCategory(id);
            setSub(null);
            setQuery('');
          }}
        />
        <CatalogPane
          currency={pkg?.terminal?.currency}
          timezone={pkg?.terminal?.timezone}
          tabs={legacy.notice || typeSelector || flightRow ? <>{tabs}{typeSelector}{flightRow}{legacy.notice}</> : tabs}
          subtract={subtract}
          readOnly={readOnly}
          items={visible}
          showImages={settings.showImages}
          allItems={items}
          colors={colors}
          categoryNames={categoryNames}
          query={query}
          onAdd={addItem}
          inTicket={inTicket}
          onRetry={unknownArea && refreshFloor ? refreshFloor : refreshPkg}
          loading={pkgLoading}
          error={unknownArea || unknownTypePrice ? new Error(missingPrice ?? undefined) : legacy.notice ? null : pkgError}
          nav={nav}
          category={category}
          sub={sub}
          onSub={setSub}
          onDetail={openDetail}
          typed={typedRows && <TypedOrderPanel rows={typedRows} onAdd={addTyped} onOpen={openTyped} onPick={pickTyped} />}
        />
        <TicketPanel
          currency={pkg?.terminal?.currency}
          awaitingPrices={!pkg && !!legacy.notice && !lines.length && off.entries.some(e => e.cmd?.type === 'ADD_ITEM')}
          orderType={typeName || (tableMode ? tr('Masada', 'Dine in') : tr('Hızlı satış', 'Quick sale'))}
          onSplit={payAllowed ? () => showPayment(true) : undefined}
          timeZone={pkg?.terminal?.timezone}
          pendingLines={pendingLines}
          ticket={panelTicket}
          methods={payments.fast}
          confirmPayment={settings.confirmPayment}
          fKeys={payments.fKeys}
          onPayScreen={payAllowed ? () => showPayment() : undefined}
          payBlocked={ticket.server?.status === 'OPEN' && lines.length && !payHint ? payments.blocked : null}
          onCloseTicket={held ? () => setWaiting(true) : () => payGate() && payments.closeTicket()}
          selectedLineId={selectedLineId}
          onSelectLine={setSelectedLineId}
          onQuantity={changeQty}
          onRemove={removeLine}
          onVoid={opsCtl.available ? opsCtl.openRemove : undefined}
          onEdit={editLine}
          onNote={openNote}
          isEditable={isEditable}
          localCategory={localCategory}
          unitOf={unitOf}
          onEditQuantity={editKg}
          onPay={quickPay}
          suggestions={suggestions}
          onSuggest={addItem}
          reward={loyalty ? reward : null} nextReward={nextReward} birthday={birthday}
          onReward={openLoyalty}
          round={round?.text}
          onRepeatRound={() => void repeatRound(round)}
          usual={usual.map((u) => u.text)}
          onUsual={(i) => void repeatRound(usual[i])}
          payButtons={payments.ticketButtons}
          onPayButton={button => { if (!payGate()) return; if (held) setWaiting(true); else payments.startButton(button); }}
          packageAction={ticket.server && (ticket.server.customerLabel || ticket.server.lines.some(l => l.packageGrantId)) &&
            <Button disabled={readOnly || orderBlocked} sx={{ minHeight: 44 }} onClick={() => setPackageOpen(true)}>
              {tr('Ürün paketleri', 'Product packages')}
            </Button>}
          onCustomer={() => setCustomerOpen(true)}
          onLoyalty={loyalty ? openLoyalty : undefined}
          canHoldEmpty={canHoldEmpty}
          onHold={basket.length ? () => requestLeave(hold, true) : hold}
          onSend={!tableMode && basket.length && !orderBlocked && !readOnly ? () => void sendOrder() : undefined}
          onClear={askClear}
          busy={ticket.busy}
          readOnly={readOnly}
          canPay={payAllowed}
          title={tableMode && ticket.server ? `${locationTicket?.tableName ?? tr('Masa', 'Table')} · ${ticketLabel(ticket.server)}` : ticket.server?.localOnly && ticket.server.tempNumber ? `${tr('Adisyon', 'Ticket')} ${ticketLabel(ticket.server)}` : undefined}
          offlineHint={payHint}
          offlineOk={payments.offlineOk}
          offlineSplit={payments.offlineSplit}
          onLineActions={opsCtl.available ? lineActions : undefined}
          isDraft={opsCtl.available ? opsCtl.isDraft : undefined}
          onPromotions={opsOn ? opsCtl.openPromotions : undefined}
          guestAction={tableMode && ticket.server ? <Button color="inherit" disabled={readOnly} aria-label={tr('Kişi sayısı', 'Guest count')}
            onClick={() => { setGuestError(null); setGuestOpen(true); }}
            sx={{ minHeight: 44, minWidth: 44, px: 0, fontSize: 'inherit', fontWeight: 'inherit' }}>
            {view?.guestCount || '+'} {tr('kişi', 'guests')}
          </Button> : canName && <Button color="inherit" disabled={readOnly || ticket.busy || sending}
            aria-label={!allowName ? tr('Adisyon adı', 'Ticket name') + ': ' + view?.customerName : view?.customerName ? tr(`Adisyon adını değiştir: ${view.customerName}`, `Edit ticket name: ${view.customerName}`) : tr('İsme aç', 'Open by name')}
            onClick={() => { nameTarget.current = activeTicketId; setGuestError(null); setGuestOpen(!allowName && view?.customerName ? { remove: view.customerName } : 'name'); }}
            sx={{ minHeight: 44, maxWidth: '100%', px: 0, fontSize: 'inherit' }}>
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {view?.customerName || tr('İsme aç', 'Open by name')}
            </Box>
          </Button>}
          quickActions={<>
            {opsOn && (
                <IconButton aria-label={ticket.server?.ticketNote ? tr('Adisyon notunu düzenle', 'Edit ticket note') : tr('Adisyon notu ekle', 'Add ticket note')} aria-haspopup="dialog"
                  onClick={opsCtl.openTicketNote} disabled={!!opsCtl.blocked || ticket.busy}
                  color={ticket.server?.ticketNote ? 'primary' : 'default'} sx={{ width: 44, height: 44 }}>
                  <StickyNote2OutlinedIcon />
                </IconButton>
            )}
          </>}
          headerAction={<>
            {ticket.server?.status === 'OPEN' && (
              <IconButton aria-label={tr('Yazdır', 'Print')} aria-haspopup="dialog" disabled={!online || ticket.server.localOnly || readOnly || ticket.busy} onClick={() => setKitchenOpen(true)} sx={{ width: 44, height: 44 }}>
                <PrintOutlinedIcon />
              </IconButton>
            )}
            {opsOn && (
              <>
              <Tooltip title={tr('Adisyon işlemleri', 'Ticket actions') + ' (F6)'}>
                <span>
                  <IconButton aria-label={tr('Adisyon işlemleri', 'Ticket actions')} aria-haspopup="dialog" aria-keyshortcuts="F6" onClick={ticketMenu} disabled={readOnly} sx={{ width: 44, height: 44 }}>
                    <MoreVertIcon />
                  </IconButton>
                </span>
              </Tooltip>
              </>
            )}
          </>}
          context={
            <>
              {ticket.server && !ticket.server.localOnly && (
                <Box sx={{ px: 2 }}><FiscalBadge id={ticket.server.id} /></Box>
              )}
              {canSendLocal && (
                <Box sx={{ px: 2, pb: 1 }}>
                  <Button fullWidth color="inherit" sx={footerButtonSx(ds, true)} disabled={ticket.busy || sendingLocal} onClick={() => void sendLocal()}>
                    {tr('Mutfağa gönder (kasadan basılır)', 'Send to kitchen (prints at the till)')}
                  </Button>
                </Box>
              )}
              <KitchenTools key={activeId??'empty'} api={api} ticket={ticket.server} summary={kitchen} send={send} disabled={ticket.busy||readOnly||!online||!!ticket.server?.localOnly} open={kitchenOpen} toggle={setKitchenOpen} canReprint={recentAllowed && opsCtl.ops?.can.reprint !== false}/>
              {closed && ticket.server && (
                <ClosedBanner
                  ticket={ticket.server}
                  onOpenMerged={(id) => requestLeave(() => void resume(id))}
                  onLeave={() => {
                    ticket.switchTo(null);
                    setSelectedLineId(null);
                    if (tableMode && onFloor) onFloor();
                  }}
                />
              )}
              {online && drawerState === 'open' && cashWarning && <CashWarning/>}
              {measurement != null && <Typography variant="body2" sx={{ px: 2 }}>
                {tr('Ölçüm', 'Measurement')} · {measurement.toLocaleString(language, { minimumFractionDigits: 5 })} kg
              </Typography>}
              {movePending && <Alert severity="info" role="status">
                {tr('Masa değişikliği doğrulanıyor. Bu adisyonda sipariş ve ödeme bekliyor.', 'Confirming the table change. Orders and payments are paused for this ticket.')}
              </Alert>}
              {lease.readOnly?.kind === 'device' ? (
                <Alert severity="warning" role="status" action={<Button onClick={() => void lease.retry()}>{tr('Yenile', 'Retry')}</Button>}>
                  {tr('Harici cihaz kilidi', 'External device lock')} · {lease.readOnly.name}
                </Alert>
              ) : lease.readOnly && (
                <LockBanner reason={lease.readOnly} canTakeover={!!cfg?.can?.takeover && online} busy={lease.takingOver} onTakeover={() => void lease.takeover().catch(fail)} onRetry={() => void lease.retry()} />
              )}
              {view?.needsGuestCount && view.status === 'OPEN' && (
                // POS-4b: kişi başı servis ücreti kişi sayısı girilmediği için uygulanmadı.
                <Alert
                  severity="warning"
                  role="status"
                  sx={{ mx: 1.5, mb: 1, alignItems: 'center' }}
                  action={
                    (queueActive || opsCtl.available) && !readOnly ? (
                      <Button color="inherit" size="small" variant="outlined" onClick={queueActive ? () => { setGuestError(null); setGuestOpen(true); } : opsCtl.askGuestCount} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>
                        {tr('Kişi sayısını gir', 'Enter guest count')}
                      </Button>
                    ) : undefined
                  }
                >
                  {tr('Kişi sayısı girilmedi, servis ücreti uygulanmadı.', 'Guest count missing. No service charge applied.')}
                </Alert>
              )}
            </>
          }
          tools={<>
            {ticket.server && !ticket.server.localOnly && <FiscalTools key={"fiscal-" + ticket.server.id} id={ticket.server.id} open={ticket.server.status === 'OPEN'} offline={!online} showBadge={false} />}
              {tableMode && ticket.server && (
                <TableContext
                  ticket={rt.withWaiter(ticket.server)}
                  readOnly={readOnly}
                  showWaiter
                  sinceText={durationText(minutesSince(ticket.server.openedAt, Date.now()))}
                  onGuests={() => {
                    setGuestError(null);
                    setGuestOpen(true);
                  }}
                  onWaiter={() => {
                    if (!online && !waiterReady) return setNotice({ severity: 'warning', text: tr('İnternet gerekli: garson atama bağlantı gelince yapılabilir.', 'Internet required') });
                    setWaiterError(null);
                    setWaiterOpen(true);
                  }}
                />
              )}
          </>}
          sendHint={phone ? null : sendHint}
          tableFooter={tableMode ? {
            busy: orderBlocked,
            readOnly,
            billRequested: !!ticket.server?.billRequestedAt,
            hasLines: lines.length > 0,
            canClear: !!ticket.server,
            afterOrder: settings.afterOrder,
            onBill: requestBill,
            basket: !!basket.length,
            onSave: () => void saveAndLeave(),
            onClear: askClear,
          } : undefined}
        />
      </Box>

      <ItemCurrency.Provider value={pkg?.terminal?.currency}>
      {barcodeChoice && <BarcodeChoiceDialog choice={barcodeChoice} onPick={pickBarcode} onClose={() => setBarcodeChoice(null)} />}
      <TerminalTools initialTool={initialTool} onFloor={backToFloor} onDelivery={delivery} onPending={setPendingLines} api={api} live={liveHub} ticketId={ticket.server?.id} onFatal={onFatal} />
      {phone && <Box ref={saleBar} component="nav" aria-label={tr('El terminali', 'Handheld')} sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: 0.5, p: 1, pb: 'max(8px, env(safe-area-inset-bottom))', bgcolor: ds.surface, borderTop: '1px solid ' + ds.line }}>
        {sendHint && <Typography id={sendHintId} variant="body2" sx={{ gridColumn: '1 / -1', color: ds.warn }}>{sendHint}</Typography>}
        <Button color="inherit" sx={{ minHeight: 48, px: 1 }} onClick={backToFloor ?? (() => void showDrawer('OPEN'))} disabled={ticket.busy}>{backToFloor ? tr('Masa', 'Tables') : tr('Açıklar', 'Open')}</Button>
        <Button sx={{ ...footerButtonSx(ds), minHeight: 52, gap: 0.5, flexWrap: 'wrap', fontSize: 15 }} color="inherit" onClick={() => setReceipt(!receipt)}>
          {receipt ? tr('Ürünler', 'Products') : <>
            <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{tr('Adisyon', 'Ticket')} {lines.length}</Box>
            <span>{fmtMoney(view?.total ?? 0, pkg?.terminal.currency)} →</span>
            {basket.length > 0 && <Box component="span" sx={{ fontSize: 12 }}>{tr('Sepet', 'Basket')} {basket.length} · {fmtMoney(basket.reduce((sum, line) => sum + lineNet(line), 0), pkg?.terminal.currency)}</Box>}
          </>}
        </Button>
        <Button sx={{ ...footerButtonSx(ds, !receipt), minHeight: 52, fontSize: 15 }} color="inherit" disabled={orderBlocked || (!tableMode && !basket.length) || !lines.length || readOnly} aria-describedby={sendHint ? sendHintId : undefined} onClick={() => void sendOrder()}>{tr('Gönder', 'Send')}</Button>
      </Box>}

      {choice &&
        (choice.item.kind === 'SET' ? (
          <SetMenuDialog
            key={choice.seq}
            item={choice.item}
            groups={groupMap}
            notePresets={notesFor(choice.item.id)}
            mode={choice.mode}
            initial={editInitial ? { selection: editInitial.set, note: editInitial.note, quantity: editInitial.quantity } : choice.mode === 'add' && (choice.quantity || choice.note) ? { quantity: choice.quantity, note: choice.note } : undefined}
            lastChoice={lastChoice}
            busy={choiceBusy}
            stale={choiceStale}
            error={choiceStale && !choiceBusy ? editWarning : choiceError}
            keepOpen={keepOpen}
            onKeepOpen={setKeepOpen}
            flash={choice.mode === 'add' ? choice.flash : null}
            onClose={closeChoice}
            onSubmit={(r) => void submitChoice(r)}
          />
        ) : (
          <OptionDialog
            key={choice.seq}
            item={settings.splitOptionsPerUnit && !choice.item.splitOptionsPerUnit ? { ...choice.item, splitOptionsPerUnit: true } : choice.item}
            groups={groupMap}
            notePresets={notesFor(choice.item.id)}
            mode={choice.mode}
            initial={editInitial ? { selection: editInitial.options, note: editInitial.note, quantity: editInitial.quantity } : choice.mode === 'add' ? { quantity: choice.quantity, selection: choice.selection, note: choice.note } : undefined}
            lastChoice={lastChoice}
            busy={choiceBusy}
            stale={choiceStale}
            error={choiceStale && !choiceBusy ? editWarning : choiceError}
            keepOpen={keepOpen}
            onKeepOpen={setKeepOpen}
            flash={choice.mode === 'add' ? choice.flash : null}
            onClose={closeChoice}
            onSubmit={(r) => void submitChoice(r)}
          />
        ))}
      {kg && (
        <KgDialog
          readScale={station.status?.scaleEnabled ? () => api.kitchenPost('scale/read') : undefined}
          key={kg.mode === 'edit' ? kg.line.id : kg.item.id}
          item={kg.mode === 'add' && kg.unitPrice !== undefined ? { ...kg.item, price: kg.unitPrice } : kg.item}
          mode={kg.mode}
          initial={kg.mode === 'edit' ? kg.line.measuredKg ?? kg.line.quantity : undefined}
          busy={kgBusy}
          error={kgError}
          onClose={() => setKg(null)}
          onSubmit={(q, measuredKg) => void submitKg(q, measuredKg)}
        />
      )}
      {multDialog && (
        <MultiplierDialog
          initial={multDraft || (multiplier !== null ? String(multiplier).replace('.', ',') : '')}
          onClose={() => { setMultDraft(''); setMultDialog(false); }}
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
          presets={notesFor(detail.item.id)}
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
          presets={notesFor(noteLine.menuItemId)}
          busy={noteBusy}
          stale={noteStale}
          error={noteStale && !noteBusy ? editWarning : noteError}
          onClose={() => setNoteTarget(null)}
          onSave={(n) => void saveNote(n)}
        />
      )}
      <Dialog open={waiting && !!held} onClose={()=>setWaiting(false)}>
        <DialogTitle>{tr('Bekleyen marş var', 'Course pending')}</DialogTitle>
        <DialogContent>{held?.name}{tr(' için ', ' · ')}{held?.pending} {tr('kalem', 'items')}. {tr('Atlanan marşın tutarı adisyonda kalır.', 'Skipping keeps the price.')}</DialogContent>
        <DialogActions sx={{flexWrap:'wrap'}}>
          <Button onClick={()=>setWaiting(false)}>{tr('Vazgeç', 'Cancel')}</Button>
          {held && heldLines(held.number).map(line => <Button key={line.id} color="error" disabled={readOnly || !opsCtl.available || ticket.busy}
            onClick={() => { setWaiting(false); opsCtl.openRemove(line); }}>
            {tr('Kalemi iptal et', 'Void item')} · {line.name}
          </Button>)}
          {held && <>
            <Button onClick={()=>{setWaiting(false);void send({type:'SKIP_COURSE',course:held.number}).then(station.refresh,fail);}}>{tr('Atla', 'Skip')}</Button>
            <Button onClick={()=>{setWaiting(false);void send({type:'FIRE_COURSE',course:held.number}).then(station.refresh,fail);}}>{tr('Gönder', 'Send')}</Button>
          </>}
        </DialogActions>
      </Dialog>
      {closedPreview && (
        <Dialog open onClose={() => setClosedPreview(null)} aria-labelledby="pos-closed-preview" fullWidth maxWidth="xs">
          <DialogTitle id="pos-closed-preview">
            {tr(`Adisyon #${closedPreview.number} artık açık değil.`, 'Ticket #{n} is closed.').replace('{n}', String(closedPreview.number))}
          </DialogTitle>
          <DialogContent dividers>
            {closedPreview.lines.map(line => (
              <Box key={line.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mb: 1 }}>
                <span>{quantityText(line.quantity, unitOf(line))} × {line.name}</span>
                <span>{fmtRecordedMoney(lineNet(line), closedPreview.currency)}</span>
              </Box>
            ))}
            <Typography fontWeight={700}>{tr('Toplam', 'Total')} · {fmtRecordedMoney(closedPreview.total, closedPreview.currency)}</Typography>
          </DialogContent>
          <DialogActions>
            <Button sx={{ minHeight: 48 }} onClick={() => setClosedPreview(null)}>{tr('Kapat', 'Close')}</Button>
          </DialogActions>
        </Dialog>
      )}
      {opening && (
        <Dialog open onClose={cancelOpening} aria-labelledby="pos-opening-title">
          <DialogTitle id="pos-opening-title">{opening}</DialogTitle>
          <DialogActions>
            <Button sx={{ minHeight: 48 }} onClick={cancelOpening}>{tr('Vazgeç', 'Cancel')}</Button>
          </DialogActions>
        </Dialog>
      )}
      <Dialog open={!!unpaid && unpaid.id === ticket.server?.id && !sending} onClose={staySelling} aria-labelledby="unpaid-sale">
        <DialogTitle id="unpaid-sale">{unpaidPart ? tr('Bu satışın kalanı ödenmedi', 'The rest of this sale is not paid') : tr('Bu satış ödenmedi', 'This sale is not paid')}</DialogTitle>
        <DialogContent>
          <Typography>{ticketLabel(ticket.server)} · {fmtMoney(view ? amountsOf(view).remaining : 0, pkg?.terminal.currency)}</Typography>
          <Typography variant="body2" color="text.secondary">{tr("Açık bırakırsanız Bekleyenler'den devam edebilirsiniz.", 'If you leave it open, you can continue it from the on-hold list.')}</Typography>
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', '& button': { minHeight: 48 } }}>
          <Button onClick={staySelling}>{tr('Vazgeç', 'Cancel')}</Button>
          {!unpaidPart && opsCtl.ops?.can.cancelTicket !== false && <Button color="error" disabled={readOnly} onClick={() => { staySelling(); askClear(); }}>{tr('Adisyonu iptal et', 'Cancel ticket')}</Button>}
          <Button variant="contained" onClick={leaveOpen}>{tr('Açık bırak', 'Leave open')}</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!leave || sending} onClose={sending ? undefined : () => setLeave(undefined)}>
        <DialogTitle>{leave ? tr('Gönderilmemiş kalemler', 'Unsaved items') : tr('Kaydediliyor…', 'Saving…')}</DialogTitle>
        {leave && <>
          <DialogContent>{basket.map(l => <div key={l.id}>{l.quantity} × {l.name}</div>)}</DialogContent>
          <DialogActions sx={{ flexWrap: 'wrap', '& button': { minHeight: 48 } }}>
            <Button disabled={sending} onClick={() => setLeave(undefined)}>{tr('Vazgeç', 'Cancel')}</Button>
            <Button color="error" disabled={orderBlocked || readOnly || basket.some(l => !opsCtl.isDraft(l))} onClick={() => void decideLeave(true)}>{tr('Sil ve çık', 'Discard and leave')}</Button>
            <Button variant="contained" disabled={orderBlocked || readOnly} onClick={() => void decideLeave(false)}>{tr('Onayla ve çık', 'Send and leave')}</Button>
          </DialogActions>
        </>}
      </Dialog>
      {payments.layer}
      {infoOpen && <ProductInfo items={items} hidden={nav.hidden} initialQuery={query} categoryNames={categoryNames} offline={!online} onClose={() => setInfoOpen(false)} />}
      <GuestDialog
        mode={rt.hub.role !== 'none' && !online ? 'OFF' : guestMode(settings)}
        open={!!guestOpen && !removing}
        title={naming ? tr('Adisyon adı', 'Ticket name') :
          allowName ? tr('Kişi sayısı ve müşteri', 'Guests and customer') : tr('Kişi sayısı', 'Guest count')}
        askGuests={!naming}
        nameRequired={naming && !view?.customerName}
        guestsRequired={rules.guestCountRequired || !!(queueActive && view?.serviceCharge?.type === 'PER_GUEST')}
        askName={allowName && !removing}
        hideSoftKeyboard={settings.hideSoftKeyboard}
        initial={{ guests: view?.guests, guestCount: view?.guestCount ?? null, customerName: view?.customerName ?? null }}
        busy={guestBusy}
        error={guestError}
        submitLabel="Kaydet"
        onClose={() => setGuestOpen(false)}
        onSubmit={(v) => void saveGuests(v)}
        named={naming ? openTickets.filter(x => x.id !== activeId && x.customerName).map(x => ({
          id: x.id, name: x.customerName!, title: tr('Adisyon', 'Ticket') + ' ' + ticketLabel(x), total: fmtMoney(x.total, pkg?.terminal.currency),
        })) : undefined}
        onOpenTicket={id => {
          const target = openTickets.find(x => x.id === id);
          setGuestOpen(false);
          if (target) requestLeave(() => void resume(target));
        }}
      />
      {removing && <Dialog open onClose={guestBusy ? undefined : () => setGuestOpen(false)} aria-labelledby="remove-ticket-name">
        <DialogTitle id="remove-ticket-name">{tr('Adisyon adı', 'Ticket name')}</DialogTitle>
        <DialogContent sx={{ overflowWrap: 'anywhere' }}>
          {guestOpen.remove}
          {guestError && <Alert severity="error">{guestError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button autoFocus disabled={guestBusy} onClick={() => setGuestOpen(false)}>{tr('Vazgeç', 'Cancel')}</Button>
          <Button color="error" disabled={guestBusy || !validNameAction} onClick={() => void saveGuests({ guestCount: null, customerName: null })}>
            {tr('Sil', 'Delete')}
          </Button>
        </DialogActions>
      </Dialog>}
      <WaiterDialog
        open={waiterOpen}
        staff={waiterStaff}
        current={(ticket.server && rt.withWaiter(ticket.server).waiterMembershipId) ?? null}
        busy={waiterBusy}
        error={waiterError}
        onClose={() => setWaiterOpen(false)}
        onPick={(id) => void pickWaiter(id)}
      />
      {customOpen && <CustomItemDialog country={pkg?.taxRates} rates={items.map(i => i.taxRateBp)} initialName={query}
        initialQuantity={multiplier ?? 1} onClose={() => setCustomScope(null)}
        onSubmit={async cmd => {
          if (!activeId) setCustomScope({ context: saleContext, id: null, opening: true });
          try {
            await send(cmd);
            setQuery('');
            clearMultiplier();
            setCustomScope(null);
          } catch (err) {
            // Yalnız kesin retlerde düzeltmeye izin ver. Belirsiz sonuçta ikinci kez göndermesin.
            if (err instanceof ApiError && (err.status === 400 || err.status === 422 || err.code === 'POS_CUSTOM_ITEM_OFF')) throw err;
            setCustomScope(null);
            fail(err);
          }
        }} />}
      {limitsOpen && cfg?.can?.stockOut && (
        <DailyLimitDialog items={items} onClose={() => setLimitsOpen(false)} onSave={async (id, limits) => {
          try {
            await api.setDailyLimits(id, limits);
            await refreshPkg();
          } catch (err) {
            if (!onFatal(err)) throw err;
          }
        }} />
      )}
      {cfg?.can?.stockOut && <StockOutDialog open={stockOpen} pkg={pkg} onClose={() => setStockOpen(false)} onToggle={toggleStockOut} loadMarks={api.stockOuts} />}
      {opsCtl.layer}
      </ItemCurrency.Provider>
      <PaidScreen currency={pkg?.terminal.currency} persistent={rt.db.persistent} ticket={paid} onNew={newSale} onRefund={payAllowed && !paid?.queuedClose ? (t) => netGate('iade', () => payments.refund(t))() : undefined} onReopen={payAllowed && !paid?.queuedClose ? (t) => netGate('yeniden açma', () => payments.reopen(t))() : undefined} />
      {packageOpen && ticket.server && <ProductPackages ticket={ticket.server} api={api}
        available={!readOnly && online && !queued && !ticket.server.localOnly && !sending}
        onClose={() => setPackageOpen(false)} onSave={async action => {
          if (!ticket.server || !stillOn(ticket.server.id) || readOnly || orderBlocked) throw new Error('Adisyonu yeniden kontrol edin.');
          await ticket.runPackage(action, ticket.server);
        }} />}
      {packageCustomer && packageCustomer === activeId && <CustomerDialog key={packageCustomer} addMember={addMember} pending={!!queued} open packageSale current={view?.customerLabel ?? null}
        onClose={() => setPackageCustomer(null)} onSave={async customer => {
          if (!stillOn(packageCustomer)) return;
          await saveCustomer(customer);
          if (!stillOn(packageCustomer)) return;
          // Müşteri adı kaydedilebilse de paket için üyelik ayrıca doğrulanır.
          const { member } = await api.productPackages(packageCustomer);
          if (!member) throw new ApiError(422,
            addMember ? tr('Üyelik bulunamadı. Bilgiyi düzeltin veya Yeni üye seçeneğini kullanın.', 'No membership found. Correct the details or select New member.') : tr('Üyelik bulunamadı. Kayıtlı telefonu veya kart kodunu girin. Yeni müşteri için önce panelden üyelik açın.', 'No membership found. Enter a registered phone number or card code. Register new members in the dashboard first.'),
            'PACKAGE_MEMBER_REQUIRED');
        }} />}
      <CustomerDialog key={JSON.stringify([activeId, session.staff.membershipId])} addMember={addMember} pending={!!queued} open={customerOpen} current={view?.customerLabel ?? null} onClose={() => setCustomerOpen(false)} onSave={saveCustomer} />
      <TicketsDrawer
        currency={pkg?.terminal.currency}
        onCompleteCount={drawerTickets === openTickets ? setCompleteCount : undefined}
        mode={drawer}
        tickets={drawerTickets}
        displayTicket={displayTicket}
        transferred={transferred}
        namedPaging={cfg?.version !== 'yerel' && typeof cfg?.settings.namedTickets === 'boolean'}
        loadPage={drawer && canPage && !rt.offline ? async (q, sort, skip, previous = [], namedOnly = false) => {
          try {
            const request = drawerRequest.current;
            const before = drawer === 'OPEN' ? new Set((await rt.snapshots.openTickets()).map(t => t.id)) : undefined;
            const rows = await api.listTickets(drawer, { q, sort, skip, named: namedOnly });
            if (drawer !== 'OPEN') return { tickets: rows, count: rows.length };
            const member = opsCtl.ops?.can.viewAllTickets === true ? undefined : session.staff.membershipId;
            // İlk sayfa da aramaya katılır. Arama temizlenince eski bilgi geri gelmesin.
            const base = drawerTickets ?? [];
            // Daha önce yüklenen arama sonuçları da ekranda kalır.
            const candidates = [...base, ...previous, ...rows];
            const checked = await rt.snapshots.openPage(candidates, member, before);
            const versions = new Map<string, Ticket>();
            for (const row of checked) keepLatest(versions, row);
            const latest = new Map(stillOpen([...versions.values()]).map(t => [t.id, t]));
            if (request === drawerRequest.current && openScope.current === scope) {
              const removed = candidates.filter(t => !latest.has(t.id));
              if (removed.length) setTransferred(ids => new Set([...ids, ...removed.map(t => t.id)]));
              if (base.some(t => latest.get(t.id) !== t)) {
                const updated = base.flatMap(t => latest.get(t.id) ?? []);
                setDrawerTickets(existing => existing === base ? updated : existing);
                setOpenTickets(existing => existing === base ? updated : existing);
              }
            }
            // Sunucunun bulduğu sürümden farklı bir kayıt dönerse aramayı tekrar uygula.
            const matches = ticketSearchMatch(q);
            const reconcile = (list: Ticket[]) => list.flatMap(row => {
              const current = latest.get(row.id);
              return current && (current === row || matches(current)) ? [current] : [];
            });
            return { tickets: reconcile(rows), previous: reconcile(previous), count: rows.length };
          } catch (err) {
            onFatal(err);
            throw err;
          }
        } : undefined}
        loading={drawerLoading}
        error={drawerError}
        activeId={activeId}
        now={now}
        onClose={() => setDrawer(null)}
        onResume={(t) => {
          setDrawer(null);
          if (t.id !== activeId) requestLeave(() => void resume(t));
        }}
        onRefund={payAllowed ? (t) => { setDrawer(null); netGate('iade', () => payments.refund(t))(); } : undefined}
        onReopen={payAllowed ? (t) => { setDrawer(null); netGate('yeniden açma', () => payments.reopen(t))(); } : undefined}
      />
      {flightOpen && <BoardingPassDialog value={view?.boardingPass ?? null} scanned={flightAsk.legs} busy={ticket.busy || sending}
        onSave={p => void saveFlight(p)} onClose={() => setFlightAsk(null)} />}
      {typePrompt && <Dialog open onClose={() => setTypePromptId(null)} aria-labelledby="pos-order-type-title" fullWidth maxWidth="xs">
        <DialogTitle id="pos-order-type-title">{typeLabel}</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 1 }}>
          {orderTypes.map(name => (
            <Button key={name} variant="outlined" disabled={ticket.busy || sending || readOnly} sx={{ minHeight: 48 }}
              onClick={() => void send({ type: 'SET_INFO', typeName: name }).catch(fail)}>{name}</Button>
          ))}
        </DialogContent>
        <DialogActions>
          <Button sx={{ minHeight: 48 }} onClick={() => setTypePromptId(null)}>{tr('Vazgeç', 'Cancel')}</Button>
        </DialogActions>
      </Dialog>}
      <Dialog open={confirmClear} onClose={() => setConfirmClear(false)} aria-labelledby="pos-clear-title">
        <DialogTitle id="pos-clear-title" fontWeight={700}>
          {tr('Adisyon temizlensin mi?', 'Clear ticket?')}
        </DialogTitle>
        <DialogContent>{tr('Tüm kalemler çıkarılır ve adisyon iptal edilir. Bu işlem kayda geçer.', 'All items will be removed and the cancellation recorded.')}</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmClear(false)}>{tr('Vazgeç', 'Cancel')}</Button>
          <Button color="error" variant="contained" onClick={() => void clear()} autoFocus>
            {tr('Temizle', 'Clear')}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar key={sequence} sx={{ '&&': { bottom: off.conn.testMode
        ? 'calc(var(--pos-sale-bar, 0px) + var(--pos-test-bar, 80px) + 24px)'
        : 'calc(var(--pos-sale-bar, 0px) + 12px)' } }} open={!!notice} autoHideDuration={notice?.sticky ? null : notice?.severity === 'error' ? 8000 : 4000} onClose={(_, r) => r !== 'clickaway' && dismissNotice()} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        {notice ? (
          <Alert severity={notice.severity} variant="filled" onClose={dismissNotice} sx={{ minWidth: 320, fontSize: 15 }}>
            {notice.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
