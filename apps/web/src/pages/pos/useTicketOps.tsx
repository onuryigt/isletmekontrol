/**
 * POS-4 adisyon işlemlerinin akışı: kalem ve adisyon menüleri, sebep /
 * indirim / fiyat pencereleri, masa taşıma-birleştirme-ürün taşıma, yerinde
 * yönetici onayı ve geri alma. Satış ekranı bu kancayı kullanır ve dönen
 * `layer`ı çizer.
 *
 * POS-4 komutları sunucu kararı ister (sebep, yetki, limit, onay): komut
 * kuyruğuna girer ama yalnız çevrimiçiyken gönderilir; bağlantı yokken
 * düğmeler açıklamayla kapalıdır. 403 POS_APPROVAL_REQUIRED gelince onay
 * penceresi açılır ve aynı komut `approval` ile (yeni clientOpId) yeniden
 * gönderilir; PIN hiçbir durumda saklanmaz.
 */
import { Alert, Button, Snackbar } from '@mui/material';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { fmtMoney } from '../../lib/format';
import type { SaleItem, Ticket, TicketCommand } from '../../lib/pos';
import type { PosSettingsValues } from '../../lib/posFloor';
import {
  approvalHint,
  approvalRequest,
  type ApprovalRequest,
  errorCode,
  isDraftLine,
  lineShare,
  minutesLeft,
  opsErrorText,
  ticketDiscountBase,
  wholeQuantity,
} from '../../lib/posTicketOps';
import { ApprovalDialog } from './ApprovalDialog';
import { TicketNoteDialog } from './TicketNoteDialog';
import { DiscountDialog, PriceDialog } from './DiscountDialog';
import { type LiveHub, useFloor } from './floorHooks';
import { LineActionsDialog, type LineAction, type TicketAction, TicketMenuDialog } from './OpsMenus';
import { useTerminalOps } from './opsHooks';
import { newOpId, type PosApi } from './posApi';
import { actions } from './approvals';
import { ReasonDialog, type ReasonMode, type ReasonResult } from './ReasonDialog';
import { type LinePick, MoveConfirmDialog, type MoveMode, type MoveTarget, TablePickerDialog } from './TableMoveDialogs';
import { qtyText, type ViewLine } from './ticketModel';

type Notice = { severity: 'error' | 'warning' | 'success' | 'info'; text: string };

interface ReasonSpec {
  title: string;
  subtitle?: string;
  modes: ReasonMode[];
  initialKind?: ReasonMode['kind'];
  quantity?: { max: number; initial: number };
  reasonOptional?(kind: ReasonMode['kind']): boolean;
  effect(kind: ReasonMode['kind'], qty: number): { label: string; amount: number } | null;
  confirmLabel(kind: ReasonMode['kind'], qty: number): string;
  danger?(kind: ReasonMode['kind']): boolean;
  approvalHint?(kind: ReasonMode['kind'], qty: number): string | null;
  submit(r: ReasonResult): Promise<void>;
}

type Flow =
  | { kind: 'line'; line: ViewLine }
  | { kind: 'ticket' }
  | { kind: 'reason'; spec: ReasonSpec; seq: number }
  | { kind: 'discount'; line: ViewLine | null }
  | { kind: 'price'; line: ViewLine }
  | { kind: 'openPrice'; item: SaleItem; suggested: number; resolve(price: number | null): void }
  | { kind: 'pick'; mode: MoveMode; lines?: LinePick[] }
  | { kind: 'confirm'; mode: MoveMode; target: MoveTarget; lines?: LinePick[] }
  | { kind: 'note' };

interface Pending {
  clientOpId: string;
  ticketId: string;
  version: number;
  localOnly?: boolean;
  req: ApprovalRequest;
  summary: string | null;
  cmd: TicketCommand;
  resolve(t: Ticket | null): void;
  reject(err: unknown): void;
}

