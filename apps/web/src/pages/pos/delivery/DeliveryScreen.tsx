import { answerLost } from '../../../lib/safePost';
import { ApiError } from '../../../api/client';
import { BusyState } from './BusyState';
import { CourierShifts } from './CourierShifts';
import { type Say, useLanguage, useSharedText } from '../terminalLanguage';
import { RegisterInput } from '../RegisterInput';
import { NoteKeyboard } from '../NoteKeyboard';
import { FiscalBoundary, FiscalTools } from '../FiscalTools';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { useDs } from '../../../design/ds';
import { OpenDeliveryCount, useRegister } from '../RegisterWorkspace';
import './delivery-workspace.css';
import { errorText } from '../../../components/common';
import { kgText } from '../../../lib/posCatalog';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { errorCode, approvalRequest, type ApprovalRequest } from '../../../lib/posTicketOps';
import { ApprovalDialog } from '../ApprovalDialog';
import { reasonLabel } from '../reasonLabel';
import { newOpId, type PosApi } from '../posApi';
import { MarketplaceSync, MarketplaceWatch } from './MarketplaceSync';
import { OrderForm } from './OrderForm';
import { Detail, useBoard, useRead } from './shared';
import { courierHint, TogetherPick } from './TogetherPick';
import { actions, carriers, panelPath, type Board, type Inbox, type Order } from './types';

import { timeOf } from '../../../lib/format';
import { PhoneNotices, TableCalls, callText, type PhoneNotice } from './CallBadge';
type Props = { api: PosApi; onFatal: (e: unknown) => boolean };
function ring() {
  if (!window.AudioContext) return;
  let audio: AudioContext | undefined;
  const close = async () => {
    try { await audio?.close(); } catch { /* Cihaz kapanmış olabilir. */ }
  };
  try {
    audio = new AudioContext();
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    gain.gain.setValueAtTime(.12, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .7);
    tone.frequency.value = 740;
    tone.connect(gain).connect(audio.destination);
    tone.onended = close;
    tone.start(); tone.stop(audio.currentTime + .7);
  } catch {
    // Ses kullanılamıyorsa görsel uyarı ve sipariş işlemleri devam eder.
    void close();
  }
}

