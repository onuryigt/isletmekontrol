import { FiscalBoundary } from './FiscalTools';
/**
 * POS-3: personel girişinden sonraki satış ekranı akışı. Terminalin rolü ve
 * ayarı (işletme → profil → terminal) canlı izlenir; PIN sonrası açılış
 * sayfası, masa planı ↔ adisyon geçişi, masa açma (kişi sayısı, müşteri
 * adı), çoklu adisyon seçimi, masa temizleme burada.
 */
import { DeliveryScreen, ServiceNotices } from './delivery/DeliveryScreen';
import { Alert, Button, Snackbar } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { Box } from '@mui/material';
import { useDs } from '../../design/ds';
import type { StaffSession, TerminalHome, Ticket } from '../../lib/pos';
import { canTakePayment, canSell, type FloorArea, type FloorTable, type FloorTicket, tableState } from '../../lib/posFloor';
import { type LiveHub, useFloor, useTerminalSettings } from './floorHooks';
import { KitchenEvents } from './kds/TerminalKitchen';
import { useFloorMoves } from './FloorMoves';
import { FloorScreen, PendingTickets } from './FloorScreen';
import { useTerminalOps } from './opsHooks';
import { useIdleHold, useIdleLock, useOnline } from './hooks';
import { newOpId, type PosApi } from './posApi';
import { SaleScreen } from './SaleScreen';
import { RoleScreen } from './StatusScreens';
import { GuestDialog, TicketChooser } from './TableDialogs';
import { FloorStockOut } from './FloorStockOut';
import { LanguageScope, useLanguage } from './terminalLanguage';
import { Drawer, type DrawerView } from './drawer/Drawer';
import { TerminalTools, type Destination } from './TerminalTools';
import { VersionBanner } from './VersionBanner';
import { TopBar } from './TopBar';
import { defaultFilter, filterFromSearch, filterToSearch, HISTORY_SCREEN, type ReceiptFilter, type StatusParts } from '../../lib/posD1a';
import { readCachedPackage } from '../../lib/posTerminal';
import { ClosedTicketAction, type ClosedAction } from './payment/usePayments';
import { HistoryScreen } from './HistoryScreen';
import { OskProvider } from './OnScreenKeyboard';
import { type PosShell, PosShellContext, shellNav } from './PosShell';

type View = { kind: 'floor' } | { kind: 'sale'; ticket: Ticket | null; key: number };

let viewSeq = 0;

