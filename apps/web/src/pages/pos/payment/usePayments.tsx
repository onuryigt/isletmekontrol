/**
 * POS-5 ödeme akışlarının denetçisi (satış ekranı bu kancayı kullanır ve
 * dönen `layer`ı çizer): hızlı ödeme (tek dokunuş / Nakit → Enter), ödeme
 * ekranı, nakit adımı, onay, terminal bekleme, ödenmez, cari, sadakat,
 * personel puanı, ödeme silme/düzeltme, kapatma, iade ve yeniden açma,
 * bekleyen ödemeler ve cari ekranı.
 *
 * Bütün PAY komutları adisyonun komut kuyruğundan gider (aynı clientOpId ile
 * yeniden deneme, 409'da güncel adisyon). Yetki gerektiren işlemler 403
 * POS_APPROVAL_REQUIRED'de yerinde onayla yeniden gönderilir.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';

import { inconsistentService } from './discountService';
import { restored, sameCashDetails } from './restoreResult';
import { canRestore, RestorePayment } from './RestorePayment';
import { ButtonPayment, type ButtonChoice, type ButtonReceipt, type Destination } from './ButtonPayment';
import { usePosShell } from '../PosShell';
import { ApiError } from '../../../api/client';
import { payDirectly } from '../../../lib/posD1a';
import { fmtMoney, fmtRecordedMoney, recordedCurrency } from '../../../lib/format';
import type { PayMode, TerminalHome, Ticket, TicketCommand, TicketLine, TicketPayment } from '../../../lib/pos';
import type { PayButton, PosSettingsValues } from '../../../lib/posFloor';
import { type ApprovalAction, type ApprovalRequest, errorCode, type TerminalOps } from '../../../lib/posTicketOps';
import { type PayConfirm, PaymentDialog, type PayStep } from '../PaymentDialog';
import { conflictTicket, isRetryable, newOpId, type PosApi } from '../posApi';
import { useLanguage, useSteadyText } from '../terminalLanguage';
import { matchesClosedTicket } from './closedTicketCheck';
import { GiftCardPay } from './GiftCardPay';
import { SpecialReview } from './PaymentNote';
import { AccountPicker } from './AccountPicker';
import { AccountsScreen } from './AccountsScreen';
import { sendDirect } from './directCommand';
import { LoyaltyPay } from './LoyaltyPay';
import { cashRoom } from './cashRoom';
import { OfflineSplit } from './OfflineSplit';
import { OfflineTogether, type TogetherRow } from './OfflineTogether';
import type { TogetherPay } from '../useTicket';
import { shownPayButtons } from '../../../lib/payButtonLook';
import { posPhrase } from '../../../lib/posPhrases';
import { PaymentScreen, type PaymentScreenProps } from './PaymentScreen';
import {
  amountsOf,
  repeatedPayment,
  exceededTipLimit,
  fastMethods,
  fKeyMap,
  isExternalCard,
  buttonMethod,
  isTerminalMethod,
  type Method,
  methodStates,
  paidNoticeText,
  payCan,
  type PayIntent,
  paySettings,
  paymentStatus,
  payErrorText,
  returnHint,
  selectionTotal,
  SPECIAL_KINDS,
  usesCashStep,
} from './paymentModel';
import { PendingPayments } from './PendingPayments';
import { ReasonPrompt, reasonsFor } from './ReasonPrompt';
import { RefundDialog, type RefundInput } from './RefundDialog';
import { pointsSplit, refundBasis } from './refundPreview';
import { StaffPurchase } from './StaffPurchase';
import { TerminalWait } from './TerminalWait';
import { UnpaidDialog } from './UnpaidDialog';
import { useApproval } from './useApproval';

type Notice = { severity: 'error' | 'warning' | 'success' | 'info'; text: string; sticky?: boolean; reviewOpId?: string };

export interface PaymentDeps {
  currency?: string;
  currencyRates?: import('./foreignCash').Rate[];
  refreshRates?(): Promise<unknown>;
  cashierId?: string;
  prepareExternal?(methodId: string, amount: number, ticket: Ticket, intent: import('../../../lib/pos').PayFields): Promise<void>;
  cancelExternal?(attempted?: boolean): void;
  hubOutdated?: boolean;
  lineImage?(id: string): string | null | undefined;
  api: PosApi;
  server: Ticket | null;
  methods: Method[];
  shortcutCatalog?: Method[];
  discountMenu?: import('../categoryDiscount').DiscountMenu | null;
  methodNotice?: string;
  settings: Partial<PosSettingsValues> | null | undefined;
  ops: TerminalOps | null;
  /** Terminal ayarındaki ek yetki bayrakları (`cfg.can`). */
  can?: Record<string, unknown> | null;
  staff: TerminalHome['staff'];
  online: boolean;
  busy: boolean;
  readOnly: boolean;
  payAllowed: boolean;
  /** Gönderilmemiş (taslak) kalem mi. */
  isDraft(l: TicketLine): boolean;
  run(cmd: TicketCommand): Promise<Ticket>;
  adopt(t: Ticket): void;
  onFatal(err: unknown): boolean;
  onOrderTypeRequired?(): void;
  packageSale?: boolean;
  cardMenuPending?: boolean;
  retryCardMenu?(): Promise<void>;
  onPackageMemberRequired?(ticketId: string): void;
  notify(n: Notice): void;
  /** Adisyon ödenip kapandı. */
  onRestored?(t: Ticket, notice: Notice): void;
  onPaid(t: Ticket, destination?: Destination): void;
  /** `result`: iadenin sonucu; ekran bu sırada değişiyorsa yeni ekranda gösterilir. */
  onRefunded?(t: Ticket, result: Notice): void;
  /** İade ya da yeniden açma uzaktan onaya gönderildi. */
  onRequested?(): void;
  /** Adisyon yeniden açıldı: ekrana alınır. */
  onReopened(t: Ticket): void;
  /** Bekleyen ödemenin adisyonunu aç. */
  onOpenTicket?(ticketId: string): void;
  retryDelays?: number[];
  // ---- POS-10b: çevrimdışı ödeme ----
  /**
   * Ödeme kalıcı kuyruğa yazılır (`active`: kesik, adisyonun kuyruğu dolu ya
   * da adisyon henüz yerel). Kesikte yalnız nakit (`allowCash`) ve ayarla kart
   * "sonra eşle" (`cardLater`) alınır; tutar kuyruktaki görünümden (`view`).
   */
  resolveTicket?(id: string): string;
  /** Kesintide eklenen kalemin geçici kimliğinden sunucudaki kimliğine. */
  resolveLine?(id: string): string;
  queue?: { active: boolean; hubCash?: boolean; onlineHold?: boolean; cardCheckPending?: boolean; shared?: boolean; allowCash: boolean; cardLater: boolean; /** POS-8 kasası kapalı / bilinmiyor: nakit neden alınmaz. */ cashBlock?: string | null };
  /** POS-10b: çevrimiçi öğrenilen kasa durumu (kesikte nakdin ön koşulu). */
  onDrawerStatus?(open: boolean): void;
  /** Kesintide bu hesapla birlikte ödenebilecek açık hesaplar. */
  together?: { name: string; load(): Promise<TogetherRow[]> };
  /** İyimser görünüm (kuyruktaki ürünler ve ödemeler dahil). */
  view?: Ticket | null;
  /** PAY gönderimi (kuyruk ya da doğrudan; yanıt kaybında anahtarla sorgu). Verilmezse `run`. */
  runPay?(cmd: Extract<TicketCommand, { type: 'PAY' }>, opts: { queue: boolean; cash?: boolean; card?: boolean; cashFallback?: boolean; cashMethod?: boolean; label?: string; force?: boolean; also?: TogetherPay }): Promise<{ ticket: Ticket; queued: boolean; paymentId?: string | null }>;
}

/** POS-10b: kesikte "sonra eşle" ile alınabilen kart türleri (sunucu `CARD_LATER_KINDS`). */
export const CARD_LATER_KINDS = new Set(['CARD', 'MEAL_CARD']);

type Correction = { currency?: string; cashier?: string; kind: 'restore' | 'void' | 'edit' | 'return'; ticket: Ticket; payment: TicketPayment; methods: Method[] };
type SpecialPayment =
  | { kind: 'unpaid'; ticket: Ticket; method: Method; intent: PayIntent }
  | { kind: 'gift'; currency?: string; cashier: string; ticket: Ticket; method: Method; intent: PayIntent }
  | { kind: 'account'; currency?: string; ticket: Ticket; method: Method; intent: PayIntent }
  | { kind: 'loyalty'; ticket: Ticket; method: Method; intent: PayIntent }
  | { kind: 'staff'; ticket: Ticket; method: Method };
type Special =
  | (SpecialPayment & { reviewedNote?: string; requireNote?: boolean })
  | Correction
  | { kind: 'refund'; ticket: Ticket; /** Yetkisi yok; yönetici onayıyla yapılır. */ approval?: boolean }
  | { kind: 'reopen'; ticket: Ticket };

interface Wait {
  paymentId: string;
  retry: { ticket: Ticket; method: Method; intent: PayIntent; tip: number } | null;
}

const APPROVAL = (action: string, actionLabel: string, amount: number): ApprovalRequest => ({ action: action as ApprovalAction, actionLabel, amount, reasons: ['PERMISSION'], details: [], approvers: null });

const CHECK_CARD = 'Kartı yeniden çekmeyin. Cihazda onaylandıysa önce ödeme geçmişine ve bekleyen ödemelere bakın. Kayıt yoksa Kontrol et’e dokunun. İki dakika sonra kartı çekmeden cihazdaki tutarı kaydedin.';
const CHECK_CARD_EN = 'Do not charge the card again. If the device approved it, first check the payment history and pending payments. If there is no record, tap Check status. After two minutes, record the amount without charging again.';
/** Bağlı cihazda aynı yöntemi seçmek kartı yeniden çeker; oraya yönlendirme. */
const CHECK_TERMINAL_CARD = 'Kartı yeniden çekmeyin. Cihazda onaylandıysa önce ödeme geçmişine ve bekleyen ödemelere bakın. Kayıt yoksa bu kart yöntemini yeniden seçmeyin, cihaz ikinci kez çeker. Yöneticinize haber verin.';
const CHECK_TERMINAL_CARD_EN = 'Do not charge the card again. If the device approved it, first check the payment history and pending payments. If there is no record, do not select this card method again, because the device would charge twice. Tell your manager.';
const RECORD_CARD = 'Adisyon değişti. Kartı yeniden çekmeyin. Cihazda onaylandıysa çekilen tutarı kaydedin.';
const RECORD_CARD_EN = 'The ticket changed. Do not charge the card again. If the device approved it, record the charged amount.';
const CHECK_HISTORY = 'Ödeme değişti. Ödeme geçmişini yeniden kontrol edin.';
const CHECK_HISTORY_EN = 'The payment changed. Check the payment history again.';
const CHECK_PAYMENT = 'Adisyon değişti. Yeniden tahsil etmeden önce önceki adisyonun ödeme geçmişini kontrol edin.';
const CHECK_PAYMENT_EN = 'The ticket changed. Check the payment history of the previous ticket before taking payment again.';
type ScopedStep = PayStep & { ticket: Ticket; expired?: boolean; baseCurrency?: string; currencyChanged?: boolean };

function currencyChanged(step: ScopedStep, d: PaymentDeps) {
  return step.method.kind === 'CASH' && (step.currencyChanged || step.baseCurrency !== d.currency);
}

/** Kalemler aynı mı. Kesintide eklenen kalemin geçici kimliği eşitlenince değişir ve satır birleşebilir (`resolveLine`). */
function sameItems(opened: Ticket, current: Ticket, resolveLine?: (id: string) => string) {
  if (opened.lines === current.lines) return true;
  const rows = new Map(current.lines.map(l => [l.id, l]));
  if (rows.size !== current.lines.length) return false;
  const sums = new Map<string, { quantity: number; total: number }>();
  for (const l of opened.lines) {
    const id = rows.has(l.id) ? l.id : resolveLine?.(l.id) ?? l.id;
    const row = rows.get(id);
    if (!row) return false;
    // Geçici satırın sunucudaki eki ve adı farklı yazılabilir; ürünü aynı olmalı.
    const same = id === l.id || !l.menuItemId ? row.menuItemId === l.menuItemId && row.name === l.name && row.configKey === l.configKey
      : row.menuItemId === l.menuItemId;
    if (!same) return false;
    const sum = sums.get(id) ?? { quantity: 0, total: 0 };
    sums.set(id, { quantity: sum.quantity + l.quantity, total: sum.total + l.total });
  }
  return sums.size === rows.size && [...sums].every(([id, sum]) => {
    const row = rows.get(id)!;
    return Math.abs(row.quantity - sum.quantity) < 0.0005 && row.total === sum.total;
  });
}

function onlineRates(d: PaymentDeps) {
  return d.online && !d.queue?.active && !d.queue?.hubCash && !d.hubOutdated && !d.queue?.cardCheckPending
    ? d.currencyRates : undefined;
}

// Yerel satışta üye ve paket hakları sunucudan doğrulanamaz.
function packagePayment(d: PaymentDeps) {
  return !!(d.packageSale || d.server?.requiresPackageMember || d.view?.requiresPackageMember);
}

function paymentScopeValid(opened: Ticket, method: Method, d: PaymentDeps) {
  const current = d.queue?.active && d.view ? d.view : d.server;
  if (!current || repeatedPayment(current) || inconsistentService(current) || !d.payAllowed || d.readOnly || current.status !== 'OPEN' ||
    !sameItems(opened, current, d.resolveLine) || current.id !== opened.id || (current.tableId ?? null) !== (opened.tableId ?? null) ||
    (current.customerLabel ?? null) !== (opened.customerLabel ?? null) || current.total !== opened.total ||
    amountsOf(current).remaining !== amountsOf(opened).remaining) return false;
  // Hızlı ödeme pencere açıldıktan sonra masayı PAYING durumuna geçirir.
  if (current.version !== opened.version && !(opened.tableId && !opened.payingAt &&
    current.payingAt && current.version === opened.version + 1)) return false;
  return d.methods.some(m => m.id === method.id && m.kind === method.kind &&
    m.provider === method.provider && m.terminalType === method.terminalType && isExternalCard(m) === isExternalCard(method) &&
    !!m.askConfirm === !!method.askConfirm && (m.noteMode ?? 'NONE') === (method.noteMode ?? 'NONE') &&
    m.allowTip === method.allowTip && m.tipMaxPercent === method.tipMaxPercent &&
    m.allowCloseWithoutIntegration === method.allowCloseWithoutIntegration);
}