export function ServiceNotices({ api, onFatal, onPhone, phoneBusy, onClaim, headerCalls, children, watchMarketplace = false, onOrderBell = ring }: { headerCalls?: boolean; onClaim?(busy: boolean): void; watchMarketplace?: boolean; children?: React.ReactNode; onPhone?: (phone: string) => void; phoneBusy?: boolean; onOrderBell?: () => void } & Props) {
  const { data, refresh, tryRefresh, setError, error } = useRead<Inbox>(api.delivery, '/inbox', 5000, onFatal);
  const { t: tr } = useLanguage();
  const t = useSharedText();
  const seen = useRef(new Set<string>());
  const [incoming, setIncoming] = useState<string[]>([]);
  useEffect(() => {
    seen.current.clear();
    setIncoming([]);
  }, [api.delivery]);
  useEffect(() => {
    if (!incoming.length) return;
    const timer = setTimeout(() => setIncoming([]), 6000);
    return () => clearTimeout(timer);
  }, [incoming]);
  const claimLock = useRef(false);
  const [claiming, setClaiming] = useState(false);
  // Yanıtlandıktan sonraki ilk liste isteği gecikebilir veya eski kayıtla dönebilir.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const pending = new Set([...(data?.calls ?? []), ...(data?.missedCalls ?? [])].map(c => c.id));
    setAnswered(previous => {
      if (!previous.size) return previous;
      const keep = new Set([...previous].filter(id => pending.has(id)));
      return keep.size === previous.size ? previous : keep;
    });
  }, [data]);
  // Şube değiştiğinde eski yanıt form açamaz veya yeni çağrının kilidini kaldıramaz.
  const generation = useRef(0);
  useLayoutEffect(() => {
    setClaiming(false);
    return () => {
      generation.current++;
      if (claimLock.current) onClaim?.(false);
      claimLock.current = false;
    };
  }, [api.delivery, onClaim]);
  const lastOrders = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    // İlk açılışta önceki siparişler için zil çalma. Aynı yenilemede tek uyarı yeter.
    const before = lastOrders.current;
    const ids = data.orderBellIds ?? [];
    lastOrders.current = new Set(ids);
    if (before && ids.some(id => !before.has(id))) onOrderBell();
  }, [data, onOrderBell]);
  useEffect(() => {
    void api.delivery.post('/push', { token: 'deneme-' + newOpId() }).catch(onFatal);
  }, [api]);
  useEffect(() => {
    if (!data?.calls) return;
    const fresh: string[] = [];
    for (const c of data.calls) if (!seen.current.has(c.id)) {
      if (headerCalls && c.kind === 'PHONE' && c.phone) fresh.push(c.id);
      if (data.bell && !c.phone) ring();
      seen.current.add(c.id);
    }
    if (fresh.length) setIncoming(fresh);
  }, [data, headerCalls]);
  async function answer(path: string, body = {}, call?: { id: string; phone?: string }) {
    const scope = generation.current;
    if (call && (claimLock.current || answered.has(call.id) || (call.phone && phoneBusy))) return;
    if (call) {
      claimLock.current = true;
      setClaiming(true);
      onClaim?.(true);
    }
    try {
      await api.delivery.post(path, body);
      if (scope !== generation.current) return;
      if (call) {
        // Yeni sunucu aynı numaranın önceki çağrılarını da kapatır. Eski sürüm yalnız seçileni kapatır.
        const closed = [call.id];
        if (data?.missedCalls) {
          const calls = [...numbers, ...missed];
          const selected = calls.find(c => c.id === call.id);
          if (selected?.createdAt) {
            const at = Date.parse(selected.createdAt);
            for (const c of calls) {
              if (c.phone === selected.phone && c.createdAt && Date.parse(c.createdAt) < at) closed.push(c.id);
            }
          }
        }
        setAnswered(previous => new Set([...previous, ...closed]));
      }
      if (call?.phone) onPhone?.(call.phone);
      await refresh();
    } catch (e) {
      if (scope !== generation.current || onFatal(e)) return;
      if (call && e instanceof ApiError && e.status === 404) {
        setAnswered(previous => new Set(previous).add(call.id));
        await refresh();
      }
      if (scope === generation.current) setError(errorText(e));
    } finally {
      if (call && scope === generation.current) {
        claimLock.current = false;
        setClaiming(false);
        onClaim?.(false);
      }
    }
  }
  const active = (data?.calls ?? []).filter(c => !answered.has(c.id));
  const numbers: PhoneNotice[] = active.flatMap(c => c.kind === 'PHONE' && c.phone
    ? [{ id: c.id, phone: c.phone, createdAt: c.createdAt, missed: false, announce: incoming.includes(c.id) }] : []);
  const activeIds = new Set(numbers.map(c => c.id));
  const missed = (data?.missedCalls ?? []).filter(c => !activeIds.has(c.id) && !answered.has(c.id));
  const header = headerCalls && !error ? [...numbers, ...missed.map(c => ({ ...c, missed: true }))] : [];
  const notices = headerCalls ? active.filter(c => c.kind !== 'PHONE') : active;
  const visible = !!(notices.length || data?.requests?.length || (onPhone && (data?.tables.length || missed.length || error)));
  function phoneActions(id: string, phone: string) {
    return <>
      <button disabled={phoneBusy || claiming} onClick={() => answer('/answer/' + id, {}, { id, phone })}>{tr('Müşteriyi ara', 'Find customer')}</button>
      {phoneBusy && <small>{tr('Önce açık siparişi tamamlayın veya kapatın.', 'Finish or close the open order first.')}</small>}
      <button disabled={claiming} onClick={() => answer('/answer/' + id, {}, { id })}>{tr('Çağrıyı kapat', 'Dismiss call')}</button>
    </>;
  }
  return <TableCalls.Provider value={active}>
    {watchMarketplace && data?.marketplace && <MarketplaceWatch api={api.delivery} refresh={tryRefresh}
      summary={data.marketplace} readFailed={!!error} onFatal={onFatal} />}
    <OpenDeliveryCount.Provider value={data?.orderBellIds?.filter(id => !data.requests?.some(r => r.id === id)).length ?? 0}>
      <PhoneNotices.Provider value={header}>{children}</PhoneNotices.Provider>
    </OpenDeliveryCount.Provider>
    {visible && <aside className="p7 stack delivery-notices" aria-label={tr('Servis çağrıları', 'Service calls')} style={onPhone ? { padding: 0 } : { position: 'fixed', bottom: 8, right: 8, zIndex: 1100, maxWidth: '95vw', maxHeight: '35vh', overflow: 'auto' }}>
      {error && <p role="alert">{error}</p>}
      {notices.map(c => <div key={c.id} role="status" className="row card flash">
        <strong>{c.table ? c.table + ' · ' : ''}{callText(c, tr)} {c.phone && (onPhone ? c.phone : '••• ' + c.phone.slice(-4))}</strong>
        {c.phone ? onPhone ? phoneActions(c.id, c.phone) : <a href="/satis/paket">{tr('Paket servise git', 'Go to delivery')}</a>
          : <button onClick={() => answer('/answer/' + c.id)}>{tr('Yanıtla', 'Answer')}</button>}
      </div>)}
      {onPhone && missed.length > 0 && <details>
        <summary>{t('Çağrı kaydı')} ({missed.length})</summary>
        {missed.map(c => <div className="row card" key={c.id}>
          <time dateTime={c.createdAt}>{timeOf(c.createdAt)}</time>
          <strong dir="ltr">{c.phone}</strong>
          {phoneActions(c.id, c.phone)}
        </div>)}
      </details>}
      {data?.requests?.map(r => <div key={r.id} className="row card">
        <strong>QR · {r.table} #{r.number}{r.guestName && ' · ' + r.guestName}</strong>
        {(r.lines ?? [{ ...r.selection, name: r.name, saleUnit: undefined, componentText: undefined }]).map((l, i) => <span key={i}>
          {l.saleUnit === 'KG' ? kgText(l.quantity) + ' kg' : l.quantity} × {l.name} {l.note}
          {l.componentText && <small> · {l.componentText}</small>}
        </span>)} · {t('Onay bekliyor')}
        <button onClick={() => answer('/qr/' + r.id, { approve: true })}>{tr('Onayla ve gönder', 'Approve and send')}</button>
        <button onClick={() => answer('/qr/' + r.id, { approve: false })}>{tr('Reddet', 'Reject')}</button>
      </div>)}
      {onPhone && data && data.tables.length > 0 && <details className="bell-demo"><summary>{tr('Wi-Fi zili denemesi', 'Wi-Fi bell test')}</summary><div className="row">
        {data.tables.map(t => <button key={t.id} onClick={() => answer('/bell/' + t.id)}>{t.name}</button>)}</div></details>}
    </aside>}
  </TableCalls.Provider>;
}

/** Platformun hazır sebebi "Getir · Kurye bulunamadı" biçiminde de gelir. */
const deliveryReason = (reason: string, tr: Say) => reason.split(' · ').map(part => reasonLabel(part, tr)).join(' · ');

function inactiveTicket(o: Order) {
  return o.ticketStatus === 'MERGED' || o.ticketStatus === 'CANCELLED';
}

const pendingDeliveries = new Set<string>();
type DeliveryState = 'sending' | 'sent' | 'unknown' | ReturnType<typeof deliverySnapshot>;

// Sekme kapanınca silinir. Teslimat isteğinden önce yalnızca karşılaştırma
// alanlarını sakla. Pano tekrar açıldığında bekleyen yanıt artık belirsizdir.
function deliverySnapshot({ ticketId, total, paymentChannel, collected, ticketStatus }: Order) {
  return { ticketId, total, paymentChannel, collected, ticketStatus };
}

