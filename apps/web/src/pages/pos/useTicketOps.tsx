/**
 * POS-4 adisyon işlemlerinin akışı: kalem ve adisyon menüleri, sebep /
 * indirim / fiyat pencereleri, masa taşıma-birleştirme-ürün taşıma, yerinde
 * yönetici onayı ve geri alma. Satış ekranı bu kancayı kullanır ve dönen
 * `layer`ı çizer.
 *
 * POS-4 komutları sunucu kararı ister (sebep, yetki, limit, onay): komut
 * kuyruğuna girer ama yalnız çevrimiçiyken gönderilir; bağlantı yokken
 * düğmeler "İnternet gerekli" açıklamasıyla kapalıdır (POS-10a: kalıcı
 * kuyruğa yazılmazlar). 403 POS_APPROVAL_REQUIRED gelince onay
 * penceresi açılır ve aynı komut `approval` ile (yeni clientOpId) yeniden
 * gönderilir; PIN hiçbir durumda saklanmaz.
 */
import { useLanguage } from './terminalLanguage';
import { MobileGiftDialog } from './MobileGiftDialog';
import { Alert, Button, Snackbar } from '@mui/material';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { format } from '../../i18n';
import { fmtMoney } from '../../lib/format';
import type { ManualPromotion, SaleItem, Ticket, TicketCommand, TicketResult, UndoOffer } from '../../lib/pos';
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
import { operationHint, type UsageScope } from './offline/opsUsage';
import { BulkLinesDialog } from './BulkLinesDialog';
import { ApprovalDialog } from './ApprovalDialog';
import { RemoveUndoSnack } from './RemoveUndoSnack';
import { TicketNoteDialog } from './TicketNoteDialog';
import { DiscountDialog, PriceDialog } from './DiscountDialog';
import { type LiveHub, useFloor } from './floorHooks';
import { ProductLabel, type LabelRequests } from './ProductLabel';
import { LineActionsDialog, type LineAction, type TicketAction, TicketMenuDialog } from './OpsMenus';
import { KITCHEN_SENT_TEXT } from './offline/kitchenGuard';
import type { OpsState } from './opsHooks';
import { newOpId, type PosApi } from './posApi';
import { ReasonDialog, type ReasonMode, type ReasonResult } from './ReasonDialog';
import { type LinePick, MoveConfirmDialog, type MoveMode, type MoveTarget, TablePickerDialog } from './TableMoveDialogs';
import { CampaignChoiceDialog, PromoDialog } from './PromoDialogs';
import { guestMode } from './guestMix';
import { GuestCountDialog } from './GuestCountDialog';
import { isMoneyType } from './offline/moneyOps';
import { qtyText, type TicketView, type ViewLine } from './ticketModel';
import { TillLinkRow } from './TillLinkRow';
import { forgetUndo, rememberUndo, type UndoEntry, undoFor } from './undoStore';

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
  | { kind: 'line'; line: ViewLine; member: string; ticket?: string }
  | { kind: 'ticket' }
  | { kind: 'bulk'; id: string; version: number; member: string }
  | { kind: 'reason'; spec: ReasonSpec; seq: number }
  | { kind: 'discount'; pendingAdds?: number; id: string; version: number; member: string; line: ViewLine | null; add?: boolean }
  | { kind: 'price'; line: ViewLine }
  | { kind: 'openPrice'; item: SaleItem; suggested: number; resolve(price: number | null): void }
  | { kind: 'pick'; mode: MoveMode; lines?: LinePick[] }
  | { kind: 'confirm'; mode: MoveMode; target: MoveTarget; lines?: LinePick[] }
  | { kind: 'note'; id: string; member: string; initial: string | null }
  // ---- POS-4b ----
  | { kind: 'promo' }
  | { kind: 'campaign'; itemName: string; choices: ManualPromotion[] }
  /** Kişi başı servis ücreti için kişi sayısı; `cmd` verilirse sayı ile yeniden gönderilir, yoksa SET_INFO. */
  | { kind: 'guests'; id: string; member: string; version: number; cmd?: Extract<TicketCommand, { type: 'SERVICE_CHARGE' }> }
  | { kind: 'priceMulti'; ids?: string[] }
  // k-mobil: uygulama hediyesi teslim kodu.
  | { kind: 'mobileGift' };

interface Pending {
  clientOpId: string;
  ticketId: string;
  version: number;
  membershipId: string;
  req: ApprovalRequest;
  summary: string | null;
  cmd: TicketCommand;
  resolve(t: Ticket | null): void;
  reject(err: unknown): void;
}

type Say = ReturnType<typeof useLanguage>['t'];

/** "M5 (#4)" ya da masasızsa "#4". */
export const ticketPlace = (name: string | null | undefined, number: number) => (name ? `${name} (#${number})` : `#${number}`);

/** POS-4b: çoklu fiyat değişikliğinin tek bildirimi: "3 kalem değişti, 1 atlandı (Menü ürünü: Kahvaltı tabağı)". */
export function priceResultText(result: Record<string, unknown> | null, asked: number, price: number, currency?: string, tr: Say = (text, _english, vars) => format(text, vars)): string {
  const r = (result ?? {}) as { changed?: number; skipped?: number; skippedLines?: { name: string; message?: string; reason?: string }[] };
  const changed = typeof r.changed === 'number' ? r.changed : asked;
  const skipped = r.skippedLines ?? [];
  const why = skipped.map((x) => `${x.name}: ${(x.message ?? x.reason ?? '').replace(/\.$/, '')}`).join('; ');
  return `${tr('{n} kalem değişti', '{n} items changed', { n: changed })} (${fmtMoney(price, currency)})${skipped.length ? `, ${tr('{n} atlandı', '{n} skipped', { n: skipped.length })} (${why})` : ''}.`;
}

/** Geri alma bildirimi ve menü metni. */
export function undoTexts(u: UndoEntry, tr: Say): { done: string; menu: string } {
  if (u.kind === 'merge') return {
    done: tr('{from} → {to} birleştirildi.', '{from} → {to} merged.', { from: ticketPlace(u.sourceTable, u.sourceNumber), to: ticketPlace(u.targetTable, u.targetNumber) }),
    menu: tr('Birleştirmeyi geri al (#{n})', 'Undo merge (#{n})', { n: u.sourceNumber }),
  };
  if (u.kind === 'move') return {
    done: u.tableName
      ? tr('Adisyon #{n} {table} masasına taşındı.', 'Ticket #{n} moved to {table}.', { n: u.number, table: u.toName })
      : tr('Adisyon #{n} {table} masasına aktarıldı.', 'Ticket #{n} assigned to {table}.', { n: u.number, table: u.toName }),
    menu: u.tableName ? tr('Masa taşımayı geri al ({table})', 'Undo table move ({table})', { table: u.tableName }) : tr('Masaya aktarmayı geri al', 'Undo table assignment'),
  };
  return { done: tr('{n} kalem {place} hedefine taşındı.', '{n} items moved to {place}.', { n: u.count, place: u.toName }), menu: tr('Ürün taşımayı geri al ({n} kalem)', 'Undo item move ({n} items)', { n: u.count }) };
}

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

const offlineText = (tr: Say) => tr('İnternet gerekli: bu işlem sunucu kararı ister. Bağlantı gelince yeniden deneyin.', 'Internet required: this action needs a server decision. Try again when the connection returns.');
const offlineError = (tr: Say) => new ApiError(0, offlineText(tr), 'OFFLINE');

let flowSeq = 0;

