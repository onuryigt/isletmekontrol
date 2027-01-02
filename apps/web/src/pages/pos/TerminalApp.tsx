import { loadKit } from './offline/localPrint';
import { cachedFloor, type CachedAccess } from './offline/cachedAccess';
import { FiscalBoundary } from './FiscalTools';
import { useKeepScreen } from './Handheld';
/**
 * POS-3: personel girişinden sonraki satış ekranı akışı. Terminalin rolü ve
 * ayarı (işletme → profil → terminal) canlı izlenir; PIN sonrası açılış
 * sayfası, masa planı ↔ adisyon geçişi, masa açma (kişi sayısı, müşteri
 * adı), çoklu adisyon seçimi, masa temizleme burada.
 */
import { DeliveryScreen, ServiceNotices } from './delivery/DeliveryScreen';
import { Alert, Button, Snackbar } from '@mui/material';
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { Box } from '@mui/material';
import { useDs } from '../../design/ds';
import type { StaffSession, TerminalHome, Ticket } from '../../lib/pos';
import { readCachedPackage } from '../../lib/posTerminal';
import { canTakePayment, canSell, type FloorArea, type FloorTable, type FloorTicket, tableState } from '../../lib/posFloor';
import { type LiveHub, useFloor, useTerminalSettings } from './floorHooks';
import { KitchenEvents } from './kds/TerminalKitchen';
import { checkOfflineMove, offlineMoveRoute } from './offline/tableMove';
import { useFloorMoves } from './FloorMoves';
import { FloorScreen, PendingTickets } from './FloorScreen';
import { useTerminalOps } from './opsHooks';
import { useIdleHold, useIdleLock, useTerminalMenus } from './hooks';
import { ConnectionIndicator } from './ConnectionIndicator';
import { isPaymentConflict, withLocalTickets } from './offline/localFloor';
import { readOpenTickets, watchOpenTickets } from './openTickets';
import { useOffline } from './offline/OfflineContext';
import { offlinePolicyOf } from './offline/runtime';
import { canReadSnapshot, classifyPosError, newOpId, type PosApi } from './posApi';
import { SaleScreen } from './SaleScreen';
import { RoleScreen } from './StatusScreens';
import { ReservationSeat } from './ReservationSeat';
import { guestMode, type TableInfo } from './guestMix';
import { ticketRules } from './ticketPrices';
import { TillLinksContext } from './TillLinkRow';
import { GuestDialog, TicketChooser } from './TableDialogs';
import { FloorStockOut } from './FloorStockOut';
import { printRequest } from './printRequest';
import { LanguageScope, openLanguages, useLanguage } from './terminalLanguage';
import { GiftDesk } from './payment/GiftDesk';
import { WasteDialog, type RefundDraft } from './WasteDialog';
import type { RefundPick } from './RefundTicketMatches';
import type { Count } from './drawer/types';
import { Drawer, type DrawerView } from './drawer/Drawer';
import { TerminalTools, type Destination } from './TerminalTools';
import { VersionBanner } from './VersionBanner';
import { InterruptedPayment } from './payment/InterruptedPayment';
import { OpsRetry } from './OpsRetry';
import { TopBar } from './TopBar';
import { defaultFilter, filterFromSearch, filterToSearch, HISTORY_SCREEN, type ReceiptFilter, searchFilter, type StatusParts } from '../../lib/posD1a';
import { ClosedTicketAction, type ClosedAction } from './payment/usePayments';
import { HistoryScreen } from './HistoryScreen';
import { OskProvider } from './OnScreenKeyboard';
import { type PosShell, PosShellContext, shellNav } from './PosShell';

type View = { kind: 'floor' } | { kind: 'sale'; ticket: Ticket | null; moveFrom?: string; key: number };

let viewSeq = 0;