const isLocalOrder = (o: Order) => o.channel === 'DELIVERY' || o.channel === 'TAKEAWAY';

function canResumeDelivery(current: Order, previous: ReturnType<typeof deliverySnapshot>) {
  return !!previous.ticketId && !current.remoteCancelled && current.nextActions.includes('deliver')
    && typeof current.collected === 'boolean' && (current.ticketStatus === 'OPEN' || (current.ticketStatus === 'PAID' && current.collected))
    && JSON.stringify(deliverySnapshot(current)) === JSON.stringify(previous);
}

function receiptScope(order: Order) {
  return JSON.stringify([order.id, order.status, order.shiftId, order.remoteCancelled === true,
    order.nextActions.includes('deliver'), deliverySnapshot(order), order.lines]);
}

function useDeliveries(client: PosApi['delivery'], membershipId: string, terminalId?: string, board?: Board) {
  const entries = useMemo(() => new Map<string, DeliveryState>(), [client, membershipId, terminalId]);
  const reminders = useMemo(() => new Map<string, string>(), [entries]);
  const [revision, update] = useReducer(n => n + 1, 0);
  const storage = useMemo(() => {
    const key = (id: string) => 'ik.delivery.' + JSON.stringify([terminalId, id]);
    return {
      pending: (id: string) => !!terminalId && pendingDeliveries.has(key(id)),
      read(id: string) {
        if (!terminalId) return;
        try { return sessionStorage.getItem(key(id)); } catch { return; }
      },
      write(id: string, value?: DeliveryState, sending = false) {
        if (!terminalId) return;
        if (sending) pendingDeliveries.add(key(id));
        else pendingDeliveries.delete(key(id));
        try {
          if (value) sessionStorage.setItem(key(id), JSON.stringify(value));
          else sessionStorage.removeItem(key(id));
        } catch { /* Depolama kapalıysa açık panodaki kilit devam eder. */ }
      },
    };
  }, [terminalId]);
  const previousBoard = useRef(board);
  useLayoutEffect(() => {
    const refreshed = previousBoard.current !== board;
    previousBoard.current = board;
    for (const order of board?.orders ?? []) {
      if (reminders.has(order.id) && reminders.get(order.id) !== receiptScope(order)) reminders.delete(order.id);
      const held = entries.get(order.id);
      if (entries.get(order.id) === 'sending') continue;
      const saved = storage.read(order.id);
      if (order.status === 'DELIVERED' || inactiveTicket(order) || order.remoteCancelled) {
        reminders.delete(order.id);
        if (saved && !storage.pending(order.id)) storage.write(order.id);
        if (entries.delete(order.id)) update();
      } else if (refreshed && isLocalOrder(order) && typeof held === 'object' && !storage.pending(order.id)
        && (saved == null || saved === JSON.stringify(held)) && canResumeDelivery(order, held)) {
        // Güncel pano yalnız düğmeyi açar. Teslimatı kendiliğinden tekrar göndermez.
        reminders.set(order.id, receiptScope(order));
        storage.write(order.id);
        entries.delete(order.id);
        update();
      } else if (saved && !entries.has(order.id)) {
        // Eski veya bozuk kayıt tek başına yeniden gönderim izni vermez.
        const snapshot = deliverySnapshot(order);
        entries.set(order.id, saved === JSON.stringify(snapshot) ? snapshot : saved === JSON.stringify('sent') ? 'sent' : 'unknown');
        update();
      }
    }
  }, [board, entries, reminders, revision, storage]);
  return {
    get: (id: string) => entries.get(id),
    retryNotice: (order: Order) => reminders.get(order.id) === receiptScope(order),
    resume(order: Order) {
      if (isLocalOrder(order)) reminders.set(order.id, receiptScope(order));
      storage.write(order.id);
      entries.delete(order.id);
      update();
    },
    start(order: Order) {
      reminders.delete(order.id);
      storage.write(order.id, deliverySnapshot(order), true);
      entries.set(order.id, 'sending');
      update();
    },
    canRetry(id: string, value: DeliveryState) {
      const saved = storage.read(id);
      if (storage.pending(id) || entries.get(id) !== value) return false;
      if (saved === JSON.stringify('sent')) {
        entries.set(id, 'sent');
        update();
        return false;
      }
      return saved == null || saved === JSON.stringify(value);
    },
    set(id: string, value?: DeliveryState) {
      storage.write(id, value);
      if (value) entries.set(id, value);
      else entries.delete(id);
      update();
    },
  };
}