export interface TicketOpsDeps {
  /** Kesintide indirim, ikram, iptal ve zayi. `current`: kuyruktakilerle birlikte ekrandaki adisyon. */
  offlineMoney?: { current: TicketView; submit(cmd: TicketCommand): Promise<Ticket>; note(type: TicketCommand['type']): string };
  /** Kesintide garson değiştirilebilir: ekrandaki adisyon. */
  offlineWaiter?: Ticket;
  offlineMove?: { floor: import('../../lib/posFloor').FloorView; current: Ticket; scope: string; submit(tableId: string): Promise<void> };
  pendingCount?: number;
  discountMenu?: import('./categoryDiscount').DiscountMenu | null;
  currency?: string;
  opsState: OpsState;
  usageScope?: () => UsageScope;
  api: PosApi;
  server: Ticket | null;
  run(cmd: TicketCommand): Promise<Ticket>;
  switchTo(t: Ticket | null): void;
  membershipId: string;
  settings: PosSettingsValues;
  settingsVersion?: string;
  live: LiveHub;
  online: boolean;
  readOnly: boolean;
  tableSales: boolean;
  canAssignWaiter: boolean;
  onFatal(err: unknown): boolean;
  /** Komut başka personelin kirasıyla reddedildi (bu adisyon). */
  markLocked(err: unknown): boolean;
  notify(n: Notice): void;
  /** Kesintide bu personelin bu cihazdan eklediği, sunucuya ve mutfağa gitmemiş kalem (ana kasaya iletilmiş olsa da). */
  ownUnsent?(line: ViewLine): boolean;
  /** Gönderilmemiş kalemi çıkar (POS-1 REMOVE_LINE). */
  removeDraft(line: ViewLine): void;
  onLoyalty?(): void;
  onGuests(): void;
  onWaiter(): void;
  /** Adisyon iptal edildi: yeni satışa ya da masa planına. */
  onCancelled(t: Ticket): void;
  /** d1c: adisyon notu penceresinde hazır notlar. */
  notePresets?: { id: string; text: string }[];
}