export function TerminalApp({
  destination,
  api,
  home,
  session,
  live,
  onFatal,
  onLock,
  onPinRestoreNotice,
  onDayEnd,
  idleMs,
  retryDelays,
}: {
  destination?: Destination;
  api: PosApi;
  home: TerminalHome;
  session: StaffSession;
  live: LiveHub;
  onFatal(err: unknown): boolean;
  onLock(): void;
  onPinRestoreNotice?(message: string): void;
  onDayEnd(request: Promise<Count>, staffEnded?: boolean, recheck?: () => Promise<unknown>): Promise<void>;
  /** Testler için hareketsizlik süresi; verilmezse terminal ayarı. */
  idleMs?: number;
  retryDelays?: number[];
}) {
  useKeepScreen(home.terminal.id);
  const ds = useDs();
  const off = useOffline();
  const rt = off.rt;
  const online = !off.offline;
  const { t: tr } = useLanguage();
  const fatal = useCallback((err: unknown) => void onFatal(err), [onFatal]);
  const subscribe = live.subscribe;
  const firstKit = useRef<Promise<void> | null>(null);
  useEffect(() => {
    // PIN ekranında ayar bildirimleri dinlenmez. Her oturumda paketi yeniden doğrula.
    firstKit.current = rt.refreshPrintKit(true);
    return subscribe(event => {
      if (event.type === 'settings' || event.type === 'reconnected') {
        firstKit.current = rt.refreshPrintKit(true);
      }
    });
  }, [subscribe, rt]);
  const cfg = useTerminalSettings(api, home.settings, live, fatal, true);
  const settings = cfg.settings;
  const sells = canSell(cfg.role);
  const tableSales = settings.tableSales && sells;
  const membershipId = session.staff.membershipId;
  const floor = useFloor(api, live, fatal, tableSales, membershipId, {
    areaIds: settings.areaIds, startAreaId: settings.startAreaId, version: cfg.version,
  });


  // POS-10a: çevrimdışı ayarı (eski sunucuda yok: açık, 240 dk), devralma yetkisi, deneme kipi yetkisi.
  useEffect(() => {
    // Sunucu ayarı `offline` alanında (terminal ayarlarının yanında; POS-10b düzeltmesi: önceden yanlış yerden okunuyordu).
    rt.setPolicy(offlinePolicyOf(cfg.offline ?? (settings as { offline?: unknown }).offline));
    rt.canTakeover = !!cfg.can?.takeover;
  }, [rt, settings, cfg.offline, cfg.can?.takeover]);
  const setCanTest = off.setCanTest;
  useEffect(() => {
    rt.setStaff({ membershipId: session.staff.membershipId, name: session.staff.name });
    return () => setCanTest(false);
  }, [rt, session.staff.membershipId, session.staff.name, setCanTest]);

  // D1-14 (kuyruk kısmı): kuyruktaki işlem gönderilirken hareketsizlik kilidi bekler. Kesikte kuyruk
  // boşalamaz: kilit yine düşer (§6), yoksa kesinti boyunca cihaz açık kalırdı.
  // D1-14 ile POS-10a: kuyruktaki işlem gönderilirken kilit bekler; kesikte kuyruk boşalamaz, kilit yine düşer (§6).
  useIdleLock(onLock, idleMs ?? settings.autoLockSec * 1000, true);
  useIdleHold(off.pending > 0 && off.conn.state !== 'offline');

  // Masa planı kapalı bir kasa da bekleyen masa adisyonunu açabilir.
  const menus = useTerminalMenus(api, home.terminal.id, live, sells, online, fatal);
  // İlk menü isteği işletmenin ödeme yöntemlerini oluşturabilir. Önbellekteki menü
  // yeterli değil. İki yanıt da geldikten sonra sadece boş paketi bir kez yenile.
  const methodsReady = [menus.quick, menus.table].some(m => m.confirmed && !!m.pkg?.paymentMethods?.length);
  useEffect(() => {
    const initial = firstKit.current;
    if (!methodsReady || !initial) return;
    let active = true;
    void initial.then(() => {
      if (!active || firstKit.current !== initial) return;
      firstKit.current = null;
      if (loadKit()?.methods?.length === 0) void rt.refreshPrintKit(true);
    });
    return () => { active = false; };
  }, [methodsReady, rt, subscribe]);


  const [route] = useState(() => new URLSearchParams(window.location.search).get('ekran'));
  const [view, setView] = useState<View>(() => (tableSales && (destination === 'floor' || route === 'masalar' || (settings.startPage === 'TABLES' && !(route === 'hizli' && settings.quickSales))) ? { kind: 'floor' } : { kind: 'sale', ticket: null, key: ++viewSeq }));
  // Ayar sonradan gelirse (ilk açılış) açılış sayfası bir kez uygulanır.
  const [occupied, setOccupied] = useState(false);
  const appliedStart = useRef(settings.startPage);
  const appliedVersion = useRef(cfg.version);
  useEffect(() => {
    if (appliedVersion.current === cfg.version) return;
    appliedVersion.current = cfg.version;
    const changed = appliedStart.current !== settings.startPage;
    appliedStart.current = settings.startPage;
    setView((v) => {
      if (v.kind === 'sale' && (v.ticket || occupied)) return v; // açık adisyondan atma
      if (v.kind === 'floor' && (!tableSales || (changed && settings.startPage === 'QUICK' && settings.quickSales))) return { kind: 'sale', ticket: null, key: ++viewSeq };
      if (v.kind === 'sale' && (!settings.quickSales || (changed && settings.startPage === 'TABLES')) && tableSales) return { kind: 'floor' };
      return v;
    });
  }, [cfg.version, tableSales, settings.quickSales, settings.startPage, occupied]);

  const [startShift, setStartShift] = useState(false);
  useEffect(() => {
    let active = true;
    api.work().then(w => { if (active && w.start) setStartShift(true); }, onFatal);
    return () => { active = false; };
  }, [api, onFatal]);
  const [notice, setNotice] = useState<{ severity: 'error' | 'warning' | 'info' | 'success'; text: string } | null>(null);
  const [opening, setOpening] = useState<{ table: FloorTable; area: FloorArea } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(() => route === HISTORY_SCREEN);
  const opsFatal = useCallback((err: unknown) => onFatal(err), [onFatal]);
  const currency = menus.quick.pkg?.terminal.currency ?? home.terminal.currency;
  const opsState = useTerminalOps(api, live, opsFatal, membershipId, true, currency);
  const canHistory = opsState.ops?.can.viewClosedTickets === true;
  const allowDates = opsState.ops?.can.viewPastTickets === true;
  const historyScope = [membershipId, allowDates, opsState.ops?.can.viewAllTickets === true].join(':');
  // Adresle ilk açılışta izin yanıtını bekle. Açık geçmişi değişen kapsama devretme.
  const [openedScope, setOpenedScope] = useState<string | null>(null);
  const historyVisible = historyOpen && canHistory && (openedScope === null || openedScope === historyScope);
  const floorOnly = tableSales && view.kind === 'floor' && online;
  const subscribeTickets = live.subscribe;
  const limitedTo = opsState.ops?.can.viewAllTickets === true ? undefined : membershipId;
  useLayoutEffect(() => {
    if (!floorOnly) return;
    let active = true;
    let reading = false;
    let again = false;
    const current = () => active && !rt.offline;
    const stop = watchOpenTickets({ subscribe: subscribeTickets }, async () => {
      // Yoğun serviste yeni olay, yavaş bağlantıdaki okumayı iptal etmesin.
      // Okuma boyunca gelen tüm olaylar için tek yenileme yeterli.
      if (reading) { again = true; return; }
      reading = true;
      try {
        do {
          again = false;
          try {
            const before = await rt.snapshots.openVersions();
            const rows = await readOpenTickets(api, current);
            if (rows && current()) await rt.snapshots.saveOpenTickets(rows, limitedTo, before);
          } catch (err) {
            if (current()) onFatal(err);
          }
        } while (again && current());
      } finally { reading = false; }
    });
    return () => { active = false; stop(); };
  }, [api, floorOnly, limitedTo, subscribeTickets, onFatal, rt]);
  const [permission, setPermission] = useState<{ owner: string; access: CachedAccess }>();
  const owner = JSON.stringify([home.terminal.id, membershipId]);
  const [sessionArea, setSessionArea] = useState<{ owner: string; id: string }>();
  useEffect(() => {
    let current = true;
    void rt.snapshots.cachedAccess(home.terminal.id, membershipId).then(access => {
      if (current) setPermission({ owner, access });
    });
    return () => { current = false; };
  }, [rt, owner, home.terminal.id, membershipId, floor.floor, opsState.ops, online]);
  const stored = permission?.owner === owner ? permission.access : 'denied';
  const access = stored === 'all' && opsState.ops?.can.viewAllTickets === false ? 'own' : stored;
  const floorView = useMemo(() => {
    const merged = withLocalTickets(floor.floor, off.entries, off.hub.tickets, id => rt.engine.knownTicket(id), id => rt.localTotal(id));
    // Bağlantı kesildiği anda ekrandaki planı da süz, sonraki yoklamayı bekleme.
    const cached = !online || !!floor.cached;
    if (!merged || (!cached && !off.entries.length && !off.hub.tickets.length)) return merged;
    return cachedFloor(merged, membershipId, access, cached, cached ? undefined : floor.floor);
  }, [floor.floor, floor.cached, online, off.entries, off.hub.tickets, membershipId, access, rt]);
  useLayoutEffect(() => {
    if (off.hub.role !== 'hub' || off.hub.shellCode || !tableSales || !floorView || floorView.dayClosed ||
        !rt.db.persistent || !rt.policy.enabled || !menus.table.pkg || opsState.ops?.offlineOps?.moveTable !== true) return;
    return rt.hub.bindTableMoves((tableId, entry) => {
      const cmd = entry.cmd;
      if (cmd?.type !== 'MOVE_TABLE' || cmd.fromTableId === undefined || rt.terminalId !== home.terminal.id ||
          rt.staff?.membershipId !== membershipId || !rt.policy.enabled ||
          rt.outbox.forTicket(entry.ticketId).some(e => e.state === 'conflict' || e.cmd?.type === 'PAY')) return null;
      const reason = checkOfflineMove(floorView, { type: 'MOVE_TABLE', fromTableId: cmd.fromTableId, tableId },
        entry.ticketId, entry.membershipId, floor.now(), settings.multiTicket);
      return reason ? null : { multiTicket: settings.multiTicket };
    });
  }, [off.hub.role, off.hub.shellCode, tableSales, floorView, rt, menus.table.pkg, opsState.ops,
    home.terminal.id, membershipId, floor.now, settings.multiTicket]);
  const charge = opsState.ops?.policy;
  const perGuest = !!charge?.serviceChargeAuto && charge.serviceChargeType === 'PER_GUEST'
    && charge.serviceChargeValue > 0 && charge.serviceChargeOrderTypes.includes('DINE_IN');
  const rulesFor = useCallback((areaId?: string) => {
    const rules = ticketRules(menus.table.pkg, settings, areaId);
    return { askGuests: rules.askGuestCount || perGuest, guestsRequired: !!rules.guestCountRequired || perGuest, askName: rules.askCustomerName };
  }, [menus.table.pkg, settings, perGuest]);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [seating, setSeating] = useState<{ owner: string; table: FloorTable } | null>(null);
  const currentSeat = seating && floorView?.areas.flatMap(a => a.tables).find(t => t.id === seating.table.id);
  const canSeat = floorOnly && !!cfg.can?.reservation && !floor.cached && !floor.dayStatusStale &&
    !!floorView && !floorView.dayClosed && !floor.error;
  useEffect(() => {
    if (!canSeat || seating?.owner !== owner) setSeating(null);
  }, [canSeat, owner, seating]);
  const [chooserId, setChooser] = useState<string | null>(null);
  const chooser = chooserId ? floorView?.areas.flatMap(a => a.tables).find(t => t.id === chooserId) : undefined;
  useEffect(() => {
    if (chooserId && !chooser) setChooser(null);
  }, [chooserId, chooser]);
  // D3-8: masa planından da tükendi penceresi.
  const [pendingTickets, setPendingTickets] = useState<ReadonlySet<string>>(() => new Set());
  const [stockOpen, setStockOpen] = useState(false);

  const goFloor = useCallback(() => {
    setView({ kind: 'floor' });
    void floor.refresh();
  }, [floor]);
  const goQuick = useCallback(() => setView({ kind: 'sale', ticket: null, key: ++viewSeq }), []);

  /** POS-10a: kesikken son bilinen hal (ya da kuyruktaki yerel adisyon). */
  const lastKnown = useCallback(
    async (id: string): Promise<Ticket | null> => {
      const open = rt.outbox.entries().find((e) => e.ticketId === id && e.kind === 'OPEN');
      const known = open ? rt.localTicket(open) : await rt.latestCachedTicket(id) ?? rt.hub.hubTicket(id);
      if (!known || known.status !== 'OPEN') return null;
      const [allowed] = await rt.snapshots.visibleCached(home.terminal.id, membershipId, [rt.withWaiter(known)]);
      return allowed ?? null;
    },
    [rt, home.terminal.id, membershipId],
  );

  const hiddenTickets = useRef(new Set<string>());
  if (floorView) {
    hiddenTickets.current = new Set([...floorView.quickTickets, ...floorView.areas.flatMap(a => a.tables.flatMap(t => t.tickets))]
      .filter(t => t.hidden && !t.amountUnknown).map(t => t.id));
  }
  const openTicket = useCallback(
    async (t: { id: string; hidden?: boolean; amountUnknown?: boolean }) => {
      const restricted = () => {
        if ((!t.hidden || t.amountUnknown) && !hiddenTickets.current.has(t.id)) return false;
        setNotice({ severity: 'warning', text: tr('Bu adisyonu görüntüleme yetkiniz yok.', 'You cannot view this ticket.') });
        return true;
      };
      if (restricted()) return;
      if (rt.outbox.entries().some(e => e.ticketId === t.id && isPaymentConflict(e))) {
        off.openConflicts();
        return;
      }
      const local = rt.outbox.entries().find((e) => e.ticketId === t.id && e.kind === 'OPEN');
      if (local) {
        const known = await lastKnown(t.id);
        if (known && !restricted()) setView({ kind: 'sale', ticket: known, key: ++viewSeq });
        return;
      }
      try {
        if (rt.offline) throw new TypeError('Çevrimdışı');
        const fresh = await api.getTicket(t.id);
        if (restricted()) return;
        if (fresh.status !== 'OPEN') {
          setNotice({ severity: 'warning', text: tr(`Adisyon #${fresh.number} artık açık değil.`, 'Ticket #{n} is closed.').replace('{n}', String(fresh.number)) });
          void floor.refresh();
          return;
        }
        setView({ kind: 'sale', ticket: fresh, key: ++viewSeq });
      } catch (err) {
        if (onFatal(err)) return;
        if (canReadSnapshot(err)) {
          const known = await lastKnown(t.id);
          if (restricted()) return;
          if (known) {
            setView({ kind: 'sale', ticket: known, key: ++viewSeq });
            return;
          }
          setNotice({ severity: 'warning', text: tr('Bu adisyonun son hali cihazda yok; internet gelince açılabilir.', 'Ticket unavailable offline.') });
          return;
        }
        setNotice({ severity: 'error', text: posPhrase(errorText(err), tr) });
      }
    },
    [api, floor, onFatal, rt, lastKnown, tr, off.openConflicts],
  );

  const [linkedTicket] = useState(() => route === 'adisyon' && !destination && window.location.pathname === '/satis'
    ? new URLSearchParams(window.location.search).get('adisyon') : null);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !linkedTicket || !tableSales || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(linkedTicket)) return;
    restored.current = true;
    void rt.outbox.ready.then(() => openTicket({ id: linkedTicket }));
  }, [linkedTicket, tableSales, openTicket, rt]);

  const createTicket = useCallback(
    async (table: FloorTable, v: TableInfo, asked: boolean) => {
      setOpenBusy(true);
      setOpenError(null);
      const opts = { tableId: table.id, ...(v.guests ? { guests: v.guests } : {}), ...(v.guestCount ? { guestCount: v.guestCount } : {}), ...(v.customerName ? { customerName: v.customerName } : {}) };
      // POS-10a: kesikken masa yerelde açılır (istemci kimliği + geçici numara), bağlantı gelince sunucuya gider.
      const openLocal = async () => {
        if (v.guests && rt.hub.role !== 'none') throw new Error(tr('Bağlantı kesildi. Masayı toplam kişi sayısıyla yeniden açın.', 'Connection lost. Reopen the table using the guest total.'));
        const area = floor.floor?.areas.find((a) => a.tables.some((x) => x.id === table.id));
        const t = await rt.openLocal({ ...opts, tableName: table.name, areaName: area?.name ?? null }, settings.multiTicket);
        setOpening(null);
        setChooser(null);
        setView({ kind: 'sale', ticket: t, key: ++viewSeq });
      };
      try {
        if (rt.offline) return await openLocal();
        const res = await api.openTableTicket(newOpId(), { ...opts, ...(settings.multiTicket && !table.tickets.length ? { expectEmpty: true as const } : {}) });
        setOpening(null);
        setChooser(null);
        setView({ kind: 'sale', ticket: res.ticket, key: ++viewSeq });
      } catch (err) {
        if (onFatal(err)) return setOpening(null);
        if (classifyPosError(err) === 'network' && rt.policy.enabled) {
          try {
            await openLocal();
          } catch (e) {
            setOpenError(posPhrase(errorText(e), tr));
          }
          return;
        }
        if (err instanceof ApiError && err.code === 'TABLE_OCCUPIED') {
          setOpening(null);
          const inside = (err.details as { tickets?: { id: string; hidden?: boolean }[] } | undefined)?.tickets;
          // İleti adisyon numarasını söyler; göremeyen kişiye numara gösterilmez.
          setNotice({ severity: 'warning', text: inside?.some((x) => x.hidden) ? tr('Bu masada açık adisyon var.', 'There is an open ticket at this table.') : posPhrase(err.message, tr) });
          void floor.refresh();
          // Masa az önce taşınmış ya da başka kasada açılmış olabilir: içindeki tek adisyon hemen açılır.
          if (inside?.length === 1 && !inside[0].hidden) await openTicket(inside[0]);
          return;
        }
        if (asked) setOpenError(posPhrase(errorText(err), tr));
        else setNotice({ severity: 'error', text: posPhrase(errorText(err), tr) });
      } finally {
        setOpenBusy(false);
      }
    },
    [api, floor, onFatal, openTicket, rt, settings.multiTicket, tr],
  );

  const startTable = useCallback(
    (table: FloorTable, area: FloorArea) => {
      const { askGuests, askName } = rulesFor(area.id);
      if (askGuests || askName) {
        setOpenError(null);
        setOpening({ table, area });
      } else void createTicket(table, { guestCount: null, customerName: null }, false);
    },
    [rulesFor, createTicket],
  );

  const onTable = useCallback(
    (table: FloorTable, area: FloorArea) => {
      if (!table.tickets.length) return startTable(table, area);
      if (table.tickets.length === 1 && (!settings.multiTicket || table.tickets[0].paymentConflict)) return void openTicket(table.tickets[0]);
      if (!settings.multiTicket && table.tickets.every(t => t.hidden && !t.amountUnknown)) return void openTicket(table.tickets[0]);
      setChooser(table.id);
    },
    [startTable, openTicket, settings.multiTicket],
  );

  const clean = useCallback(
    async (table: FloorTable) => {
      if (rt.offline) return setNotice({ severity: 'warning', text: tr('İnternet gerekli: masa temizleme diğer cihazları etkiler. Bağlantı gelince yeniden deneyin.', 'Internet required') });
      try {
        await api.cleanTable(table.id);
        void floor.refresh();
      } catch (err) {
        if (!onFatal(err)) setNotice({ severity: 'error', text: posPhrase(errorText(err), tr) });
      }
    },
    [api, floor, onFatal, rt],
  );

  // ---- D1-2: önceki adisyonlar (durumu adreste: ?ekran=onceki&bas=…&sayfa=…&adisyon=…) ----
  const [historyAction, setHistoryAction] = useState<ClosedAction | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  useIdleHold(historyVisible || !!opening || !!chooser || openBusy || (stockOpen && view.kind === 'floor' && !!cfg?.can?.stockOut));
  const tz = home.terminal.timezone;
  const [hFilter, setHFilter] = useState<ReceiptFilter>(() => filterFromSearch(window.location.search, new Date(), tz));
  // Tarih izni yoksa aralığı sunucu açık kasaya göre belirler.
  const historyFilter = useMemo(() => allowDates ? hFilter : { ...hFilter, from: '', to: '' }, [allowDates, hFilter]);
  const [hDetail, setHDetail] = useState<string | null>(() => historyOpen ? new URLSearchParams(window.location.search).get('adisyon') : null);
  const [drawerView, setDrawerView] = useState<DrawerView | undefined>(() => {
    if (!canTakePayment(cfg.role)) return;
    if (destination === 'cash' || destination === 'expense') return destination;
    if (!destination) return route === 'kasa' ? 'cash' : route === 'giderler' ? 'expense' : undefined;
  });
  const [tableTicket, setTableTicket] = useState<string | null>(null);
  const activeId = view.kind === 'sale' ? tableTicket : null;
  const page = drawerView === 'cash' ? 'kasa' : drawerView === 'expense' ? 'giderler'
    : activeId ? 'adisyon'
    : view.kind === 'floor' ? (settings.startPage === 'TABLES' ? null : 'masalar')
    : tableSales && settings.startPage === 'TABLES' && !view.ticket ? 'hizli' : null;
  useLayoutEffect(() => {
    if (historyVisible) {
      setOpenedScope(historyScope);
    } else if (!historyOpen || openedScope !== null || !opsState.loading) {
      setOpenedScope(null);
      if (!historyOpen) return;
      setHistoryOpen(false);
      setHistoryAction(null);
      setHDetail(null);
      setHFilter(defaultFilter(new Date(), tz));
    }
  }, [historyVisible, historyScope, openedScope, historyOpen, opsState.loading, tz]);
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    if (historyOpen && opsState.loading) return;
    const next = historyVisible ? filterToSearch(historyFilter, search, { ekran: HISTORY_SCREEN, adisyon: hDetail }, new Date(), tz) : filterToSearch(defaultFilter(new Date(), tz), search, { ekran: pathname === '/satis' ? page : null, adisyon: pathname === '/satis' && page === 'adisyon' ? activeId : null }, new Date(), tz);
    if (next !== search) window.history.replaceState(window.history.state, '', `${pathname}${next}${hash}`);
  }, [historyOpen, historyVisible, opsState.loading, historyFilter, hDetail, tz, page, activeId]);
  // Masa planından ya da doğrudan adresle açıldığında paket henüz önbellekte olmayabilir.
  const [methods, setMethods] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!historyVisible) return;
    let active = true;
    setMethods(readCachedPackage(home.terminal.id)?.paymentMethods ?? []);
    void api.menu().then(pkg => {
      if (active) setMethods(pkg.paymentMethods);
    }, err => { if (active) onFatal(err); });
    return () => { active = false; };
  }, [historyVisible, home.terminal.id, api, onFatal]);
  const historyOptions = useMemo(
    () => ({
      staff: home.staff.map((x) => ({ membershipId: x.membershipId, name: x.name })),
      tables: (floor.floor?.areas ?? []).flatMap((a) => a.tables.map((t) => ({ id: t.id, name: `${a.name} · ${t.name}` }))),
      methods,
    }),
    [home, floor.floor, methods],
  );
  const loadReceipts = useCallback(
    (q: string) =>
      api.receipts(q).catch((err) => {
        onFatal(err);
        throw err;
      }),
    [api, onFatal],
  );
  const loadReceipt = useCallback(
    (id: string) =>
      api.receipt(id).catch((err) => {
        onFatal(err);
        throw err;
      }),
    [api, onFatal],
  );

  // ---- D1-3 / D1-15: kabuk (⋮ menü, durum göstergesi) ----
  const status = useMemo<StatusParts>(
    // POS-10a: internet parçası gerçek bağlantı durumundan (yoklama + canlı akış + istekler) ve kalıcı kuyruktan.
    () => ({ internet: off.conn.state === 'offline' ? 'offline' : off.conn.state === 'weak' ? 'degraded' : 'ok', bridge: cfg.bridge ? 'unknown' : 'none', device: 'none', queued: off.pending }),
    [off.conn.state, off.pending, cfg.bridge],
  );
  const firstTool = useRef(destination === 'tasks' || destination === 'shift' ? destination : undefined);
  useEffect(() => { firstTool.current = undefined; }, []);
  const [refundFor, setRefundFor] = useState<string>();
  const [refundDraft, setRefundDraft] = useState<RefundDraft>();
  const [refundPick, setRefundPick] = useState<RefundPick>();
  // Para geri verildi ya da onaya gitti: girilenler sonraki müşterinin fişsiz iadesine kalmasın.
  const clearRefund = useCallback(() => { setRefundDraft(undefined); setRefundPick(undefined); }, []);
  const allowLoose = settings.looseRefund && canTakePayment(cfg.role) && opsState.ops?.can.takePayment === true;
  const [giftFor, setGiftFor] = useState<string>();
  const giftEnabled = online && canTakePayment(cfg.role) && (opsState.ops?.can as { takePayment?: boolean } | undefined)?.takePayment === true &&
    [menus.quick, menus.table].some(menu => menu.confirmed && menu.pkg?.paymentMethods.some(m =>
      m.kind === 'ACCOUNT' && m.provider === 'GIFT_CARD' && !opsState.ops?.restrictedPaymentMethodIds?.includes(m.id)));
  useEffect(() => { if (!giftEnabled) setGiftFor(undefined); }, [giftEnabled]);
  const [wasteFor, setWasteFor] = useState<string>();
  const wasteScope = home.terminal.id + ':' + membershipId;
  const shell = useMemo<PosShell>(
    () => ({
      deliveryShortcut: settings.deliveryShortcut,
      onLooseRefund: allowLoose ? () => setRefundFor(wasteScope) : undefined,
      onGiftDesk: giftEnabled ? () => setGiftFor(wasteScope) : undefined,
      onWaste: () => setWasteFor(wasteScope),
      onDrawer: canTakePayment(cfg.role) ? setDrawerView : undefined,
      onHistory: canHistory ? () => setHistoryOpen(true) : undefined,
      onHistorySearch: canHistory ? () => {
        setHFilter(allowDates ? searchFilter(new Date(), tz) : defaultFilter(new Date(), tz));
        setHistoryOpen(true);
      } : undefined,
      canManage: !!cfg.can?.manage, status, bridgeName: cfg.bridge?.name ?? null,
    }),
    [allowLoose, giftEnabled, wasteScope, cfg.role, cfg.can?.manage, status, cfg.bridge, settings.deliveryShortcut, tz, canHistory, allowDates],
  );

  // POS-4b: masa planından taşıma/birleştirme (menü ve sürükle-bırak); yetkiler işlem ayarından.
  // POS-10a: kesikken `online` false: taşıma/birleştirme "İnternet gerekli" ile kapalı.
  const floorMoveEnabled = !online && tableSales && !!menus.table.pkg && rt.db.persistent && floorView && !floorView.dayClosed &&
    !rt.hub.needsPaymentCheck && offlineMoveRoute({ hub: off.hub, ops: opsState.ops, enabled: rt.policy.enabled });
  const floorMoveScope = useRef('');
  useLayoutEffect(() => {
    floorMoveScope.current = floorMoveEnabled && view.kind === 'floor' ? JSON.stringify([owner, cfg.version, off.hub.role]) : '';
    return () => { floorMoveScope.current = ''; };
  }, [floorMoveEnabled, view.kind, owner, cfg.version, off.hub.role]);
  const floorMoves = useFloorMoves({
    offlineMove: floorMoveEnabled ? async table => {
      const scope = floorMoveScope.current;
      const one = table.tickets.length === 1 ? table.tickets[0] : null;
      if (!scope || !one || one.hidden || one.paymentConflict || one.payingAt || rt.hub.movePending(one.id)) {
        setNotice({ severity: 'warning', text: tr('Önce adisyonu kontrol edin.', 'Check the ticket first.') });
        return;
      }
      const known = await lastKnown(one.id).catch(() => null);
      if (scope !== floorMoveScope.current) return;
      if (!known || hiddenTickets.current.has(one.id) || !rt.offline) {
        setNotice({ severity: 'warning', text: tr('Adisyon doğrulanamadı. Masayı yeniden açın.', 'Reopen the table to verify the ticket.') });
        return;
      }
      setView(v => v.kind === 'floor' ? { kind: 'sale', ticket: known, key: ++viewSeq, moveFrom: table.id } : v);
    } : undefined,
    currency: menus.table.pkg?.terminal.currency ?? home.terminal.currency,
    api,
    ops: opsState.ops,
    floor: floorView,
    floorLoading: floor.loading,
    floorError: floor.error,
    now: floor.now,
    membershipId,
    online,
    onFatal,
    notify: setNotice,
    refresh: () => void floor.refresh(),
    onOpen: (t, a) => onTable(t, a),
    onClean: (t) => void clean(t),
  });

  const openCount = useMemo(() => (floorView ? floorView.areas.reduce((n, a) => n + a.tables.reduce((m, t) => m + t.tickets.length, 0), 0) + floorView.quickTickets.length : 0), [floorView]);

  if (!sells) return <RoleScreen cfg={cfg} terminalName={home.terminal.name} onLock={onLock} />;

  const scope = { id: home.terminal.id, languages: openLanguages(cfg) };
  if (window.location.pathname === '/satis/paket') {
    return <LanguageScope.Provider value={scope}><OskProvider enabled={settings.onScreenKeyboard} hideSystem={settings.hideSoftKeyboard}>
      <Box sx={{ height: 'var(--rp-screen-height, 100dvh)', display: 'grid', gridTemplateRows: 'minmax(0,1fr) auto' }}>
        <Box sx={{ overflow: 'auto' }}><DeliveryScreen terminalId={home.terminal.id} orderTypes={settings.orderTypes} api={api} onFatal={onFatal} onLock={onLock} membershipId={membershipId} courier={false} /></Box>
        <TerminalTools api={api} live={live} onFatal={onFatal} delivery onDelivery={() => undefined} onFloor={tableSales ? () => shellNav.go('/satis?ekran=masalar') : undefined} />
      </Box>
    </OskProvider></LanguageScope.Provider>;
  }
  if (window.location.pathname === '/m/kurye') {
    return <OskProvider enabled={settings.onScreenKeyboard} hideSystem={settings.hideSoftKeyboard}><DeliveryScreen terminalId={home.terminal.id} orderTypes={settings.orderTypes} api={api} onFatal={onFatal} onLock={onLock} membershipId={membershipId} courier={window.location.pathname === '/m/kurye'} /></OskProvider>;
  }

  return (
    <LanguageScope.Provider value={scope}>
    <PosShellContext.Provider value={shell}>
    <TillLinksContext.Provider value={settings.tillLinks}>
    <FiscalBoundary api={api} live={live}>
    <OskProvider enabled={settings.onScreenKeyboard} hideSystem={settings.hideSoftKeyboard}>
    <KitchenEvents api={api} settings={settings} currency={currency}>
      <InterruptedPayment rt={rt} terminalId={home.terminal.id} member={membershipId} />
      {allowLoose && refundFor === wasteScope && <WasteDialog key={'refund:' + wasteScope} refund scope={wasteScope} api={api} settings={settings}
        online={online} onFatal={onFatal} draft={refundDraft} onClose={() => { setRefundFor(undefined); setRefundDraft(undefined); }}
        onSearch={shell.onHistorySearch && (kept => { setRefundFor(undefined); setRefundDraft(kept); shell.onHistorySearch?.(); })}
        timeZone={tz} onTicket={shell.onHistorySearch && ((pick, kept) => {
          setRefundFor(undefined);
          setRefundDraft(kept);
          setRefundPick(pick);
          shell.onHistorySearch?.();
          setHDetail(pick.ticketId);
        })} />}
      {giftEnabled && giftFor === wasteScope && <GiftDesk key={wasteScope} terminal={home.terminal.id} cashier={membershipId}
        api={api} currency={home.terminal.currency} onFatal={onFatal} close={() => setGiftFor(undefined)} />}
      {wasteFor === wasteScope && <WasteDialog key={wasteScope} scope={wasteScope} api={api} settings={settings}
        online={online} onFatal={onFatal} onClose={() => setWasteFor(undefined)} />}
      {drawerView && <Drawer openingPresets={settings.openingPresets} initial={drawerView} api={api} memberId={membershipId} dismiss={() => { setDrawerView(undefined); void rt.refreshDrawer(); }} lock={onLock} onDayEnd={onDayEnd}/>}
      <VersionBanner minimum={home.minimumVersion} occupied={openBusy || (view.kind === 'sale' && occupied)} />
      {startShift && <Alert sx={{ position: 'fixed', zIndex: theme => theme.zIndex.modal - 1, top: 'var(--rp-demo-height, 0px)', right: 0 }} onClose={() => setStartShift(false)}
        action={<Button onClick={() => void api.clockIn().then(() => setStartShift(false), e => { setStartShift(false); setNotice({ severity: 'error', text: posPhrase(errorText(e), tr) }); })}>{tr('Başlat', 'Clock in')}</Button>}>
        {tr('Mesaiyi başlat?', 'Start shift?')} <Button onClick={() => setStartShift(false)}>{tr('Sonra', 'Later')}</Button>
      </Alert>}
      <ServiceNotices headerCalls api={api} onFatal={onFatal} watchMarketplace={online && settings.marketplaceWatch}>
      {view.kind === 'floor' ? (
        <Box sx={{ height: 'var(--rp-screen-height, 100dvh)', display: 'grid', gridTemplateRows: opsState.canRetry ? 'auto auto minmax(0,1fr) auto' : 'auto minmax(0,1fr) auto', gridTemplateColumns: 'minmax(0,1fr)', '& button': { minHeight: 48, minWidth: 48 }, bgcolor: ds.bg, color: ds.ink, overflow: 'hidden' }}>
          <TopBar
            branchName={home.terminal.branchName}
            terminalName={home.terminal.name}
            staffName={session.staff.name}
            staffInitials={session.staff.initials}
            openCount={openCount}
            online={online}
            modeLabel={tr('Masalar', 'Tables') + (cfg.profile ? ' · ' + cfg.profile.name : '')}
            liveStatus={live.status}
            onOpenTickets={() => undefined}
            onRecent={settings.quickSales ? goQuick : () => undefined}
            onLock={onLock}
            hideTicketButtons
            onStockOut={cfg.can?.stockOut ? () => setStockOpen(true) : undefined}
            connection={<ConnectionIndicator />}
          />
          {opsState.canRetry && <OpsRetry refresh={opsState.refresh} />}
          <PendingTickets.Provider value={pendingTickets}>
            <FloorScreen
              key={owner}
              sessionArea={sessionArea?.owner === owner ? sessionArea.id : undefined}
              onAreaChange={id => setSessionArea({ owner, id })}
              timeZone={tz}
              reservationsCached={!online || !!floor.cached}
              floor={floorView}
              dayStatusStale={!online || floor.dayStatusStale}
              loading={floor.loading}
              error={floor.error}
              now={floor.now}
              settings={settings}
              membershipId={membershipId}
              onRetry={() => void floor.refresh()}
              onTable={onTable}
              onSeat={canSeat ? table => setSeating({ owner, table }) : undefined}
              onTicket={(t: FloorTicket) => void openTicket(t)}
              onClean={(t) => void clean(t)}
              onQuick={settings.quickSales ? goQuick : undefined}
              onTableMenu={floorMoves.openMenu}
              moves={floorMoves.moves}
              handover={cfg.can?.assignWaiter ? {
                staff: home.staff,
                online,
                transfer: async (ticket, target) => { await api.command(ticket.id, { type: 'SET_WAITER_HANDOVER', membershipId: target, version: ticket.version, clientOpId: newOpId() }); },
                refresh: () => void floor.refresh(),
              } : undefined}
            />
          </PendingTickets.Provider>
          {floorMoves.layer}
          <TerminalTools initialTool={firstTool.current} onFloor={goFloor} onPendingTickets={setPendingTickets} api={api} live={live} onFatal={onFatal} />
        </Box>
      ) : (
        <SaleScreen floor={floorView} refreshFloor={floor.refresh} opsState={opsState} menus={menus} initialTool={firstTool.current}
          onOccupied={setOccupied}
          onTableTicket={setTableTicket}
          key={view.key}
          api={api}
          session={session}
          terminal={{ id: home.terminal.id, name: home.terminal.name, branchName: home.terminal.branchName }}
          onFatal={onFatal}
          onLock={onLock}
          retryDelays={retryDelays}
          cfg={cfg}
          live={live}
          staff={home.staff}
          initialTicket={view.ticket}
          moveFrom={view.moveFrom}
          onFloor={tableSales ? goFloor : undefined}
          onFloorNotice={setNotice}
          onPinRestoreNotice={onPinRestoreNotice}
          onRefundDone={clearRefund}
        />
      )}
      </ServiceNotices>
      {canSeat && seating?.owner === owner && seating.table.reservation && (
        <ReservationSeat api={api.reservationSeat} tableId={seating.table.id} summary={seating.table.reservation}
          hasVisibleTicket={!!currentSeat?.tickets.some(ticket => !ticket.hidden)}
          current={currentSeat?.state === 'DIRTY' ? null : currentSeat?.reservation}
          multi={settings.multiTicket} onFatal={onFatal}
          onClose={() => { setSeating(null); void floor.refresh(); }}
          onOpen={id => { setSeating(null); void floor.refresh(); void openTicket({ id }); }} />
      )}
      {opening && (
        <GuestDialog
          mode={rt.hub.role !== 'none' && !online ? 'OFF' : guestMode(settings)}
          open
          title={`${opening.area.name} · ${opening.table.name}`}
          {...rulesFor(opening.area.id)}
          hideSoftKeyboard={settings.hideSoftKeyboard}
          busy={openBusy}
          error={openError}
          onClose={() => setOpening(null)}
          onSubmit={(v) => void createTicket(opening.table, v, true)}
        />
      )}
      {stockOpen && view.kind === 'floor' && cfg.can?.stockOut && <FloorStockOut api={api} menu={menus.quick} onFatal={onFatal} onClose={() => setStockOpen(false)} />}
      {chooser && (
        <TicketChooser
          open
          tableName={chooser.name}
          tickets={chooser.tickets.filter(t => !t.hidden || t.amountUnknown)}
          now={floor.now()}
          membershipId={membershipId}
          canAdd={settings.multiTicket}
          onClose={() => setChooser(null)}
          onPick={(t) => {
            setChooser(null);
            void openTicket(t);
          }}
          onNew={() => {
            const t = chooser;
            const area = floorView?.areas.find((a) => a.tables.some((x) => x.id === t.id));
            setChooser(null);
            if (area) startTable(t, area);
          }}
        />
      )}
      <Snackbar open={!!notice} autoHideDuration={5000} onClose={(_, r) => r !== 'clickaway' && setNotice(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        {notice ? (
          <Alert severity={notice.severity} variant="filled" onClose={() => setNotice(null)} sx={{ minWidth: 320, fontSize: 15 }}>
            {notice.text}
          </Alert>
        ) : undefined}
      </Snackbar>
      {/* Normal kapatmada bekleyen baskı korunur. Yetki değişirse eski içerik atılır. */}
      {canHistory && <HistoryScreen
        key={historyScope}
        revision={historyRevision}
        allowDates={allowDates}
        open={historyVisible}
        filter={historyFilter}
        detailId={historyVisible && !historyAction ? hDetail : null}
        onAction={canTakePayment(cfg.role) ? setHistoryAction : undefined}
        onReprint={id => printRequest(api, {
          kind: 'REPRINT_BILL', ticketId: id, clientRequestId: newOpId(),
        }, tr, tr('Fiş yazdırma kuyruğuna eklendi.', 'Receipt queued.'))}
        options={historyOptions}
        timeZone={tz}
        load={loadReceipts}
        loadDetail={loadReceipt}
        onFilter={setHFilter}
        onDetail={setHDetail}
        onClose={() => {
          setHistoryOpen(false);
          setHDetail(null);
          setRefundPick(undefined);
          setHFilter(defaultFilter(new Date(), tz));
        }}
      />}
      {historyVisible && historyAction && (
        <ClosedTicketAction
          action={historyAction}
          pick={refundPick?.ticketId === historyAction.ticket.id ? refundPick.lines : undefined}
          api={api}
          retryDelays={retryDelays}
          ops={opsState.ops}
          can={{ refund: historyAction.kind === 'refund' && !historyAction.approval, reopen: historyAction.kind === 'reopen' }}
          onClose={() => setHistoryAction(null)}
          onRequested={clearRefund}
          onRefunded={() => { clearRefund(); void rt.refreshDrawer(); setHistoryRevision(n => n + 1); }}
          notify={setNotice}
          onReopened={(ticket) => {
            clearRefund();
            void rt.refreshDrawer();
            setHistoryAction(null);
            setHistoryOpen(false);
            setHDetail(null);
            // Sürmekte olan satışın kuyruğunu bırakma. Açılan adisyon Bekleyenler'den seçilebilir.
            if (view.kind === 'floor' || !occupied) setView({ kind: 'sale', ticket, key: ++viewSeq });
            void floor.refresh();
          }}
        />
      )}
    </KitchenEvents>
    </OskProvider>
    </FiscalBoundary>
    </TillLinksContext.Provider>
    </PosShellContext.Provider>
    </LanguageScope.Provider>
  );
}

/** Kartta görünen durum (test ve erişilebilirlik için dışa açık). */
export const tableStateOf = (t: FloorTable) => tableState(t.tickets, t.dirtyAt);