function Decision({ o, b, api, refresh, onFatal, deliveries, readLatest, refused, onRefused }: { refused?: string; onRefused(text: string): void; readLatest(): Promise<Board | undefined>; deliveries: ReturnType<typeof useDeliveries>; o: Order; b: Board; refresh: () => Promise<void> } & Props) {
  const { t: tr } = useLanguage();
  const t = useSharedText();
  const [minutes, setMinutes] = useState('');
  const activeShifts = b.couriers.filter(c => !c.closedAt && b.staff?.some(m => m.membershipId === c.membershipId));
  // A sole eligible driver is suggested when the order opens. If availability
  // changes, never redirect an operator's choice silently to a different driver.
  const eligible = activeShifts.filter(c => !c.full);
  const [shiftId, setShift] = useState(() => eligible.length === 1 ? eligible[0].id : '');
  const assigning = o.courier === 'OWN' && b.branch.assign !== false;
  const automatic = assigning && b.acceptsZones && shiftId === 'auto' && eligible.length > 0;
  const selectedShift = assigning ? eligible.find(c => c.id === shiftId) : undefined;
  const [picked, setPicked] = useState<string[]>([]);
  // Liste yenilenince artık uygun olmayan paket seçimden düşer.
  const extra = picked.filter(id => o.together?.orders.some(other => other.id === id));
  const packages = extra.length ? ' · ' + tr('{n} paket', '{n} orders', { n: extra.length + 1 }) : '';
  const [reason, setReason] = useState('');
  const rejection = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState('');
  const [working, setBusy] = useState(false);
  const delivery = deliveries.get(o.id);
  const busy = working || !!delivery;
  const [receiptError, setReceiptError] = useState<{ scope: string; message: string }>();
  const retrying = useRef(false);
  const scope = receiptScope(o);
  useLayoutEffect(() => {
    if (receiptError && receiptError.scope !== scope) {
      setReceiptError(undefined);
      setError(t('İş değişti veya durumu doğrulanamadı. Fişi yeniden kontrol edin.'));
    }
    return () => { retrying.current = false; };
  }, [scope, receiptError]);
  async function retryReceipt() {
    if (busy || retrying.current || receiptError?.scope !== scope) return;
    retrying.current = true;
    setBusy(true);
    try {
      const current = (await readLatest())?.orders.find(order => order.id === o.id);
      if (!retrying.current) return;
      setReceiptError(undefined);
      if (!current || !o.ticketId || !canDocument || receiptScope(current) !== scope) {
        setError(t('İş değişti veya durumu doğrulanamadı. Fişi yeniden kontrol edin.'));
        return;
      }
      await send('deliver');
    } finally {
      retrying.current = false;
      setBusy(false);
    }
  }
  const [approval, setApproval] = useState<{ request: ApprovalRequest; action: string }>();
  const [confirm, setConfirm] = useState('');
  // Teslimatın sıradaki adımı ile adisyonun mali durumu ayrı ilerler.
  const canDocument = o.ticketStatus === 'OPEN' || o.ticketStatus === 'PAID';
  const allowed = o.remoteCancelled ? o.nextActions.filter(a => a === 'cancel' || a === 'reject' || (a === 'fail' && ['HANDOVER', 'ARRIVED'].includes(o.status)))
    : inactiveTicket(o) ? o.nextActions.filter(a => a !== 'deliver') : o.nextActions;
  const receipt = o.courierReceipt;
  const callLabel = receipt?.status === 'PENDING' ? tr('Kurye durumunu sorgula', 'Check courier status') : receipt?.status === 'REJECTED' ? tr('Yeniden kurye çağır', 'Call courier again') : t(actions.call);
  const own = isLocalOrder(o);
  const missingReply = own ? t('Teslimat yanıtı alınamadı. Müşteriden tekrar ödeme almayın.') : t('Ödeme doğrulanamadı. Fişi yeniden kontrol edin.');
  async function checkDelivery() {
    if (working || typeof delivery !== 'object' || deliveries.get(o.id) !== delivery) return;
    setBusy(true);
    try {
      const current = (await readLatest())?.orders.find(order => order.id === o.id);
      // Sorgu yazma yapmaz. Sadece değişmemiş bir adisyonda kasiyere tekrar seçme izni verir.
      if (current && deliveries.canRetry(o.id, delivery) && canResumeDelivery(current, delivery)) {
        deliveries.resume(current);
      }
    } finally { setBusy(false); }
  }
  async function send(action: string, pin?: { membershipId: string; pin: string }, confirmed = false) {
    if (busy || deliveries.get(o.id) || !allowed.includes(action) || (action === 'call' && assigning && !selectedShift && !automatic)) return;
    if (['reject', 'cancel', 'fail'].includes(action) && !reason.trim() && rejection.current) {
      rejection.current.open = true;
      rejection.current.querySelector('summary')?.focus();
      setError(tr('Önce işlem nedenini seçin.', 'Choose the reason first.'));
      return;
    }
    if (o.remoteCancelled && !confirmed && !pin) {
      setError('');
      setConfirm(action);
      return;
    }
    setConfirm('');
    setBusy(true); setError(''); onRefused('');
    if (action === 'deliver') deliveries.start(o);
    try {
      await api.delivery.post('/orders/' + o.id, { action, retryOf: action === 'call' && receipt?.status === 'REJECTED' ? receipt.requestId : undefined, minutes: action === 'approve' && b.branch.requireMinutes && minutes ? Number(minutes) : undefined, reason: reason || undefined, shiftId: action === 'call' ? selectedShift?.id : undefined, ...(action === 'call' && automatic ? { auto: true } : {}), ...(extra.length && (action === 'call' || action === 'handover') ? { together: extra } : {}), approval: pin });
      if (action === 'deliver') deliveries.set(o.id, 'sent');
      setPicked([]); setApproval(undefined); await refresh();
    } catch (e) {
      if (action === 'deliver' && deliveries.get(o.id) === 'sending') {
        if (answerLost(e)) {
          deliveries.set(o.id, deliverySnapshot(o));
          setApproval(undefined);
          if (!onFatal(e)) await refresh();
          return;
        }
        deliveries.set(o.id);
      }
      if (onFatal(e)) return;
      if (action === 'deliver' && ['TICKET_CLOSED', 'TICKET_UNBALANCED'].includes(errorCode(e) ?? '')) {
        setApproval(undefined);
        setError(t('Adisyon değişti. Ödeme almadan önce kasayla görüşün.'));
        await refresh();
        return;
      }
      if (action === 'call' && ['DELIVERY_COURIER_FULL', 'DELIVERY_COURIER_NONE_FREE'].includes(errorCode(e) ?? '')) {
        setShift('');
        setError(errorText(e));
        await refresh();
        return;
      }
      if (errorCode(e) === 'DELIVERY_TOGETHER_CHANGED') {
        setPicked([]);
        // Siparişi öteki kasa ilerlettiyse bu bölüm yeniden kurulur; neden, sipariş açık kaldıkça görünür.
        onRefused(errorText(e));
        await refresh();
        return;
      }
      if (action === 'deliver' && e instanceof ApiError && e.status === 409 && e.code === 'DRAWER_REQUIRED') {
        const reason = (e.details as { reason?: string } | undefined)?.reason;
        if (reason === 'EXPIRED') return setError(tr('Kasa süresi doldu. Kurye nakdini devralıp gün sonunu tamamlayın. Yeni kasayı açtıktan sonra teslimatı kaydedin.', 'The till session expired. Take over the courier cash and finish the day end. Record the delivery after opening the new till.'));
        if (reason === 'NOT_OPENED') return setError(tr('Yeni kasayı açın ve ardından teslimatı kaydedin.', 'Open the new till, then record the delivery.'));
      }
      if (action === 'deliver' && ['FISCAL_UNAVAILABLE', 'FISCAL_DEPARTMENT'].includes(errorCode(e) ?? '')) return setReceiptError({ scope, message: errorText(e) });
      if (errorCode(e) === 'POS_DELIVERY_RECEIPT') return setReceiptError({ scope, message: errorText(e) });
      if (pin) throw e;
      const request = approvalRequest(e);
      if (request) setApproval({ request, action });
      else setError(errorText(e));
    } finally { setBusy(false); }
  }
  return <>
    {!delivery && own && allowed.includes('deliver') && deliveries.retryNotice(o) && <p role="alert">{t('Teslimat kaydı görünmüyor. Teslim ettiyseniz “Teslim edildi”ye tekrar dokunun. Müşteriden tekrar ödeme almayın.')}</p>}
    {delivery === 'unknown' ? <p role="alert">{missingReply}</p>
    : typeof delivery === 'object' ? <>
      <p role="alert">{missingReply}</p>
      <Button disabled={working} onClick={checkDelivery}>{own ? t('Durumu sorgula') : t('Fişi kontrol ettim, durumu sorgula')}</Button>
    </> : delivery && <p role="status">{delivery === 'sending' ? t('Gönderiliyor…') : t('İşlem tamamlandı')}</p>}
    {o.remoteCancelled && !allowed.length && <p className="warn">{tr('Kasada işlem yapılamıyor. Şube yöneticisine başvurun.', 'No action is possible at the till. Ask the branch manager.')}</p>}
    {!delivery && !o.remoteCancelled && o.ticketId && canDocument && <FiscalTools key={o.ticketId} id={o.ticketId} open={o.ticketStatus === 'OPEN'} />}
    {b.branch.requireMinutes && allowed.includes('approve') && <label>{tr('Hazırlama süresi', 'Preparation time')}
      <select value={minutes} onChange={e => setMinutes(e.target.value)}><option value="">{tr('Süre seçin', 'Choose a time')}</option>
        {(o.courier === 'MAXIJETT' ? Array.from({ length: 56 }, (_, i) => i + 5) : [10, 15, 20, 30]).map(n => <option key={n} value={n}>{tr('{n} dk', '{n} min', { n })}</option>)}</select></label>}
    {!o.remoteCancelled && receipt && (o.status !== 'CANCELLED' || receipt.status === 'CANCELLED') && <p role="status">
      <strong>{t(carriers[o.courier] ?? o.courier)}</strong> · {receipt.status === 'PENDING'
        ? tr('Yanıt bekleniyor. Yeni çağrı açmadan durumu sorgulayın.', 'Waiting for a reply. Check the status before making a new call.')
        : receipt.status === 'REJECTED' ? tr('Kurye talebi reddedildi. Sipariş hazır.', 'The courier request was rejected. The order is ready.')
        : receipt.status === 'CANCELLED' ? tr('Kurye çağrısı iptal edildi.', 'The courier call was cancelled.')
        : tr('Çağrı onaylandı.', 'The call was accepted.')} {receipt.reference}
    </p>}
    {b.branch.assign !== false && allowed.includes('call') && o.courier === 'OWN' && <fieldset className="row"><legend>{tr('Kurye ata', 'Assign courier')}</legend>
      {b.acceptsZones && !!activeShifts.length && <button disabled={busy || !eligible.length}
        aria-pressed={!!automatic} onClick={() => setShift('auto')}>{tr('Otomatik ata', 'Assign automatically')}</button>}
      {activeShifts.map(c => <button key={c.id} disabled={busy || !!c.full} aria-pressed={selectedShift?.id === c.id} onClick={() => setShift(c.id)}>
        {tr('{name} · {active} aktif · Bugün {daily}', '{name} · {active} active · Today {daily}', { name: c.name, active: c.active, daily: c.daily })}{c.full && ' · ' + tr('Dolu', 'Full')}{courierHint(o.together, c.id) && ' · ' + tr('{list} ile aynı yöne çıkacak', 'leaving the same way with {list}', { list: courierHint(o.together, c.id) })}</button>)}
      {!activeShifts.length && tr('Önce kurye vardiyası açın.', 'Open a courier shift first.')}
    </fieldset>}
    {o.together && !o.remoteCancelled && allowed.some(a => a === 'call' || a === 'handover') && <TogetherPick value={o.together} picked={extra} disabled={busy} onPick={setPicked} />}
    {allowed.some(a => ['cancel', 'fail', 'reject'].includes(a)) && <details ref={rejection}><summary>{tr('İptal ve ret nedeni', 'Cancellation and rejection reason')}</summary><label>{tr('Ret, iptal veya başarısız teslim sebebi', 'Reason for rejection, cancellation or failed delivery')}
      <select value={o.reasons.includes(reason) ? reason : ''} onChange={e => setReason(e.target.value)}><option value="">{tr('Sebep seçin', 'Choose a reason')}</option>{o.reasons.map(r => <option key={r} value={r}>{deliveryReason(r, tr)}</option>)}</select>
      </label>{own && <NoteKeyboard value={reason} onChange={setReason} label={tr('Serbest açıklama', 'Free text')} maxLength={200}><input placeholder={tr('Diğer neden', 'Other reason')} aria-label={tr('Serbest açıklama', 'Free text')} value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></NoteKeyboard>}</details>}
    <div className="row">{allowed.map(a => <button key={a} disabled={busy || (a === 'approve' && b.branch.requireMinutes && !minutes) || (a === 'call' && assigning && !selectedShift && !automatic)} className={['reject', 'cancel', 'fail'].includes(a) ? 'warn' : 'go'} onClick={() => send(a)}>
      {a === 'call' ? (selectedShift ? callLabel + ' · ' + selectedShift.name : automatic ? callLabel + ' · ' + tr('Otomatik', 'Automatic') : callLabel) + packages : a === 'handover' && o.courier === 'OWN' && !b.branch.assign ? tr('Yola çıkar', 'Send out') : a === 'handover' && o.channel === 'GETIR' && o.courier === 'PLATFORM' ? tr("Getir'e teslim ettim", 'Handed to Getir') : t(actions[a]) + (a === 'handover' ? packages : '')}
    </button>)}</div>
    {(error || refused) && <p role="alert">{error || refused}</p>}
    {!!confirm && <Dialog open onClose={() => setConfirm('')} aria-label={tr('Yerel kaydı kapat', 'Close local record')}>
      <DialogTitle>#{o.number} · {t(actions[confirm])}</DialogTitle>
      <DialogContent>
        {tr('Platform siparişi zaten iptal etti. Yalnızca kasadaki sipariş kaydı kapanacak. Platforma tekrar iptal gönderilmeyecek.', 'The platform already cancelled the order. Only the order record at the till will close. No cancellation will be sent to the platform again.')}
        {confirm === 'cancel' && receipt?.status === 'ACCEPTED' && <p>{tr('Aktif kurye çağrısı için iptal istenecek.', 'Cancellation will be requested for the active courier call.')}</p>}
        <p>{tr('Kurye ve ödeme durumunu ayrıca kontrol edin.', 'Also check the courier and payment status.')}</p>
        <p>{tr('İşlem nedeni', 'Reason')} · {deliveryReason(reason, tr)}</p>
      </DialogContent>
      <DialogActions>
        <Button sx={{ minHeight: 48 }} onClick={() => setConfirm('')}>{tr('Vazgeç', 'Cancel')}</Button>
        <Button sx={{ minHeight: 48 }} variant="contained" color="error" disabled={busy} onClick={() => void send(confirm, undefined, true)}>{tr('Yerel kaydı kapat', 'Close local record')}</Button>
      </DialogActions>
    </Dialog>}
    {!!receiptError && <Dialog open onClose={() => setReceiptError(undefined)} aria-labelledby="receipt-error">
      <DialogTitle id="receipt-error">{tr('ÖKC fişi · Deneme', 'Fiscal receipt · Test')}</DialogTitle>
      <DialogContent>{receiptError.message} {tr('Teslimat açık kaldı.', 'The delivery stayed open.')}</DialogContent>
      <DialogActions><button onClick={() => setReceiptError(undefined)}>{tr('Kapat', 'Close')}</button>
        <button disabled={busy} onClick={retryReceipt}>{tr('Yeniden dene', 'Try again')}</button></DialogActions>
    </Dialog>}
    {approval && <ApprovalDialog request={approval.request} summary={o.remoteCancelled ? '#' + o.number + ' · ' + tr('Yalnızca yerel kayıt kapanacak.', 'Only the local record will close.') : undefined} onClose={() => setApproval(undefined)} onSubmit={pin => send(approval.action, pin)} />}
  </>;
}

