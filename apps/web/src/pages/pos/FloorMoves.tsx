/**
 * POS-4b: masa planından taşıma ve birleştirme.
 *
 * - Masa menüsü: kartta uzun basış (dokunmatik), sağ tık ya da menü tuşu /
 *   Shift+F10 açar: adisyonu aç, masa taşı, birleştir, geri al, temizlendi.
 *   Sürükle-bırakın klavye karşılığıdır.
 * - Sürükle-bırak: dolu masa boş masaya bırakılınca masa taşıma, dolu masaya
 *   bırakılınca birleştirme; ikisinde de satış ekranındaki onay özeti
 *   (`MoveConfirmDialog`) açılır. Yetki yoksa sürükleme başlamaz.
 * - Komut sürüklenen adisyona gider (sürümüyle); yönetici onayı istenirse
 *   onay penceresi açılır ve komut onayla (requestedAt ile) yeniden gider.
 *   Sonrasında "Geri al" bildirimi; geri alma terminalde kalıcıdır (undoStore).
 */
import { DrawerShortcut } from './kds/TerminalKitchen';
import CleaningServicesOutlinedIcon from '@mui/icons-material/CleaningServicesOutlined';
import MergeTypeOutlinedIcon from '@mui/icons-material/MergeTypeOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import TableRestaurantOutlinedIcon from '@mui/icons-material/TableRestaurantOutlined';
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined';
import { Alert, Backdrop, Box, Button, CircularProgress, Dialog, DialogContent, DialogTitle, Snackbar, Typography } from '@mui/material';
import { type ReactNode, useCallback, useId, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { FONT_DISPLAY } from '../../design/tokens';
import { ItemCurrency } from './itemCurrency';
import { fmtMoney } from '../../lib/format';
import type { Ticket, TicketCommand, TicketResult } from '../../lib/pos';
import type { FloorArea, FloorTable, FloorView } from '../../lib/posFloor';
import { approvalHint, approvalRequest, type ApprovalRequest, errorCode, minutesLeft, opsErrorText, type TerminalOps } from '../../lib/posTicketOps';
import { ApprovalDialog } from './ApprovalDialog';
import type { FloorMoves } from './FloorScreen';
import { ActionGrid, type MenuItem } from './OpsMenus';
import { conflictTicket, newOpId, type PosApi } from './posApi';
import { MoveConfirmDialog, type MoveTarget, TablePickerDialog } from './TableMoveDialogs';
import { useLanguage } from './terminalLanguage';
import { Kbd } from './ui';
import { forgetUndo, rememberUndo, type UndoEntry, undoFor } from './undoStore';
import { undoTexts } from './useTicketOps';

type Say = ReturnType<typeof useLanguage>['t'];
type Mode = 'MOVE_TABLE' | 'MERGE';
type Spot = { table: FloorTable; area: FloorArea };
type Flow =
  | { kind: 'menu'; spot: Spot }
  | { kind: 'loading' }
  | { kind: 'pick'; mode: Mode; source: Ticket; startTable?: Spot | null }
  | { kind: 'confirm'; mode: Mode; source: Ticket; target: MoveTarget };

type MenuAction = 'OPEN' | 'MOVE_TABLE' | 'MERGE' | 'UNDO' | 'CLEAN';

interface Pending {
  membershipId: string;
  requestRemote(): Promise<unknown>;
  req: ApprovalRequest;
  summary: string | null;
  send(approval: NonNullable<Extract<TicketCommand, { type: 'MERGE' }>['approval']>): Promise<Ticket>;
  resolve(t: Ticket | null): void;
  reject(err: unknown): void;
}

const APPROVAL_ERRORS = new Set(['POS_APPROVER_PIN_INVALID', 'POS_PIN_LOCKED', 'POS_APPROVER_INVALID', 'POS_APPROVER_SELF', 'POS_APPROVAL_REQUIRED']);

export interface FloorMovesDeps {
  currency?: string;
  api: PosApi;
  ops: TerminalOps | null;
  floor: FloorView | null;
  floorLoading: boolean;
  floorError: unknown;
  now(): number;
  membershipId: string;
  online: boolean;
  onFatal(err: unknown): boolean;
  notify(n: { severity: 'error' | 'warning' | 'info' | 'success'; text: string }): void;
  refresh(): void;
  onOpen(table: FloorTable, area: FloorArea): void;
  offlineMove?(table: FloorTable): void;
  onClean(table: FloorTable): void;
}

const placeName = (t: Pick<Ticket, 'tableName' | 'number'>) => (t.tableName ? `${t.tableName} (#${t.number})` : `#${t.number}`);

export function useFloorMoves(d: FloorMovesDeps): { moves: FloorMoves | undefined; openMenu(table: FloorTable, area: FloorArea): void; layer: ReactNode } {
  const { t: say } = useLanguage();
  // Dil değişince geri çağrılar yeniden kurulmasın; metin her zaman açık dilde.
  const sayRef = useRef(say);
  sayRef.current = say;
  const tr = useCallback<Say>((text, english, vars) => sayRef.current(text, english, vars), []);
  const depsRef = useRef(d);
  depsRef.current = d;
  const [flow, setFlow] = useState<Flow | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [snack, setSnack] = useState<UndoEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const menuTitle = useId();
  const close = useCallback(() => setFlow(null), []);
  /** Son başarılı komutun yanıtı (geri alma önerisi). */
  const lastRes = useRef<TicketResult | null>(null);

  const fail = useCallback((err: unknown) => {
    const dd = depsRef.current;
    if (dd.onFatal(err)) return;
    dd.notify({ severity: errorCode(err) === 'TICKET_VERSION' || errorCode(err) === 'TICKET_LOCKED' ? 'warning' : 'error', text: opsErrorText(err, say) });
  }, []);

  /** Adisyona komut (güncel sürümle); onay gerekirse onay penceresinin sonucunu bekler (vazgeçilirse null). */
  const exec = useCallback(async (ticket: Ticket, cmd: TicketCommand, summary: string): Promise<Ticket | null> => {
    const dd = depsRef.current;
    if (!dd.online) throw new ApiError(0, tr('Bağlantı yok: bu işlem sunucu kararı ister.', 'No connection: this action needs a server decision.'), 'OFFLINE');
    const body = { ...cmd, clientOpId: newOpId(), version: ticket.version };
    const send = async (extra: object = {}) => {
      const res = await dd.api.command(ticket.id, { ...body, ...extra });
      lastRes.current = res;
      return res.ticket;
    };
    try {
      return await send();
    } catch (err) {
      const req = approvalRequest(err);
      if (!req) throw err;
      return new Promise<Ticket | null>((resolve, reject) =>
        setPending({ req, summary, membershipId: dd.membershipId,
          requestRemote: () => dd.api.requestApproval(ticket.id, body),
          send: (a) => send({ approval: { ...a, ...(req.requestedAt ? { requestedAt: req.requestedAt } : {}) } }), resolve, reject }),
      );
    }
  }, []);

  const release = (id: string) => void depsRef.current.api.unlock(id).catch(() => undefined);

  const loadSource = useCallback(
    async (spot: Spot): Promise<Ticket | null> => {
      const one = spot.table.tickets.length === 1 ? spot.table.tickets[0] : null;
      if (!one || one.hidden) return null;
      setFlow({ kind: 'loading' });
      try {
        const t = await depsRef.current.api.getTicket(one.id);
        if (t.status !== 'OPEN' || t.tableId !== spot.table.id) {
          setFlow(null);
          const text = t.status !== 'OPEN'
            ? tr('Adisyon #{n} artık açık değil.', 'Ticket #{n} is no longer open.', { n: t.number })
            : tr('Adisyon #{n} artık {table} masasında değil. Güncel plandan tekrar seçin.', 'Ticket #{n} is no longer at {table}. Select it again from the current plan.', { n: t.number, table: spot.table.name });
          depsRef.current.notify({ severity: 'warning', text });
          depsRef.current.refresh();
          return null;
        }
        return t;
      } catch (err) {
        setFlow(null);
        fail(err);
        return null;
      }
    },
    [fail],
  );

  const startPick = useCallback(
    async (spot: Spot, mode: Mode, startTable?: Spot | null) => {
      const source = await loadSource(spot);
      if (source) setFlow({ kind: 'pick', mode, source, startTable });
    },
    [loadSource],
  );

  /** Sürükle-bırak: hedef belli; birden çok adisyonlu masada önce adisyon seçilir. */
  const drop = useCallback(
    async (from: Spot, to: Spot, mode: Mode) => {
      if (to.table.tickets.some(t => t.hidden)) return;
      const source = await loadSource(from);
      if (!source) return;
      if (mode === 'MERGE') {
        const others = to.table.tickets.filter((x) => x.id !== source.id);
        if (others.length !== 1) return setFlow({ kind: 'pick', mode, source, startTable: to });
        return setFlow({ kind: 'confirm', mode, source, target: { table: to.table, area: to.area, ticket: others[0] } });
      }
      setFlow({ kind: 'confirm', mode, source, target: { table: to.table, area: to.area, ticket: null } });
    },
    [loadSource],
  );

  const submit = useCallback(
    async (mode: Mode, source: Ticket, target: MoveTarget) => {
      const dd = depsRef.current;
      const minutes = dd.ops?.mergeUndoMinutes ?? 30;
      if (mode === 'MOVE_TABLE') {
        const to = target.table!.name;
        const t = await exec(source, { type: 'MOVE_TABLE', tableId: target.table!.id }, `${placeName(source)} → ${to}`);
        if (!t) return;
        setFlow(null);
        release(t.id);
        const offer = lastRes.current?.undo;
        if (source.tableId || offer?.type === 'UNDO_MOVE') {
          // POS-4b: UNDO_MOVE önerisi (olay kimliğiyle); eski sunucuda eski masaya geri taşıma.
          const e: UndoEntry =
            offer?.type === 'UNDO_MOVE'
              ? { kind: 'move', ticketId: offer.ticketId, number: t.number, tableId: source.tableId ?? null, tableName: source.tableName ?? null, toName: to, expiresAt: Date.parse(offer.expiresAt) || Date.now() + minutes * 60_000, eventId: offer.eventId }
              : { kind: 'move', ticketId: t.id, number: t.number, tableId: source.tableId!, tableName: source.tableName ?? null, toName: to, expiresAt: Date.now() + minutes * 60_000 };
          rememberUndo(e);
          setSnack(e);
        } else dd.notify({ severity: 'success', text: tr('Adisyon #{n} {table} masasına taşındı.', 'Ticket #{n} moved to {table}.', { n: t.number, table: to }) });
        dd.refresh();
        return;
      }
      const into = target.ticket!;
      const t = await exec(source, { type: 'MERGE', targetTicketId: into.id }, `${placeName(source)} → #${into.number}`);
      if (!t) return;
      setFlow(null);
      const e: UndoEntry = {
        kind: 'merge',
        sourceId: t.id,
        sourceNumber: t.number,
        sourceTable: source.tableName ?? null,
        targetId: t.mergedIntoId ?? into.id,
        targetNumber: into.number,
        targetTable: target.table?.name ?? null,
        expiresAt: Date.now() + minutes * 60_000,
      };
      rememberUndo(e);
      setSnack(e);
      dd.refresh();
    },
    [exec],
  );

  const runUndo = useCallback(
    async (u: UndoEntry) => {
      const dd = depsRef.current;
      setSnack(null);
      setFlow(null);
      if (Date.now() > u.expiresAt) {
        forgetUndo(u);
        return dd.notify({ severity: 'warning', text: tr('Geri alma süresi doldu.', 'The undo period has ended.') });
      }
      setBusy(true);
      try {
        if (u.kind === 'merge') {
          const target = await dd.api.getTicket(u.targetId);
          const t = await exec(target, { type: 'UNDO_MERGE', targetTicketId: u.sourceId }, `#${u.sourceNumber} ← #${u.targetNumber}`);
          if (!t) return;
          release(t.id);
          dd.notify({ severity: 'success', text: tr('Birleştirme geri alındı: adisyon #{n} yeniden açık.', 'Merge undone: ticket #{n} is open again.', { n: u.sourceNumber }) });
        } else if (u.kind === 'move' && u.eventId) {
          const cur = await dd.api.getTicket(u.ticketId);
          const t = await exec(cur, { type: 'UNDO_MOVE', eventId: u.eventId }, `${u.toName} → ${u.tableName ?? tr('hızlı satış', 'quick sale')}`);
          if (!t) return;
          release(t.id);
          dd.notify({ severity: 'success', text: u.tableName ? tr('Masa taşıma geri alındı: adisyon yeniden {table} masasında.', 'Table move undone: the ticket is back at {table}.', { table: u.tableName ?? '' }) : tr('Masaya aktarma geri alındı.', 'Table assignment undone.') });
        } else if (u.kind === 'move' && u.tableId) {
          const cur = await dd.api.getTicket(u.ticketId);
          const t = await exec(cur, { type: 'MOVE_TABLE', tableId: u.tableId }, `${u.toName} → ${u.tableName}`);
          if (!t) return;
          release(t.id);
          dd.notify({ severity: 'success', text: tr('Masa taşıma geri alındı: adisyon yeniden {table} masasında.', 'Table move undone: the ticket is back at {table}.', { table: u.tableName ?? '' }) });
        }
        forgetUndo(u);
        dd.refresh();
      } catch (err) {
        if (['POS_UNDO_EXPIRED', 'POS_UNDO_STALE', 'POS_UNDO_INVALID'].includes(errorCode(err) ?? '')) forgetUndo(u);
        fail(err);
      } finally {
        setBusy(false);
      }
    },
    [exec, fail],
  );

  const ops = d.ops;
  const moves: FloorMoves | undefined = ops ? {
    dragDisabled: !d.online,
    canMove: ops.can.moveTable,
    canMerge: ops.can.mergeTable,
    onMove: d.online && ops.can.moveTable ? (table, area) => void startPick({ table, area }, 'MOVE_TABLE') : d.offlineMove,
    onDrop: (from, to, mode) => { if (depsRef.current.online) void drop(from, to, mode); },
  } : undefined;

  // ---- Çizim ----
  let layer: ReactNode = null;
  if (flow?.kind === 'menu') {
    const { table, area } = flow.spot;
    const one = table.tickets.length === 1 ? table.tickets[0] : null;
    const many = table.tickets.length > 1;
    const offline = !d.online ? tr('Bağlantı yok', 'No connection') : null;
    const u = one ? undoFor(one.id) : null;
    const items: MenuItem<MenuAction>[] = [
      { action: 'OPEN', label: table.tickets.length ? tr('Adisyonu aç', 'Open ticket') : tr('Masayı aç', 'Open table'), hint: one ? `#${one.number} · ${fmtMoney(one.total, d.currency)}` : many ? tr('{n} adisyon', '{n} tickets', { n: table.tickets.length }) : tr('Yeni adisyon', 'New ticket'), icon: <OpenInNewIcon /> },
    ];
    if (u && (u.kind !== 'move' || u.tableId || u.eventId) && u.kind !== 'lines') items.push({ action: 'UNDO', label: undoTexts(u, tr).menu, hint: tr('{n} dk içinde geri alınabilir', 'Can be undone within {n} min', { n: minutesLeft(u.expiresAt, Date.now()) }), icon: <UndoOutlinedIcon />, disabled: offline });
    if (table.tickets.length) {
      const why = many ? tr('Birden çok adisyon: adisyonu açıp menüsünden', 'Several tickets: open one and use its menu') : offline;
      items.push({ action: 'MOVE_TABLE', label: tr('Masa taşı', 'Move table'), hint: !d.online && d.offlineMove ? tr('Adisyondan hedef masayı seçin', 'Choose the target table from the ticket') : tr('Boş masaya (sürükleyip bırakarak da)', 'To an empty table (or drag and drop)'), icon: <TableRestaurantOutlinedIcon />, needsApproval: !!ops && !ops.can.moveTable, disabled: one && !one.hidden && d.offlineMove ? null : why });
      items.push({ action: 'MERGE', label: tr('Masa birleştir', 'Merge tables'), hint: tr('Dolu masaya kat (sürükleyip bırakarak da)', 'Into an occupied table (or drag and drop)'), icon: <MergeTypeOutlinedIcon />, needsApproval: !!ops && !ops.can.mergeTable, disabled: why });
    }
    if (table.dirtyAt) items.push({ action: 'CLEAN', label: tr('Temizlendi', 'Cleaned'), hint: tr('Masa yeniden boş görünür', 'The table shows as empty again'), icon: <CleaningServicesOutlinedIcon />, disabled: offline });
    const pick = (a: MenuAction) => {
      if (a === 'OPEN') {
        setFlow(null);
        return d.onOpen(table, area);
      }
      if (a === 'CLEAN') {
        setFlow(null);
        return d.onClean(table);
      }
      if (a === 'UNDO' && u) return void runUndo(u);
      if (a === 'MOVE_TABLE' && !d.online) {
        setFlow(null);
        return d.offlineMove?.(table);
      }
      if (a === 'MOVE_TABLE' || a === 'MERGE') void startPick(flow.spot, a);
    };
    layer = (
      <Dialog open onClose={close} aria-labelledby={menuTitle} fullWidth maxWidth="sm">
        <DialogTitle id={menuTitle} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0 }}>
          {area.name} · {table.name}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {one ? `#${one.number} · ${fmtMoney(one.total, d.currency)}${one.guestCount ? ` · ${tr('{n} kişi', '{n} guests', { n: one.guestCount })}` : ''}` : many ? tr('{n} açık adisyon', '{n} open tickets', { n: table.tickets.length }) : tr('Boş masa', 'Empty table')}
          </Typography>
          <ActionGrid label={tr('{name} işlemleri', '{name} actions', { name: table.name })} items={items} onPick={pick} />
          <DrawerShortcut />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
            <Button onClick={close} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
              {tr('Kapat', 'Close')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
            </Button>
          </Box>
        </DialogContent>
      </Dialog>
    );
  } else if (flow?.kind === 'loading') {
    layer = (
      <Backdrop open sx={{ zIndex: 1400 }}>
        <CircularProgress color="inherit" aria-label={tr('Adisyon yükleniyor', 'Loading ticket')} />
      </Backdrop>
    );
  } else if (flow?.kind === 'pick') {
    const f = flow;
    layer = (
      <TablePickerDialog
        mode={f.mode}
        floor={d.floor}
        loading={d.floorLoading}
        error={d.floorError}
        current={f.source}
        membershipId={d.membershipId}
        now={d.now()}
        startTable={f.startTable}
        onRetry={d.refresh}
        onClose={close}
        onPick={(target) => setFlow({ kind: 'confirm', mode: f.mode, source: f.source, target })}
      />
    );
  } else if (flow?.kind === 'confirm') {
    const f = flow;
    layer = (
      <MoveConfirmDialog
        key={`${f.mode}-${f.target.ticket?.id ?? f.target.table?.id}`}
        mode={f.mode}
        source={f.source}
        target={f.target}
        undoMinutes={ops?.mergeUndoMinutes ?? 30}
        hint={approvalHint(ops, f.mode, undefined, undefined, undefined, tr)}
        blocked={!d.online ? tr('Bağlantı yok: bu işlem sunucu kararı ister. Bağlantı gelince yeniden deneyin.', 'No connection: this action needs a server decision. Try again when the connection returns.') : null}
        onSubmit={async () => {
          try {
            await submit(f.mode, f.source, f.target);
          } catch (err) {
            // Adisyon başka yerde değişti: güncel hal alınır, özet yeniden onaylanır.
            const fresh = conflictTicket(err);
            if (fresh && fresh.status === 'OPEN') setFlow({ ...f, source: fresh });
            if (depsRef.current.onFatal(err)) return;
            throw err;
          }
        }}
        onMergeInstead={(tk) => setFlow({ kind: 'confirm', mode: 'MERGE', source: f.source, target: { ...f.target, ticket: { id: tk.id, number: tk.number, total: tk.total ?? 0 } } })}
        onBack={() => setFlow({ kind: 'pick', mode: f.mode, source: f.source })}
        onClose={close}
      />
    );
  }

  const approval = pending ? (
    <ApprovalDialog
      key={`${pending.req.action}-floor`}
      request={pending.req}
      offline={!d.online || pending.membershipId !== d.membershipId}
      remote={async () => {
        const current = () => pendingRef.current === pending && depsRef.current.membershipId === pending.membershipId;
        if (!current() || !depsRef.current.online) throw new ApiError(0, tr('Bağlantı yok: bu işlem sunucu kararı ister.', 'No connection: this action needs a server decision.'), 'OFFLINE');
        await pending.requestRemote();
        if (!current()) return;
        setPending(null);
        setFlow(null);
        pending.resolve(null);
        depsRef.current.notify({ severity: 'success', text: tr('Talep gönderildi. Yönetici kararı bekleniyor.', 'Request sent. Waiting for the manager’s decision.') });
        window.dispatchEvent(new Event('pos-approval'));
      }}
      summary={pending.summary}
      loadApprovers={() => d.api.approvers(pending.req.action)}
      onClose={() => {
        const p = pendingRef.current;
        setPending(null);
        p?.resolve(null);
      }}
      onSubmit={async (a) => {
        const p = pendingRef.current;
        if (!p) return;
        try {
          const t = await p.send(a);
          setPending(null);
          p.resolve(t);
        } catch (err) {
          if (APPROVAL_ERRORS.has(errorCode(err) ?? '')) throw err;
          setPending(null);
          p.reject(err);
        }
      }}
    />
  ) : null;

  const su = snack && Date.now() < snack.expiresAt ? snack : null;
  return {
    moves,
    openMenu: (table, area) => setFlow({ kind: 'menu', spot: { table, area } }),
    layer: (
      <ItemCurrency.Provider value={d.currency}>
        {layer}
        {approval}
        <Snackbar open={!!su} autoHideDuration={15_000} onClose={(_, r) => r !== 'clickaway' && setSnack(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
          {su ? (
            <Alert
              severity="success"
              variant="filled"
              onClose={() => setSnack(null)}
              sx={{ minWidth: 320, fontSize: 15, alignItems: 'center' }}
              action={
                <Button color="inherit" size="small" variant="outlined" onClick={() => void runUndo(su)} disabled={busy} sx={{ minHeight: 44, minWidth: 88, fontWeight: 700 }}>
                  {tr('Geri al', 'Undo')}
                </Button>
              }
            >
              {undoTexts(su, tr).done}
            </Alert>
          ) : undefined}
        </Snackbar>
      </ItemCurrency.Provider>
    ),
  };
}