// Sunucu yanıtı yoldayken başka bir kasa hesabı yeniden açmış olabilir.
// Geçici ve sunucu kimlikleri birbirine dönüşürken sürümler karşılaştırılamaz.
// Kalıcı kuyruğa giren nakit ödeme aynı sunucu sürümünde yerel bakiyeyi değiştirir.
function stalePaymentResult(result: Ticket, current: Ticket, queued = false) {
  if (result.id !== current.id || ('localOnly' in current && current.localOnly)) return false;
  return !Number.isSafeInteger(result.version) || result.version < current.version ||
    (!queued && result.version === current.version && (result.status !== current.status ||
      result.paidTotal !== current.paidTotal || result.total !== current.total));
}

// Yerel kimlik ancak bu cihazın eşitleme kaydına göre değişebilir.
function sameSale(opened: Ticket, current: Ticket, d: PaymentDeps) {
  return (opened.id === current.id || d.resolveTicket?.(opened.id) === current.id) &&
    (opened.tableId ?? null) === (current.tableId ?? null) && (opened.customerLabel ?? null) === (current.customerLabel ?? null);
}

// Harici cihazda zaten çekilmiş tutarı kaydetme akışı yeni bir çekim başlatmaz.
function tipAuthorizationRequired(method: Method) {
  return method.kind === 'CASH' || (isTerminalMethod(method) && !isExternalCard(method));
}

function canResumeCash(step: ScopedStep, d: PaymentDeps) {
  const current = d.server;
  return !currencyChanged(step, d) && !!step.offline && step.method.kind === 'CASH' && !step.tip && !!current &&
    !!d.online && !d.queue?.active && !!d.queue?.allowCash && !d.busy && sameSale(step.ticket, current, d) && sameItems(step.ticket, current, d.resolveLine) &&
    amountsOf(current).remaining > 0 && paymentScopeValid(current, step.method, d);
}

/** Kart ayrı cihazda çekildi, adisyon değişti: çekilen tutar kart cihazına gitmeden kaydedilebilir mi. */
function canRecordCard(step: ScopedStep, d: PaymentDeps) {
  const queued = !!d.queue?.active;
  const current = queued && d.view ? d.view : d.server;
  const route = step.matchLater
    ? !!d.runPay && !!d.queue?.cardLater && step.method.allowCloseWithoutIntegration !== false && (queued || !!d.online)
    : isExternalCard(step.method) && !queued && !!d.online;
  return route && (step.mode === 'FULL' || step.mode === 'AMOUNT') && !step.tip && !d.busy && !!current && !current.localPriceIssue &&
    step.amount > 0 && amountsOf(current).remaining >= step.amount && sameSale(step.ticket, current, d) && paymentScopeValid(current, step.method, d);
}

function correctionValid(action: Correction, d: PaymentDeps) {
  const ticket = d.server;
  const before = action.payment;
  if (!ticket || repeatedPayment(ticket) || ticket.status !== 'OPEN' || !d.payAllowed || d.readOnly || !d.online || d.queue?.active ||
    ticket.id !== action.ticket.id || ticket.version !== action.ticket.version ||
    ticket.tableId !== action.ticket.tableId || ticket.paidTotal !== action.ticket.paidTotal) return false;
  const current = ticket.payments.find(p => p.id === before.id);
  if (d.currency !== action.currency || d.cashierId !== action.cashier || !current || !sameCashDetails(current, before) ||
      !!current.returnable !== !!before.returnable) return false;
  if (action.kind === 'restore' && (!canRestore(d, current) ||
      ticket.total !== action.ticket.total || current.voidedAt !== before.voidedAt)) return false;
  if (paymentStatus(current) !== (action.kind === 'restore' ? 'VOIDED' : 'SUCCESS') || current.kind !== before.kind ||
    current.paymentMethodId !== before.paymentMethodId || current.amount !== before.amount ||
    current.tip !== before.tip || current.source !== before.source || current.cardLast4 !== before.cardLast4) return false;
  return action.kind === 'void' || (action.methods.length === d.methods.length && action.methods.every(m =>
    d.methods.some(n => n.id === m.id && n.name === m.name && n.kind === m.kind && n.terminalType === m.terminalType &&
      n.allowTip === m.allowTip && n.tipMaxPercent === m.tipMaxPercent)));
}