function PrepTime({ platform, label, minutes, options, api, readLatest, onFatal }: Props & {
  platform: string; label: string; minutes: number; options: number[];
  readLatest(): Promise<Board | undefined>;
}) {
  const { t: tr } = useLanguage();
  const [selected, select] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const title = label + ' · ' + tr('Hazırlama süresi', 'Preparation time');
  const duration = (n: number) => tr('{n} dk', '{n} min').replace('{n}', String(n));
  const choices = [...new Set(options.filter(n => Number.isSafeInteger(n) && n > 0))];
  if (!choices.length) return null;
  async function save() {
    if (sending.current || selected === undefined || selected === minutes || !choices.includes(selected)) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      let issue = '';
      try {
        await api.delivery.post('/prep-time', { platform, minutes: selected });
      } catch (e) {
        if (onFatal(e)) return;
        issue = errorText(e);
      }
      // Yanıt kaybolmuş olabilir. Yazmayı yinelemeden güncel şube ayarını oku.
      const board = await readLatest();
      if (board?.platforms.find(p => p.platform === platform)?.minutes === selected) select(undefined);
      else setError(issue || tr('Kayıt doğrulanamadı.', 'Could not verify the record.'));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return <>
    <button type="button" aria-label={title + ' · ' + duration(minutes)} aria-haspopup="dialog"
      onClick={() => { setError(''); select(minutes); }}>{duration(minutes)}</button>
    {selected !== undefined && <Dialog open fullWidth maxWidth="xs" aria-label={title} onClose={busy ? undefined : () => select(undefined)}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <p>{tr('Daha önce onaylanan siparişlerin süresi değişmez.', 'Already confirmed orders keep their preparation time.')}</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {choices.map(n => <Button key={n} disabled={busy} aria-pressed={n === selected}
            variant={n === selected ? 'contained' : 'outlined'} sx={{ flex: '1 0 72px', minHeight: 48 }}
            onClick={() => { select(n); setError(''); }}>{duration(n)}</Button>)}
        </div>
        {error && <p role="alert">{error}</p>}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => select(undefined)} sx={{ minHeight: 48 }}>{tr('Vazgeç', 'Cancel')}</Button>
        <Button variant="contained" disabled={busy || selected === minutes || !choices.includes(selected)}
          onClick={save} sx={{ minHeight: 48 }}>{tr('Kaydet', 'Save')}</Button>
      </DialogActions>
    </Dialog>}
  </>;
}