export function TerminalApp({
  destination,
  api,
  home,
  session,
  live,
  onFatal,
  onLock,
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
  /** Testler için hareketsizlik süresi; verilmezse terminal ayarı. */
  idleMs?: number;
  retryDelays?: number[];
}) {
  const ds = useDs();
  const online = useOnline();
  const { t: tr } = useLanguage();
  const fatal = useCallback((err: unknown) => void onFatal(err), [onFatal]);
  const cfg = useTerminalSettings(api, home.settings, live, fatal, true);
  const settings = cfg.settings;
  const sells = canSell(cfg.role);
  const tableSales = settings.tableSales && sells;
  const floor = useFloor(api, live, fatal, tableSales);
  const membershipId = session.staff.membershipId;

  useIdleLock(onLock, idleMs ?? settings.autoLockSec * 1000, true);

  const [view, setView] = useState<View>(() => (tableSales && (destination === 'floor' || settings.startPage === 'TABLES') ? { kind: 'floor' } : { kind: 'sale', ticket: null, key: ++viewSeq }));
  // Ayar sonradan gelirse (ilk açılış) açılış sayfası bir kez uygulanır.
  const appliedVersion = useRef(cfg.version);
  useEffect(() => {
    if (appliedVersion.current === cfg.version) return;
    appliedVersion.current = cfg.version;
    setView((v) => {
      if (v.kind === 'sale' && v.ticket) return v; // açık adisyondan atma
      if (v.kind === 'floor' && !tableSales) return { kind: 'sale', ticket: null, key: ++viewSeq };
      if (v.kind === 'sale' && !settings.quickSales && tableSales) return { kind: 'floor' };
      return v;
    });
  }, [cfg.version, tableSales, settings.quickSales]);

  const [occupied, setOccupied] = useState(false);
  const [startShift, setStartShift] = useState(false);
  useEffect(() => {
    let active = true;
    api.work().then(w => { if (active && w.start) setStartShift(true); }, onFatal);
    return () => { active = false; };
  }, [api, onFatal]);
  const [notice, setNotice] = useState<{ severity: 'error' | 'warning' | 'info' | 'success'; text: string } | null>(null);
  const [opening, setOpening] = useState<{ table: FloorTable; area: FloorArea } | null>(null);
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [chooser, setChooser] = useState<{ table: FloorTable } | null>(null);
  // D3-8: masa planından da tükendi penceresi.
  const [pendingTickets, setPendingTickets] = useState<ReadonlySet<string>>(() => new Set());
  const [stockOpen, setStockOpen] = useState(false);

  const goFloor = useCallback(() => {
    setView({ kind: 'floor' });
    void floor.refresh();
  }, [floor]);
  const goQuick = useCallback(() => setView({ kind: 'sale', ticket: null, key: ++viewSeq }), []);

  const openTicket = useCallback(
    async (t: { id: string }) => {
      try {
        const fresh = await api.getTicket(t.id);
        if (fresh.status !== 'OPEN') {
          setNotice({ severity: 'warning', text: `Adisyon #${fresh.number} artık açık değil.` });
          void floor.refresh();
          return;
        }
        setView({ kind: 'sale', ticket: fresh, key: ++viewSeq });
      } catch (err) {
        if (!onFatal(err)) setNotice({ severity: 'error', text: errorText(err) });
      }
    },
    [api, floor, onFatal],
  );

  const createTicket = useCallback(
    async (table: FloorTable, v: { guestCount: number | null; customerName: string | null }) => {
      setOpenBusy(true);
      setOpenError(null);
      try {
        const res = await api.openTableTicket(newOpId(), { tableId: table.id, ...(v.guestCount ? { guestCount: v.guestCount } : {}), ...(v.customerName ? { customerName: v.customerName } : {}) });
        setOpening(null);
        setChooser(null);
        setView({ kind: 'sale', ticket: res.ticket, key: ++viewSeq });
      } catch (err) {
        if (onFatal(err)) return setOpening(null);
        if (err instanceof ApiError && err.code === 'TABLE_OCCUPIED') {
          // Başka terminal aynı anda açtı: güncel masayı göster.
          setOpening(null);
          setNotice({ severity: 'warning', text: err.message });
          void floor.refresh();
          return;
        }
        if (settings.askGuestCount || settings.askCustomerName) setOpenError(errorText(err));
        else setNotice({ severity: 'error', text: errorText(err) });
      } finally {
        setOpenBusy(false);
      }
    },
    [api, floor, onFatal, settings.askGuestCount, settings.askCustomerName],
  );

  const startTable = useCallback(
    (table: FloorTable, area: FloorArea) => {
      if (settings.askGuestCount || settings.askCustomerName) {
        setOpenError(null);
        setOpening({ table, area });
      } else void createTicket(table, { guestCount: null, customerName: null });
    },
    [settings.askGuestCount, settings.askCustomerName, createTicket],
  );

  const onTable = useCallback(
    (table: FloorTable, area: FloorArea) => {
      if (!table.tickets.length) return startTable(table, area);
      if (table.tickets.length === 1 && !settings.multiTicket) return void openTicket(table.tickets[0]);
      setChooser({ table });
    },
    [startTable, openTicket, settings.multiTicket],
  );

  const clean = useCallback(
    async (table: FloorTable) => {
      try {
        await api.cleanTable(table.id);
        void floor.refresh();
      } catch (err) {
        if (!onFatal(err)) setNotice({ severity: 'error', text: errorText(err) });
      }
    },
    [api, floor, onFatal],
  );

  // ---- D1-2: önceki adisyonlar (durumu adreste: ?ekran=onceki&bas=…&sayfa=…&adisyon=…) ----
  const [historyOpen, setHistoryOpen] = useState(() => new URLSearchParams(window.location.search).get('ekran') === HISTORY_SCREEN);
  const [historyAction, setHistoryAction] = useState<ClosedAction | null>(null);
  useIdleHold(historyOpen || !!opening || !!chooser || openBusy || (stockOpen && view.kind === 'floor' && !!cfg?.can?.stockOut));
  const tz = home.terminal.timezone;
  const [hFilter, setHFilter] = useState<ReceiptFilter>(() => filterFromSearch(window.location.search, new Date(), tz));
  const [hDetail, setHDetail] = useState<string | null>(() => new URLSearchParams(window.location.search).get('adisyon'));
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const next = historyOpen ? filterToSearch(hFilter, search, { ekran: HISTORY_SCREEN, adisyon: hDetail }, new Date(), tz) : filterToSearch(defaultFilter(new Date(), tz), search, { ekran: null, adisyon: null }, new Date(), tz);
    if (next !== search) window.history.replaceState(window.history.state, '', `${pathname}${next}${hash}`);
  }, [historyOpen, hFilter, hDetail, tz]);
  // Masa planından ya da doğrudan adresle açıldığında paket henüz önbellekte olmayabilir.
  const [methods, setMethods] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!historyOpen) return;
    let active = true;
    setMethods(readCachedPackage(home.terminal.id)?.paymentMethods ?? []);
    void api.menu().then(pkg => {
      if (active) setMethods(pkg.paymentMethods);
    }, err => { if (active) onFatal(err); });
    return () => { active = false; };
  }, [historyOpen, home.terminal.id, api, onFatal]);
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
    () => ({ internet: !online ? 'offline' : live.status === 'polling' ? 'degraded' : 'ok', bridge: cfg.bridge ? 'unknown' : 'none', device: 'none' }),
    [online, live.status, cfg.bridge],
  );
  const [drawerView, setDrawerView] = useState<DrawerView | undefined>(() =>
    canTakePayment(cfg.role) && (destination === 'cash' || destination === 'expense') ? destination : undefined);
  const firstTool = useRef(destination === 'tasks' || destination === 'shift' ? destination : undefined);
  useEffect(() => { firstTool.current = undefined; }, []);
  const shell = useMemo<PosShell>(
    () => ({ onDrawer: canTakePayment(cfg.role) ? setDrawerView : undefined, onHistory: () => setHistoryOpen(true), canManage: !!cfg.can?.manage, status, bridgeName: cfg.bridge?.name ?? null }),
    [cfg.role, cfg.can?.manage, status, cfg.bridge],
  );

  // POS-4b: masa planından taşıma/birleştirme (menü ve sürükle-bırak); yetkiler işlem ayarından.
  const opsFatal = useCallback((err: unknown) => onFatal(err), [onFatal]);
  const opsState = useTerminalOps(api, live, opsFatal, historyOpen || (tableSales && view.kind === 'floor'));
  const floorMoves = useFloorMoves({
    api,
    ops: opsState.ops,
    floor: floor.floor,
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

  const openCount = useMemo(() => (floor.floor ? floor.floor.areas.reduce((n, a) => n + a.tables.reduce((m, t) => m + t.tickets.length, 0), 0) + floor.floor.quickTickets.length : 0), [floor.floor]);

  if (!sells) return <RoleScreen cfg={cfg} terminalName={home.terminal.name} onLock={onLock} />;

  const scope = { id: home.terminal.id, languages: settings.languages };
  if (window.location.pathname === '/satis/paket') {
    return <LanguageScope.Provider value={scope}>
      <Box sx={{ height: '100dvh', display: 'grid', gridTemplateRows: 'minmax(0,1fr) auto' }}>
        <Box sx={{ overflow: 'auto' }}><DeliveryScreen api={api} onFatal={onFatal} onLock={onLock} membershipId={membershipId} courier={false} /></Box>
        <TerminalTools api={api} live={live} onFatal={onFatal} delivery onDelivery={() => undefined} onFloor={tableSales ? () => shellNav.go('/satis?ekran=masalar') : undefined} />
      </Box>
    </LanguageScope.Provider>;
  }
  if (window.location.pathname === '/m/kurye') {
    return <DeliveryScreen api={api} onFatal={onFatal} onLock={onLock} membershipId={membershipId} courier={window.location.pathname === '/m/kurye'} />;
  }

  return (
    <LanguageScope.Provider value={scope}>
    <PosShellContext.Provider value={shell}>
    <FiscalBoundary api={api} live={live}>
    <OskProvider enabled={settings.onScreenKeyboard} hideSystem={settings.hideSoftKeyboard}>
    <KitchenEvents api={api} settings={settings}>
      {drawerView && <Drawer initial={drawerView} api={api} memberId={membershipId} dismiss={() => setDrawerView(undefined)} lock={onLock}/>}
      <VersionBanner minimum={home.minimumVersion} occupied={openBusy || (view.kind === 'sale' && occupied)} />
      {startShift && <Alert sx={{ position: 'fixed', zIndex: 1450, top: 0, right: 0 }} onClose={() => setStartShift(false)}
        action={<Button onClick={() => void api.clockIn().then(() => setStartShift(false), e => { setStartShift(false); setNotice({ severity: 'error', text: errorText(e) }); })}>{tr('Başlat', 'Clock in')}</Button>}>
        {tr('Mesaiyi başlat?', 'Start shift?')} <Button onClick={() => setStartShift(false)}>{tr('Sonra', 'Later')}</Button>
      </Alert>}
      <ServiceNotices api={api} onFatal={onFatal}>
      {view.kind === 'floor' ? (
        <Box sx={{ height: '100dvh', display: 'grid', gridTemplateRows: 'auto minmax(0,1fr) auto', gridTemplateColumns: 'minmax(0,1fr)', '& button': { minHeight: 48, minWidth: 48 }, bgcolor: ds.bg, color: ds.ink, overflow: 'hidden' }}>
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
          />
          <PendingTickets.Provider value={pendingTickets}>
            <FloorScreen
              floor={floor.floor}
              loading={floor.loading}
              error={floor.error}
              now={floor.now}
              settings={settings}
              membershipId={membershipId}
              onRetry={() => void floor.refresh()}
              onTable={onTable}
              onTicket={(t: FloorTicket) => void openTicket(t)}
              onClean={(t) => void clean(t)}
              onQuick={settings.quickSales ? goQuick : undefined}
              onTableMenu={floorMoves.openMenu}
              moves={floorMoves.moves}
            />
          </PendingTickets.Provider>
          {floorMoves.layer}
          <TerminalTools initialTool={firstTool.current} onFloor={goFloor} onPendingTickets={setPendingTickets} api={api} live={live} onFatal={onFatal} />
        </Box>
      ) : (
        <SaleScreen initialTool={firstTool.current}
          onOccupied={setOccupied}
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
          onFloor={tableSales ? goFloor : undefined}
        />
      )}
      </ServiceNotices>
      {opening && (
        <GuestDialog
          open
          title={`${opening.area.name} · ${opening.table.name}`}
          askGuests={settings.askGuestCount}
          guestsRequired={settings.guestCountRequired}
          askName={settings.askCustomerName}
          hideSoftKeyboard={settings.hideSoftKeyboard}
          busy={openBusy}
          error={openError}
          onClose={() => setOpening(null)}
          onSubmit={(v) => void createTicket(opening.table, v)}
        />
      )}
      {stockOpen && view.kind === 'floor' && cfg.can?.stockOut && <FloorStockOut api={api} live={live} terminalId={home.terminal.id} onFatal={onFatal} onClose={() => setStockOpen(false)} />}
      {chooser && (
        <TicketChooser
          open
          tableName={chooser.table.name}
          tickets={chooser.table.tickets}
          now={floor.now()}
          membershipId={membershipId}
          canAdd={settings.multiTicket}
          onClose={() => setChooser(null)}
          onPick={(t) => {
            setChooser(null);
            void openTicket(t);
          }}
          onNew={() => {
            const t = chooser.table;
            const area = floor.floor?.areas.find((a) => a.tables.some((x) => x.id === t.id));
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
      <HistoryScreen
        open={historyOpen}
        filter={hFilter}
        detailId={historyAction ? null : hDetail}
        onAction={canTakePayment(cfg.role) ? setHistoryAction : undefined}
        onReprint={async (id) => {
          const res = await api.kitchenPost<{ noBridge: boolean; error: string | null }>('print/requests', {
            kind: 'REPRINT_BILL', ticketId: id, clientRequestId: newOpId(),
          });
          if (res.noBridge) return 'Yazıcı köprüsü yok. Fiş sırada bekliyor.';
          if (res.error) throw new Error(res.error);
          return 'Fiş yazdırma kuyruğuna eklendi.';
        }}
        options={historyOptions}
        timeZone={tz}
        load={loadReceipts}
        loadDetail={loadReceipt}
        onFilter={setHFilter}
        onDetail={setHDetail}
        onClose={() => {
          setHistoryOpen(false);
          setHDetail(null);
          setHFilter(defaultFilter(new Date(), tz));
        }}
      />
      {historyAction && (
        <ClosedTicketAction
          action={historyAction}
          api={api}
          retryDelays={retryDelays}
          ops={opsState.ops}
          can={{ refund: historyAction.kind === 'refund', reopen: historyAction.kind === 'reopen' }}
          onClose={() => setHistoryAction(null)}
          notify={setNotice}
          onReopened={(ticket) => {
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
    </PosShellContext.Provider>
    </LanguageScope.Provider>
  );
}

/** Kartta görünen durum (test ve erişilebilirlik için dışa açık). */
export const tableStateOf = (t: FloorTable) => tableState(t.tickets, t.dirtyAt);