type Undo =
  | { kind: 'merge'; sourceId: string; sourceNumber: number; targetId: string; targetNumber: number; expiresAt: number }
  | { kind: 'move'; ticketId: string; tableId: string; tableName: string; toName: string; expiresAt: number };

/** Onay penceresinde kalan (PIN, kişi) hatalar; diğerleri pencereyi kapatıp işleme döner. */
const APPROVAL_ERRORS = new Set(['POS_APPROVER_PIN_INVALID', 'POS_PIN_LOCKED', 'POS_APPROVER_INVALID', 'POS_APPROVER_SELF', 'POS_APPROVAL_REQUIRED']);

export function localAction(type: TicketCommand['type']): ApprovalRequest['action'] | undefined {
  const map: Partial<Record<TicketCommand['type'], ApprovalRequest['action']>> = {
    TREAT: 'TREAT', UNTREAT: 'TREAT', VOID_LINE: 'LINE_VOID', WASTE_LINE: 'WASTE',
    PRICE_OVERRIDE: 'PRICE_DROP', DISCOUNT: 'DISCOUNT', SERVICE_CHARGE: 'DISCOUNT',
    MOVE_LINES: 'MOVE_LINES', MERGE: 'MERGE', UNDO_MERGE: 'MERGE', MOVE_TABLE: 'MOVE_TABLE',
  };
  return map[type];
}

const OFFLINE_TEXT = 'Bağlantı yok: bu işlem sunucu kararı ister. Bağlantı gelince yeniden deneyin.';
const offlineError = () => new ApiError(0, OFFLINE_TEXT, 'OFFLINE');

let flowSeq = 0;

export interface TicketOpsDeps {
  api: PosApi;
  server: Ticket | null;
  run(cmd: TicketCommand): Promise<Ticket>;
  switchTo(t: Ticket | null): void;
  membershipId: string;
  settings: PosSettingsValues;
  live: LiveHub;
  online: boolean;
  readOnly: boolean;
  tableSales: boolean;
  canAssignWaiter: boolean;
  onFatal(err: unknown): boolean;
  /** Komut başka personelin kirasıyla reddedildi (bu adisyon). */
  markLocked(err: unknown): boolean;
  notify(n: Notice): void;
  /** Gönderilmemiş kalemi çıkar (POS-1 REMOVE_LINE). */
  removeDraft(line: ViewLine): void;
  onGuests(): void;
  onWaiter(): void;
  /** Adisyon iptal edildi: yeni satışa ya da masa planına. */
  onCancelled(t: Ticket): void;
}