export function DeliveryScreen({ api, onFatal, onLock, courier, membershipId, terminalId, orderTypes }: Props & { terminalId?: string; orderTypes?: string[]; onLock: () => void; courier: boolean; membershipId: string }) {
  const { t: tr } = useLanguage();
  const t = useSharedText();
  const ds = useDs();
  const register = useRegister();
  const { data: b, refresh, tryRefresh, readLatest, error, setError, tabs, list, order, pagination, select } = useBoard(api.delivery, true, onFatal, courier);
  const deliveries = useDeliveries(api.delivery, membershipId, terminalId, b);
  const [form, setForm] = useState<string>();
  const [claimPending, setClaimPending] = useState(false);
  const [remote, setRemote] = useState(false);
  /** k5-kapanis (9): son açılan siparişte ayıklanan kapsam dışı hazır not. */
  const [notice, setNotice] = useState<string>();
  const [phone, setPhone] = useState('');
  const [shifts, showShifts] = useState(courier);
  const previous = useRef(new Set<string>());
  useEffect(() => {
    const cancelled = new Set(b?.orders.filter(o => o.remoteCancelled).map(o => o.id));
    const alerts = [
      ...(b?.urgent ?? []).map(id => 'urgent:' + id),
      ...(b?.branch.assign && !courier ? b.courierLate ?? [] : []).filter(id => !cancelled.has(id)).map(id => 'courier:' + id),
    ];
    if (alerts.some(key => !previous.current.has(key))) ring();
    previous.current = new Set(alerts);
  }, [b, courier]);
  async function send(path: string, body: unknown) {
    try { await api.delivery.post(path, body); await refresh(); }
    catch (e) { if (!onFatal(e)) setError(errorText(e)); }
  }
  const [refused, setRefused] = useState<{ id: string; text: string }>();
  useEffect(() => { setRefused(current => current && order && current.id !== order.id && !courier ? undefined : current); }, [order?.id, courier]);
  const mine = b?.couriers.find(c => c.membershipId === membershipId && !c.closedAt);
  const detail = (o: Order) => <article className="card stack" key={o.id + o.status + (o.remoteCancelled ? ':iptal:' + o.nextActions.join(',') : '')}>
    <Detail o={o} b={b!} />
    {/* Eski adisyonun teslimat tekrarını ve bekleyen onayını taşıma. */}
    <Decision readLatest={readLatest} deliveries={deliveries} key={JSON.stringify([o.ticketId, inactiveTicket(o)])} api={api} onFatal={onFatal} o={o} b={b!} refresh={refresh}
      refused={refused?.id === o.id ? refused.text : undefined} onRefused={text => setRefused(text ? { id: o.id, text } : undefined)} />
  </article>;
  // Ret alan sipariş seçili sekmeden çıkınca ayrıntısı da gider; neden listenin üstünde kalır, yoksa işlem olmuş sanılır.
  const shown = !!refused && (courier ? !!b?.orders.some(o => o.id === refused.id && mine && o.shiftId === mine.id) : order?.id === refused.id);
  const lost = refused && !shown && <div className="row spread"><p role="alert">{refused.text}</p><button type="button" onClick={() => setRefused(undefined)}>{t('Tamam')}</button></div>;
  const colors = { colorScheme: register?.mode, '--crit': ds.crit, '--critSoft': ds.critSoft, '--ink': ds.ink, '--paper': ds.surface, '--sub': ds.ink2, '--line': ds.line2, '--accent': ds.good, '--soft': ds.goodSoft, '--workspace-bg': ds.bg, '--workspace-surface2': ds.surface2, '--workspace-button': ds.button, '--workspace-button-text': ds.buttonText, '--workspace-warn': ds.warn, '--workspace-warn-soft': ds.warnSoft, '--workspace-crit': ds.crit, '--workspace-crit-soft': ds.critSoft } as CSSProperties;
  return <main className="p7 full delivery-workspace" style={colors}><div className="delivery-content stack">
    <header className="delivery-header"><div><h1>{courier ? tr('Teslimatlarım', 'My deliveries') : tr('Paket servis', 'Delivery service')}</h1></div>
      <nav aria-label={tr('Paket servis navigasyonu', 'Delivery navigation')}><a href="/satis">{tr('Masalar', 'Tables')}</a>{(courier || b?.branch.assign) && <a href={courier ? '/satis/paket' : '/m/kurye'}>{courier ? tr('Paket servis', 'Delivery service') : tr('Kurye', 'Courier')}</a>}{!courier && register && <button onClick={() => register.openTools(true)}>{tr('Personel', 'Staff')}</button>}{register && <button onClick={register.toggle} aria-label={register.mode === 'dark' ? tr('Açık temaya geç', 'Switch to light theme') : tr('Koyu temaya geç', 'Switch to dark theme')}>{register.mode === 'dark' ? tr('Açık tema', 'Light theme') : tr('Koyu tema', 'Dark theme')}</button>}<button onClick={onLock}>{tr('Kilitle', 'Lock')}</button></nav>
    </header>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status" className="row spread">{notice}<button type="button" onClick={() => setNotice(undefined)}>{t('Tamam')}</button></p>}
    {!b && !error && <p>{tr('Yükleniyor…', 'Loading…')}</p>}
    <FiscalBoundary api={api}>
    {b && <>
      {!courier && <>
        <MarketplaceSync api={api.delivery} board={b} refresh={tryRefresh} onFatal={onFatal} />
        <ServiceNotices api={api} onFatal={onFatal} onClaim={setClaimPending} phoneBusy={form !== undefined} onPhone={n => { setForm(current => current ?? n); }} />
        {form === undefined && <div className="delivery-actions row">
          {b.branch.phone && <><button className="go" disabled={claimPending} onClick={() => { setRemote(false); setForm(''); }}>{b.counts.ALL ? tr('Telefon siparişi', 'Phone order') : tr('Yeni telefon siparişi', 'New phone order')}</button>
            {b.demoSettings?.simulateCalls && <details className="delivery-call-test"><summary>{tr('Arama simülasyonu', 'Call simulation')}</summary><div className="row"><RegisterInput numeric label={tr('Arayan numara', 'Caller number')} type="tel" autoComplete="off" value={phone} onValue={setPhone} aria-label={tr('Arayan numara', 'Caller number')} placeholder="05xx…" /><button onClick={() => send('/incoming', { phone })}>{tr('Çağrı dene', 'Test call')}</button></div></details>}</>}
          {!b.bridgeMode && b.platforms.some(p => p.state === 'OPEN' && !carriers[p.platform]) && <button disabled={claimPending} onClick={() => { setRemote(true); setForm(''); }}>{tr('Platform siparişi dene', 'Test platform order')}</button>}
        {b.platforms.some(p => p.state !== 'NONE') && <details className="delivery-connections"><summary>{tr('Sipariş kanalları', 'Order channels')} <span>{tr('{n}/{total} açık', '{n}/{total} open', { n: b.platforms.filter(p => p.state === 'OPEN').length, total: b.platforms.filter(p => p.state !== 'NONE').length })}</span></summary>
        <nav aria-label={tr('Platform bağlantıları', 'Platform connections')}>{b.platforms.filter(p => p.state !== 'NONE').map(p => <div className="row" key={p.platform}>
          <button className={'dot ' + p.state} disabled={!b.canManage || p.state === 'NONE'} onClick={() => send('/switch', { platform: p.platform, enabled: p.state !== 'OPEN' })}>
          {t(b.labels[p.platform] ?? p.platform)} · {p.state === 'OPEN' ? tr('Açık', 'Open') : p.state === 'CLOSED' ? tr('Kapalı', 'Closed') : tr('Kurulmadı', 'Not set up')}</button>
          {b.canManage && Array.isArray(b.prepMinutes) && typeof p.minutes === 'number' && p.minutes > 0 && !carriers[p.platform] &&
            <PrepTime key={p.minutes} platform={p.platform} label={t(b.labels[p.platform] ?? p.platform)} minutes={p.minutes}
              options={b.prepMinutes} api={api} readLatest={readLatest} onFatal={onFatal} />}
        </div>)}

        </nav></details>}
          {b.canManage && b.acceptsBusy && <BusyState busy={b.busy} api={api} readLatest={readLatest} onFatal={onFatal} />}
          {b.branch.assign && <button aria-pressed={shifts} onClick={() => showShifts(!shifts)}>{tr('Kurye hesabı', 'Courier account')}</button>}
          {b.canManage && (b.demoSettings
            ? <DemoOptions branch={b.branch} simulateCalls={b.demoSettings.simulateCalls} save={async body => { await api.delivery.post('/demo-settings', body); await refresh(); }} />
            : <a className="link" href={panelPath + 'ayarlar'}>{tr('Teslimat ayarları', 'Delivery settings')}</a>)}
        </div>}
      </>}
      {courier && !b.branch.assign && <p>{tr('Bu şubede kurye ataması kapalı.', 'Courier assignment is off at this branch.')} <a href="/satis/paket">{tr('Paket servise dön', 'Back to delivery')}</a></p>}
      {b.branch.assign && <CourierShifts key={membershipId} board={b} api={api.delivery} courier={courier}
        membershipId={membershipId} visible={shifts && form === undefined} stale={!!error}
        onFatal={onFatal} readLatest={readLatest} />}
      {form !== undefined && <OrderForm orderTypes={orderTypes} key={form + remote} remote={remote} api={api.delivery} b={b} phone={form} done={(id, info) => { setRemote(false); setForm(undefined); setNotice(info); if (id) { select(id); void refresh(); } }} />}
      {form === undefined && (courier ? <>{lost}<div className="delivery-filters">{tabs}</div>{b.orders.filter(o => mine && o.shiftId === mine.id).map(detail)}{pagination}</> : <>
        {lost}<div className="delivery-filters">{tabs}</div>
        {!b.counts.ALL ? <section className="delivery-empty-state">
          <strong>{tr('Şu anda sipariş yok', 'No orders right now')}</strong>
          <p>{b.branch.phone ? tr('Telefon siparişi aldığınızda ürünleri seçip teslimatı buradan takip edebilirsiniz.', 'When you take a phone order, choose the items and follow the delivery here.') : tr('Siparişler geldiğinde bu ekranda görünecek.', 'Orders will appear here when they arrive.')}</p>
        </section> : <div className="layout delivery-layout"><section className="delivery-queue" aria-label={tr('Sipariş listesi', 'Order list')}><div className="delivery-section-title"><h2>{tr('Siparişler', 'Orders')}</h2><span>{tr('{n} toplam', '{n} in total', { n: b.counts.ALL ?? 0 })}</span></div>{list}</section><section className="delivery-detail" aria-label={tr('Sipariş ayrıntısı', 'Order details')}>{order ? detail(order) : <div className="card delivery-empty"><strong>{tr('Sipariş seçin', 'Choose an order')}</strong><p>{tr('Sipariş ayrıntıları ve işlemleri burada görünür.', 'Order details and actions appear here.')}</p></div>}</section></div>}
      </>)}
      {import.meta.env.VITE_POS_DEMO === '1' && <small>{tr('Deneme kasası · Gerçek ödeme alınmaz', 'Demo till · No real payments')}</small>}
    </>}
    </FiscalBoundary>
  </div></main>;
}