export function usePayments(d: PaymentDeps) {
  const onDrawer = usePosShell()?.onDrawer;
  const { t: tr } = useLanguage();
  const say = useSteadyText();
  const checkCardOf = useCallback((m: Method) => (isTerminalMethod(m) && !isExternalCard(m) ? tr(CHECK_TERMINAL_CARD, CHECK_TERMINAL_CARD_EN) : tr(CHECK_CARD, CHECK_CARD_EN)), [tr]);
  const ref = useRef(d);
  ref.current = d;
  const approval = useApproval(d.api, d.online, d.currency);
  const s = useMemo(() => paySettings(d.settings), [d.settings]);
  const can = useMemo(() => payCan(d.ops, d.can), [d.ops, d.can]);
  // Bir yöntem kapanınca tuşu başka bir tahsilata geçmemeli.
  const fKeys = useMemo(() => {
    const keys = fKeyMap(d.shortcutCatalog ?? d.methods);
    const allowed = new Set(d.methods.map(m => m.id));
    for (const [key, method] of keys) if (!allowed.has(method.id)) keys.delete(key);
    return keys;
  }, [d.methods, d.shortcutCatalog]);
  const fast = useMemo(() => fastMethods(d.methods, s), [d.methods, s]);

  const [cashSplitOpen, setCashSplitOpen] = useState(false);
  const [togetherOpen, setTogetherOpen] = useState(false);
  const [startSplit, setStartSplit] = useState(false);
  const [screen, setScreen] = useState(false);
  // Eski sunucular PAYING ile aynı anda hesap isteği de oluşturuyor.
  // Bu pencerenin açılışından önceki isteği sakla, sonradan gelen gerçek isteği silme.
  const stage = useRef<{ before: Ticket; closing: boolean; result?: Ticket } | null>(null);
  useLayoutEffect(() => () => { stage.current = null; },
    [d.server?.id, d.server?.tableId, d.cashierId]);

  const restoreStage = useCallback(() => {
    const dd = ref.current;
    const cur = dd.server;
    const active = stage.current;
    if (!active?.closing || !active.result || !cur || !sameSale(active.before, cur, dd)) return;
    // Kesintide kapatılan pencereyi aynı kasiyer ve masada bağlantı dönünce temizle.
    if (cur.version < active.result.version || !dd.online || dd.readOnly || !dd.payAllowed || dd.queue?.hubCash) return;
    stage.current = null;
    if (!cur.payingAt || cur.payingAt !== active.result.payingAt || cur.status !== 'OPEN') return;
    const requested = cur.billRequestedAt && cur.billRequestedAt !== cur.payingAt;
    void dd.run({ type: 'SET_STAGE', stage: requested ? 'BILL' : 'ORDERING' }).catch(() => undefined);
  }, []);
  useEffect(restoreStage, [d.server, d.online, d.readOnly, d.payAllowed, d.queue?.hubCash, restoreStage]);

  // Aşamanın sonucu ref'te durur; bekleyen ödeme düğmesi sonucu görsün diye ekran yenilenir.
  const [, stageSettled] = useReducer((n: number) => n + 1, 0);
  const beginStage = useCallback(() => {
    const dd = ref.current;
    const cur = dd.server;
    if (!cur?.tableId || cur.status !== 'OPEN' || dd.queue?.hubCash || !dd.online || dd.readOnly || !dd.payAllowed) return;
    const active = stage.current;
    if (active && sameSale(active.before, cur, dd) && (!active.result || active.result.payingAt === cur.payingAt)) {
      active.closing = false;
      return;
    }
    const mark = { before: cur, closing: false, result: cur.payingAt ? cur : undefined };
    stage.current = mark;
    if (cur.payingAt) return;
    void dd.run({ type: 'SET_STAGE', stage: 'PAYING' }).then(result => {
      if (stage.current !== mark) return;
      if (!result?.payingAt || !sameSale(cur, result, ref.current)) { stage.current = null; return; }
      mark.result = result;
      restoreStage();
    }).catch(() => { if (stage.current === mark) stage.current = null; }).finally(stageSettled);
  }, [restoreStage]);

  const leaveStage = useCallback(() => {
    if (!stage.current) return;
    stage.current.closing = true;
    restoreStage();
  }, [restoreStage]);
  const [step, setStep] = useState<ScopedStep | null>(null);
  const [special, setSpecial] = useState<Special | null>(null);
  const correction = useRef<Correction | null>(null);
  correction.current = special && 'payment' in special ? special : null;
  const isCurrent = (action: Correction) => correction.current === action && correctionValid(action, ref.current);
  const restoring = useRef<Correction | null>(null);
  useLayoutEffect(() => () => { restoring.current = null; }, [d.cashierId, d.server?.id]);
  const invalid = correction.current !== restoring.current && correction.current && !isCurrent(correction.current) ? correction.current : null;
  useEffect(() => {
    if (!invalid) return;
    setSpecial(null);
    ref.current.notify({ severity: 'warning', text: say('Ödeme bilgileri veya erişim değişti. Ödeme geçmişini yeniden kontrol edin.', 'Payment details or access changed. Check the payment history again.') });
  }, [invalid]);
  const checkCorrection = (action: Correction) => {
    if (!isCurrent(action)) throw new ApiError(409, say(CHECK_HISTORY, CHECK_HISTORY_EN));
  };
  const [confirmedItem, setConfirmedItem] = useState<PaymentScreenProps['confirmedItem']>();
  const [wait, setWait] = useState<Wait | null>(null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [accountsScope, setAccountsScope] = useState<Pick<PaymentDeps, 'currency' | 'cashierId'> | null>(null);
  const accountsOpen = !!accountsScope && accountsScope.currency === d.currency && accountsScope.cashierId === d.cashierId;
  useLayoutEffect(() => {
    if (!accountsScope || accountsOpen) return;
    setAccountsScope(null);
    ref.current.notify({ severity: 'warning', text: say('Ödeme bilgileri veya erişim değişti. Ödeme geçmişini yeniden kontrol edin.', 'Payment details or access changed. Check the payment history again.') });
  }, [accountsOpen, accountsScope]);
  const [choice, setChoice] = useState<ButtonChoice | null>(null);
  const [paying, setPaying] = useState(false);
  // React state is not a synchronous lock for two input events in one render.
  const payLock = useRef(false);
  /** Açık pencereden kayıt denendi: sonucu bilinmeden aynı kart bir daha kaydedilmez. */
  const tried = useRef(false);
  const drawerLock = useRef(false);
  // Sadece kart penceresi açılmadan kapanan ekranın ayırmasını bırak.
  // Pencere gösterildiyse cihazdan çekim yapılmış olabilir, inceleme kaydı kalmalı.
  const membershipCheck = useRef<object | null>(null);
  const openingCard = useRef<{ release?: () => void } | null>(null);
  useLayoutEffect(() => () => {
    membershipCheck.current = null;
    const pending = openingCard.current;
    openingCard.current = null;
    pending?.release?.();
  }, []);
  useLayoutEffect(() => {
    if (step?.reserved) openingCard.current = null;
  }, [step]);

  const queued = !!d.queue?.active;
  // POS-10b: kuyruk kipinde tutarlar iyimser görünümden (kuyruktaki ürünler ve ödemeler dahil).
  const t = queued && d.view ? d.view : d.server;
  const room = cashRoom(t, d.ops?.cashLimit, d.online);
  const [staffPending, setStaffPending] = useState(false);
  const inFlight = paying || (special?.kind === 'staff' && staffPending);
  const staleSpecial = special && 'method' in special && !inFlight && (
    !paymentScopeValid(special.ticket, special.method, d) ||
    (special.kind === 'gift' && (special.currency !== d.currency || !d.online || queued || d.cashierId !== special.cashier)) ||
    (special.kind === 'account' && (!can.accountsEnabled || special.currency !== d.currency)) ||
    (special.kind === 'unpaid' && !can.unpaid)
  );
  useEffect(() => {
    if (!staleSpecial) return;
    setSpecial(null);
    ref.current.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
  }, [staleSpecial]);
  if (special && 'method' in special && !staleSpecial && !inFlight) {
    const opened = special.ticket;
    // Masada hızlı ödeme, pencere açıldıktan sonra SET_STAGE ile sürümü bir artırır.
    const enteringPayment = !!t && !!opened.tableId && !opened.payingAt && !!t.payingAt &&
      t.version === opened.version + 1;
    if (enteringPayment && t) {
      setSpecial({ ...special, ticket: t });
    }
  }
  const amounts = amountsOf(t);
  const packagePaused = packagePayment(d) && (queued || !d.online);
  const packageWarning = tr('Paket satışı için bağlantıyı ve adisyonun eşitlenmesini bekleyin.', 'Wait for connection and ticket sync before selling a package.');
  // Eşitleme, yerel kimliği ve sürümü kuyruk boşalmadan önce değiştirebilir.
  const syncing = step?.offline && t && sameSale(step.ticket, t, d) &&
    paymentScopeValid({ ...step.ticket, id: t.id, version: t.version }, step.method, d);
  // Son ürün gönderilirken kuyruk boş sayılır ama ekrandaki sunucu hesabı henüz eskidir: yanıt beklenir.
  const waitingItems = !!(step?.offline && !step.expired && !paying && !queued && d.busy && d.online &&
    t?.status === 'OPEN' && d.payAllowed && !d.readOnly && sameSale(step.ticket, t, d));
  const checkingCard = !!(step?.offline && step.matchLater && !queued && !d.busy && !step.expired && !paying &&
    syncing && d.online && d.queue?.cardLater && d.runPay);
  const checkingId = checkingCard ? t?.id : undefined;
  const checkingVersion = checkingCard ? t?.version : undefined;
  useEffect(() => {
    if (!checkingId || !step) return;
    let active = true;
    const verify = async () => {
      const fresh = await ref.current.api.getTicket(checkingId).catch(() => null);
      if (!active) return;
      const current = ref.current;
      const valid = fresh && fresh.id === checkingId && fresh.version === checkingVersion &&
        fresh.status === 'OPEN' && current.online && !current.queue?.active && current.queue?.cardLater &&
        sameSale(step.ticket, fresh, current) && paymentScopeValid(fresh, step.method, current) &&
        fresh.total === step.ticket.total && amountsOf(fresh).remaining === amountsOf(step.ticket).remaining;
      setStep(prev => prev !== step ? prev : valid && fresh
        ? { ...step, ticket: fresh, offline: false, recordedOffline: true }
        : { ...step, expired: true });
      if (fresh && fresh.id === checkingId && current.server?.id === checkingId &&
          fresh.version > current.server.version) current.adopt(fresh);
    };
    void verify();
    return () => { active = false; };
  }, [checkingId, checkingVersion, step]);
  if (step && !step.currencyChanged && currencyChanged(step, d)) {
    setStep({ ...step, currencyChanged: true, expired: true });
  } else if (step && !step.expired && !paying && !waitingItems) {
    if ((packagePaused && step.method.kind === 'CASH') || (step.tip && tipAuthorizationRequired(step.method) && !s.tipsEnabled)) {
      setStep({ ...step, expired: true });
    } else if (step.offline) {
      if (!syncing || !t || (!queued && !checkingCard && (step.matchLater || !d.online || !d.queue?.allowCash))) {
        setStep({ ...step, expired: true });
      } else if (!queued && !checkingCard) {
        setStep({ ...step, ticket: t, offline: false });
      } else if (queued && (step.ticket.id !== t.id || step.ticket.version !== t.version)) {
        setStep({ ...step, ticket: t });
      }
    } else if (!paymentScopeValid(step.ticket, step.method, d)) {
      setStep({ ...step, expired: true });
    }
  }
  const paymentWarning = packagePaused && step?.method.kind === 'CASH' ? packageWarning : step?.currencyChanged
    ? tr('Para birimi değişti. Tutarı kontrol edip ödeme ekranını yeniden açın.', 'Currency changed. Check the amount and reopen payment.')
    : step?.expired && d.queue?.shared && t && sameSale(step.ticket, t, d) &&
    amountsOf(t).remaining < amountsOf(step.ticket).remaining
    ? tr('Adisyon değişti. Başka kasada ödeme alınmış olabilir. Tekrar para almayın. Ödeme geçmişini kontrol edin.', 'The ticket changed. Payment may have been taken at another till. Do not take payment again. Check the payment history.')
    : tr(CHECK_PAYMENT, CHECK_PAYMENT_EN);
  const hasCustomer = !!t?.customerLabel;
  const loyaltyTicket = hasCustomer || !!t?.payments.some((p) => p.kind === 'LOYALTY' && paymentStatus(p) === 'SUCCESS');
  const states = useMemo(() => methodStates(d.methods, { can, hasCustomer, loyaltyTicket, tr }).map(state =>
    d.hubOutdated && state.method.kind !== 'CASH' ? { ...state, disabled: tr('Önce ana kasa güncellenmeli. Kart çekmeyin.', 'The main till must be updated first. Do not charge cards.') } : state
  ), [d.methods, can, hasCustomer, loyaltyTicket, d.hubOutdated, tr]);

  /** Ödemeye geçilemiyorsa nedeni. */
  const blocked = useMemo((): string | null => {
    if (!d.payAllowed) return tr('Bu terminal ödeme almaz.', 'This terminal does not take payments.');
    if (!t) return tr('Adisyon yükleniyor.', 'Loading ticket.');
    if (repeatedPayment(t)) return tr(CHECK_HISTORY, CHECK_HISTORY_EN);
    if (t.status !== 'OPEN') return tr('Adisyon açık değil.', 'The ticket is not open.');
    if (packagePaused) return packageWarning;
    if (queued && t.needsGuestCount) return tr('Servis bedeli için kişi sayısını girin.', 'Enter the number of guests for the service charge.');
    if (inconsistentService(t)) return tr('Net tutar doğrulanamadı. Ödeme almayın.', 'The net amount could not be confirmed. Do not take payment.');
    if (t.localPriceIssue) return d.queue?.cashBlock ?? tr('Net tutar doğrulanamadı. Ödeme almayın.', 'The net amount could not be confirmed. Do not take payment.');
    if (d.readOnly) return tr('Adisyon salt okunur; önce devralın.', 'The ticket is read-only; take it over first.');
    if (!t.lines.length) return tr('Adisyon boş.', 'The ticket is empty.');
    if (s.payRequiresSaved) {
      const drafts = t.lines.filter((l) => d.isDraft(l)).map((l) => l.name);
      if (drafts.length) return tr('Önce siparişi kaydedin: {items} henüz kayda geçmedi.', 'Save the order first: {items} not saved yet.', { items: drafts.join(', ') });
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, queued, packagePaused, packageWarning, d.payAllowed, d.readOnly, s.payRequiresSaved, d.isDraft, d.queue?.cashBlock, tr]);

  /** POS-10b: kuyruk kipinde bu yöntemle (null: ödeme ekranı) ödeme alınabilir mi. */
  const offlineOk = (m: Method | null): boolean => {
    const q = ref.current.queue;
    if (!q?.active || !m || packagePayment(ref.current)) return false;
    if (m.kind === 'CASH') return q.allowCash;
    return q.cardLater && m.allowCloseWithoutIntegration !== false && CARD_LATER_KINDS.has(m.kind);
  };

  const splitCash = states.filter(s => !s.disabled && s.method.kind === 'CASH').map(s => s.method);
  const offlineSplit = queued && !!d.runPay && !!d.queue?.allowCash && !!t && !t.split && !blocked &&
    !amounts.pending && !t.payments.some(p => paymentStatus(p) === 'PENDING') &&
    Number.isSafeInteger(amounts.remaining) && amounts.remaining >= (cashSplitOpen || togetherOpen ? 1 : 2) && splitCash.length > 0;

  const cancelMemberCheck = useCallback(() => {
    if (!membershipCheck.current) return;
    membershipCheck.current = null;
    drawerLock.current = false;
    setPaying(false);
  }, []);
  useLayoutEffect(cancelMemberCheck, [cancelMemberCheck, d.server?.id, d.cashierId, d.online, queued]);
  const closeAll = useCallback(() => {
    cancelMemberCheck();
    stage.current = null;
    setCashSplitOpen(false);
    setTogetherOpen(false);
    setStep(null);
    setSpecial(null);
    setWait(null);
    setConfirmedItem(undefined);
    setScreen(false);
  }, [cancelMemberCheck]);

  /** Birlikte alınan öteki hesabın nakdi; para üstü ve fiş uyarısıyla aynı bildirimde durur. */
  const alsoText = (also: { name: string; remaining: number }) =>
    say('{name}: {amount} nakit de alındı.', '{name}: {amount} cash also received.', { name: also.name, amount: fmtMoney(also.remaining, ref.current.currency) });

  /** Ödeme sonrası: bekleyen/başarısız terminal ödemesi, kapanış ya da kalan bildirimi. */
  const after = useCallback(
    (res: Ticket, before: Set<string>, retry: Wait['retry'], amount: number, opened: Ticket, paymentId?: string | null, cardWarning?: string, queuedResult = false, capture?: (r: ButtonReceipt) => void, also?: { name: string; remaining: number }) => {
      const dd = ref.current;
      const ticketId = opened.id;
      const resolvedId = dd.resolveTicket?.(ticketId) ?? ticketId;
      if ((dd.server?.id !== ticketId && dd.server?.id !== resolvedId) ||
          (res.id !== ticketId && res.id !== resolvedId) || stalePaymentResult(res, dd.server, queuedResult)) {
        closeAll();
        dd.notify({ severity: 'warning', text: cardWarning ?? say(CHECK_PAYMENT, CHECK_PAYMENT_EN), ...(cardWarning ? { sticky: true } : {}) });
        return;
      }
      // Undefined is a legacy response. Explicit null means lookup failed:
      // even a single new row may belong to a different terminal.
      const rows = res.payments.filter((p) => !before.has(p.id));
      const fresh = paymentId === undefined
        ? (rows.length === 1 ? rows[0] : undefined)
        : rows.find(p => p.id === paymentId);
      const st = fresh && paymentStatus(fresh);
      // Başka bir pay hesabı kapatmış olsa da bu tahsilatın sonucu ayrı doğrulanır.
      if (!retry && (paymentId === null || (paymentId !== undefined && !fresh) ||
          (fresh && (st !== 'SUCCESS' || fresh.amount !== amount)))) {
        closeAll();
        const reason = st === 'VOIDED' ? say('Ödeme iptal edilmiş.', 'The payment was voided.') : st === 'PENDING_DEVICE_VOID'
          ? say('Cihazda iptal bekleniyor.', 'Waiting for the void on the device.') : st === 'FAILED' ? say('Ödeme reddedildi.', 'The payment was declined.')
          : st === 'PENDING' ? say('Ödeme bekliyor.', 'The payment is pending.') : say('Ödeme doğrulanamadı.', 'The payment could not be confirmed.');
        dd.notify({ severity: 'warning', sticky: true, text: `${reason} ${say('Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.', 'Do not take payment again. Check the payment history.')}` });
        return;
      }
      if (retry && (!fresh || fresh.kind !== retry.method.kind ||
          (fresh.paymentMethodId && fresh.paymentMethodId !== retry.method.id) ||
          fresh.amount !== amount || (fresh.tip ?? 0) !== retry.tip ||
          (st !== 'SUCCESS' && st !== 'FAILED' && st !== 'PENDING'))) {
        closeAll();
        dd.notify({ severity: 'warning', text: say('Kart işlemi doğrulanamadı. Yeniden tahsil etmeyin. Adisyonun ödeme geçmişini kontrol edin.', 'The card payment could not be confirmed. Do not take payment again. Check the payment history of the ticket.') });
        return;
      }
      setStep(null);
      setSpecial(null);
      if (fresh && retry && (st === 'PENDING' || st === 'FAILED')) {
        if (capture) {
          capture({ ticket: res, paymentId, queued: queuedResult });
          return;
        }
        setWait({ paymentId: fresh.id, retry });
        return;
      }
      if (res.status === 'PAID') {
        if (capture) {
          capture({ ticket: res, paymentId, queued: queuedResult });
          return;
        }
        closeAll();
        dd.onPaid(also ? { ...res, paidTogether: { name: also.name, amount: also.remaining } } : res);
        return;
      }
      const left = amountsOf(res).remaining;
      if (fresh && fresh.id === paymentId && rows.length === 1 && (fresh.mode === 'ITEMS' || fresh.mode === 'SPLIT') &&
          st === 'SUCCESS' && !queuedResult && res.status === 'OPEN' && res.total === opened.total &&
          left === amountsOf(opened).remaining - amount) {
        setConfirmedItem({ ticketId: res.id, version: res.version, paymentId: fresh.id, remaining: left });
      }
      // Hesap açık kaldığında "Ödeme alındı" ekranı çıkmaz; verilecek para üstü bildirimde kalır.
      const back = fresh?.change || also ? { sticky: true, text: `${also ? ` ${alsoText(also)}` : ''}${fresh?.change ? ` ${tr('Para üstü', 'Change')} ${fmtMoney(fresh.change, dd.currency)}` : ''}` } : { text: '' };
      if (res.localPrintWarning) dd.notify({ severity: 'warning', sticky: true, text: `${paidNoticeText(tr, fresh?.amount ?? amount, left, dd.currency)}${back.text} ${posPhrase(res.localPrintWarning, tr)}` });
      else if (left === 0 && res.status === 'OPEN') dd.notify({ severity: 'info', ...back, text: tr('Ödeme tamam. "Adisyonu kapat" ile kapatın.', 'Payment complete. Close the ticket.') + back.text });
      else dd.notify({ severity: 'success', ...back, text: paidNoticeText(tr, fresh?.amount ?? amount, left, dd.currency) + back.text });
    },
    [closeAll],
  );

  /** PAY: kuyruktan; onay gerekirse yerinde onay. Hata fırlatır (pencere gösterir). */
  const pay = useCallback(
    async (method: Method, intent: PayIntent, extra: Partial<Extract<TicketCommand, { type: 'PAY' }>> & { tip?: number } = {}, override?: { label: string; request: ApprovalRequest }, force = false, capture?: (r: ButtonReceipt) => void, currentButton?: () => boolean, also?: TogetherPay & { name: string }): Promise<Ticket | null> => {
      const dd = ref.current;
      // Kart ayrı cihazda çekilmiş olabilir: kayıt olmazsa kasiyer kartı yeniden çekmemeli, tutarı kaydetmeli.
      const cardTaken = !!extra.matchLater || !!extra.externalCardConfirmed;
      if (!cardTaken && extra.tip && tipAuthorizationRequired(method) && !paySettings(dd.settings).tipsEnabled) {
        throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
      }
      const checkCard = checkCardOf(method);
      const cardWarning = cardTaken ? checkCard : undefined;
      const recordCard = !!extra.matchLater && !!dd.queue?.cardLater && method.allowCloseWithoutIntegration !== false && CARD_LATER_KINDS.has(method.kind);
      const hubCash = method.kind === 'CASH' && !!dd.queue?.hubCash;
      const viaQueue = (!!dd.queue?.active || hubCash || recordCard) && !!dd.runPay;
      const checkRate = () => {
        if (!cardTaken && packagePayment(ref.current) && (ref.current.queue?.active || !ref.current.online)) {
          throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
        }
        if ((method.kind === 'CASH' || method.kind === 'ACCOUNT') && dd.currency !== ref.current.currency) {
          throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
        }
        const f = extra.foreign;
        if (f && (method.kind !== 'CASH' || viaQueue || extra.tendered !== undefined ||
            !onlineRates(ref.current)?.some(r => r.code === f.code && r.rate === f.rate))) {
          throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
        }
      };
      checkRate();
      // Bir bağlantı değişikliği, haricen tahsil edilmiş bir kartı yeniden cihaza göndermemeli.
      if (CARD_LATER_KINDS.has(method.kind) && viaQueue !== !!extra.matchLater)
        throw new ApiError(409, say('Bağlantı değişti. Kartı yeniden çekmeyin. Ödeme cihazı kaydını kontrol edin.', 'The connection changed. Do not charge the card again. Check the payment device records.'), 'POS_CARD_ROUTE_CHANGED');
      // Pencere açıldıktan sonra bağlantı kopabilir. Sadakat ödemesi kart gibi kuyruğa girmesin.
      if (viaQueue && method.kind === 'LOYALTY' && !dd.online) {
        throw new ApiError(0, say('Bağlantı yok. Puan kullanmak için bağlantı gelince yeniden deneyin.', 'No connection. Try again when connected to use points.'), 'OFFLINE');
      }
      if (viaQueue && (intent.mode === 'SPLIT' || intent.mode === 'ITEMS')) {
        throw new ApiError(409, say('Kalem ve kişi ödemesi için bağlantı ve eşitleme gerekli.', 'Paying by item or person needs a connection and sync.'), 'POS_QUEUE_PENDING');
      }
      if (viaQueue && !recordCard && !(hubCash ? dd.queue?.allowCash : offlineOk(method))) {
        if (!dd.online) throw new ApiError(0, say('Bağlantı gelince yeniden deneyin.', 'Try again when the connection is back.'), 'OFFLINE');
        throw new ApiError(409, say('Kuyruktaki işlemler gönderildikten sonra yeniden deneyin.', 'Try again after the queued operations are sent.'), 'POS_QUEUE_PENDING');
      }
      const cur = viaQueue && dd.view ? dd.view : dd.server;
      if (!cur) return null;
      if (!cardTaken && inconsistentService(cur)) throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
      if (repeatedPayment(cur)) throw new ApiError(409, cardWarning ?? say(CHECK_HISTORY, CHECK_HISTORY_EN), 'POS_PAYMENT_CHANGED');
      const before = new Set(cur.payments.map((p) => p.id));
      const cmd = {
        type: 'PAY' as const,
        paymentMethodId: method.id,
        amount: intent.amount,
        mode: intent.mode,
        ...(intent.lines?.length ? { lines: intent.lines } : {}),
        ...(intent.splitLabel ? { splitLabel: intent.splitLabel } : {}),
        ...extra,
        ...(extra.tip ? { tip: extra.tip } : {}),
      };
      if (!extra.tip) delete (cmd as { tip?: number }).tip;
      // POS-10b: kuyruğa yazılan ödeme tutarla (alınan nakit) ve cihazın gördüğü kalanla gider; sunucu başka tutar almaz.
      const queuedCmd = { ...cmd, mode: 'AMOUNT' as const, expectedRemaining: amountsOf(cur).remaining, ...(method.kind !== 'CASH' ? { matchLater: true } : {}) };
      const label = `${cur.number ? `#${cur.number}` : 'Adisyon'} · ${method.name} ${fmtMoney(intent.amount, dd.currency)}`;
      if (payLock.current) return null;
      payLock.current = true;
      setPaying(true);
      try {
        if (viaQueue) {
          const r = await dd.runPay!(queuedCmd as Extract<TicketCommand, { type: 'PAY' }>, { queue: true, cash: method.kind === 'CASH', label, force, ...(also ? { also } : {}) });
          setStep(null);
          setSpecial(null);
          if (!r.queued) {
            after(r.ticket, before, null, intent.amount, cur, undefined, cardWarning, false, undefined, also);
            return r.ticket;
          }
          const current = ref.current;
          if (!current.server || !sameSale(cur, current.server, current) || !sameSale(cur, r.ticket, current)) {
            current.notify({ severity: 'warning', text: cardTaken ? checkCard : say(CHECK_PAYMENT, CHECK_PAYMENT_EN), ...(cardTaken ? { sticky: true } : {}) });
            return null;
          }
          if (r.ticket.status === 'PAID') {
            closeAll();
            dd.onPaid(also ? { ...r.ticket, paidTogether: { name: also.name, amount: also.remaining } } : r.ticket);
          } else {
            const left = amountsOf(r.ticket).remaining;
            const saved = left
              ? say('Kuyruğa yazıldı: {method} {amount} alındı, kalan {left}. Bağlantı gelince sunucuya gönderilir.', 'Queued: {method} {amount} received, {left} remaining. It is sent when the connection is back.', { method: method.name, amount: fmtMoney(intent.amount, dd.currency), left: fmtMoney(left, dd.currency) })
              : say('Kuyruğa yazıldı: {method} {amount} alındı. Bağlantı gelince sunucuya gönderilir.', 'Queued: {method} {amount} received. It is sent when the connection is back.', { method: method.name, amount: fmtMoney(intent.amount, dd.currency) });
            const warning = r.ticket.localPrintWarning;
            // Hesap açık kaldığında verilecek para üstü bildirimde durur.
            const change = method.kind === 'CASH' ? Math.max(0, (extra.tendered ?? 0) - intent.amount - (extra.tip ?? 0)) : 0;
            const text = [saved, also ? alsoText(also) : '', change ? `${say('Para üstü', 'Change')} ${fmtMoney(change, dd.currency)}` : '', warning ? posPhrase(warning, tr) : ''].filter(Boolean).join(' ');
            dd.notify({ severity: warning ? 'warning' : 'success', text, ...(warning || change || also ? { sticky: true } : {}) });
          }
          return r.ticket;
        }
        const result = await approval.run<{ ticket: Ticket; queued?: boolean; paymentId?: string | null }>(
          async (a) => {
            checkRate();
            if ((currentButton && !currentButton()) || (a && !paymentScopeValid(cur, method, ref.current))) {
              throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
            }
            return dd.runPay
              ? dd.runPay({ ...cmd, ...(a ? { approval: a } : {}) } as Extract<TicketCommand, { type: 'PAY' }>, { queue: false, card: CARD_LATER_KINDS.has(method.kind), cashMethod: method.kind === 'CASH', cashFallback: method.kind === 'CASH' && !a && !extra.foreign && !packagePayment(dd), label })
              : { ticket: await dd.run({ ...cmd, ...(a ? { approval: a } : {}) } as TicketCommand) };
          },
          override?.label ?? `${method.name} · ${fmtMoney(intent.amount, dd.currency)}`,
          override?.request,
        );
        if (!result) return null;
        if (extra.giftCardNumber) {
          const rows = result.ticket.payments.filter(p => !before.has(p.id) &&
            (result.paymentId === undefined || p.id === result.paymentId));
          const row = rows[0];
          if (rows.length !== 1 || row.kind !== 'ACCOUNT' || row.provider !== 'GIFT_CARD' ||
              row.paymentMethodId !== method.id || row.status !== 'SUCCESS' || row.amount !== intent.amount) {
            closeAll();
            dd.notify({ severity: 'warning', sticky: true,
              text: say('Hediye kartı ödemesi doğrulanamadı. Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.', 'The gift card payment could not be confirmed. Do not take payment again. Check the payment history.') });
            return null;
          }
        }
        after(result.ticket, before, isTerminalMethod(method) ? { ticket: cur, method, intent, tip: extra.tip ?? 0 } : null, intent.amount, cur, result.paymentId, cardWarning, result.queued, capture);
        return result.ticket;
      } catch (err) {
        if (also && err instanceof ApiError && err.code === 'POS_PAY_TOGETHER_SAVED') {
          closeAll();
          const change = Math.max(0, (extra.tendered ?? 0) - intent.amount);
          dd.notify({ severity: 'warning', sticky: true,
            text: [payErrorText(err.cause, tr), alsoText(also), change ? `${say('Para üstü', 'Change')} ${fmtMoney(change, dd.currency)}` : ''].filter(Boolean).join(' ') });
          return null;
        }
        if (currentButton && !extra.giftCardNumber && err instanceof ApiError && err.status === 400 && err.code === 'POS_PAY_NOTE_REQUIRED') throw err;
        // Yalnız açık bir ret yeni onay isteyebilir. Belirsiz yanıtı ya da kart çekimini yineleme.
        if (err instanceof ApiError && err.status === 400 && err.code === 'POS_PAY_NOTE_REQUIRED' &&
            !cardTaken && paymentScopeValid(cur, method, ref.current)) {
          if (SPECIAL_KINDS.has(method.kind)) {
            setSpecial(prev => prev && 'method' in prev && prev.method.id === method.id && prev.ticket.id === cur.id
              ? { ...prev, reviewedNote: undefined, requireNote: true } : prev);
          } else {
            setStep(prev => prev ? { ...prev, requireNote: true } : {
              ...intent, method, ticket: cur, baseCurrency: dd.currency, tip: extra.tip ?? 0, remaining: amountsOf(cur).remaining, requireNote: true,
            });
          }
          dd.notify({ severity: 'warning', text: posPhrase(err.message, tr) });
          return null;
        }
        if (err instanceof ApiError && err.status === 422 && err.code === 'PACKAGE_MEMBER_REQUIRED' && dd.onPackageMemberRequired) {
          closeAll();
          if (cardTaken) dd.notify({ severity: 'warning', text: checkCard, sticky: true });
          if (ref.current.server?.id === cur.id && ref.current.cashierId === dd.cashierId) {
            dd.onPackageMemberRequired(cur.id);
          }
          return null;
        }
        if (err instanceof ApiError && err.code === 'POS_ORDER_TYPE_REQUIRED' && dd.onOrderTypeRequired) {
          closeAll();
          if (cardTaken) dd.notify({ severity: 'warning', text: checkCard, sticky: true });
          dd.onOrderTypeRequired();
          return null;
        }
        if (cardTaken && err instanceof ApiError && ['POS_PAY_CHANGED', 'POS_HUB_CARD_HELD'].includes(err.code ?? '')) {
          closeAll();
          dd.notify({ severity: 'warning', text: err.code === 'POS_PAY_CHANGED' ? checkCard : posPhrase(err.message, tr) + ' ' + checkCard, sticky: true });
          return null;
        }
        if (err instanceof ApiError && ['POS_PAY_REVIEW', 'POS_PAY_UNKNOWN', 'POS_PAYMENT_CHANGED', 'POS_PAYMENT_ABANDONED', 'POS_OP_APPLIED'].includes(err.code ?? '')) {
          closeAll();
          const reviewOpId = err.code === 'POS_PAY_UNKNOWN' ? (err.details as { reviewOpId?: unknown } | null)?.reviewOpId : undefined;
          dd.notify({ severity: 'warning', ...(typeof reviewOpId === 'string' ? { reviewOpId } : {}),
            text: !cardTaken ? posPhrase(err.message, tr) : err.code === 'POS_PAYMENT_CHANGED' ? checkCard : `${posPhrase(err.message, tr)} ${checkCard}`, ...(cardTaken || err.code === 'POS_PAYMENT_ABANDONED' || err.code === 'POS_OP_APPLIED' ? { sticky: true } : {}) });
          return null;
        }
        if ((err as { code?: string }).code === 'DRAWER_REQUIRED') dd.onDrawerStatus?.(false);
        if ((err as { code?: string }).code === 'DRAWER_REQUIRED' && onDrawer) {
          closeAll();
          onDrawer('cash');
          return null;
        }
        if (dd.onFatal(err)) {
          closeAll();
          return null;
        }
        // Ayırma uyarısında gelen adisyon yalnız bilgi amaçlıdır. Kararı ödeme penceresi verir.
        if (err instanceof ApiError && err.code === 'POS_HUB_PAY_BUSY') throw err;
        // Adisyon başka cihazda değişti ya da kapandı: pencereler kapanır, güncel hal ekranda.
        if (conflictTicket(err) && (err as { code?: string }).code !== 'TICKET_UNBALANCED' && (err as { code?: string }).code !== 'PAYMENT_PENDING') {
          setStep(null);
          setSpecial(null);
          // Pencere kapandı: ana kasanın yanıtı, kasiyer görüp kapatana kadar ekranda durur.
          const hub = err instanceof ApiError && err.code?.startsWith('POS_HUB_');
          dd.notify({ severity: 'warning', text: `${payErrorText(err, tr)}${cardTaken ? ` ${checkCard}` : ''}`, ...(hub || cardTaken ? { sticky: true } : {}) });
          return null;
        }
        throw err;
      } finally {
        payLock.current = false;
        setPaying(false);
      }
    },
    [approval, after, closeAll, onDrawer, tr, checkCardOf],
  );

  // Harici kart çekimi PAY isteğinden önce yapılabilir. Önce üye kaydını
  // doğrula. Eski adisyonun yanıtıyla yeni masada kart adımı başlatma.
  const checkPackageCard = useCallback((opened: Ticket, method: Method, proceed: () => void) => {
    const start = ref.current;
    if (!CARD_LATER_KINDS.has(method.kind)) return false;
    if (start.cardMenuPending) {
      void start.retryCardMenu?.();
      start.notify({ severity: 'warning', text: tr('Ürün bilgisi eksik. Menüyü yenileyin.', 'Missing product information. Refresh the menu.') });
      return true;
    }
    if (!start.packageSale) return false;
    if (membershipCheck.current) return true;
    const request = {};
    membershipCheck.current = request;
    drawerLock.current = true;
    setPaying(true);
    const finish = () => {
      if (membershipCheck.current !== request) return false;
      membershipCheck.current = null;
      drawerLock.current = false;
      setPaying(false);
      return true;
    };
    void start.api.productPackages(opened.id).then(result => {
      if (!finish()) return;
      const latest = ref.current;
      if (!result || latest.cardMenuPending || !latest.online || latest.queue?.active || latest.hubOutdated || latest.cashierId !== start.cashierId ||
          latest.currency !== start.currency || !paymentScopeValid(opened, method, latest)) {
        latest.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
        return;
      }
      if (!result.member?.id) {
        setScreen(false);
        leaveStage();
        latest.onPackageMemberRequired?.(opened.id);
        return;
      }
      proceed();
    }, err => {
      if (finish() && ref.current.server?.id === opened.id && !ref.current.onFatal(err)) {
        if (!screen) leaveStage();
        ref.current.notify({ severity: 'error', text: payErrorText(err, say) });
      }
    });
    return true;
  }, [leaveStage, screen, tr]);

  const needsMember = useCallback((ticket: Ticket) => {
    const current = ref.current;
    if (!ticket.requiresPackageMember || current.queue?.active || !current.online || !current.onPackageMemberRequired) return false;
    setScreen(false);
    leaveStage();
    current.onPackageMemberRequired(ticket.id);
    return true;
  }, [leaveStage]);

  /** Yöntem seçildi (hızlı düğme, F-tuşu ya da ödeme ekranı). */
  const choose = useCallback(
    (m: Method, intent: PayIntent, tip = 0, opts: { oneTouch?: boolean } = {}) => {
      if (payLock.current || drawerLock.current) return;
      const opened = cur();
      if (!opened) return;
      tried.current = false;
      // İstemci engeli: tutar kalandan fazla olamaz (sunucu da 422 verir).
      if (intent.amount > amounts.remaining) return ref.current.notify({ severity: 'error', text: say('Tutar kalandan fazla olamaz (kalan {amount}).', 'The amount cannot exceed what is left ({amount}).', { amount: fmtMoney(amounts.remaining, ref.current.currency) }) });
      if (packagePaused) return ref.current.notify({ severity: 'warning', text: packageWarning });
      // POS-10b: kuyruk kipinde yalnız nakit (ve ayarla kart "sonra eşle"); hep pencereyle (para üstü / eşleme uyarısı).
      if (ref.current.queue?.active) {
        if (!offlineOk(m)) return ref.current.notify({ severity: 'warning', text: m.kind === 'CASH' && ref.current.queue.cashBlock ? ref.current.queue.cashBlock : say('İnternet gerekli: {method} ile ödeme bağlantı gelince alınır. Çevrimdışıyken yalnız nakit alınır.', 'Internet required: {method} payments resume when connected. Only cash is accepted offline.', { method: m.name }) });
        if (intent.mode === 'ITEMS' || intent.mode === 'SPLIT') return ref.current.notify({ severity: 'warning', text: say('İnternet gerekli: kalem ve kişi bölme bağlantı gelince yapılır. Çevrimdışıyken tutarla nakit alınır.', 'Internet required: splitting by item or person resumes when connected. Offline, take cash by amount.') });
        return setStep({ ticket: opened, baseCurrency: ref.current.currency, method: m, amount: intent.amount, mode: 'AMOUNT', remaining: amounts.remaining, tip, offline: true, matchLater: m.kind !== 'CASH' });
      }
      if (needsMember(opened)) return;
      if (SPECIAL_KINDS.has(m.kind)) {
        const ticket = ref.current.server;
        if (!ticket) return;
        if (m.kind === 'UNPAID') return setSpecial({ kind: 'unpaid', ticket, method: m, intent });
        if (m.kind === 'ACCOUNT' && m.provider === 'GIFT_CARD') {
          const cashier = ref.current.cashierId;
          if (!cashier || !ref.current.online) return ref.current.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
          return setSpecial({ kind: 'gift', currency: ref.current.currency, cashier, ticket, method: m, intent });
        }
        if (m.kind === 'ACCOUNT') return setSpecial({ kind: 'account', currency: ref.current.currency, ticket, method: m, intent });
        if (m.kind === 'STAFF_POINTS') return setSpecial({ kind: 'staff', ticket, method: m });
        if (m.kind === 'LOYALTY') return setSpecial({ kind: 'loyalty', ticket, method: m, intent });
        return;
      }
      const base = { method: m, baseCurrency: ref.current.currency, amount: intent.amount, mode: intent.mode, lines: intent.lines, splitLabel: intent.splitLabel, remaining: amounts.remaining, tip };
      const proceed = () => {
        if ((m.kind === 'CASH' && base.baseCurrency !== ref.current.currency) || !paymentScopeValid(opened, m, ref.current)) {
          ref.current.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
          return;
        }
        // Kasa sorgusu sırasında sınır değişebilir. Hızlı ödeme de son kararı görmeli.
        const latest = ref.current;
        const budget = m.kind === 'CASH' && cashRoom(cur(), latest.ops?.cashLimit, latest.online);
        if (usesCashStep(m) || (budget && intent.amount > budget.remaining)) return setStep({ ...base, ticket: opened });
        const deps = ref.current;
        if (isExternalCard(m) && (deps.queue?.hubCash || deps.queue?.onlineHold || deps.queue?.cardCheckPending || deps.queue?.shared) && deps.prepareExternal) {
          payLock.current = true;
          setPaying(true);
          const request: { release?: () => void } = {};
          openingCard.current = request;
          void deps.prepareExternal(m.id, intent.amount, opened, { ...intent, tip }).then(() => {
            if (openingCard.current !== request) {
              deps.cancelExternal?.();
              return;
            }
            if (!paymentScopeValid(opened, m, ref.current)) {
              openingCard.current = null;
              deps.cancelExternal?.();
              deps.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
              return;
            }
            request.release = () => deps.cancelExternal?.();
            setStep({ ...base, ticket: opened, confirm: s.confirmPayment, reserved: true });
          }).catch(err => {
            if (openingCard.current !== request) return;
            openingCard.current = null;
            deps.notify({ severity: 'warning', sticky: true, text: payErrorText(err, say) });
          })
            .finally(() => { payLock.current = false; setPaying(false); });
          return;
        }
        if (isExternalCard(m) || s.confirmPayment || !opts.oneTouch) return setStep({ ...base, ticket: opened, confirm: s.confirmPayment });
        void pay(m, intent, tip ? { tip } : {}).catch((err) => ref.current.notify({ severity: 'error', text: payErrorText(err, say) }));
      };
      if (checkPackageCard(opened, m, () => {
        proceed();
        if (!opts.oneTouch || s.confirmPayment) beginStage();
      })) return;
      if (m.kind === 'CASH' && onDrawer && ref.current.api.drawer) {
        drawerLock.current = true;
        const ticket = ref.current.server?.id;
        void ref.current.api.drawer.get<{ open: boolean }>('/drawers/status').then(({ open }) => {
          ref.current.onDrawerStatus?.(open);
          if (ref.current.server?.id !== ticket) return;
          if (open) proceed();
          else { closeAll(); onDrawer('cash'); }
        }).catch(err => {
          // POS-10b: kasa sorusu yolda kaldı (bağlantı o an koptu): kasa son bilinen haliyle açıksa nakit alınır, ödeme kuyruğa düşer.
          if (ref.current.server?.id !== ticket) return;
          const status = (err as { status?: number })?.status;
          const lost = err instanceof TypeError || status === 0 || status === 502 || status === 503 || status === 504;
          if (lost && ref.current.queue?.allowCash && ref.current.runPay) return proceed();
          ref.current.notify({ severity: 'error', text: payErrorText(err, say) });
        }).finally(() => { drawerLock.current = false; });
        return;
      }
      proceed();
    },
    [amounts.remaining, s.confirmPayment, pay, closeAll, onDrawer, checkPackageCard, beginStage, needsMember, packagePaused, packageWarning],
  );

  /** Tutarın kaynağı: kuyruk kipinde iyimser görünüm. */
  const cur = (): Ticket | null => (ref.current.queue?.active && ref.current.view ? ref.current.view : ref.current.server);
  const fullIntent = (): PayIntent => ({ mode: 'FULL', amount: amountsOf(cur()).remaining });

  /** Hızlı ödeme: kalanın tamamı. Adisyon yüklenmeden ya da kalan 0 iken tetiklenmez. */
  const quick = useCallback(
    (m: Method | undefined, viaKey = false) => {
      const dd = ref.current;
      if (!m || dd.busy || paying) return;
      if (blocked) {
        if (cur()?.lines.length && dd.payAllowed) dd.notify({ severity: 'warning', text: blocked });
        return;
      }
      if (amountsOf(cur()).remaining <= 0) return;
      const st = states.find((x) => x.method.id === m.id);
      if (!st) return;
      if (st.disabled) return dd.notify({ severity: 'warning', text: st.disabled });
      // Hızlı tahsilat da onay, nakit ve özel yöntem denetimlerinden geçer.
      // Ayarsız eski terminalde nakit hesaplayıcısız alınır, kart onay ister.
      const oneTouch = !m.askConfirm && (!m.noteMode || m.noteMode === 'NONE') &&
        (payDirectly(m, dd.settings?.confirmPayment ?? true) || (viaKey && m.fastPayment !== undefined));
      if (dd.server && needsMember(dd.server)) return;
      choose(m, fullIntent(), 0, { oneTouch });
      const dialog = !oneTouch || s.confirmPayment || usesCashStep(m) || SPECIAL_KINDS.has(m.kind);
      // Ana kasaya bağlıyken aşama bildirimi ödeme yolunu kuyruğa
      // çevirebilir. Kart ayırması zaten diğer kasaları koruyor.
      if (dialog && !membershipCheck.current && !(dd.cardMenuPending && !dd.queue?.active && CARD_LATER_KINDS.has(m.kind))) beginStage();
    },
    [paying, blocked, states, choose, s.confirmPayment, beginStage, needsMember],
  );

  const openScreen = useCallback((split = false) => {
    const dd = ref.current;
    if (!dd.server || !dd.payAllowed) return;
    if (blocked && dd.server.status === 'OPEN' && dd.server.lines.length) return dd.notify({ severity: 'warning', text: blocked });
    if (dd.queue?.active || !dd.online) {
      if (split && offlineSplit) setCashSplitOpen(true);
      return;
    }
    setStartSplit(split);
    setScreen(true);
    beginStage();
  }, [blocked, offlineSplit, beginStage]);

  const closeScreen = useCallback(() => {
    cancelMemberCheck();
    setScreen(false);
    leaveStage();
  }, [cancelMemberCheck, leaveStage]);

  // Özel ödeme düğmesi: ödeme ekranında doğrudan, satış ekranında önce o ekran açılıp aynı yoldan başlar.
  const shownButtons = d.online && !queued && !d.queue?.hubCash ? shownPayButtons(d.settings?.payButtons, d.ops) : undefined;
  const buttonState = (button: PayButton) => {
    const id = button.steps.find(x => x.type === 'PAY')?.paymentMethodId;
    const state = states.find(x => x.method.id === id);
    return state && buttonMethod(state.method, button.steps.some(x => x.type === 'DRAWER')) ? state : undefined;
  };
  const runButton = (button: PayButton, method: Method) => {
    if (!t || blocked || choice || paying || payLock.current || drawerLock.current || !screen || d.busy ||
        !d.online || queued || d.queue?.hubCash || t.split || !buttonMethod(method, button.steps.some(x => x.type === 'DRAWER')) || !paymentScopeValid(t, method, d)) return;
    if (needsMember(t)) return;
    const proceed = () => setChoice({ ticket: t, method, button, currency: d.currency, cashier: d.cashierId });
    if (!checkPackageCard(t, method, proceed)) proceed();
  };
  const [starting, setStarting] = useState<{ button: string; ticketId: string; cashier?: string; currency?: string } | null>(null);
  // Bağlantı yokken düğmeler yerinde kalır, satış ekranı onları kapatır.
  const ticketButtons = (shownPayButtons(d.settings?.payButtons, d.ops) ?? []).filter(b => b.onTicket).flatMap(button => {
    const state = buttonState(button);
    return state ? [{ button, disabled: state.disabled ?? (t?.split ? tr('Bölünen hesapta kullanılamaz.', 'Not available on a split bill.') : null) }] : [];
  });
  const startButton = (button: PayButton) => {
    if (!t || starting || choice || screen || d.busy || paying) return;
    openScreen();
    if (!blocked) setStarting({ button: JSON.stringify(button), ticketId: t.id, cashier: d.cashierId, currency: d.currency });
  };
  useEffect(() => {
    if (!starting) return;
    // Masayı ödeme durumuna alan işlem gönderilirken kuyruk bir an etkin görünür ve düğmeler kapanır; sonucu beklenir.
    if (screen && queued && d.online && !d.queue?.hubCash && (d.busy || (stage.current && !stage.current.result)) &&
        t?.id === starting.ticketId && d.cashierId === starting.cashier && d.currency === starting.currency) return;
    const button = shownButtons?.find(b => b.onTicket && JSON.stringify(b) === starting.button);
    const state = button && buttonState(button);
    if (!screen || !button || !state || state.disabled || blocked || !t || t.id !== starting.ticketId || amounts.pending || amounts.remaining <= 0 ||
        d.cashierId !== starting.cashier || d.currency !== starting.currency) {
      setStarting(null);
      return;
    }
    // Masa ödeme durumuna geçerken adisyonun sürümü değişir; adımlar ondan sonra başlar.
    if (d.busy || (stage.current && !stage.current.result)) return;
    setStarting(null);
    runButton(button, state.method);
  });

  const cancelStep = useCallback(() => {
    if (step?.reserved && !payLock.current) ref.current.cancelExternal?.(tried.current);
    setStep(null);
    if (!screen && step && !payLock.current) leaveStage();
  }, [screen, step, leaveStage]);

  const restartCash = () => {
    const dd = ref.current;
    if (!step || !dd.server || !canResumeCash(step, dd)) return;
    const remaining = amountsOf(dd.server).remaining;
    setStep({ method: step.method, baseCurrency: dd.currency, ticket: dd.server, amount: remaining, remaining, mode: 'AMOUNT', tip: 0 });
  };

  /** Çekilmiş tutarla yeni kayıt penceresi açar; karttan para çekmez. */
  const recordCard = () => {
    const dd = ref.current;
    if (!step || tried.current || !canRecordCard(step, dd)) return;
    const queuedNow = !!dd.queue?.active;
    const ticket = (queuedNow && dd.view ? dd.view : dd.server)!;
    setStep({ reserved: step.reserved, method: step.method, ticket, amount: step.amount, remaining: amountsOf(ticket).remaining, mode: 'AMOUNT', tip: 0,
      ...(step.matchLater ? { matchLater: true, ...(queuedNow ? { offline: true } : { recordedOffline: true }) } : { confirm: s.confirmPayment }) });
  };
  const cardStep = !!step && (!!step.matchLater || isExternalCard(step.method));
  const recordable = !!step?.expired && cardStep && !tried.current && canRecordCard(step, d);

  const confirmStep = useCallback(
    async (r: PayConfirm) => {
      if (!step || waitingItems) return;
      if (step.matchLater && (!ref.current.runPay || !ref.current.queue?.cardLater ||
          (!step.recordedOffline && !ref.current.queue.active))) {
        throw new ApiError(409, checkCardOf(step.method), 'POS_CARD_ROUTE_CHANGED');
      }
      if (step.expired || currencyChanged(step, ref.current) || (r.tip && tipAuthorizationRequired(step.method) && !paySettings(ref.current.settings).tipsEnabled) ||
          !paymentScopeValid(step.ticket, step.method, ref.current)) {
        throw new ApiError(409, step.matchLater || isExternalCard(step.method) ? checkCardOf(step.method) : say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
      }
      if (step.reserved && tried.current) return;
      tried.current = true;
      try {
        await pay(step.method, { mode: r.mode, amount: r.amount, splitLabel: r.mode === 'SPLIT' ? step.splitLabel : undefined, lines: r.mode === 'ITEMS' || r.mode === 'SPLIT' ? step.lines : undefined }, { ...(r.tendered !== undefined ? { tendered: r.tendered } : {}), ...(r.tip ? { tip: r.tip } : {}),
          ...(r.foreign ? { foreign: r.foreign } : {}),
          ...(r.note ? { note: r.note } : {}),
          ...(step.matchLater ? { matchLater: true } : isExternalCard(step.method) ? { externalCardConfirmed: true } : {}),
        }, undefined, !!r.force);
      } catch (err) {
        if (r.foreign && ['POS_CURRENCY_RATE_CHANGED', 'POS_CURRENCY_CLOSED'].includes(errorCode(err) ?? '')) {
          void ref.current.refreshRates?.().catch(() => undefined);
        }
        throw err;
      } finally {
        if (step.reserved) {
          ref.current.cancelExternal?.(true);
          setStep(current => current === step ? null : current);
        }
      }
    },
    [step, pay, waitingItems, checkCardOf],
  );

  // ---- Bölme, kapatma ----
  const runCmd = useCallback(async (cmd: TicketCommand) => {
    const dd = ref.current;
    try {
      return await dd.run(cmd);
    } catch (err) {
      if (dd.onFatal(err)) return null;
      throw new Error(payErrorText(err, say));
    }
  }, []);

  const setSplit = useCallback(
    async (parts: number | null) => {
      const cur = ref.current.server;
      if (!cur) return;
      if (parts === null && !cur.split) return;
      await runCmd({ type: 'SET_SPLIT', split: parts === null ? null : { mode: 'EQUAL', parts } });
    },
    [runCmd],
  );
  const setGroups = useCallback(
    async (groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null) => {
      await runCmd({ type: 'SET_SPLIT', split: groups ? { mode: 'ITEMS', groups } : null });
    },
    [runCmd],
  );
  const closeTicket = useCallback(async () => {
    const opened = ref.current.server;
    if (!opened) return;
    if (repeatedPayment(opened)) throw new ApiError(409, say(CHECK_HISTORY, CHECK_HISTORY_EN), 'POS_PAYMENT_CHANGED');
    const res = await runCmd({ type: 'CLOSE' });
    if (res?.status === 'PAID') {
      const current = ref.current.server;
      if (!current || current.id !== opened.id || res.id !== opened.id ||
          stalePaymentResult(res, opened) || stalePaymentResult(res, current)) {
        ref.current.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
        return;
      }
      closeAll();
      ref.current.onPaid(res);
    }
  }, [runCmd, closeAll]);

  const reasonsOps = d.ops as unknown as { reasons?: Record<string, { name: string }[] | undefined> } | null;
  const hint = (has: boolean) => (has ? null : tr('Yetkiniz yok: yönetici onayı gerekir.', 'You do not have permission: manager approval is required.'));

  // ---- Katman ----
  const waitPayment = t && wait ? t.payments.find((p) => p.id === wait.paymentId) : null;
  // Adisyon değiştiyse (başka adisyona geçildi) bekleme penceresi kendiliğinden düşer.
  const waitOn = !!waitPayment;
  // A payment name can change or be reused. Never infer a card retry from
  // display order, and never convert a split or item payment into an amount.
  const retry = wait?.retry;
  const retryMethod = retry && states.find(({ method, disabled }) =>
    !disabled && method.id === retry.method.id && method.kind === waitPayment?.kind &&
    method.terminalType === retry.method.terminalType && method.terminalAvailable !== false && isTerminalMethod(method) &&
    (!retry.tip || (s.tipsEnabled && method.allowTip && exceededTipLimit(method, retry.intent.amount, retry.tip) === null)) && method.id === waitPayment.paymentMethodId
  )?.method;
  const canRetry = retry && retryMethod && !blocked && !d.busy && !paying && d.online && !queued &&
    waitPayment?.status === 'FAILED' && retry.intent.mode === waitPayment.mode &&
    retry.intent.amount === waitPayment.amount && retry.tip === (waitPayment.tip ?? 0) &&
    // Bekleyen işlem reddedilince sürüm değişir. Tutar aynı kalsa da yeni adisyon içeriğine eski onayı taşıma.
    t && sameSale(retry.ticket, t, d) && sameItems(retry.ticket, t, d.resolveLine) &&
    retry.ticket.total === t.total && retry.ticket.paidTotal === t.paidTotal &&
    retry.intent.amount > 0 && retry.intent.amount <= amounts.remaining &&
    (retry.intent.mode !== 'FULL' || retry.intent.amount === amounts.remaining);

  let specialLayer: ReactNode = null;
  const sp = staleSpecial ? null : special;
  const note = sp && 'method' in sp && sp.reviewedNote ? { note: sp.reviewedNote } : {};
  if (sp && 'method' in sp && sp.reviewedNote === undefined &&
      (sp.requireNote || sp.method.askConfirm || (sp.method.noteMode && sp.method.noteMode !== 'NONE'))) {
    specialLayer = <SpecialReview key={JSON.stringify([sp.ticket.id, sp.method.id])} method={sp.requireNote ? { ...sp.method, noteMode: 'REQUIRED' } : sp.method}
      onClose={() => { setSpecial(null); if (!screen) leaveStage(); }}
      onContinue={reviewedNote => setSpecial({ ...sp, reviewedNote })}/>;
  } else if (sp?.kind === 'unpaid') {
    specialLayer = (
      <UnpaidDialog
        amount={sp.intent.amount}
        name={sp.method.name}
        reasons={reasonsFor(reasonsOps, 'UNPAID')}
        onClose={() => setSpecial(null)}
        onPay={async (v) => {
          await pay(sp.method, sp.intent, { ...note, reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}) });
        }}
      />
    );
  } else if (sp?.kind === 'gift') {
    specialLayer = <GiftCardPay key={JSON.stringify([sp.ticket.id, sp.cashier, sp.method.id, sp.intent])}
      api={d.api} amount={sp.intent.amount} currency={sp.currency} onFatal={d.onFatal} onClose={() => setSpecial(null)}
      onPay={async (giftCardNumber, giftCardCode) => {
        const valid = () => {
          const current = ref.current;
          return current.currency === sp.currency && current.cashierId === sp.cashier && current.online && !current.queue?.active &&
            paymentScopeValid(sp.ticket, sp.method, current);
        };
        if (!valid()) throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN), 'POS_PAYMENT_CHANGED');
        await pay(sp.method, sp.intent, { ...note, giftCardNumber, ...(giftCardCode ? { giftCardCode } : {}) },
          undefined, false, undefined, valid);
      }} />;
  } else if (sp?.kind === 'account') {
    specialLayer = (
      <AccountPicker
        currency={sp.currency}
        key={JSON.stringify([t?.id, sp.intent])}
        api={d.api}
        amount={sp.intent.amount}
        onClose={() => setSpecial(null)}
        onPick={async (acc, override) => {
          await pay(sp.method, sp.intent, { ...note, partyId: acc.id }, override ? {
            label: `${acc.name} · ${fmtMoney(sp.intent.amount, sp.currency)}`,
            request: APPROVAL('ACCOUNT_LIMIT', say('Cari limit aşımı', 'Account limit exceeded'), sp.intent.amount),
          } : undefined);
        }}
        ticketId={t?.id ?? null}
        onCorporate={async (r, code, payAmount, override) => {
          // Şirket payı ödeme tutarından azsa yalnız şirket payı yazılır; kalan adisyonda açık kalır.
          const intent: PayIntent = payAmount >= sp.intent.amount ? sp.intent : { mode: 'AMOUNT', amount: payAmount };
          await pay(sp.method, intent, { ...note, partyId: r.partyId, employeeCode: code }, override ? {
            label: `${r.company.title} · ${r.employee.fullName} · ${fmtMoney(payAmount, sp.currency)}`,
            request: APPROVAL('ACCOUNT_LIMIT', say('Anlaşmalı şirket limit aşımı', 'Company limit exceeded'), payAmount),
          } : undefined);
        }}
      />
    );
  } else if (sp?.kind === 'loyalty' && t?.id === sp.ticket.id) {
    const split = sp.ticket.split;
    const selected = sp.intent.mode === 'ITEMS' ? sp.intent.lines ?? []
      : sp.intent.mode === 'SPLIT' && sp.intent.splitLabel && split?.mode === 'ITEMS'
        ? split.groups.find(g => !g.paid && g.label === sp.intent.splitLabel)?.lines ?? [] : undefined;
    const lp = (t as unknown as { loyalty?: { available?: number } } | null)?.loyalty;
    specialLayer = (
      <LoyaltyPay
        ticketId={sp.ticket.id}
        selectedLineIds={selected?.map(l => l.lineId)}
        customer={t?.customerLabel ?? null}
        amount={sp.intent.amount}
        available={typeof lp?.available === 'number' ? lp.available : null}
        loadQuote={() => d.api.loyaltyQuote(sp.ticket.id)}
        onClose={() => setSpecial(null)}
        onPay={async (v) => {
          if (v.lineId) {
            if (selected && !selected.some(l => l.lineId === v.lineId)) throw new ApiError(409, say(CHECK_PAYMENT, CHECK_PAYMENT_EN));
            await pay(sp.method, { mode: 'ITEMS', amount: v.amount, lines: [{ lineId: v.lineId, quantity: 1 }] }, v.loyaltyCode ? { ...note, loyaltyCode: v.loyaltyCode } : note);
            return;
          }
          const mode: PayMode = v.amount === amounts.remaining ? 'FULL' : sp.intent.mode === 'ITEMS' && v.amount === sp.intent.amount ? 'ITEMS' : 'AMOUNT';
          await pay(sp.method, { mode, amount: v.amount, lines: mode === 'ITEMS' ? sp.intent.lines : undefined }, v.loyaltyCode ? { ...note, loyaltyCode: v.loyaltyCode } : note);
        }}
      />
    );
  } else if (sp?.kind === 'staff' && t) {
    specialLayer = (
      <StaffPurchase hasPaymentNote={!!sp.reviewedNote}
        onPending={setStaffPending}
        api={d.api}
        ticket={sp.ticket}
        staff={d.staff}
        onClose={() => setSpecial(null)}
        onTicket={(res) => {
          const active = ref.current.server;
          if (res.id !== sp.ticket.id || active?.id !== sp.ticket.id || !ref.current.payAllowed || ref.current.readOnly ||
              stalePaymentResult(res, active) || stalePaymentResult(res, sp.ticket)) {
            setSpecial(null);
            ref.current.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
            return;
          }
          ref.current.adopt(res);
          setSpecial(null);
          if (res.status === 'PAID') {
            closeAll();
            ref.current.onPaid(res);
          } else ref.current.notify({ severity: 'success', text: say('Personel puanıyla ödendi.', 'Paid with staff points.') });
        }}
        onPayPin={async (v) => {
          const amount = selectionTotal(t.lines, new Map(v.lines.map((x) => [x.lineId, x.quantity])));
          await pay(sp.method, { mode: 'ITEMS', amount, lines: v.lines }, { ...note, staffMembershipId: v.staffMembershipId, staffPin: v.staffPin });
        }}
      />
    );
  } else if (sp?.kind === 'restore') {
    specialLayer = <RestorePayment payment={sp.payment} currency={sp.currency} cancel={() => setSpecial(null)} submit={async () => {
      if (restoring.current) return;
      const current = ref.current;
      if (!isCurrent(sp) || current.busy || payLock.current) { setSpecial(null); return; }
      restoring.current = sp;
      try {
        const result = await current.run({ type: 'PAYMENT_RESTORE', paymentId: sp.payment.id });
        const dd = ref.current;
        if (restoring.current !== sp) return;
        if (dd.currency !== sp.currency || !dd.server || stalePaymentResult(result, dd.server) || !restored(sp.ticket, sp.payment, result)) {
          throw new Error(say(CHECK_PAYMENT, CHECK_PAYMENT_EN));
        }
        const notice: Notice = { severity: 'success', text: tr('Silinen ödeme geri alındı. Yeniden tahsilat yapmayın.', 'Payment restored. Do not collect it again.') };
        if (result.status === 'PAID') {
          closeAll();
          if (dd.onRestored) return dd.onRestored(result, notice);
          dd.onPaid(result);
        }
        dd.notify(notice);
      } catch (err) {
        const dd = ref.current;
        if (restoring.current === sp && !dd.onFatal(err)) {
          dd.notify({ severity: 'warning', sticky: true, text: err instanceof ApiError && err.status >= 400 && err.status < 500
            ? posPhrase(err.message, tr) : say(CHECK_PAYMENT, CHECK_PAYMENT_EN) });
        }
      } finally {
        if (restoring.current === sp) {
          restoring.current = null;
          setSpecial(prev => prev === sp ? null : prev);
        }
      }
    }} />;
  } else if (sp?.kind === 'void') {
    const p = sp.payment;
    specialLayer = (
      <ReasonPrompt
        title={`${tr('Ödemeyi sil', 'Delete payment')}: ${p.name} · ${fmtMoney(p.amount, sp.currency)}`}
        subtitle={p.cardLast4 || p.authCode ? tr('Kart ödemesi cihazda iptal edilir; iptal onaylanınca silinir.', 'The card payment is voided on the device and deleted once the void is confirmed.') : tr('Silinen ödeme kayıtta "silindi" olarak kalır, toplamlara girmez.', 'The deleted payment stays in the history as deleted and is not counted in totals.')}
        reasons={reasonsFor(reasonsOps, 'PAYMENT_VOID')}
        effect={{ currency: sp.currency, label: tr('Silinecek tutar', 'Amount to delete'), amount: p.amount + (p.tip ?? 0) }}
        confirmLabel={tr('Ödemeyi sil', 'Delete payment')}
        danger
        hint={hint(can.paymentVoid)}
        onClose={() => setSpecial(null)}
        onSubmit={async (v) => {
          const dd = ref.current;
          const cmd: TicketCommand = { type: 'PAYMENT_VOID', paymentId: p.id, reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}) };
          const res = await approval.run(a => {
            checkCorrection(sp);
            return ref.current.run({ ...cmd, ...(a ? { approval: a } : {}) });
          }, `${p.name} · ${fmtMoney(p.amount, sp.currency)} silme`, undefined,
            dd.server ? { ticket: dd.server, cmd, valid: () => isCurrent(sp), sent: () => {
              setSpecial(null);
              dd.notify({ severity: 'info', text: say('Talep gönderildi. Sonucu Onaylar bölümünde izleyebilirsiniz.', 'Request sent. Follow the result under Approvals.') });
            } } : undefined);
          if (!res) return;
          setSpecial(null);
          const now = res.payments.find((x) => x.id === p.id);
          dd.notify({ severity: 'success', text: now && paymentStatus(now) === 'PENDING_DEVICE_VOID' ? say('Ödeme silindi; cihazda iptal bekleniyor.', 'Payment deleted; waiting for the void on the device.') : say('{payment} silindi.', '{payment} deleted.', { payment: `${p.name} ${fmtMoney(p.amount, sp.currency)}` }) });
        }}
      />
    );
  } else if (sp?.kind === 'return') {
    const p = sp.payment;
    specialLayer = (
      <ReasonPrompt
        title={`${tr('Ödemeyi iade et', 'Refund payment')}: ${p.name} · ${fmtMoney(p.amount, sp.currency)}`}
        subtitle={returnHint(p, tr)}
        reasons={reasonsFor(reasonsOps, 'REFUND')}
        effect={{ currency: sp.currency, label: tr('İade edilecek tutar', 'Amount to refund'), amount: p.amount }}
        confirmLabel={tr('İade et', 'Refund')}
        danger
        hint={hint(can.refund)}
        onClose={() => setSpecial(null)}
        onSubmit={async (v) => {
          const dd = ref.current;
          const cmd: TicketCommand = { type: 'PAYMENT_RETURN', paymentId: p.id, reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}) };
          const res = await approval.run(a => {
            checkCorrection(sp);
            return ref.current.run({ ...cmd, ...(a ? { approval: a } : {}) });
          }, `${p.name} · ${fmtMoney(p.amount, sp.currency)} iade`, undefined,
            dd.server ? { ticket: dd.server, cmd, valid: () => isCurrent(sp), sent: () => {
              setSpecial(null);
              dd.notify({ severity: 'info', text: say('Talep gönderildi. Sonucu Onaylar bölümünde izleyebilirsiniz.', 'Request sent. Follow the result under Approvals.') });
            } } : undefined);
          if (!res) return;
          setSpecial(null);
          dd.notify({ severity: 'success', text: say('{payment} iade edildi.', '{payment} refunded.', { payment: `${p.name} ${fmtMoney(p.amount, sp.currency)}` }) });
        }}
      />
    );
  } else if (sp?.kind === 'edit') {
    const p = sp.payment;
    specialLayer = <EditPaymentDialog currency={sp.currency} payment={p} methods={d.methods} reasons={reasonsFor(reasonsOps, 'PAYMENT_EDIT')} hint={hint(can.paymentEdit)} onClose={() => setSpecial(null)} onSubmit={async (methodId, v) => {
      const dd = ref.current;
      const cmd: TicketCommand = { type: 'PAYMENT_EDIT', paymentId: p.id, paymentMethodId: methodId, reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}) };
      const res = await approval.run(a => {
        checkCorrection(sp);
        return ref.current.run({ ...cmd, ...(a ? { approval: a } : {}) });
      }, `${p.name} → ${say('yöntem düzeltme', 'method correction')}`, undefined,
        dd.server ? { ticket: dd.server, cmd, valid: () => isCurrent(sp), sent: () => {
          setSpecial(null);
          dd.notify({ severity: 'info', text: say('Talep gönderildi. Sonucu Onaylar bölümünde izleyebilirsiniz.', 'Request sent. Follow the result under Approvals.') });
        } } : undefined);
      if (!res) return;
      setSpecial(null);
      dd.notify({ severity: 'success', text: say('Ödeme yöntemi düzeltildi.', 'Payment method corrected.') });
    }} />;
  } else if (sp?.kind === 'refund' || sp?.kind === 'reopen') {
    specialLayer = <ClosedTicketAction action={sp} api={d.api} retryDelays={d.retryDelays} ops={d.ops} can={can}
      onClose={() => setSpecial(null)} onRefunded={d.onRefunded} onRequested={d.onRequested} onReopened={d.onReopened} notify={d.notify} />;
  }

  // Pencereler portalda olsa da tıklama React ağacında bu katmandan geçer.
  // Kapanan onayın altındaki tuşa düşen ikinci dokunuş tutarı değiştirmesin.
  const answerTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const layer = (
    <div style={{ display: 'contents' }} onClickCapture={event => {
      if (!event.detail) return; // Klavye ve yardımcı teknolojiyle etkinleştirme.
      const { clientX: x, clientY: y, timeStamp: at } = event;
      const last = answerTap.current;
      if (last && at >= last.at && at - last.at < 400 && Math.hypot(x - last.x, y - last.y) <= 32) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      answerTap.current = event.target instanceof Element && event.target.closest('[data-payment-answer] button')
        ? { x, y, at } : null;
    }}>
      {togetherOpen && <OfflineTogether ticket={t} name={d.together?.name ?? ''} methods={splitCash} cashRoom={room} available={offlineSplit && !!d.together}
        busy={paying || d.busy} load={() => ref.current.together?.load() ?? Promise.resolve([])} onClose={() => setTogetherOpen(false)}
        onPay={async (method, row, tendered, remaining, note) => {
          const dd = ref.current;
          const seen = dd.view ?? dd.server;
          if (!offlineSplit || !dd.together || !dd.queue?.active || !dd.queue.allowCash || dd.readOnly || !dd.payAllowed || dd.busy ||
              !seen || seen.id !== t?.id || seen.status !== 'OPEN' || amountsOf(seen).remaining !== remaining || !splitCash.some(m => m.id === method.id) ||
              !Number.isSafeInteger(tendered) || tendered < remaining + row.remaining) {
            throw new ApiError(409, say('Kalan tutarı ve kasayı kontrol edin. Ödeme alınmadı.', 'Check the remaining amount and the till. No payment was taken.'), 'POS_PAY_CHANGED');
          }
          // Para üstünün tamamı ekrandaki hesaba yazılır; öteki hesaba tam kalanı.
          const paid = await pay(method, { amount: remaining, mode: 'AMOUNT' }, { tendered: tendered - row.remaining, ...(note ? { note } : {}) },
            undefined, false, undefined, undefined, { ticketId: row.ticketId, remaining: row.remaining, version: row.version, name: row.name });
// Hesap açık kaldıysa aynı bilgi ödeme bildiriminin içindedir; ikinci bildirim onu silmesin.
          if (paid?.status === 'PAID') dd.notify({ severity: 'success', sticky: true, text: alsoText(row) });
          return paid;
        }} />}
      {cashSplitOpen && <OfflineSplit onTogether={d.together ? () => { setCashSplitOpen(false); setTogetherOpen(true); } : undefined} lineImage={d.lineImage} resolveLine={d.resolveLine} cashRoom={room} ticket={t} methods={splitCash} available={offlineSplit}
        shared={!!d.queue?.shared} busy={paying || d.busy} onClose={summary => {
          setCashSplitOpen(false);
          if (summary) ref.current.notify({ severity: 'info', text: summary });
        }}
        onPay={async (method, amount, tendered, remaining, note) => {
          const dd = ref.current;
          const seen = dd.view ?? dd.server;
          if (!offlineSplit || !dd.queue?.active || !dd.queue.allowCash || !dd.runPay || dd.readOnly ||
              !dd.payAllowed || dd.busy || !seen || seen.id !== t?.id || seen.status !== 'OPEN' || seen.split ||
              amountsOf(seen).remaining !== remaining || !splitCash.some(m => m.id === method.id) ||
              !Number.isSafeInteger(tendered) || tendered < amount || amount < 1 || amount > remaining) {
            throw new ApiError(409, say('Kalan tutarı ve kasayı kontrol edin. Ödeme alınmadı.', 'Check the remaining amount and the till. No payment was taken.'), 'POS_PAY_CHANGED');
          }
          return pay(method, { amount, mode: 'AMOUNT' }, { tendered, ...(note ? { note } : {}) });
        }} />}
      {choice && <ButtonPayment choice={choice} deps={d}
        openDrawer={onDrawer ? () => { closeAll(); onDrawer('cash'); } : undefined}
        cardWarning={choice.method.kind === 'CASH' ? tr(CHECK_PAYMENT, CHECK_PAYMENT_EN) : checkCardOf(choice.method)}
        valid={opened => !blocked && !d.busy && !d.queue?.active && !d.queue?.hubCash &&
          !opened.split && paymentScopeValid(opened, choice.method, d) &&
          states.some(s => !s.disabled && s.method.id === choice.method.id)}
        submit={async (opened, confirm, current, note) => {
          const dd = ref.current;
          if (dd.busy || !dd.online || dd.queue?.active || dd.queue?.hubCash || !paymentScopeValid(opened, choice.method, dd)) return null;
          let result: ButtonReceipt | null = null;
          const entered = confirm.note?.trim() || (choice.method.noteMode === 'OPTIONAL' ? undefined : note);
          const fields = {
            ...(choice.method.kind === 'CASH' && { tendered: confirm.tendered }),
            ...(isExternalCard(choice.method) && { externalCardConfirmed: true }), ...(entered ? { note: entered } : {}) };
          await pay(choice.method, { mode: 'FULL', amount: confirm.amount }, fields, undefined, false, r => { result = r; }, current);
          return result;
        }}
        done={(receipt, go) => {
          setChoice(null);
          if (receipt) {
            closeAll();
            const dd = ref.current;
            if (dd.server?.id === receipt.ticket.id && dd.cashierId === choice.cashier &&
                !stalePaymentResult(receipt.ticket, dd.server)) dd.onPaid(receipt.ticket, go);
            else dd.notify({ severity: 'warning', text: say(CHECK_PAYMENT, CHECK_PAYMENT_EN), sticky: true });
          }
        }} />}
      <PaymentScreen
        currency={d.currency}
        buttons={shownButtons}
        onButton={runButton}
        cashRoom={room}
        open={screen}
        confirmedItem={confirmedItem}
        startSplit={startSplit}
        queued={queued}
        ticket={t}
        lineImage={d.lineImage}
        methods={states}
        methodNotice={d.methodNotice}
        settings={s}
        fKeys={fKeys}
        busy={d.busy || paying || !!choice}
        online={d.online}
        suspended={!!choice || !!step || !!special || waitOn || approval.open || pendingOpen}
        blocked={blocked}
        onChoose={(m, intent, tip) => choose(m, intent, tip)}
        onSplit={setSplit}
        onSplitGroups={setGroups}
        onCloseTicket={closeTicket}
        restore={p => t && !d.busy && !paying && canRestore(d, p)
          ? () => setSpecial({ kind: 'restore', currency: d.currency, ticket: t, methods: d.methods, payment: p, cashier: d.cashierId }) : undefined}
        onVoid={(p) => t && setSpecial({ kind: 'void', currency: d.currency, cashier: d.cashierId, ticket: t, methods: d.methods, payment: p })}
        onEdit={(p) => t && setSpecial({ kind: 'edit', currency: d.currency, cashier: d.cashierId, ticket: t, methods: d.methods, payment: p })}
        onReturn={(p) => t && setSpecial({ kind: 'return', currency: d.currency, cashier: d.cashierId, ticket: t, methods: d.methods, payment: p })}
        onWait={(p) => {
          if (!t) return;
          const method = d.methods.find(m => m.id === p.paymentMethodId && m.kind === p.kind);
          const mode = p.mode;
          setWait({ paymentId: p.id, retry: method && (mode === 'FULL' || mode === 'AMOUNT')
            ? { ticket: t, method, intent: { mode, amount: p.amount }, tip: p.tip ?? 0 }
            : null });
        }}
        onPending={() => setPendingOpen(true)}
        onClose={closeScreen}
      />
      <PaymentDialog quickCash={s.cashQuickPay} currency={d.currency} currencyRates={onlineRates(d)} tipsEnabled={s.tipsEnabled && d.online && !queued} cashRoom={room} step={step} attempted={tried.current} onRestart={step?.expired && canResumeCash(step, d) ? restartCash : recordable ? recordCard : undefined} restartLabel={recordable ? `${tr('Cihazda çekilen tutarı kaydet', 'Record the charged amount')} · ${fmtMoney(step!.amount)}` : undefined} checking={waitingItems && !step?.matchLater} warning={checkingCard || (waitingItems && step?.matchLater) ? tr('Adisyon kontrol ediliyor. Kartı yeniden çekmeyin.', 'Checking the ticket. Do not charge the card again.') : step?.expired ? (recordable && !isExternalCard(step.method) ? tr(RECORD_CARD, RECORD_CARD_EN) : cardStep ? checkCardOf(step.method) : paymentWarning) : undefined} onClose={cancelStep} onConfirm={confirmStep} />
      {specialLayer}
      {wait && t && waitPayment && (
        <TerminalWait
          key={wait.paymentId}
          currency={d.currency}
          api={d.api}
          ticket={t}
          paymentId={wait.paymentId}
          onTicket={(x) => ref.current.adopt(x)}
          onDone={(x) => {
            setWait(null);
            const paid = x.payments.find(row => row.id === wait.paymentId);
            if ((wait.retry?.intent.mode === 'ITEMS' || wait.retry?.intent.mode === 'SPLIT') && paid?.status === 'SUCCESS' && paid.amount === wait.retry.intent.amount &&
                x.status === 'OPEN' && x.total === wait.retry.ticket.total &&
                amountsOf(x).remaining === amountsOf(wait.retry.ticket).remaining - paid.amount) {
              setConfirmedItem({ ticketId: x.id, version: x.version, paymentId: paid.id, remaining: amountsOf(x).remaining });
            }
            if (x.status === 'PAID') {
              closeAll();
              ref.current.onPaid(x);
            } else ref.current.notify({ severity: 'success', text: paidNoticeText(tr, waitPayment.amount, amountsOf(x).remaining, d.currency) });
          }}
          onClose={() => {
            setWait(null);
            ref.current.notify({ severity: 'warning', text: say('Ödeme terminalde bekliyor. ⋮ › Bekleyen ödemeler\'den izleyebilirsiniz.', 'The payment is pending on the terminal. Follow it under ⋮ › Pending payments.') });
          }}
          onRetry={canRetry ? () => {
            setWait(null);
            if (retryMethod.askConfirm || (retryMethod.noteMode && retryMethod.noteMode !== 'NONE')) {
              choose(retryMethod, retry.intent, retry.tip);
              return;
            }
            void pay(retryMethod, retry.intent, retry.tip ? { tip: retry.tip } : {}).catch((err) => ref.current.notify({ severity: 'error', text: payErrorText(err, say) }));
          } : undefined}
          onOther={() => {
            setWait(null);
            setStartSplit(false);
            setScreen(true);
          }}
        />
      )}
      {approval.layer}
      <PendingPayments api={d.api} open={pendingOpen} onClose={() => setPendingOpen(false)} onOpenTicket={d.onOpenTicket ? (id) => { setPendingOpen(false); setScreen(false); d.onOpenTicket!(id); } : undefined} />
      {accountsOpen && <AccountsScreen api={d.api} currency={d.currency} open onClose={() => setAccountsScope(null)} />}
    </div>
  );

  return {
    /** Satış ekranında da gösterilen özel ödeme düğmeleri ve kapalıysa nedeni. */
    ticketButtons,
    startButton,
    settings: s,
    can,
    fKeys,
    fast,
    blocked,
    amounts,
    /** Hızlı ödeme (düğme, F-tuşu). */
    quick,
    openScreen: () => openScreen(),
    openSplit: () => openScreen(true),
    offlineSplit,
    screenOpen: screen || cashSplitOpen || togetherOpen,
    paying: cashSplitOpen || togetherOpen || screen || !!step || waitOn || paying,
    dialogOpen: cashSplitOpen || togetherOpen || screen || !!step || !!special || waitOn || approval.open || pendingOpen || accountsOpen,
    closeTicket: () => void closeTicket().catch((err) => ref.current.notify({ severity: 'error', text: err instanceof Error ? err.message : payErrorText(err, say) })),
    refund: (tk: Ticket) => setSpecial({ kind: 'refund', ticket: tk }),
    reopen: (tk: Ticket) => setSpecial({ kind: 'reopen', ticket: tk }),
    /** POS-10b: bu yöntemle (null: ödeme ekranı) şu an kuyruğa ödeme yazılabilir mi. */
    offlineOk,
    openPending: () => setPendingOpen(true),
    openAccounts: () => setAccountsScope({ currency: d.currency, cashierId: d.cashierId }),
    layer,
  };
}