export function useTicketOps(d: TicketOpsDeps) {
  const { t: say } = useLanguage();
  // Dil değişince geri çağrılar yeniden kurulmasın; metin her zaman açık dilde.
  const sayRef = useRef(say);
  sayRef.current = say;
  const tr = useCallback<Say>((text, english, vars) => sayRef.current(text, english, vars), []);
  const labelRequests = useMemo<LabelRequests>(() => new Map(), [d.api, d.membershipId, d.server?.id]);
  const depsRef = useRef(d);
  depsRef.current = d;
  const fatal = useCallback((err: unknown) => depsRef.current.onFatal(err), []);
  const { opsState } = d;
  const ops = opsState.ops;
  const opsRef = useRef(ops);
  opsRef.current = ops;
  const available = opsState.supported && !!ops;

  const [flow, setFlow] = useState<(Flow & { scope?: string }) | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  // POS-4b: geri alınabilir işlemler terminalde kalıcı (undoStore); menü güncel adisyona göre okur.
  const [, setUndoTick] = useState(0);
  const refreshUndo = useCallback(() => setUndoTick((n) => n + 1), []);
  const [snackUndo, setSnackUndo] = useState<UndoEntry | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const remember = useCallback(
    (e: UndoEntry) => {
      rememberUndo(e);
      setSnackUndo(e);
      refreshUndo();
    },
    [refreshUndo],
  );
  const forget = useCallback(
    (e: UndoEntry) => {
      forgetUndo(e);
      setSnackUndo((s) => (s === e ? null : s));
      refreshUndo();
    },
    [refreshUndo],
  );

  // ---- POS-4b: komut yanıtları (geri alma önerisi, sonuç) ----
  const lastRef = useRef<{ cmd: TicketCommand; res: TicketResult } | null>(null);
  const suppressRemoveUndo = useRef(false);
  const [removeUndo, setRemoveUndo] = useState<{ offer: UndoOffer; text: string; until: number } | null>(null);
  const onResult = useCallback((cmd: TicketCommand, res: TicketResult) => {
    lastRef.current = { cmd, res };
    if (opsRef.current?.usage && opsRef.current.limit &&
        ['TREAT', 'UNTREAT', 'VOID_LINE', 'WASTE_LINE', 'UNDO_REMOVE', 'CANCEL_TICKET'].includes(cmd.type)) {
      void depsRef.current.opsState.refresh();
    }
    // Yalnız bu kasanın tek adımlık kayıt yanıtı. Dış güncelleme ve eski tekrarlar onay değildir.
    if (cmd.type === 'ADD_ITEM' && res.duplicate === false && res.ticket.status === 'OPEN') {
      const member = depsRef.current.membershipId;
      setFlow(open => open?.kind === 'discount' && !open.line && open.pendingAdds &&
        open.id === res.ticket.id && open.member === member && open.version + 1 === res.ticket.version
        ? { ...open, version: res.ticket.version, pendingAdds: open.pendingAdds - 1 } : open);
    }
    const u = res.undo;
    if (u?.type !== 'UNDO_REMOVE' || suppressRemoveUndo.current) return;
    const r = (res.result ?? {}) as { name?: string; quantity?: number; bulk?: { count: number } };
    const said = (name: string) => cmd.type === 'WASTE_LINE' ? tr('{name} zayi olarak düşüldü.', '{name} recorded as waste.', { name })
      : cmd.type === 'VOID_LINE' ? tr('{name} iptal edildi.', '{name} voided.', { name }) : tr('{name} çıkarıldı.', '{name} removed.', { name });
    const secs = u.buttonSeconds ?? opsRef.current?.undo?.removeButtonSeconds ?? 5;
    setRemoveUndo({ offer: u, text: said(r.bulk ? tr('{n} kalem', '{n} items', { n: r.bulk.count }) : `${typeof r.quantity === 'number' ? `${qtyText(r.quantity)} × ` : ''}${r.name ?? tr('Kalem', 'Item')}`), until: Date.now() + secs * 1000 });
  }, []);
  /** Son komutun geri alma önerisi (komut türü tutuyorsa). */
  const lastOffer = (type: TicketCommand['type']) => (lastRef.current?.cmd.type === type ? (lastRef.current.res.undo ?? null) : null);
  const lastResult = (type: TicketCommand['type']) => (lastRef.current?.cmd.type === type ? (lastRef.current.res.result ?? null) : null);
  // Geri sayım RemoveUndoSnack'in içinde: saniye göstergesi yalnız bildirimi çizer.
  const closeRemoveUndo = useCallback(() => setRemoveUndo(null), []);

  const floorOn = flow?.kind === 'pick' || flow?.kind === 'confirm';
  const floor = useFloor(d.api, d.live, fatal, floorOn, d.membershipId, {
    areaIds: d.settings.areaIds, startAreaId: d.settings.startAreaId, version: d.settingsVersion,
  });

  const blocked = !d.online ? offlineText(tr) : d.readOnly ? tr('Adisyon salt okunur.', 'The ticket is read-only.') : null;
  // Bağlantı dönmüş olsa bile önceki isteğin gecikmiş onayı tekrar açılmasın.
  const networkEpoch = useRef(0);
  useEffect(() => {
    const invalidate = () => { networkEpoch.current += 1; };
    window.addEventListener('offline', invalidate);
    return () => { window.removeEventListener('offline', invalidate); invalidate(); };
  }, [d.online, d.membershipId, d.server?.id]);
  const moneyBlocked = !d.online && !d.readOnly && d.offlineMoney ? null : blocked;
  /** Son komut kuyruğa yazıldıysa kasiyere söylenecek not. */
  const queuedNote = useRef<string | null>(null);
  const done = useCallback((text: string) => depsRef.current.notify(queuedNote.current
    ? { severity: 'info', text: `${text} ${queuedNote.current}` } : { severity: 'success', text }), []);
  const close = useCallback(() => setFlow(null), []);

  const openTicketNote = useCallback(() => {
    const { server, membershipId } = depsRef.current;
    if (server) setFlow({ kind: 'note', id: server.id, member: membershipId, initial: server.ticketNote ?? null });
  }, []);

  // Adisyon değişince açık kalem menüsü eski kalemi göstermesin.
  useEffect(() => {
    if (flow?.kind === 'line' && !(d.offlineMoney?.current ?? d.server)?.lines.some((l) => l.id === flow.line.id)) setFlow(null);
    if (flow?.kind === 'note' && (flow.id !== d.server?.id || flow.member !== d.membershipId ||
      flow.initial !== (d.server.ticketNote ?? null))) setFlow(null);
  }, [d.server, d.offlineMoney, d.membershipId, flow]);

  /** Komutu gönderir; onay gerekirse onay penceresi sonucunu bekler (vazgeçilirse null). */
  const exec = useCallback(async (cmd: TicketCommand, summary: string | null = null): Promise<Ticket | null> => {
    const current = depsRef.current;
    queuedNote.current = null;
    if (!current.online && !current.readOnly && current.offlineMoney && isMoneyType(cmd.type)) {
      const { submit, note } = current.offlineMoney;
      const t = await submit(cmd);
      queuedNote.current = note(cmd.type);
      return t;
    }
    if (!current.server || !current.online || navigator.onLine === false) throw offlineError(tr);
    const epoch = networkEpoch.current;
    const identity = { clientOpId: newOpId(), ticketId: current.server.id, version: current.server.version, membershipId: current.membershipId };
    try {
      return await depsRef.current.run(cmd);
    } catch (err) {
      const req = approvalRequest(err);
      if (!req) throw err;
      const latest = depsRef.current;
      if (latest.membershipId !== identity.membershipId || latest.server?.id !== identity.ticketId) return null;
      if (!latest.online || epoch !== networkEpoch.current) throw offlineError(tr);
      return new Promise<Ticket | null>((resolve, reject) => setPending({ ...identity, req, summary, cmd, resolve, reject }));
    }
  }, []);

  /** Pencere dışı hatalar (doğrudan işlemler). */
  const report = useCallback((err: unknown) => {
    const dd = depsRef.current;
    if (dd.onFatal(err)) return;
    if (errorCode(err) === 'TICKET_LOCKED') {
      const t = (err as ApiError).details as { ticket?: { id?: string } } | undefined;
      if (t?.ticket?.id && t.ticket.id === dd.server?.id && dd.markLocked(err)) return dd.notify({ severity: 'warning', text: opsErrorText(err, tr) });
    }
    dd.notify({ severity: errorCode(err) === 'TICKET_VERSION' ? 'warning' : 'error', text: opsErrorText(err, tr) });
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

  const isDraft = useCallback((line: ViewLine) => isDraftLine(line, depsRef.current.server, depsRef.current.membershipId) || !!depsRef.current.ownUnsent?.(line), []);

  const reason = (spec: ReasonSpec) => setFlow({ kind: 'reason', spec, seq: ++flowSeq });

  /** İptal / zayi penceresi (kısmi adet). */
  const openRemove = useCallback(
    (line: ViewLine, qty?: number, kind: 'VOID' | 'WASTE' = 'VOID') => {
      const draft = isDraft(line);
      const o = depsRef.current;
      if (!o.online && line.sent && !o.offlineMoney) return o.notify({ severity: 'warning', text: tr(KITCHEN_SENT_TEXT, 'This item was sent to the kitchen. Reconnect to void it.') });
      const unpaid = Math.round((line.quantity - (line.paidQuantity ?? 0)) * 1000) / 1000;
      if (unpaid <= 0) return o.notify({ severity: 'warning', text: tr('Kalemin tamamı ödenmiş. Önce ödemeyi silin ya da iade edin.', 'This item is fully paid. Remove or refund the payment first.') });
      const whole = wholeQuantity(unpaid);
      const verb = (k: string) => (k === 'WASTE' ? tr('zayi', 'waste') : tr('iptal', 'void'));
      reason({
        title: `${line.name}: ${tr('iptal / zayi', 'void / waste')}`,
        subtitle: `${tr('{n} adet', '{n} pcs', { n: qtyText(unpaid) })} · ${draft ? tr('henüz gönderilmedi', 'not sent yet') : tr('kayda geçti', 'recorded')}`,
        modes: [
          { kind: 'VOID', label: tr('İptal', 'Void item'), hint: tr('Hazırlanmadı: ürün satıştan çıkar, kalan adet sayacı geri döner.', 'Not prepared: the item leaves the sale and the remaining count is restored.') },
          { kind: 'WASTE', label: tr('Zayi', 'Waste'), hint: tr('Hazırlandı ama satılmadı (döküldü, bozuk): stokta zayi olarak kaydedilir. Nedenler stoktaki zayi nedenleriyle ortaktır.', 'Prepared but not sold (spilled, spoiled): recorded as waste in stock. The reasons are shared with stock waste reasons.') },
        ],
        initialKind: kind,
        quantity: whole ? { max: unpaid, initial: Math.min(qty ?? unpaid, unpaid) } : undefined,
        reasonOptional: (k) => k === 'VOID' && draft,
        effect: (k, q) => ({ label: k === 'WASTE' ? tr('Zayi edilecek tutar', 'Amount to waste') : tr('İptal edilecek tutar', 'Amount to cancel'), amount: lineShare(line, whole ? q : unpaid) }),
        confirmLabel: (k, q) => `${k === 'WASTE' ? tr('Zayi olarak düş', 'Record as waste') : tr('İptal et', 'Void item')} · ${fmtMoney(lineShare(line, whole ? q : unpaid), depsRef.current.currency)}`,
        danger: () => true,
        approvalHint: (k, q) => (k === 'VOID' && draft ? null : operationHint(opsRef.current, k === 'WASTE' ? 'WASTE' : 'LINE_VOID', lineShare(line, whole ? q : unpaid), 1, depsRef.current.usageScope?.(), depsRef.current.currency, tr)),
        submit: async (r) => {
          const amount = whole ? r.quantity : unpaid;
          const t = await exec(
            { type: r.kind === 'WASTE' ? 'WASTE_LINE' : 'VOID_LINE', lineId: line.id, ...(amount < line.quantity ? { quantity: amount } : {}), ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) },
            `${qtyText(amount)} × ${line.name} ${verb(r.kind)}`,
          );
          if (!t) return;
          setFlow(null);
          // Geri alma önerisi geldiyse bildirim onunla (5 sn "Geri al").
          if (lastOffer(r.kind === 'WASTE' ? 'WASTE_LINE' : 'VOID_LINE')?.type === 'UNDO_REMOVE') return;
          done(r.kind === 'WASTE' ? tr('{name} zayi olarak düşüldü.', '{name} recorded as waste.', { name: `${qtyText(amount)} × ${line.name}` }) : tr('{name} iptal edildi.', '{name} voided.', { name: `${qtyText(amount)} × ${line.name}` }));
        },
      });
    },
    [exec, isDraft, ops],
  );

  const openTreat = useCallback(
    (line: ViewLine) => {
      const unpaid = Math.round((line.quantity - (line.paidQuantity ?? 0)) * 1000) / 1000;
      if (unpaid <= 0) return depsRef.current.notify({ severity: 'warning', text: tr('Kalemin tamamı ödenmiş. Önce ödemeyi silin ya da iade edin.', 'This item is fully paid. Remove or refund the payment first.') });
      const whole = wholeQuantity(unpaid);
      reason({
        title: `${line.name}: ${tr('ikram', 'complimentary')}`,
        subtitle: `${tr('{n} adet', '{n} pcs', { n: qtyText(unpaid) })} · ${tr('ikram edilen kalem ücretsiz olur, liste değeri raporda kalır', 'the item becomes free, its list value stays in the report')}`,
        modes: [{ kind: 'TREAT', label: tr('İkram', 'Complimentary') }],
        quantity: whole ? { max: unpaid, initial: unpaid } : undefined,
        effect: (_k, q) => ({ label: tr('İkram tutarı', 'Complimentary amount'), amount: lineShare(line, whole ? q : unpaid) }),
        confirmLabel: (_k, q) => `${tr('İkram et', 'Make complimentary')} · ${fmtMoney(lineShare(line, whole ? q : unpaid), depsRef.current.currency)}`,
        approvalHint: (_k, q) => operationHint(opsRef.current, 'TREAT', lineShare(line, whole ? q : unpaid), 1, depsRef.current.usageScope?.(), depsRef.current.currency, tr),
        submit: async (r) => {
          const quantity = whole ? r.quantity : unpaid;
          const t = await exec({ type: 'TREAT', lineId: line.id, ...(quantity < line.quantity ? { quantity } : {}), reason: r.reason ?? undefined, ...(r.note ? { reasonNote: r.note } : {}) }, `${qtyText(quantity)} × ${line.name} ${tr('ikram', 'complimentary')}`);
          if (!t) return;
          setFlow(null);
          done(tr('{name} ikram edildi.', '{name} made complimentary.', { name: `${qtyText(quantity)} × ${line.name}` }));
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
      title: tr('Adisyon #{n}: iptal', 'Ticket #{n}: cancel', { n: t.number }),
      subtitle: `${t.tableName ? `${t.tableName} · ` : ''}${tr('{n} ürün. Satış kaydında iptal olarak ürünleriyle görünür.', '{n} items. It stays in the sales record as cancelled, with its items.', { n: qtyText(t.itemCount) })}`,
      modes: [{ kind: 'CANCEL', label: tr('Adisyon iptali', 'Ticket cancellation') }],
      reasonOptional: () => allDraft,
      effect: () => ({ label: tr('İptal edilecek tutar', 'Amount to cancel'), amount: t.total }),
      confirmLabel: () => tr('Adisyonu iptal et', 'Cancel ticket'),
      danger: () => true,
      approvalHint: () => (allDraft ? null : operationHint(opsRef.current, 'TICKET_CANCEL', t.total, 1, depsRef.current.usageScope?.(), depsRef.current.currency, tr)),
      submit: async (r) => {
        const res = await exec({ type: 'CANCEL_TICKET', ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) }, `${tr('Adisyon', 'Ticket')} #${t.number} · ${fmtMoney(t.total, depsRef.current.currency)}`);
        if (!res) return;
        setFlow(null);
        depsRef.current.notify({ severity: 'success', text: tr('Adisyon #{n} iptal edildi.', 'Ticket #{n} cancelled.', { n: res.number }) });
        depsRef.current.onCancelled(res);
      },
    });
  }, [exec, ops]);

  const removeServiceCharge = useCallback(() => {
    const t = depsRef.current.server;
    if (!t) return;
    const amount = t.serviceChargeTotal ?? t.serviceCharge?.amount ?? 0;
    reason({
      title: tr('Servis ücretini kaldır', 'Remove service charge'),
      modes: [{ kind: 'DISCOUNT', label: tr('Servis ücreti', 'Service charge') }],
      effect: () => ({ label: tr('Kaldırılacak servis ücreti', 'Service charge to remove'), amount }),
      confirmLabel: () => `${tr('Servis ücretini kaldır', 'Remove service charge')} · ${fmtMoney(amount, depsRef.current.currency)}`,
      approvalHint: () => approvalHint(ops, 'DISCOUNT', amount, undefined, depsRef.current.currency, tr),
      submit: async (r) => {
        const res = await exec({ type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', ...(r.reason ? { reason: r.reason } : {}), ...(r.note ? { reasonNote: r.note } : {}) }, `${tr('Servis ücreti', 'Service charge')} ${fmtMoney(amount, depsRef.current.currency)}`);
        if (!res) return;
        setFlow(null);
        depsRef.current.notify({ severity: 'success', text: tr('Servis ücreti kaldırıldı.', 'Service charge removed.') });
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
          return void direct({ type: 'UNTREAT', lineId: line.id }, tr('{name}: ikram kaldırıldı.', '{name}: no longer complimentary.', { name: line.name }));
        case 'REMOVE':
          setFlow(null);
          return depsRef.current.removeDraft(line);
        case 'VOID':
        case 'WASTE':
          return openRemove(line, line.quantity, a);
        case 'DISCOUNT':
          if (depsRef.current.server) setFlow({ kind: 'discount', line, id: depsRef.current.server.id,
            version: depsRef.current.server.version, member: depsRef.current.membershipId });
          return;
        case 'REMOVE_DISCOUNT':
          setFlow(null);
          return void direct({ type: 'REMOVE_DISCOUNT', lineId: line.id }, tr('{name}: indirim kaldırıldı.', '{name}: discount removed.', { name: line.name }));
        case 'PRICE':
          return setFlow({ kind: 'price', line });
        case 'MOVE':
          return setFlow({ kind: 'pick', mode: 'MOVE_LINES', lines: [{ lineId: line.id, quantity: line.quantity }] });
      }
    },
    [openTreat, openRemove, direct],
  );

  // ---- Geri alma ----
  const runUndo = useCallback(
    async (u: UndoEntry | null) => {
      const dd = depsRef.current;
      if (!u || undoBusy) return;
      if (Date.now() > u.expiresAt) {
        forget(u);
        return dd.notify({ severity: 'warning', text: tr('Geri alma süresi doldu.', 'The undo period has ended.') });
      }
      setUndoBusy(true);
      setSnackUndo(null);
      try {
        if (u.kind === 'merge') {
          if (dd.server?.id !== u.targetId) dd.switchTo(await dd.api.getTicket(u.targetId));
          const t = await exec({ type: 'UNDO_MERGE', targetTicketId: u.sourceId }, `#${u.sourceNumber} ← #${u.targetNumber}`);
          if (!t) return;
          forget(u);
          const back = await dd.api.getTicket(u.sourceId).catch(() => null);
          if (back) depsRef.current.switchTo(back);
          depsRef.current.notify({ severity: 'success', text: tr('Birleştirme geri alındı: adisyon #{n} yeniden açık.', 'Merge undone: ticket #{n} is open again.', { n: u.sourceNumber }) });
        } else if (u.kind === 'move' && u.eventId) {
          // POS-4b: UNDO_MOVE (hızlı satıştan aktarımda adisyon yeniden masasız olur).
          if (dd.server?.id !== u.ticketId) dd.switchTo(await dd.api.getTicket(u.ticketId));
          const t = await exec({ type: 'UNDO_MOVE', eventId: u.eventId }, u.tableName ? `${u.toName} → ${u.tableName}` : `${u.toName} → ${tr('hızlı satış', 'quick sale')}`);
          if (!t) return;
          forget(u);
          depsRef.current.notify({ severity: 'success', text: u.tableName ? tr('Masa taşıma geri alındı: adisyon yeniden {table} masasında.', 'Table move undone: the ticket is back at {table}.', { table: u.tableName ?? '' }) : tr('Masaya aktarma geri alındı: adisyon yeniden hızlı satışta.', 'Table assignment undone: the ticket is back in quick sale.') });
        } else if (u.kind === 'lines') {
          // Kaynak ya da hedef adisyona gönderilebilir; kaynak kapandıysa hedefe (u.ticketId).
          const here = dd.server && dd.server.status === 'OPEN' && (dd.server.id === u.ticketId || dd.server.id === u.targetId);
          if (!here) dd.switchTo(await dd.api.getTicket(u.ticketId));
          const t = await exec({ type: 'UNDO_MOVE', eventId: u.eventId }, `${tr('{n} kalem', '{n} items', { n: u.count })} ← ${u.toName}`);
          if (!t) return;
          forget(u);
          const back = (lastResult('UNDO_MOVE') as { to?: { ticketId?: string } } | null)?.to?.ticketId;
          if (back && back !== t.id) {
            const fresh = await dd.api.getTicket(back).catch(() => null);
            if (fresh) depsRef.current.switchTo(fresh);
          }
          depsRef.current.notify({ severity: 'success', text: tr('Ürün taşıma geri alındı: {n} kalem yerine döndü.', 'Item move undone: {n} items are back.', { n: u.count }) });
        } else if (u.kind === 'move' && u.tableId) {
          if (dd.server?.id !== u.ticketId) dd.switchTo(await dd.api.getTicket(u.ticketId));
          const t = await exec({ type: 'MOVE_TABLE', tableId: u.tableId }, `${u.toName} → ${u.tableName}`);
          if (!t) return;
          forget(u);
          depsRef.current.notify({ severity: 'success', text: tr('Masa taşıma geri alındı: adisyon yeniden {table} masasında.', 'Table move undone: the ticket is back at {table}.', { table: u.tableName ?? '' }) });
        } else {
          forget(u);
        }
      } catch (err) {
        if (errorCode(err) === 'POS_UNDO_EXPIRED' || errorCode(err) === 'POS_UNDO_STALE' || errorCode(err) === 'POS_UNDO_INVALID') forget(u);
        report(err);
      } finally {
        setUndoBusy(false);
      }
    },
    [undoBusy, exec, report, forget],
  );

  /** Kalem çıkarma/iptal/zayiyi geri al (5 sn düğmesi; sunucu 15 sn kabul eder). */
  const runRemoveUndo = useCallback(async () => {
    const ru = removeUndo;
    if (!ru || undoBusy) return;
    setRemoveUndo(null);
    setUndoBusy(true);
    try {
      const t = await exec({ type: 'UNDO_REMOVE', eventId: ru.offer.eventId }, tr('Silmeyi geri al', 'Undo removal'));
      if (t) depsRef.current.notify({ severity: 'success', text: tr('Geri alındı: kalem adisyona döndü.', 'Undone: the item is back on the ticket.') });
    } catch (err) {
      report(err);
    } finally {
      setUndoBusy(false);
    }
  }, [removeUndo, undoBusy, exec, report]);
  // Klavye: bildirim açıkken Ctrl+Z (Cmd+Z) geri alır.
  useEffect(() => {
    if (!removeUndo) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        void runRemoveUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [removeUndo, runRemoveUndo]);

  /** Servis ücreti uygula: kişi başı ücrette kişi sayısı yoksa önce sorulur; sunucu isterse (POS_GUEST_COUNT_REQUIRED) de. */
  const applyService = useCallback(async () => {
    const t = depsRef.current.server;
    if (!t) return;
    const scope = { id: t.id, version: t.version, member: depsRef.current.membershipId };
    const cmd: TicketCommand = { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' };
    const perGuest = opsRef.current?.serviceChargeNeedsGuestCount ?? opsRef.current?.policy.serviceChargeType === 'PER_GUEST';
    if (perGuest && !t?.guestCount) return setFlow({ kind: 'guests', cmd, ...scope });
    setFlow(null);
    try {
      const r = await exec(cmd);
      if (r) depsRef.current.notify({ severity: 'success', text: tr('Servis ücreti uygulandı.', 'Service charge applied.') });
    } catch (err) {
      if (errorCode(err) === 'POS_GUEST_COUNT_REQUIRED') return setFlow({ kind: 'guests', cmd, ...scope });
      report(err);
    }
  }, [exec, report]);

  const pickTicket = useCallback(
    (a: TicketAction) => {
      const t = depsRef.current.server;
      if (!t) return;
      if (a.startsWith('REMOVE_ONE:')) {
        const discountKey = a.slice('REMOVE_ONE:'.length);
        if (!discountKey || !t.discounts?.some(d => d.id === discountKey)) return;
        setFlow(null);
        return void direct({ type: 'REMOVE_DISCOUNT', discountKey }, tr('Seçilen indirim kaldırıldı.', 'The selected discount was removed.'));
      }
      switch (a) {
        case 'ADD_DISCOUNT':
          return setFlow({ kind: 'discount', pendingAdds: depsRef.current.pendingCount, id: t.id, version: t.version, member: depsRef.current.membershipId, line: null, add: true });
        case 'DISCOUNT':
          return setFlow({ kind: 'discount', pendingAdds: depsRef.current.pendingCount, id: t.id, version: t.version, member: depsRef.current.membershipId, line: null });
        case 'REMOVE_DISCOUNT':
          setFlow(null);
          return void direct({ type: 'REMOVE_DISCOUNT' }, tr('Adisyon indirimi kaldırıldı.', 'The ticket discount was removed.'));
        case 'SERVICE_APPLY':
          return void applyService();
        case 'BULK':
          return setFlow({ kind: 'bulk', id: t.id, version: t.version, member: depsRef.current.membershipId });
        case 'PRICE_MULTI':
          return setFlow({ kind: 'priceMulti' });
        case 'SERVICE_REMOVE':
          return removeServiceCharge();
        case 'MOVE_TABLE':
          return setFlow({ kind: 'pick', mode: a, scope: depsRef.current.offlineMove?.scope });
        case 'MERGE':
          return setFlow({ kind: 'pick', mode: a });
        case 'MOVE_LINES':
          return setFlow({ kind: 'pick', mode: 'MOVE_LINES', lines: [] });
        case 'NOTE':
          return openTicketNote();
        case 'LOYALTY':
          setFlow(null);
          return depsRef.current.onLoyalty?.();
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
          return void runUndo(undoFor(t.id));
        case 'PROMO':
          return setFlow({ kind: 'promo' });
        case 'MOBILE_GIFT':
          return setFlow({ kind: 'mobileGift' });
      }
    },
    [direct, removeServiceCharge, cancelTicket, runUndo, applyService, openTicketNote],
  );

  // ---- Taşıma / birleştirme ----
  const submitMove = useCallback(
    async (mode: MoveMode, target: MoveTarget, lines: { lineId: string; quantity?: number }[] | null, targetTicketId?: string) => {
      const dd = depsRef.current;
      const src = dd.server;
      if (!src) return;
      const to = target.table?.name ?? (target.ticket ? `#${target.ticket.number}` : tr('hedef', 'target'));
      if (mode === 'MOVE_TABLE') {
        const t = await exec({ type: 'MOVE_TABLE', tableId: target.table!.id }, `#${src.number} → ${to}`);
        if (!t) return;
        setFlow(null);
        const offer = lastOffer('MOVE_TABLE');
        // POS-4b: UNDO_MOVE önerisi (hızlı satıştan aktarım dahil); eski sunucuda eski masaya geri taşıma.
        if (offer?.type === 'UNDO_MOVE') {
          remember({ kind: 'move', ticketId: offer.ticketId, number: t.number, tableId: src.tableId ?? null, tableName: src.tableName ?? null, toName: to, expiresAt: Date.parse(offer.expiresAt) || Date.now() + (ops?.mergeUndoMinutes ?? 30) * 60_000, eventId: offer.eventId });
        } else if (src.tableId && src.tableName) {
          remember({ kind: 'move', ticketId: t.id, number: t.number, tableId: src.tableId, tableName: src.tableName, toName: to, expiresAt: Date.now() + (ops?.mergeUndoMinutes ?? 30) * 60_000 });
        } else dd.notify({ severity: 'success', text: tr('Adisyon #{n} {table} masasına taşındı.', 'Ticket #{n} moved to {table}.', { n: t.number, table: to }) });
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
        remember({
          kind: 'merge',
          sourceId: t.id,
          sourceNumber: t.number,
          sourceTable: src.tableName ?? null,
          targetId: into,
          targetNumber: fresh?.number ?? target.ticket!.number,
          targetTable: fresh?.tableName ?? target.table?.name ?? null,
          expiresAt: Date.now() + (ops?.mergeUndoMinutes ?? 30) * 60_000,
        });
        return;
      }
      const picks = lines ?? [];
      const tid = targetTicketId ?? target.ticket?.id;
      const t = await exec({ type: 'MOVE_LINES', lines: picks, ...(tid ? { targetTicketId: tid } : { tableId: target.table!.id }) }, `${tr('{n} kalem', '{n} items', { n: picks.length })} → ${to}`);
      if (!t) return;
      setFlow(null);
      const offer = lastOffer('MOVE_LINES');
      const dest = (lastResult('MOVE_LINES') as { to?: { ticketId?: string } } | null)?.to?.ticketId ?? tid ?? null;
      if (offer?.type === 'UNDO_MOVE') {
        remember({ kind: 'lines', ticketId: offer.ticketId, number: src.number, targetId: dest, count: picks.length, toName: target.table ? tr('{table} masası', 'table {table}', { table: to }) : tr('{ticket} adisyonu', 'ticket {ticket}', { ticket: to }), expiresAt: Date.parse(offer.expiresAt) || Date.now() + 30 * 60_000, eventId: offer.eventId });
      } else dd.notify({ severity: 'success', text: target.table ? tr('{n} kalem {table} masasına taşındı.', '{n} items moved to table {table}.', { n: picks.length, table: to }) : tr('{n} kalem {ticket} adisyonuna taşındı.', '{n} items moved to ticket {ticket}.', { n: picks.length, ticket: to }) });
      if (t.status === 'MERGED' && t.mergedIntoId) {
        const fresh = await dd.api.getTicket(t.mergedIntoId).catch(() => null);
        if (fresh) depsRef.current.switchTo(fresh);
      }
    },
    [exec, ops, remember],
  );

  /** Açık fiyatlı ürün: eklemeden önce fiyat sorulur (vazgeçilirse null). */
  const askPrice = useCallback((item: SaleItem, suggested?: number) => new Promise<number | null>((resolve) => setFlow({ kind: 'openPrice', item, suggested: suggested ?? item.price, resolve })), []);

  // ---- Çizim ----
  const server = d.server;
  const s = d.settings;
  let layer: ReactNode = null;
  if (flow?.kind === 'line') {
    const labelPrint = !blocked && flow.member === d.membershipId && flow.ticket === server?.id && flow.line.menuItemId
      ? <ProductLabel requests={labelRequests} key={flow.line.id} api={d.api} menuItemId={flow.line.menuItemId} onFatal={fatal} />
      : null;
    layer = <LineActionsDialog offlineMoney={!!blocked && !moneyBlocked} labelPrint={labelPrint} line={flow.line} ops={ops} draft={isDraft(flow.line)} allowRemoveOffline={!d.online && !d.readOnly && !flow.line.sent} canMove={d.tableSales} blocked={blocked} onPick={(a) => pickLine(a, flow.line)} onClose={close} />;
  } else if (flow?.kind === 'ticket' && server) {
    const u = undoFor(server.id);
    const undoItem = u && (u.kind !== 'move' || u.tableId || u.eventId) ? { label: undoTexts(u, tr).menu, hint: tr('{n} dk içinde geri alınabilir', 'Can be undone within {n} min', { n: minutesLeft(u.expiresAt, Date.now()) }) } : null;
    layer = <TicketMenuDialog offlineMoney={!!blocked && !moneyBlocked} offlineMove={!!d.offlineMove} offlineWaiter={!!d.offlineWaiter} ticket={d.offlineMove?.current ?? d.offlineMoney?.current ?? d.offlineWaiter ?? server} ops={ops} tableSales={d.tableSales} canAssignWaiter={d.canAssignWaiter} canUseLoyalty={!!d.onLoyalty} undo={undoItem} links={s.tillLinks} blocked={blocked} onPick={pickTicket} onClose={close} />;
  } else if (flow?.kind === 'bulk' && server && ops && server.id === flow.id && flow.member === d.membershipId) {
    const changed = tr('Adisyon değişti. Kalemleri yeniden seçin.', 'The ticket changed. Select the items again.');
    layer = <BulkLinesDialog usageScope={d.usageScope} loadStaff={d.api.discountStaff} ticket={server} menu={d.discountMenu} ops={ops} settings={s} onClose={close}
      blocked={blocked ?? (server.version !== flow.version ? changed : null)}
      submit={async (cmd, summary) => {
        const now = depsRef.current;
        if (now.readOnly || now.server?.id !== flow.id || now.server.version !== flow.version || now.membershipId !== flow.member) throw new Error(changed);
        if (!await exec(cmd, summary)) return;
        close();
        if (lastOffer(cmd.type)?.type !== 'UNDO_REMOVE') now.notify({ severity: 'success', text: `${summary} · ${tr('Tamamlandı', 'Completed')}` });
      }} />;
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
        ticketNote={server?.ticketNote ?? null}
        reasonOptional={sp.reasonOptional}
        quantity={sp.quantity}
        effect={sp.effect}
        confirmLabel={sp.confirmLabel}
        danger={sp.danger}
        approvalHint={sp.approvalHint}
        blocked={['VOID', 'WASTE', 'TREAT'].includes(sp.modes[0].kind) ? moneyBlocked : blocked}
        onSubmit={sp.submit}
        onClose={close}
      />
    );
  } else if (flow?.kind === 'discount' && ops && server && server.id === flow.id && flow.member === d.membershipId) {
    const changed = tr('Adisyon değişti. Sepeti kontrol edip indirimi yeniden açın.', 'Ticket changed. Check the basket and reopen the discount.');
    const line = flow.line;
    const add = !line && flow.add;
    const shown = d.offlineMoney?.current ?? server;
    // Kesintide kuyruk bağlantı gelene kadar boşalmaz; beklenmez.
    const queueing = !d.online && !!d.offlineMoney;
    layer = (
      <DiscountDialog
        waitReason={d.pendingCount && !queueing ? tr('Kaydediliyor…', 'Saving…') : server.version !== flow.version ? changed : null}
        loadStaff={d.api.discountStaff}
        lines={line ? [line] : shown.lines}
        otherLines={line ? shown.lines.filter(l => l.id !== line.id) : undefined}
        menu={d.discountMenu}
        additional={!!add}
        ticketPromo={!!shown.promoTotal}
        title={line ? `${line.name}: ${tr('indirim', 'discount')}` : `${tr('Adisyon', 'Ticket')} #${server.number}: ${add ? tr('ek indirim', 'extra discount') : tr('indirim', 'discount')}`}
        scope={line ? 'LINE' : 'TICKET'}
        base={line ? (line.displayTotal ?? line.total) : Math.max(0, ticketDiscountBase(shown) - (add ? server.discount?.amount ?? 0 : 0))}
        ops={ops}
        settings={s}
        previous={add ? server.discount?.amount : undefined}
        current={line ? line.discount : add ? null : shown.discount}
        promo={line?.promo ?? null}
        blocked={moneyBlocked}
        extra={<TillLinkRow screen="DISCOUNT" ticket={shown} />}
        onClose={close}
        onSubmit={async (choice, why, note) => {
          const now = depsRef.current;
          if ((now.pendingCount && (now.online || !now.offlineMoney)) || now.readOnly || now.server?.id !== flow.id || now.server.version !== flow.version || now.membershipId !== flow.member) throw new Error(changed);
          const t = await exec({ type: 'DISCOUNT', ...(line ? { lineId: line.id } : add ? { addDiscount: true } : {}), ...choice, ...(why ? { reason: why } : {}), ...(note ? { reasonNote: note } : {}) }, tr('{name} indirimi', '{name} discount', { name: line ? line.name : `${tr('Adisyon', 'Ticket')} #${server.number}` }));
          if (!t) return;
          setFlow(null);
          done(line ? tr('{name}: indirim uygulandı.', '{name}: discount applied.', { name: line.name }) : tr('Adisyon indirimi uygulandı.', 'Ticket discount applied.'));
        }}
      />
    );
  } else if (flow?.kind === 'mobileGift' && server) {
    layer = (
      <MobileGiftDialog
        number={server.number}
        onClose={close}
        onSubmit={async (code) => {
          const dd = depsRef.current;
          try {
            const r = await dd.api.mobileGift(server.id, code);
            dd.switchTo(r.ticket);
            setFlow(null);
            dd.notify({ severity: 'success', text: `${tr('{name} ikram olarak eklendi', '{name} added as complimentary', { name: r.productName })}${r.memberName ? ` · ${r.memberName}` : ''}.` });
            return null;
          } catch (err) {
            if (dd.onFatal(err)) return null;
            return opsErrorText(err, say);
          }
        }}
      />
    );
  } else if (flow?.kind === 'note' && server && flow.id === server.id && flow.member === d.membershipId && flow.initial === (server.ticketNote ?? null)) {
    layer = (
      <TicketNoteDialog
        number={server.number}
        initial={server.ticketNote ?? null}
        presets={d.notePresets}
        onClose={close}
        onSubmit={async (note) => {
          const current = depsRef.current;
          if (flow.id !== current.server?.id || flow.member !== current.membershipId ||
            flow.initial !== (current.server.ticketNote ?? null)) return;
          const t = await exec({ type: 'SET_TICKET_NOTE', ticketNote: note }).catch((err) => {
            report(err);
            return null;
          });
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: note ? tr('Adisyon notu kaydedildi.', 'Ticket note saved.') : tr('Adisyon notu kaldırıldı.', 'Ticket note removed.') });
        }}
      />
    );
  } else if (flow?.kind === 'guests' && server && flow.id === server.id && flow.member === d.membershipId) {
    const f = flow;
    layer = (
      <GuestCountDialog
        mode={guestMode(s)}
        guests={server.guests}
        title={tr('Kişi sayısı', 'Guest count')}
        text={f.cmd ? tr('Kişi başı servis ücreti için kişi sayısını girin.', 'Enter the guest count for the per-guest service charge.') : tr('Kişi sayısı girilince kişi başı servis ücreti uygulanır.', 'The per-guest service charge applies once the guest count is entered.')}
        initial={server.guestCount ?? null}
        submitLabel={f.cmd ? tr('Servis ücretini uygula', 'Apply service charge') : tr('Kaydet', 'Save')}
        onClose={close}
        onSubmit={async (n, guests) => {
          const current = depsRef.current;
          if (current.server?.id !== f.id || current.server.version !== f.version ||
              current.membershipId !== f.member || current.readOnly) {
            setFlow(null);
            current.notify({ severity: 'warning', text: tr('Adisyon değişti. Kişi sayısını yeniden kontrol edin.', 'The ticket changed. Check the guest count again.') });
            return;
          }
          const counts = { guestCount: n, ...(guests ? { guests } : {}) };
          const t = await exec(f.cmd ? { ...f.cmd, ...counts } : { type: 'SET_INFO', ...counts });
          if (!t) return;
          setFlow(null);
          if (guests && (t.id !== f.id || t.guestCount !== n || t.guests?.women !== guests.women ||
              t.guests.men !== guests.men || t.guests.children !== guests.children)) {
            depsRef.current.notify({ severity: 'warning', text: tr('Kişi dağılımı doğrulanamadı. İşlemi tekrarlamadan adisyonu kontrol edin.', 'The guest breakdown could not be verified. Check the ticket before repeating the action.') });
            return;
          }
          depsRef.current.notify({ severity: 'success', text: f.cmd ? tr('Servis ücreti uygulandı ({n} kişi).', 'Service charge applied ({n} guests).', { n }) : tr('Kişi sayısı {n} oldu.', 'Guest count set to {n}.', { n }) });
        }}
      />
    );
  } else if (flow?.kind === 'priceMulti' && server) {
    layer = (
      <PriceDialog
        mode="override"
        name={tr('Kalemler', 'Items')}
        current={0}
        lines={server.lines.map((l) => ({ id: l.id, name: l.name, unitPrice: l.unitPrice, quantity: l.quantity, kind: l.kind, treat: !!l.treat }))}
        initialIds={flow.ids}
        ops={ops}
        settings={s}
        blocked={blocked}
        onClose={close}
        onSubmit={async (price, why, note, ids) => {
          const t = await exec({ type: 'PRICE_OVERRIDE', lineIds: ids ?? [], unitPrice: price, reason: why ?? undefined, ...(note ? { reasonNote: note } : {}) }, `${tr('{n} kalem', '{n} items', { n: ids?.length ?? 0 })} → ${fmtMoney(price, d.currency)}`);
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: priceResultText(lastResult('PRICE_OVERRIDE'), ids?.length ?? 0, price, d.currency, tr) });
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
          const t = await exec({ type: 'PRICE_OVERRIDE', lineId: line.id, unitPrice: price, reason: why ?? undefined, ...(note ? { reasonNote: note } : {}) }, `${line.name}: ${fmtMoney(line.unitPrice, d.currency)} → ${fmtMoney(price, d.currency)}`);
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: tr('{name}: fiyat {amount} oldu.', '{name}: price set to {amount}.', { name: line.name, amount: fmtMoney(price, d.currency) }) });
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
        frequent={f.item.frequentPrices}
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
  } else if (flow?.kind === 'promo' && server) {
    layer = (
      <PromoDialog
        ticket={server}
        key={JSON.stringify([d.membershipId, server.id])}
        load={() => d.api.promotions(server.id)}
        blocked={blocked}
        offline={!d.online}
        onClose={close}
        run={async (cmd, done) => {
          const t = await exec(cmd, done);
          if (t) depsRef.current.notify({ severity: 'success', text: done });
          return !!t;
        }}
      />
    );
  } else if (flow?.kind === 'campaign' && server) {
    const f = flow;
    layer = (
      <CampaignChoiceDialog
        itemName={f.itemName}
        choices={f.choices}
        onSkip={close}
        onPick={async (p) => {
          const t = await exec({ type: 'APPLY_PROMOTION', promotionId: p.id }, tr('{name} kampanyası', '{name} promotion', { name: p.name }));
          if (!t) return;
          setFlow(null);
          depsRef.current.notify({ severity: 'success', text: tr('{name} seçildi.', '{name} selected.', { name: p.name }) });
        }}
      />
    );
  } else if (flow?.kind === 'pick' && server) {
    const f = flow;
    layer = (
      <TablePickerDialog
        offlineMulti={f.scope ? !!d.settings.multiTicket : undefined}
        mode={f.mode}
        floor={f.scope ? d.offlineMove?.floor ?? null : floor.floor}
        loading={!f.scope && floor.loading}
        error={f.scope ? null : floor.error}
        current={f.scope ? d.offlineMove?.current ?? server : server}
        membershipId={d.membershipId}
        now={floor.now()}
        onRetry={() => void floor.refresh()}
        onClose={close}
        onPick={(target) => setFlow({ kind: 'confirm', mode: f.mode, scope: f.scope, target, lines: f.lines })}
      />
    );
  } else if (flow?.kind === 'confirm' && server) {
    const f = flow;
    const action = f.mode === 'MERGE' ? 'MERGE' : f.mode === 'MOVE_TABLE' ? 'MOVE_TABLE' : 'MOVE_LINES';
    const changed = tr('Bağlantı, adisyon veya yetki değişti. Masa seçimini yeniden açın.', 'The connection, ticket or permission changed. Open the table selection again.');
    layer = (
      <MoveConfirmDialog
        offlineMove={!!f.scope}
        key={`${f.mode}-${f.target.ticket?.id ?? f.target.table?.id}`}
        mode={f.mode}
        source={f.scope ? d.offlineMove?.current ?? server : server}
        target={f.target}
        initialLines={f.lines}
        undoMinutes={ops?.mergeUndoMinutes ?? 30}
        hint={approvalHint(ops, action, undefined, undefined, undefined, tr)}
        blocked={f.scope ? f.scope === d.offlineMove?.scope ? null : changed : blocked}
        onSubmit={async (lines, tid) => {
          if (!f.scope) return submitMove(f.mode, f.target, lines, tid);
          const latest = depsRef.current.offlineMove;
          if (f.mode !== 'MOVE_TABLE' || !f.target.table || !latest || latest.scope !== f.scope) throw new ApiError(409, changed);
          await latest.submit(f.target.table.id);
          setFlow(null);
          depsRef.current.notify({ severity: 'info', text: tr('Masa taşıma kaydedildi. Bağlantı gelince doğrulanacak.', 'Table move saved. It will be confirmed when the connection returns.') });
        }}
        onMergeInstead={f.scope ? undefined : (tk) => setFlow({ kind: 'confirm', mode: 'MERGE', target: { ...f.target, ticket: { id: tk.id, number: tk.number, total: tk.total ?? 0 } } })}
        onBack={() => setFlow({ kind: 'pick', mode: f.mode, scope: f.scope, lines: f.lines })}
        onClose={close}
      />
    );
  }

  const approval = pending ? (
    <ApprovalDialog
      currency={d.currency}
      key={pending.clientOpId}
      request={pending.req}
      offline={!d.online || d.server?.id !== pending.ticketId || d.membershipId !== pending.membershipId}
      remote={async () => {
        const cur = depsRef.current;
        if (pendingRef.current !== pending || !cur.online || cur.server?.id !== pending.ticketId || cur.membershipId !== pending.membershipId) throw offlineError(tr);
        await d.api.requestApproval(pending.ticketId, { ...pending.cmd, clientOpId: pending.clientOpId, version: pending.version });
        setPending(null);
        setFlow(null);
        pending.resolve(null);
        d.notify({ severity: 'success', text: tr('Talep gönderildi. Yönetici kararı bekleniyor.', 'Request sent. Waiting for the manager’s decision.') });
        window.dispatchEvent(new Event('pos-approval'));
      }}
      summary={pending.summary}
      loadApprovers={() => d.api.approvers(pending.req.action)}
      onClose={() => {
        if (pendingRef.current !== pending) return;
        setPending(null);
        pending.resolve(null);
        if (!depsRef.current.online) depsRef.current.notify({ severity: 'warning', text: offlineText(tr) });
      }}
      onSubmit={async (a) => {
        const p = pendingRef.current;
        if (!p || p !== pending) return;
        try {
          const cur = depsRef.current;
          if (!cur.online || cur.server?.id !== p.ticketId || cur.membershipId !== p.membershipId) throw offlineError(tr);
          const approval = { ...a, ...(p.req.requestedAt ? { requestedAt: p.req.requestedAt } : {}) };
          // Yeni clientOpId ile aynı komut + onay.
          const t = await depsRef.current.run({ ...p.cmd, approval } as TicketCommand);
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

  const su = snackUndo && Date.now() < snackUndo.expiresAt ? snackUndo : null;
  const snack = (
    <Snackbar open={!!su} autoHideDuration={15_000} onClose={(_, r) => r !== 'clickaway' && setSnackUndo(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      {su ? (
        <Alert
          severity="success"
          variant="filled"
          onClose={() => setSnackUndo(null)}
          sx={{ minWidth: 320, fontSize: 15, alignItems: 'center' }}
          action={
            <Button color="inherit" size="small" variant="outlined" onClick={() => void runUndo(su)} disabled={undoBusy} sx={{ minHeight: 44, minWidth: 88, fontWeight: 700 }}>
              {tr('Geri al', 'Undo')}
            </Button>
          }
        >
          {undoTexts(su, tr).done}
        </Alert>
      ) : undefined}
    </Snackbar>
  );

  const removeSnack = <RemoveUndoSnack notice={removeUndo} busy={undoBusy} onUndo={runRemoveUndo} onClose={closeRemoveUndo} />;

  return {
    ops,
    opsState,
    available,
    blocked,
    isDraft,
    dialogOpen: !!flow || !!pending,
    openLine: (line: ViewLine) => setFlow({ kind: 'line', line, member: d.membershipId, ticket: d.server?.id }),
    openTicketNote,
    openTicketMenu: () => setFlow({ kind: 'ticket' }),
    openOfflineMove: () => {
      const scope = depsRef.current.offlineMove?.scope;
      if (scope) setFlow({ kind: 'pick', mode: 'MOVE_TABLE', scope });
    },
    openRemove,
    cancelTicket,
    askPrice,
    cancelOpenPrice: flow?.kind === 'openPrice' ? () => {
      setFlow(null);
      flow.resolve(null);
    } : undefined,
    /** POS-4b: ADD_ITEM yanıtındaki kampanya seçenekleri ("Kampanya seçiniz"). */
    offerCampaigns: (itemName: string, choices: ManualPromotion[]) => {
      if (choices.length) setFlow((f) => f ?? { kind: 'campaign', itemName, choices });
    },
    openPromotions: () => setFlow({ kind: 'promo' }),
    /** POS-4b: komut yanıtı (SaleScreen'in kuyruğundan). */
    onResult,
    /** "Temizle" gibi toplu çıkarmada tek tek "Geri al" önerilmesin. */
    suppressRemoveUndo: (on: boolean) => {
      suppressRemoveUndo.current = on;
    },
    /** Adisyonda "kişi sayısı girilmedi" uyarısından. */
    askGuestCount: () => server && setFlow({ kind: 'guests', id: server.id, version: server.version, member: d.membershipId }),
    layer: (
      <>
        {layer}
        {approval}
        {snack}
        {removeSnack}
      </>
    ),
  };
}