function DemoOptions({ branch, simulateCalls, save }: {
  branch: Board['branch']; simulateCalls: boolean; save: (options: Record<string, boolean>) => Promise<void>;
}) {
  const { t: tr } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = [
    ['requireMinutes', tr('Hazırlama süresini sor', 'Ask for preparation time'), branch.requireMinutes],
    ['scheduledOrders', tr('İleri tarihli sipariş', 'Scheduled order'), branch.scheduledOrders],
    ['assign', tr('Kendi kuryemi ata', 'Assign my own courier'), branch.assign],
    ['simulateCalls', tr('Arama simülasyonu', 'Call simulation'), simulateCalls],
  ] as const;
  return <details className="delivery-options">
    <summary>{tr('Teslimat ayarları', 'Delivery settings')}</summary>
    <div className="stack">
      {options.map(([key, label, value]) => <label key={key}>
        {label}<input type="checkbox" role="switch" checked={!!value} disabled={busy} onChange={async e => {
          setBusy(true); setError('');
          try { await save({ [key]: e.target.checked }); }
          catch (err) { setError(errorText(err)); }
          finally { setBusy(false); }
        }} />
      </label>)}
      <small>{tr('Bu ayarlar yalnızca bu deneme sekmesinde geçerli.', 'These settings apply only in this demo tab.')}</small>
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