export type ClosedAction = Extract<Special, { kind: 'refund' | 'reopen' }>;

/** Son satışlar, ödeme sonucu ve önceki adisyonlar aynı gerekçe ve onay akışını kullanır. */
export function ClosedTicketAction({ action: sp, pick, api, retryDelays, ops, can, onClose, onReopened, onRefunded, onRequested, notify }:
  Pick<PaymentDeps, 'api' | 'retryDelays' | 'ops' | 'onReopened' | 'onRefunded' | 'notify'> & {
    action: ClosedAction;
    pick?: { lineId: string; quantity: number }[];
    can: Pick<ReturnType<typeof payCan>, 'refund' | 'reopen'>;
    onClose(): void;
    /** Uzaktan onaya gönderildi: işlem bu kasada bitti, sonucu sonra gelir. */
    onRequested?(): void;
  }) {
  const { t } = useLanguage();
  const say = useSteadyText();
  // Listedeki adisyon eski olabilir: iade tutarı güncel hesapla gösterilir.
  const [fresh, setFresh] = useState<Ticket | null>(null);
  const current = fresh?.id === sp.ticket.id ? fresh : sp.ticket;
  const approval = useApproval(api, true, recordedCurrency(current.currency));
  // Önizlemenin başlattığı ikinci okuma da seçim veya hesap değişince geçersizdir.
  const previewRead = useRef(0);
  useLayoutEffect(() => () => { previewRead.current++; }, [api, current, sp.kind]);
  const loadPreview = useMemo(() => api.refundPreview && (async (id: string, body: Parameters<PosApi['refundPreview']>[1]) => {
    const request = ++previewRead.current;
    const reread = async (stale: (now: Ticket) => boolean) => {
      if (request !== previewRead.current) return;
      const now = await api.getTicket(id).catch(() => null);
      if (request === previewRead.current && now?.id === id && now.version >= current.version && stale(now)) setFresh(now);
    };
    const waits = (x: Ticket) => (x.refundAttempts ?? []).filter((a) => a.status === 'PENDING').length;
    try {
      const res = await api.refundPreview(id, body);
      if ((res as { version?: number } | null)?.version !== current.version) await reread((now) => now.version !== current.version);
      return res;
    } catch (err) {
      await reread((now) => now.version !== current.version || waits(now) !== waits(current));
      throw err;
    }
  }), [api, current]);
  const reasonsOps = ops as unknown as { reasons?: Record<string, { name: string }[] | undefined> } | null;
  const hint = (has: boolean) => (has ? null : t('Yetkiniz yok: yönetici onayı gerekir.', 'You do not have permission: manager approval is required.'));
  // Yalnız bu pencerenin belirsiz kalan gönderimi. Yönetici bilgilerini saklama.
  const pendingRefund = useRef<{ ticketId: string; key: string; clientOpId: string } | null>(null);
  // ---- Kapanmış adisyon: iade, yeniden açma ----
  const direct = useCallback(
    async (ticket: Ticket, cmd: TicketCommand, action: string, label: string, amount: number) => {
      const current = await api.getTicket(ticket.id).catch(err => {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) throw err;
        return null;
      });
      if (!current) throw new ApiError(503, say('Adisyon doğrulanamadı. İşlem gönderilmedi. Bağlantıyı kontrol edip yeniden deneyin.', 'The ticket could not be confirmed. Nothing was sent. Check the connection and try again.'));
      if (repeatedPayment(current)) throw new ApiError(409, say(CHECK_HISTORY, CHECK_HISTORY_EN), 'POS_PAYMENT_CHANGED');
      const pending = action === 'REFUND' && pendingRefund.current?.ticketId === ticket.id ? pendingRefund.current : null;
      const key = JSON.stringify([current.version, cmd, amount]);
      if (pending && (pending.key !== key || !matchesClosedTicket(ticket, current) || refundBasis(current) !== refundBasis(ticket))) {
        if (current.id === ticket.id && current.version >= ticket.version) setFresh(current);
        throw new ApiError(409, t('İade tutarı doğrulanamadı. Adisyonu kontrol edin.', 'The refund amount could not be confirmed. Check the ticket.'), 'POS_REFUND_UNCERTAIN');
      }
      if (!matchesClosedTicket(ticket, current) || (action === 'REFUND' && refundBasis(current) !== refundBasis(ticket))) {
        if (action === 'REFUND' && current.id === ticket.id && current.version >= ticket.version) setFresh(current);
        throw new ApiError(409, t('Adisyon bu sırada değişti. Yeni tutarı kontrol edip yeniden onaylayın.', 'The ticket has changed. Check the new amount and confirm again.'));
      }
      ticket = current;
      const send = async (approved: TicketCommand) => {
        const clientOpId = pending?.clientOpId ?? newOpId();
        try {
          const result = await sendDirect(api, ticket, approved, { retryDelays, clientOpId });
          if (action === 'REFUND') pendingRefund.current = null;
          return result;
        } catch (err) {
          if (action === 'REFUND' && isRetryable(err)) pendingRefund.current = { ticketId: ticket.id, key, clientOpId };
          throw err;
        }
      };
      return approval.run((a) => send({ ...cmd, ...(a ? { approval: a } : {}) } as TicketCommand), `${label} · #${ticket.number}`, undefined,
        { ticket, cmd, sent: () => { onClose(); onRequested?.(); notify({ severity: 'info', text: say('#{n} için onay istendi.', 'Approval requested for #{n}.', { n: ticket.number }) }); } }).catch((err) => {
        // Sunucu yetkiyi onay penceresi açmadan reddederse (eski sürüm) elle onay.
        if ((err as { code?: string }).code === 'FORBIDDEN') return approval.run((a) => send({ ...cmd, approval: a } as TicketCommand), label, APPROVAL(action, label, amount));
        throw err;
      });
    },
    [api, retryDelays, approval, onClose, onRequested, notify, t],
  );

  if (repeatedPayment(current)) {
    return <Dialog open onClose={onClose} aria-label={t('Adisyon', 'Ticket')}>
      <DialogContent>
        <Alert severity="error">{t('Ödeme koşulları değişti. Yeniden para almadan önce adisyonu ve ödemeleri kontrol edin.', 'Payment conditions changed. Check the ticket and payments before taking more cash.')}</Alert>
      </DialogContent>
      <DialogActions><Button onClick={onClose} sx={{ minHeight: 48 }}>{t('Kapat', 'Close')}</Button></DialogActions>
    </Dialog>;
  }
  let specialLayer: ReactNode;
  if (sp.kind === 'refund') {
    const tk = current;
    specialLayer = (
      <RefundDialog
        key={tk.id}
        ticket={tk}
        pick={pick}
        loadPreview={loadPreview}
        reasons={reasonsFor(reasonsOps, 'REFUND')}
        hint={hint(can.refund)}
        onClose={onClose}
        onSubmit={async (v: RefundInput, confirmed) => {
          const res = await direct(tk, { type: 'REFUND', reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}), restock: v.restock, ...(v.lines ? { lines: v.lines } : {}) }, 'REFUND', say('İade', 'Refund'), confirmed).catch(async (err) => {
            // Cihaz sonucu bekliyor: hesap yeniden okunur, pencere bekleyen iadeyi gösterir.
            if (errorCode(err) === 'POS_REFUND_PENDING') await api.getTicket(tk.id).then(setFresh).catch(() => undefined);
            throw err;
          });
          if (!res) return;
          onClose();
          const amount = (res.refundedTotal ?? 0) - (tk.refundedTotal ?? 0);
          const split = pointsSplit((res.refunds ?? []).at(-1)?.payments ?? []);
          const result: Notice = { severity: 'success', text: `${say('Adisyon #{n}: iade alındı', 'Ticket #{n}: refund completed', { n: tk.number })}${amount > 0 ? ` (${fmtRecordedMoney(amount, tk.currency)}${split ? ', ' + t('puan dahil', 'points included') : ''})` : ''}.${split ? ` ${t('Müşteriye verilecek nakit', 'Cash to give the customer')}: ${fmtRecordedMoney(split.cash, tk.currency)}.` : ''}` };
          onRefunded?.(res, result);
          notify(result);
        }}
      />
    );
  } else {
    const tk = sp.ticket;
    specialLayer = (
      <ReasonPrompt
        title={t('Adisyon #{n}: yeniden aç', 'Ticket #{n}: reopen', { n: tk.number })}
        subtitle={t('Adisyon açılır; ödemeler kalır, satış kaydı açık duruma döner.', 'The ticket opens again; payments stay and the sale returns to open.')}
        reasons={reasonsFor(reasonsOps, 'REOPEN')}
        confirmLabel={t('Yeniden aç', 'Reopen')}
        hint={hint(can.reopen)}
        onClose={onClose}
        onSubmit={async (v) => {
          const res = await direct(tk, { type: 'REOPEN', reason: v.reason, ...(v.note ? { reasonNote: v.note } : {}) }, 'REOPEN', say('Yeniden açma', 'Reopening'), tk.total);
          if (!res) return;
          onClose();
          onReopened(res);
          notify({ severity: 'success', text: say('Adisyon #{n} yeniden açıldı.', 'Ticket #{n} reopened.', { n: res.number }) });
        }}
      />
    );
  }
  return <>{specialLayer}{approval.layer}</>;
}