export function useTicketOps(d: TicketOpsDeps) {
  const depsRef = useRef(d);
  depsRef.current = d;
  const fatal = useCallback((err: unknown) => depsRef.current.onFatal(err), []);
  const opsState = useTerminalOps(d.api, d.live, fatal, true);
  const ops = opsState.ops;
  const available = opsState.supported && !!ops;

  const [flow, setFlow] = useState<Flow | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [undo, setUndo] = useState<Undo | null>(null);
  const [undoSnack, setUndoSnack] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);

  const floorOn = flow?.kind === 'pick' || flow?.kind === 'confirm';
  const floor = useFloor(d.api, d.live, fatal, floorOn);

  const local = useRef(ops?.local);
  local.current = ops?.local;
  const blocked = !d.online && !ops?.local ? OFFLINE_TEXT : d.readOnly ? 'Adisyon salt okunur.' : null;
  const close = useCallback(() => setFlow(null), []);

  // Adisyon değişince açık kalem menüsü eski kalemi göstermesin.
  useEffect(() => {
    if (flow?.kind === 'line' && !d.server?.lines.some((l) => l.id === flow.line.id)) setFlow(null);
  }, [d.server, flow]);

  /** Komutu gönderir; onay gerekirse onay penceresi sonucunu bekler (vazgeçilirse null). */
  const exec = useCallback(async (cmd: TicketCommand, summary: string | null = null): Promise<Ticket | null> => {
    const current = depsRef.current;
    if (!current.server) throw offlineError();
    const identity = { clientOpId: newOpId(), ticketId: current.server.id, version: current.server.version };
    if (!current.online) {
      const action = localAction(cmd.type);
      if (!action || !local.current) throw offlineError();
      const req: ApprovalRequest = { action, actionLabel: actions[action], amount: 0, details: [], reasons: [], approvers: local.current[action] ?? [] };
      return new Promise<Ticket | null>((resolve, reject) => setPending({ ...identity, req, summary, cmd, resolve, reject, localOnly: true }));
    }
    try {
      return await depsRef.current.run(cmd);
    } catch (err) {
      const req = approvalRequest(err);
      if (!req) throw err;
      return new Promise<Ticket | null>((resolve, reject) => setPending({ ...identity, req, summary, cmd, resolve, reject }));
    }
  }, []);

  /** Pencere dışı hatalar (doğrudan işlemler). */
  const report = useCallback((err: unknown) => {
    const dd = depsRef.current;
    if (dd.onFatal(err)) return;
    if (errorCode(err) === 'TICKET_LOCKED') {
      const t = (err as ApiError).details as { ticket?: { id?: string } } | undefined;
      if (t?.ticket?.id && t.ticket.id === dd.server?.id && dd.markLocked(err)) return dd.notify({ severity: 'warning', text: opsErrorText(err) });
    }
    dd.notify({ severity: errorCode(err) === 'TICKET_VERSION' ? 'warning' : 'error', text: opsErrorText(err) });
  }, []);

  /** Doğrudan (pencere açmadan) işlem. */
  const direct = useCallback(
    async (cmd: TicketCommand, ok: string, summary: string | null = null) => {
      try {
        const t = await exec(cmd, summary);
        if (t) depsRef.current.notify({ severity: 'success', text: ok });
        return t;
      } catch (err) {
        report(err);
        return null;
      }
    },
    [exec, report],
  );

  const isDraft = useCallback((line: ViewLine) => isDraftLine(line, depsRef.current.server, depsRef.current.membershipId), []);

  const reason = (spec: ReasonSpec) => setFlow({ kind: 'reason', spec, seq: ++flowSeq });

  /** İptal / zayi penceresi (kısmi adet). */
  const openRemove = useCallback(
    (line: ViewLine, qty?: number, kind: 'VOID' | 'WASTE' = 'VOID') => {
      const draft = isDraft(line);
      const o = depsRef.current;
      const whole = wholeQuantity(line.quantity);
      const verb = (k: string) => (k === 'WASTE' ? 'zayi' : 'iptal');
      reason({
        title: `${line.name}: iptal / zayi`,
        subtitle: `${qtyText(line.quantity)} adet · ${draft ? 'henüz gönderilmedi' : 'kayda geçti'}`,
        modes: [
          { kind: 'VOID', label: 'İptal', hint: 'Hazırlanmadı: ürün satıştan çıkar, kalan adet sayacı geri döner.' },
          { kind: 'WASTE', label: 'Zayi', hint: 'Hazırlandı ama satılmadı (döküldü, bozuk): tüketim olarak kaydedilir.' },
        ],
        initialKind: kind,
        quantity: whole ? { max: line.quantity, initial: Math.min(qty ?? line.quantity, line.quantity) } : undefined,
        reasonOptional: (k) => k === 'VOID' && draft,
        effect: (k, q) => ({ label: `${k === 'WASTE' ? 'Zayi' : 'İptal'} edilecek tutar`, amount: lineShare(line, whole ? q : line.quantity) }),
        confirmLabel: (k, q) => `${k === 'WASTE' ? 'Zayi olarak düş' : 'İptal et'} · ${fmtMoney(lineShare(line, whole ? q : line.quantity))}`,
        danger: () => true,
        approvalHint: (k, q) => (k === 'VOID' && draft ? null : approvalHint(ops, k === 'WASTE' ? 'WASTE' : 'LINE_VOID', lineShare(line, whole ? q : line.quantity))),
        submit: async (r) => {
          const partial = whole && r.quantity < line.quantity;
          const t = await exec(
            { type: r.kind === 'WASTE' ? 'WASTE_LINE' : 'VOID_LINE', lineId: line.id, ...(partial ? { quantity: r.quantity } : {}), ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) },
            `${qtyText(partial ? r.quantity : line.quantity)} × ${line.name} ${verb(r.kind)}`,
          );
          if (!t) return;
          setFlow(null);
          o.notify({ severity: 'success', text: `${qtyText(partial ? r.quantity : line.quantity)} × ${line.name} ${r.kind === 'WASTE' ? 'zayi olarak düşüldü' : 'iptal edildi'}.` });
        },
      });
    },
    [exec, isDraft, ops],
  );

  const openTreat = useCallback(
    (line: ViewLine) => {
      const whole = wholeQuantity(line.quantity);
      reason({
        title: `${line.name}: ikram`,
        subtitle: `${qtyText(line.quantity)} adet · ikram edilen kalem ücretsiz olur, liste değeri raporda kalır`,
        modes: [{ kind: 'TREAT', label: 'İkram' }],
        quantity: whole ? { max: line.quantity, initial: line.quantity } : undefined,
        effect: (_k, q) => ({ label: 'İkram tutarı', amount: lineShare(line, whole ? q : line.quantity) }),
        confirmLabel: (_k, q) => `İkram et · ${fmtMoney(lineShare(line, whole ? q : line.quantity))}`,
        approvalHint: (_k, q) => approvalHint(ops, 'TREAT', lineShare(line, whole ? q : line.quantity)),
        submit: async (r) => {
          const partial = whole && r.quantity < line.quantity;
          const t = await exec({ type: 'TREAT', lineId: line.id, ...(partial ? { quantity: r.quantity } : {}), reason: r.reason ?? undefined, ...(r.note ? { reasonNote: r.note } : {}) }, `${qtyText(partial ? r.quantity : line.quantity)} × ${line.name} ikram`);
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: `${qtyText(partial ? r.quantity : line.quantity)} × ${line.name} ikram edildi.` });
        },
      });
    },
    [exec, ops],
  );

  const cancelTicket = useCallback(() => {
    const t = depsRef.current.server;
    if (!t) return;
    const allDraft = t.lines.every((l) => isDraftLine(l, t, depsRef.current.membershipId));
    reason({
      title: `Adisyon #${t.number}: iptal`,
      subtitle: `${t.tableName ? `${t.tableName} · ` : ''}${qtyText(t.itemCount)} ürün. Satış kaydında iptal olarak ürünleriyle görünür.`,
      modes: [{ kind: 'CANCEL', label: 'Adisyon iptali' }],
      reasonOptional: () => allDraft,
      effect: () => ({ label: 'İptal edilecek tutar', amount: t.total }),
      confirmLabel: () => 'Adisyonu iptal et',
      danger: () => true,
      approvalHint: () => (allDraft ? null : approvalHint(ops, 'TICKET_CANCEL', t.total)),
      submit: async (r) => {
        const res = await exec({ type: 'CANCEL_TICKET', ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) }, `Adisyon #${t.number} · ${fmtMoney(t.total)}`);
        if (!res) return;
        setFlow(null);
        depsRef.current.notify({ severity: 'success', text: `Adisyon #${res.number} iptal edildi.` });
        depsRef.current.onCancelled(res);
      },
    });
  }, [exec, ops]);

  const removeServiceCharge = useCallback(() => {
    const t = depsRef.current.server;
    if (!t) return;
    const amount = t.serviceChargeTotal ?? t.serviceCharge?.amount ?? 0;
    reason({
      title: 'Servis ücretini kaldır',
      modes: [{ kind: 'DISCOUNT', label: 'Servis ücreti' }],
      effect: () => ({ label: 'Kaldırılacak servis ücreti', amount }),
      confirmLabel: () => `Servis ücretini kaldır · ${fmtMoney(amount)}`,
      approvalHint: () => approvalHint(ops, 'DISCOUNT', amount),
      submit: async (r) => {
        const res = await exec({ type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) }, `Servis ücreti ${fmtMoney(amount)}`);
        if (!res) return;
        setFlow(null);
        depsRef.current.notify({ severity: 'success', text: 'Servis ücreti kaldırıldı.' });
      },
    });
  }, [exec, ops]);

  const pickLine = useCallback(
    (a: LineAction, line: ViewLine) => {
      switch (a) {
        case 'TREAT':
          return openTreat(line);
        case 'UNTREAT':
          setFlow(null);
          return void direct({ type: 'UNTREAT', lineId: line.id }, `${line.name}: ikram kaldırıldı.`);
        case 'REMOVE':
          setFlow(null);
          return depsRef.current.removeDraft(line);
        case 'VOID':
        case 'WASTE':
          return openRemove(line, line.quantity, a);
        case 'DISCOUNT':
          return setFlow({ kind: 'discount', line });
        case 'REMOVE_DISCOUNT':
          setFlow(null);
          return void direct({ type: 'REMOVE_DISCOUNT', lineId: line.id }, `${line.name}: indirim kaldırıldı.`);
        case 'PRICE':
          return setFlow({ kind: 'price', line });
        case 'MOVE':
          return setFlow({ kind: 'pick', mode: 'MOVE_LINES', lines: [{ lineId: line.id, quantity: line.quantity }] });
      }
    },
    [openTreat, openRemove, direct],
  );

  // ---- Geri alma ----
  const runUndo = useCallback(async () => {
    const u = undo;
    const dd = depsRef.current;
    if (!u || undoBusy) return;
    if (Date.now() > u.expiresAt) {
      setUndo(null);
      return dd.notify({ severity: 'warning', text: 'Geri alma süresi doldu.' });
    }
    setUndoBusy(true);
    setUndoSnack(false);
    try {
      if (u.kind === 'merge') {
        if (dd.server?.id !== u.targetId) dd.switchTo(await dd.api.getTicket(u.targetId));
        const t = await exec({ type: 'UNDO_MERGE', targetTicketId: u.sourceId }, `#${u.sourceNumber} ← #${u.targetNumber}`);
        if (!t) return;
        setUndo(null);
        const back = await dd.api.getTicket(u.sourceId).catch(() => null);
        if (back) depsRef.current.switchTo(back);
        depsRef.current.notify({ severity: 'success', text: `Birleştirme geri alındı: adisyon #${u.sourceNumber} yeniden açık.` });
      } else {
        if (dd.server?.id !== u.ticketId) return dd.notify({ severity: 'warning', text: 'Geri almak için taşınan adisyonu açın.' });
        const t = await exec({ type: 'MOVE_TABLE', tableId: u.tableId }, `${u.toName} → ${u.tableName}`);
        if (!t) return;
        setUndo(null);
        depsRef.current.notify({ severity: 'success', text: `Masa taşıma geri alındı: adisyon yeniden ${u.tableName} masasında.` });
      }
    } catch (err) {
      if (errorCode(err) === 'POS_UNDO_EXPIRED' || errorCode(err) === 'POS_UNDO_STALE' || errorCode(err) === 'POS_UNDO_INVALID') setUndo(null);
      report(err);
    } finally {
      setUndoBusy(false);
    }
  }, [undo, undoBusy, exec, report]);

  const pickTicket = useCallback(
    (a: TicketAction) => {
      const t = depsRef.current.server;
      if (!t) return;
      switch (a) {
        case 'DISCOUNT':
          return setFlow({ kind: 'discount', line: null });
        case 'REMOVE_DISCOUNT':
          setFlow(null);
          return void direct({ type: 'REMOVE_DISCOUNT' }, 'Adisyon indirimi kaldırıldı.');
        case 'SERVICE_APPLY':
          setFlow(null);
          return void direct({ type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' }, 'Servis ücreti uygulandı.');
        case 'SERVICE_REMOVE':
          return removeServiceCharge();
        case 'MOVE_TABLE':
        case 'MERGE':
          return setFlow({ kind: 'pick', mode: a });
        case 'MOVE_LINES':
          return setFlow({ kind: 'pick', mode: 'MOVE_LINES', lines: [] });
        case 'NOTE':
          return setFlow({ kind: 'note' });
        case 'GUESTS':
          setFlow(null);
          return depsRef.current.onGuests();
        case 'WAITER':
          setFlow(null);
          return depsRef.current.onWaiter();
        case 'CANCEL':
          return cancelTicket();
        case 'UNDO':
          setFlow(null);
          return void runUndo();
      }
    },
    [direct, removeServiceCharge, cancelTicket, runUndo],
  );

  // ---- Taşıma / birleştirme ----
  const submitMove = useCallback(
    async (mode: MoveMode, target: MoveTarget, lines: { lineId: string; quantity?: number }[] | null, targetTicketId?: string) => {
      const dd = depsRef.current;
      const src = dd.server;
      if (!src) return;
      const to = target.table?.name ?? (target.ticket ? `#${target.ticket.number}` : 'hedef');
      if (mode === 'MOVE_TABLE') {
        const t = await exec({ type: 'MOVE_TABLE', tableId: target.table!.id }, `#${src.number} → ${to}`);
        if (!t) return;
        setFlow(null);
        dd.notify({ severity: 'success', text: `Adisyon #${t.number} ${to} masasına taşındı.` });
        if (src.tableId && src.tableName) {
          setUndo({ kind: 'move', ticketId: t.id, tableId: src.tableId, tableName: src.tableName, toName: to, expiresAt: Date.now() + (ops?.mergeUndoMinutes ?? 30) * 60_000 });
          setUndoSnack(true);
        }
        return;
      }
      if (mode === 'MERGE') {
        const intoId = target.ticket!.id;
        const t = await exec({ type: 'MERGE', targetTicketId: intoId }, `#${src.number} → ${to}`);
        if (!t) return;
        setFlow(null);
        const into = t.mergedIntoId ?? intoId;
        const fresh = await dd.api.getTicket(into).catch(() => null);
        if (fresh) depsRef.current.switchTo(fresh);
        setUndo({ kind: 'merge', sourceId: t.id, sourceNumber: t.number, targetId: into, targetNumber: fresh?.number ?? target.ticket!.number, expiresAt: Date.now() + (ops?.mergeUndoMinutes ?? 30) * 60_000 });
        setUndoSnack(true);
        return;
      }
      const picks = lines ?? [];
      const tid = targetTicketId ?? target.ticket?.id;
      const t = await exec({ type: 'MOVE_LINES', lines: picks, ...(tid ? { targetTicketId: tid } : { tableId: target.table!.id }) }, `${picks.length} kalem → ${to}`);
      if (!t) return;
      setFlow(null);
      dd.notify({ severity: 'success', text: `${picks.length} kalem ${to}${target.table ? ' masasına' : ' adisyonuna'} taşındı.` });
      if (t.status === 'MERGED' && t.mergedIntoId) {
        const fresh = await dd.api.getTicket(t.mergedIntoId).catch(() => null);
        if (fresh) depsRef.current.switchTo(fresh);
      }
    },
    [exec, ops],
  );

  /** Açık fiyatlı ürün: eklemeden önce fiyat sorulur (vazgeçilirse null). */
  const askPrice = useCallback((item: SaleItem, suggested?: number) => new Promise<number | null>((resolve) => setFlow({ kind: 'openPrice', item, suggested: suggested ?? item.price, resolve })), []);

  // ---- Çizim ----
  const server = d.server;
  const s = d.settings;
  let layer: ReactNode = null;
  if (flow?.kind === 'line') {
    layer = <LineActionsDialog line={flow.line} ops={ops} draft={isDraft(flow.line)} canMove={d.tableSales} blocked={blocked} onPick={(a) => pickLine(a, flow.line)} onClose={close} />;
  } else if (flow?.kind === 'ticket' && server) {
    const u = undo && Date.now() < undo.expiresAt ? undo : null;
    const label = u ? (u.kind === 'merge' ? `Birleştirmeyi geri al (#${u.sourceNumber})` : `Masa taşımayı geri al (${u.tableName})`) + ` · ${minutesLeft(u.expiresAt, Date.now())} dk` : null;
    layer = <TicketMenuDialog ticket={server} ops={ops} tableSales={d.tableSales} canAssignWaiter={d.canAssignWaiter} undo={label ? { label } : null} blocked={blocked} onPick={pickTicket} onClose={close} />;
  } else if (flow?.kind === 'reason') {
    const sp = flow.spec;
    layer = (
      <ReasonDialog
        key={flow.seq}
        title={sp.title}
        subtitle={sp.subtitle}
        modes={sp.modes}
        initialKind={sp.initialKind}
        reasons={ops?.reasons ?? {}}
        settings={s}
        reasonOptional={sp.reasonOptional}
        quantity={sp.quantity}
        effect={sp.effect}
        confirmLabel={sp.confirmLabel}
        danger={sp.danger}
        approvalHint={sp.approvalHint}
        blocked={blocked}
        onSubmit={sp.submit}
        onClose={close}
      />
    );
  } else if (flow?.kind === 'discount' && ops && server) {
    const line = flow.line;
    layer = (
      <DiscountDialog
        title={line ? `${line.name}: indirim` : `Adisyon #${server.number}: indirim`}
        scope={line ? 'LINE' : 'TICKET'}
        base={line ? (line.displayTotal ?? line.total) : ticketDiscountBase(server)}
        ops={ops}
        settings={s}
        current={line ? line.discount : server.discount}
        promo={line?.promo ?? null}
        blocked={blocked}
        onClose={close}
        onSubmit={async (choice, why, note) => {
          const t = await exec({ type: 'DISCOUNT', ...(line ? { lineId: line.id } : {}), ...choice, ...(why ? { reason: why } : {}), ...(note ? { reasonNote: note } : {}) }, line ? `${line.name} indirimi` : `Adisyon #${server.number} indirimi`);
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: line ? `${line.name}: indirim uygulandı.` : 'Adisyon indirimi uygulandı.' });
        }}
      />
    );
  } else if (flow?.kind === 'note' && server) {
    layer = (
      <TicketNoteDialog
        number={server.number}
        initial={server.ticketNote ?? null}
        onClose={close}
        onSubmit={async (note) => {
          const t = await exec({ type: 'SET_TICKET_NOTE', ticketNote: note }).catch((err) => {
            report(err);
            return null;
          });
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: note ? 'Adisyon notu kaydedildi.' : 'Adisyon notu kaldırıldı.' });
        }}
      />
    );
  } else if (flow?.kind === 'price') {
    const line = flow.line;
    layer = (
      <PriceDialog
        mode="override"
        name={line.name}
        current={line.unitPrice}
        listPrice={line.listUnitPrice}
        quantity={line.quantity}
        ops={ops}
        settings={s}
        blocked={blocked}
        onClose={close}
        onSubmit={async (price, why, note) => {
          const t = await exec({ type: 'PRICE_OVERRIDE', lineId: line.id, unitPrice: price, reason: why ?? undefined, ...(note ? { reasonNote: note } : {}) }, `${line.name}: ${fmtMoney(line.unitPrice)} → ${fmtMoney(price)}`);
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: `${line.name}: fiyat ${fmtMoney(price)} oldu.` });
        }}
      />
    );
  } else if (flow?.kind === 'openPrice') {
    const f = flow;
    layer = (
      <PriceDialog
        mode="add"
        name={f.item.name}
        current={f.suggested}
        onClose={() => {
          setFlow(null);
          f.resolve(null);
        }}
        onSubmit={async (price) => {
          setFlow(null);
          f.resolve(price);
        }}
      />
    );
  } else if (flow?.kind === 'pick' && server) {
    const f = flow;
    layer = (
      <TablePickerDialog
        mode={f.mode}
        floor={floor.floor}
        loading={floor.loading}
        error={floor.error}
        current={server}
        membershipId={d.membershipId}
        now={floor.now()}
        onRetry={() => void floor.refresh()}
        onClose={close}
        onPick={(target) => setFlow({ kind: 'confirm', mode: f.mode, target, lines: f.lines })}
      />
    );
  } else if (flow?.kind === 'confirm' && server) {
    const f = flow;
    const action = f.mode === 'MERGE' ? 'MERGE' : f.mode === 'MOVE_TABLE' ? 'MOVE_TABLE' : 'MOVE_LINES';
    layer = (
      <MoveConfirmDialog
        key={`${f.mode}-${f.target.ticket?.id ?? f.target.table?.id}`}
        mode={f.mode}
        source={server}
        target={f.target}
        initialLines={f.lines}
        undoMinutes={ops?.mergeUndoMinutes ?? 30}
        hint={approvalHint(ops, action)}
        blocked={blocked}
        onSubmit={(lines, tid) => submitMove(f.mode, f.target, lines, tid)}
        onMergeInstead={(tk) => setFlow({ kind: 'confirm', mode: 'MERGE', target: { ...f.target, ticket: { id: tk.id, number: tk.number, total: tk.total ?? 0 } } })}
        onBack={() => setFlow({ kind: 'pick', mode: f.mode, lines: f.lines })}
        onClose={close}
      />
    );
  }

  const approval = pending ? (
    <ApprovalDialog
      key={`${pending.req.action}-${pending.cmd.type}`}
      request={pending.req}
      offline={!d.online || pending.localOnly}
      remote={async () => {
        if (!depsRef.current.online || pending.localOnly) throw offlineError();
        await d.api.requestApproval(pending.ticketId, { ...pending.cmd, clientOpId: pending.clientOpId, version: pending.version });
        setPending(null);
        setFlow(null);
        pending.resolve(null);
        d.notify({ severity: 'success', text: 'Talep gönderildi. Yönetici kararı bekleniyor.' });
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
          if (!depsRef.current.online || p.localOnly) {
            // PIN ve yetki denetimi daima sunucuda. Bu istek hiçbir kuyruğa girmez.
            const body = { ...p.cmd, approval: a, clientOpId: p.clientOpId, version: p.version };
            const { ticket } = await d.api.command(p.ticketId, body);
            d.switchTo(ticket);
            setPending(null);
            p.resolve(ticket);
            return;
          }
          // Yeni clientOpId ile aynı komut + onay.
          const t = await depsRef.current.run({ ...p.cmd, approval: a } as TicketCommand);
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

  const u = undo && Date.now() < undo.expiresAt ? undo : null;
  const snack = (
    <Snackbar open={undoSnack && !!u} autoHideDuration={15_000} onClose={(_, r) => r !== 'clickaway' && setUndoSnack(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      {u ? (
        <Alert
          severity="success"
          variant="filled"
          onClose={() => setUndoSnack(false)}
          sx={{ minWidth: 320, fontSize: 15, alignItems: 'center' }}
          action={
            <Button color="inherit" size="small" variant="outlined" onClick={() => void runUndo()} disabled={undoBusy} sx={{ minHeight: 40, fontWeight: 700 }}>
              Geri al
            </Button>
          }
        >
          {u.kind === 'merge' ? `Adisyon #${u.sourceNumber}, #${u.targetNumber} ile birleştirildi.` : `Adisyon ${u.toName} masasına taşındı.`}
        </Alert>
      ) : undefined}
    </Snackbar>
  );

  return {
    ops,
    available,
    blocked,
    isDraft,
    dialogOpen: !!flow || !!pending,
    openLine: (line: ViewLine) => setFlow({ kind: 'line', line }),
    openTicketMenu: () => setFlow({ kind: 'ticket' }),
    openRemove,
    cancelTicket,
    askPrice,
    layer: (
      <>
        {layer}
        {approval}
        {snack}
      </>
    ),
  };
}