/** Yöntemi düzelt: aynı tutar, başka yöntem (özel türler hariç) + sebep. */
function EditPaymentDialog({
  currency,
  payment,
  methods,
  reasons,
  hint,
  onSubmit,
  onClose,
}: {
  currency?: string;
  payment: TicketPayment;
  methods: Method[];
  reasons: string[];
  hint: string | null;
  onSubmit(methodId: string, v: { reason: string; note: string | null }): Promise<void>;
  onClose(): void;
}) {
  const [target, setTarget] = useState<string | null>(null);
  const { t: tr } = useLanguage();
  const options = methods.filter((m) => !SPECIAL_KINDS.has(m.kind) && m.name !== payment.name).map(m => {
    const tip = payment.tip ?? 0;
    const limit = tip && !m.allowTip ? 0 : exceededTipLimit(m, payment.amount, tip);
    return { ...m, limit };
  });
  return (
    <ReasonPrompt
      title={`${tr('Yöntemi düzelt', 'Correct method')}: ${payment.name} · ${fmtMoney(payment.amount, currency)}`}
      subtitle={tr('Tutar aynı kalır. Cihaz onayı gereken işlemlerde önce ödemeyi silin, sonra yeniden alın.', 'The amount stays the same. If device approval is needed, delete the payment first, then take it again.')}
      reasons={reasons}
      confirmLabel={tr('Yöntemi düzelt', 'Correct method')}
      hint={hint}
      canSubmit={options.some(m => m.id === target && m.limit === null)}
      onClose={onClose}
      onSubmit={(v) => onSubmit(target!, v)}
    >
      <ToggleButtonGroup exclusive value={target} onChange={(_, v) => v && setTarget(v)} aria-label={tr('Yeni yöntem', 'New method')} sx={{ flexWrap: 'wrap', mb: 1 }}>
        {options.map((m) => (
          <ToggleButton key={m.id} value={m.id} disabled={m.limit !== null} sx={{ minHeight: 48, px: 2, fontWeight: 600 }}>
            {m.name}
            {m.limit !== null && <span> · {tr('En fazla bahşiş', 'Maximum tip')} {fmtMoney(m.limit, currency)}</span>}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </ReasonPrompt>
  );
}
