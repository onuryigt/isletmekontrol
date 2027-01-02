import type { PriceCatalog } from './ticketPrices';
/**
 * Etkin adisyonun React durumu: iyimser görünüm + POS-10a kalıcı kuyruk.
 *
 * - Kesikken açık komutlar (ürün ekleme, adet, not, seçim, taslak silme,
 *   müşteri, kişi sayısı, hesap isteği, adisyon notu, boş adisyonu kapatma)
 *   önce kalıcı kuyruğa yazılır, sonra gönderilir. Çevrimiçiyken `run`
 *   eskisi gibi sunucunun yanıtıyla çözülür; ağ yoksa kayıt kuyruğa yazılır
 *   yazılmaz iyimser adisyonla çözülür (pencereler kapanır, kalem "Kuyrukta").
 * - Sunucu kararı isteyen komutlar (ödeme, ikram, iptal, indirim, taşıma …)
 *   kuyruğa yazılmaz: yalnız çevrimiçi, kuyruk boşken gönderilir.
 * - Çevrimdışı ayarı kapalıysa (`settings.offline.enabled === false`) her
 *   şey eski yoldan (bellekte, 3 deneme) gider.
 */
import { paymentProof } from './offline/paymentProof';
import { externalScope, recoveryFields } from './offline/externalReview';
import { consistentBalance, settlementProof } from './offline/hub/cloudResult';
import { sentLineExtra } from './sentLineExtra';
import { changesPrintedLine, hubPrintedAdds, KITCHEN_SENT_TEXT, sentAtHub } from './offline/kitchenGuard';
import { closedItem, saleHoursSuffix } from './saleHours';
import { useLanguage } from './terminalLanguage';
import { printedAtTill, printLocally } from './offline/localPrint';
import { fromHubTicket, seenAtHub } from './offline/hub/adapt';
import { checkedView, hubRemaining, type BalanceCheck } from './offline/hub/paymentBalance';
import { relayablePay } from './offline/hub/protocol';
import { fmtMoney } from '../../lib/format';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ApiError } from '../../api/client';
import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../lib/pos';
import { CommandQueue, openingName, type CommandQueueOptions } from './commandQueue';
import { requiresOnlinePrice } from './automaticPricing';
import { useOffline } from './offline/OfflineContext';
import { addSentVersion, cmdLineId, isTmpLine, type NewOutboxEntry, type OutboxEntry, ticketCommand, tmpOwner } from './offline/outbox';
import { QUEUEABLE_COMMANDS } from './offline/rebase';
import { waitingPiece, WAITING_PIECE_TEXT } from './offline/moneyAccess';
import type { LocalTicket } from './offline/runtime';
import { amountsOf } from './payment/paymentModel';
import { newOpId, type PosApi } from './posApi';
import { fillWords } from './terminalDictionary';
import { applyOptimistic, type PendingOp, type TicketView } from './ticketModel';

type PayCommand = Extract<TicketCommand, { type: 'PAY' }>;
/** Kesintide aynı anda nakit alınan ikinci adisyon: kendi kalanı kadar ayrı ödeme kaydı olur. */
export interface TogetherPay { ticketId: string; remaining: number; version?: number }
type LocalSendResult = { warning: string | null; queuedForHub?: boolean };

function missingKitchen(stations: string[], tr: (tr: string, en: string) => string) {
  return stations.join(', ') + ' · ' + tr('Mutfak fişi bu kasada basılamadı. Siparişi mutfakta kontrol edin.', 'Kitchen ticket not printed at this till. Check the order with the kitchen.');
}

/** Eski ana kasa adı yalnızca standart uyarıda gönderir. Mesajın kendisi ödeme kararını etkilemez. */
function paymentTerminalName(response: { paymentTerminal?: string; message?: string }) {
  const name = typeof response.paymentTerminal === 'string' ? response.paymentTerminal.trim() : '';
  const legacy = !name && typeof response.message === 'string'
    ? /^Ana kasada ödeme işlemi sürüyor \((.{1,80})\)\. İşlem bitene kadar para almayın\.$/u.exec(response.message)?.[1]
    : undefined;
  return (name || legacy || '').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim().slice(0, 80);
}

export const ONLINE_ONLY_TEXT = 'İnternet gerekli: bu işlem sunucu kararı ister. Bağlantı gelince yeniden deneyin.';

export interface UseTicket {
  /** Ekranda gösterilen (iyimser) adisyon; null: boş yeni satış. */
  view: TicketView | null;
  /** Sunucunun bildiği son hal; çevrimdışı açılmış adisyonda yerel hal (`localOnly`). */
  server: LocalTicket | null;
  /** Sunucuya giden komut var (ödeme, beklet düğmeleri kısa süre kapalı). */
  busy: boolean;
  /** POS-10a: bu adisyonun kuyrukta bekleyen işlem sayısı. */
  queued: number;
  /** D1-15: kuyrukta (gönderilmeyi bekleyen) komut sayısı. */
  pendingCount?: number;
  run(cmd: TicketCommand): Promise<Ticket>;
  runPackage(cmd: import('./ProductPackages').PackageAction, seen: Ticket): Promise<void>;
  prepareExternal(methodId: string, amount: number, ticket: Ticket, intent: import('../../lib/pos').PayFields): Promise<void>;
  cancelExternal(attempted?: boolean): void;
  /**
   * POS-10b: ödeme. `queue`: kalıcı kuyruğa yazılır (kesik, adisyonun kuyruğu
   * dolu ya da adisyon henüz yerel); çevrimiçiyse sunucunun yanıtı beklenir.
   * Değilse doğrudan gönderilir; yanıt kaybolursa (ağ) aynı anahtarla sunucuya
   * sorulur: uygulandıysa o hal döner, sorulamıyorsa nakit kuyruğa (aynı
   * anahtarla) yazılır, diğer yöntemde "sonuç bilinmiyor" hatası verilir.
   */
  runPay(cmd: PayCommand, opts: { queue: boolean; cash?: boolean; card?: boolean; cashFallback?: boolean; cashMethod?: boolean; label?: string; force?: boolean; also?: TogetherPay }): Promise<{ ticket: Ticket; queued: boolean; paymentId?: string | null }>;
  /**
   * Kesikte mutfağa gönder: fiş kasadan basılır, gönderim kuyruğa yazılır ve
   * bağlantı gelince sunucu aynı fişi yeniden bastırmaz. Basılamayan yazıcı varsa `warning` döner.
   */
  sendLocal(): Promise<LocalSendResult>;
  /** Başka bir adisyona geç (null: yeni boş satış). */
  switchTo(ticket: Ticket | null): void;
  /** POS-3: dışarıdan gelen güncel hal (canlı akış, kira); yalnız daha yeni sürüm alınır. */
  adopt(ticket: Ticket): void;
}

const newer = (prev: LocalTicket | null, t: Ticket): LocalTicket => (!prev || prev.localOnly || prev.id !== t.id || t.version >= prev.version ? t : prev);

const PAID_ELSEWHERE = {
  tr: 'Başka kasada bu hesaptan ödeme alınmış. Para almayın. Bağlantı gelince ödeme geçmişini kontrol edin.',
  en: 'Another till has taken a payment for this bill. Do not collect payment. Check the payment history when the connection returns.',
  vars: {} as Record<string, string>,
};

export function useTicket(
  api: PosApi,
  items: ReadonlyMap<string, SaleItem>,
  opts?: Pick<CommandQueueOptions, 'retryDelays' | 'sleep' | 'onResult'> & { currency?: string; timezone?: string; /** Kesikte kasadan basım sorunu (kasiyere gösterilir). */ onLocalPrint?: (text: string) => void },
  groups?: ReadonlyMap<string, SaleOptionGroup>,
  /** POS-3: masa planından açılan adisyonla başla. */
  initial: Ticket | null = null,
  catalog?: PriceCatalog,
): UseTicket {
  const off = useOffline();
  const { t: tr } = useLanguage();
  const rt = off.rt;
  const pricing = useSyncExternalStore(rt.onPricing, () => rt.pricing);
  const [ticketId, setTicketIdState] = useState<string | null>(initial?.id ?? null);
  const [server, setServer] = useState<LocalTicket | null>(() => (initial && !(initial as LocalTicket).localOnly ? rt.beforeOwnOps(initial) : initial));
  const [check, setCheck] = useState<BalanceCheck | null>(null);
  const [direct, setDirect] = useState<PendingOp[]>([]);
  const idRef = useRef(ticketId);
  const serverRef = useRef(server);
  serverRef.current = server;
  const apiRef = useRef(api);
  apiRef.current = api;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const hasSaleHours = useMemo(() => Array.from(items.values()).some(i => i.saleWindow), [items]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  const paymentWarning = useRef<{ key: string; boot: string; message?: string } | null>(null);
  const setTicketId = useCallback((id: string | null) => {
    setCheck(null);
    idRef.current = id;
    paymentWarning.current = null;
    setTicketIdState(id);
  }, []);

  useEffect(() => {
    if (initial && !(initial as LocalTicket).localOnly) rt.noteTicket(initial);
    // yalnız açılışta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bakiye düzeltmesi yalnız bu adisyon ve kesinti için geçerlidir.
  useEffect(() => {
    if (!off.offline) setCheck(null);
  }, [off.offline]);

  // Sunucudan gelen haller (eşitleme, canlı akış).
  useEffect(
    () =>
      rt.onTicket((t) => {
        if (t.id === idRef.current) setServer((prev) => newer(prev, t));
      }),
    [rt],
  );
  // Yerel merkez (ikinci kasa): ekrandaki ana kasa adisyonu yeni yayınla tazelenir.
  // Bekleyen yerel değişiklikler yayının üzerine uygulanmaya devam eder (yayın onları ezmez).
  useEffect(
    () =>
      rt.hub.subscribe(() => {
        const id = idRef.current;
        if (!id) return;
        setServer((prev) => {
          if (!prev || prev.id !== id || !(prev as { fromHub?: true }).fromHub) return prev;
          return rt.hub.hubTicket(id) ?? prev;
        });
      }),
    [rt],
  );
  // İstemci kimlikli adisyon sunucuda başka kimlik aldı / ürünler yeni adisyona aktarıldı.
  useEffect(
    () =>
      rt.onUi((e) => {
        if ((e.type === 'remap' || e.type === 'moved') && e.from === idRef.current) {
          setTicketId(e.to);
          const known = rt.engine.knownTicket(e.to);
          const open = rt.outbox.entries().find((x) => x.ticketId === e.to && x.kind === 'OPEN');
          setServer((prev) => known ?? (open ? rt.localTicket(open) : prev ? { ...prev, id: e.to } : null));
        }
      }),
    [rt, setTicketId],
  );

  // ---- Sunucu kararı isteyen komutlar: bellekteki sıra, yalnız çevrimiçi ----
  const queueRef = useRef<CommandQueue | null>(null);
  const openings = useRef(new Map<string | null, Promise<string>>());
  const directQueue = useCallback((): CommandQueue => {
    const cur = serverRef.current && !serverRef.current.localOnly ? serverRef.current : null;
    let q = queueRef.current;
    if (!q || (cur && q.ticket && q.ticket.id !== cur.id) || (!cur && q.ticket)) {
      const made: CommandQueue = new CommandQueue(cur, {
        open: (id, customerName) => customerName ? apiRef.current.openTableTicket(id, { customerName }) : apiRef.current.openTicket(id),
        send: (id, body) => apiRef.current.command(id, body),
        onTicket: (t) => {
          if (queueRef.current !== made) return;
          if (!idRef.current) setTicketId(t.id);
          if (t.id !== idRef.current) return;
          rt.noteTicket(t);
          setServer((prev) => newer(prev, t));
        },
        ...optsRef.current,
        // POS-4b: yanıtın tamamı (yalnız ekrandaki adisyonun sırasından).
        onResult: (cmd, res) => {
          if (queueRef.current === made) optsRef.current?.onResult?.(cmd, res);
        },
      });
      q = made;
      queueRef.current = q;
    } else if (cur) q.adopt(cur);
    return q;
  }, [rt, setTicketId]);

  const runDirect = useCallback(
    async (cmd: TicketCommand, opId: string = newOpId(), beforeSend?: (ticket: Ticket | null) => void): Promise<Ticket> => {
      if (rt.offline) throw new ApiError(0, ONLINE_ONLY_TEXT, 'OFFLINE');
      const cur = serverRef.current;
      if (cur?.localOnly) throw new ApiError(0, 'Bu adisyon henüz sunucuya ulaşmadı; bağlantı gelince yeniden deneyin.', 'POS_TICKET_LOCAL');
      const member = rt.staff?.membershipId;
      const terminal = rt.terminalId;
      // Kuyruk boşalırken hedef değişirse eski komutu yeni hesaba yönlendirme.
      const checkTarget = (target: Ticket | null) => {
        if (cur && (target?.id !== cur.id ||
            rt.staff?.membershipId !== member || rt.terminalId !== terminal)) {
          throw new ApiError(409, 'Adisyon veya kasiyer değişti. İşlem gönderilmedi.', 'POS_PAY_CHANGED');
        }
        beforeSend?.(target);
      };
      if (cur && rt.outbox.forTicket(cur.id).length) {
        await rt.engine.drain();
        if (rt.outbox.forTicket(cur.id).length) throw new ApiError(0, 'Kuyruktaki işlemler henüz gönderilmedi; gönderilince yeniden deneyin.', 'POS_QUEUE_PENDING');
      }
      // Kuyruğa girmeden önce ekranı, girdikten sonra kuyruğun kendi adisyonunu doğrula.
      checkTarget(cur && idRef.current !== cur.id ? null : serverRef.current);
      const q = directQueue();
      setDirect((p) => [...p, { opId, cmd }]);
      try {
        return await q.run(cmd, opId, checkTarget);
      } finally {
        setDirect((p) => p.filter((x) => x.opId !== opId));
      }
    },
    [rt, directQueue],
  );

  const ticketEntries = useMemo(() => (ticketId ? off.entries.filter((e) => e.ticketId === ticketId) : []), [off.entries, ticketId]);
  const inFlight = useCallback((e: OutboxEntry) => e.state === 'sending' || rt.engine.isAwaited(e.opId), [rt]);

  const baseOf = useCallback(
    (entries: OutboxEntry[]): LocalTicket | null => {
      const cur = serverRef.current;
      if (cur && !cur.localOnly) return cur;
      const open = entries.find((e) => e.kind === 'OPEN');
      return open ? rt.localTicket(open) : cur;
    },
    [rt],
  );

  const opsOf = useCallback(
    (entries: OutboxEntry[]): PendingOp[] => {
      const printed = hubPrintedAdds(entries[0] && rt.hub.mirror.get(entries[0].ticketId));
      // Bu kasada adedi ya da seçimi değiştirilen kalemin eski hali basılmış olabilir: eksik kalmasın diye yeniden basılır.
      for (const { cmd } of entries) if (cmd?.type === 'SET_QUANTITY' || cmd?.type === 'UPDATE_LINE') printed.delete(tmpOwner(cmd.lineId ?? '') ?? '');
      return entries.flatMap((e): PendingOp[] => {
        const cmd = ticketCommand(e);
        if (e.kind !== 'COMMAND' || !cmd) return [];
        return [{ opId: e.opId, cmd, createdAt: e.createdAt, queued: !inFlight(e), outbox: true,
          sentFromVersion: addSentVersion(e), ...(e.discountRule ? { discountRule: e.discountRule } : {}), ...(e.waiterName ? { waiterName: e.waiterName } : {}),
          ...(cmd.type === 'PAY' ? { closes: !!e.closes } : {}), ...(cmd.type === 'ADD_ITEM' && printed.has(e.opId) ? { kitchenSent: true } : {}) }];
      });
    },
    [inFlight, rt],
  );

  /** Kesintide ikinci kasa: ana kasanın kendi değişiklikleri de ekranda ve hesapta. */
  const withHub = useCallback(<T extends Ticket | null>(t: T): T => t && rt.offline && rt.hub.role === 'client' && !(t as LocalTicket).localOnly
    ? seenAtHub(t, rt.hub.mirror.get(t.id), new Set(rt.outbox.entries().map(e => e.opId))) : t, [rt]);

  /** Şu anki iyimser hal (React durumu güncellenmeden önce de doğru). */
  const optimisticNow = useCallback((): TicketView => {
    const id = idRef.current;
    const entries = id ? rt.outbox.forTicket(id) : [];
    const v = checkedView(withHub(baseOf(entries)), opsOf(entries), itemsRef.current, groupsRef.current, rt.offline ? check : null, rt.hub.mirror, rt.pricing, catalogRef.current);
    return (v ?? baseOf(entries)) as TicketView;
  }, [rt, baseOf, withHub, opsOf, check]);

  const printing = useRef(false);
  const ensureNotPrinting = useCallback(() => {
    if (printing.current || (idRef.current && rt.outbox.forTicket(idRef.current).some(e => e.hubPrint?.state === 'printing'))) {
      throw new ApiError(409, 'Mutfak fişi basılıyor. Lütfen bekleyin.', 'POS_KITCHEN_PRINTING');
    }
  }, [rt]);
  const runPackage = useCallback(async (cmd: import('./ProductPackages').PackageAction, seen: Ticket) => {
    const check = (current: Ticket | null) => {
      ensureNotPrinting();
      if (!current || current.id !== seen.id || current.version !== seen.version ||
        current.customerLabel !== seen.customerLabel || current.status !== 'OPEN' ||
        rt.offline || rt.hub.route === 'hub' || rt.hub.unsettledTicket(current) || rt.outbox.forTicket(current.id).length) {
        throw new ApiError(409, 'Adisyon değişti. Paket haklarını yeniden kontrol edin.', 'PACKAGE_CHANGED');
      }
    };
    check(serverRef.current);
    await runDirect(cmd, newOpId(), check);
  }, [ensureNotPrinting, rt, runDirect]);

  const run = useCallback(
    async (input: TicketCommand): Promise<Ticket> => {
      ensureNotPrinting();
      const shownAt = catalogRef.current?.menu.pricedAt;
      // Seçim penceresi açıldıktan sonra da satış bölümü değişebilir.
      if (input.type === 'ADD_ITEM' && input.menuItemId) {
        const item = itemsRef.current.get(input.menuItemId);
        if (item?.centerClosed) throw new ApiError(400, item.name + ' · ' + tr('Bu bölümde satılmıyor', 'Not sold in this section'), 'POS_ITEM_CENTER');
      }
      if (hasSaleHours && (input.type === 'ADD_ITEM' || input.type === 'UPDATE_LINE' || input.type === 'SET_QUANTITY')) {
        if (input.type === 'ADD_ITEM' && input.barcode && !input.menuItemId && (rt.offline || rt.hub.route === 'hub')) {
          throw new ApiError(0, tr('Barkodun satış saatini doğrulamak için bağlantı gerekiyor.', 'Reconnect to check the sale hours for this barcode.'), 'POS_ITEM_HOURS_UNKNOWN');
        }
        const id = input.type === 'ADD_ITEM' ? undefined : cmdLineId(rt.engine.aliasCmd(input));
        const line = id ? optimisticNow()?.lines.find(l => l.id === id || ('lineId' in input && l.id === input.lineId)) : undefined;
        const closed = closedItem(input, itemsRef.current, groupsRef.current ?? new Map(), line, optsRef.current?.timezone, new Date());
        if (closed === 'UNKNOWN_COMPONENT') {
          throw new ApiError(409, tr('Menü içeriğinin satış saati doğrulanamadı. Menüyü yeniden seçerek ekleyin.', 'Cannot verify sale hours for this set. Add it as a new item.'), 'POS_ITEM_HOURS_UNKNOWN');
        }
        if (closed) throw new ApiError(400, closed.name + ' · ' + tr('Satış saati dışında', 'Outside sale hours') + saleHoursSuffix(closed.saleWindow), 'POS_ITEM_HOURS');
      }
      if (QUEUEABLE_COMMANDS.has(input.type) && !rt.policy.enabled && rt.offline) {
        throw new ApiError(0, 'Bu işletmede çevrimdışı satış kapalı: işlem kuyruğa alınmadı. Bağlantı gelince yeniden deneyin.', 'POS_OFFLINE_DISABLED');
      }
      if (input.type === 'SET_INFO' && input.guests && rt.hub.role !== 'none') {
        if (!rt.offline && rt.hub.route !== 'hub') return runDirect(input);
        throw new ApiError(409, tr('Kişi dağılımı için bağlantı gerekli.', 'Reconnect to save guest details.'), 'POS_HUB_GUEST_MIX');
      }
      if (input.type === 'SET_INFO' && input.typeName !== undefined && rt.hub.lacksOrderTypes) {
        if (!rt.offline && rt.hub.route !== 'hub') return runDirect(input);
        throw new ApiError(409, tr('Ana kasa sipariş türünü desteklemiyor. Bağlantıyı bekleyin veya ana kasayı güncelleyin.', 'Order types require a newer main register. Reconnect or update it.'), 'POS_HUB_ORDER_TYPE');
      }
      if (input.type === 'PAYMENT_RESTORE') {
        const original = serverRef.current;
        const member = rt.staff?.membershipId;
        const terminal = rt.terminalId;
        if (!original || !member || rt.offline) throw new ApiError(409, ONLINE_ONLY_TEXT);
        const verify = () => {
          if (rt.offline || rt.staff?.membershipId !== member || rt.terminalId !== terminal ||
              serverRef.current?.id !== original.id || serverRef.current.version !== original.version) {
            throw new ApiError(409, 'Adisyon veya kasiyer değişti. Ödeme geçmişini kontrol edin.', 'POS_PAY_CHANGED');
          }
        };
        await rt.verifyBeforePayment(original.id);
        verify();
        return runDirect(input, newOpId(), current => {
          verify();
          if (!current || current.id !== original.id || current.version !== original.version || current.status !== 'OPEN' ||
              rt.hub.route === 'hub' || rt.hub.unsettledTicket(current) || rt.outbox.forTicket(current.id).length ||
              !current.payments.some(p => p.id === input.paymentId && p.status === 'VOIDED')) {
            throw new ApiError(409, 'Adisyonu ve bekleyen ödemeleri kontrol edin.', 'POS_PAY_CHANGED');
          }
        });
      }
      if (!QUEUEABLE_COMMANDS.has(input.type) || !rt.policy.enabled) return runDirect(input);
      const staff = rt.staff;
      if (!staff) throw new ApiError(401, 'Oturum düştü. PIN ile yeniden giriş yapın.', 'POS_SESSION_REQUIRED');
      const submit = async (entry: NewOutboxEntry) => {
        try { return await rt.submit(entry); }
        catch (err) {
          if (!(err instanceof ApiError) || err.code !== 'POS_STORAGE_WRITE') throw err;
          throw new ApiError(err.status, tr('Cihaza yazılamadı. Boş alanı ve depolama iznini kontrol edin.',
            'Could not save on this device. Check free space and storage permissions.'), err.code);
        }
      };
      let cmd = rt.engine.aliasCmd(input);
      const offline = rt.offline;
      let lineId = cmdLineId(cmd);
      if (idRef.current && (waitingPiece(lineId, rt.outbox.forTicket(idRef.current)) || rt.hub.mirror.get(idRef.current)?.lineOps?.[tmpOwner(lineId ?? '') ?? ''] === 'TREAT')) throw new ApiError(409, WAITING_PIECE_TEXT, 'POS_WAITING_PIECE');
      const currentId = idRef.current;
      let mergedLine = false;
      if (currentId && (offline || rt.outbox.forTicket(currentId).length)) {
        const view = optimisticNow();
        // Kesintide hesabı başka kasa kapattı, bu ekran açık kaldı: kapanan adisyona ürün eklenmez, yeniden para alınmaz.
        if (offline && view?.queuedClose) {
          throw new ApiError(409, 'Bu adisyonun ödemesi alındı ve kapandı. Yeni satış açın.', 'POS_CLOSED_ELSEWHERE');
        }
        const row = lineId ? view?.lines.find(l => l.id === lineId) : undefined;
        const protectedLine = lineId && (row?.sent || printedAtTill(currentId, lineId));
        if ((protectedLine && changesPrintedLine(cmd, row?.quantity ?? Infinity)) ||
            (cmd.type === 'DISCARD' && (view?.lines.some(l => l.sent) || printedAtTill(currentId)))) {
          throw new ApiError(409, KITCHEN_SENT_TEXT, 'POS_KITCHEN_SENT');
        }
        mergedLine = !!row?.mergedAdds?.length;
        const collected = (view?.paidTotal ?? 0) + (view?.pendingTotal ?? 0);
        if (collected > 0 && (cmd.type === 'REMOVE_LINE' || cmd.type === 'SET_QUANTITY' ||
            cmd.type === 'UPDATE_LINE' || cmd.type === 'DISCARD')) {
          const next = cmd.type === 'DISCARD' ? null : applyOptimistic(view, [{ opId: 'check', cmd, queued: true }],
            itemsRef.current, groupsRef.current, rt.pricing, catalogRef.current);
          if (!next || next.localPriceIssue || next.total < collected) {
            const detail = next && !next.localPriceIssue ? ` ${fmtMoney(collected - next.total)} fazla ödeme kalır.` : '';
            throw new ApiError(409, `Bu değişiklik uygulanmadı.${detail} Önce adisyonun ödemelerini kontrol edin.`, 'POS_PAY_CHANGED');
          }
        }
        // Sunucu gönderilmiş satırın adet artışını anında basar. Basılan adedi
        // değiştirme, farkı sonraki gönderime kadar geri alınabilir tut.
        if (protectedLine && row && (cmd.type === 'SET_QUANTITY' || cmd.type === 'UPDATE_LINE')
            && cmd.quantity !== undefined && cmd.quantity > row.quantity) {
          cmd = sentLineExtra(row, cmd, itemsRef.current, groupsRef.current ?? new Map<string, SaleOptionGroup>());
          lineId = undefined;
        }
      }

      // Birleşen satırda yalnız ilk eklemeyi düşürmek kalanları adisyonda bırakır.
      // Tüm eklemelerden sonra aynı satırı kaldır. Tek ekleme hiç gitmediyse geri çek.
      if (cmd.type === 'REMOVE_LINE' && !mergedLine && isTmpLine(lineId) && (await rt.engine.cancelQueuedAdd(lineId))) return optimisticNow();

      let tid = idRef.current;
      // Boş satışta kimlik henüz yok. Kimlik atandıktan sonra yalnız o
      // adisyonun dokunuşları açılışın kalıcı kaydını bekler.
      const pending = openings.current.get(tid);
      if (pending) {
        tid = await pending;
      } else if (!tid) {
        const customerName = openingName(cmd);
        const named: { saved?: Awaited<ReturnType<typeof submit>> } = {};
        const opening: Promise<string> = Promise.resolve().then(async () => {
          const open = await rt.newOpenEntry(customerName ? { customerName } : {}, offline);
          openings.current.set(open.ticketId, opening);
          if (openings.current.get(null) === opening) {
            openings.current.delete(null);
            setTicketId(open.ticketId);
          }
          try {
            const { stored, outcome } = await submit(open);
            if (customerName) named.saved = { stored, outcome };
            outcome.catch(() => undefined); // hata komutun sonucuyla da gelir
            if (idRef.current === open.ticketId) setServer((prev) => (prev && !prev.localOnly ? prev : rt.localTicket(stored)));
          } catch (err) {
            if (idRef.current === open.ticketId) setTicketId(null);
            throw err;
          } finally {
            openings.current.delete(open.ticketId);
          }
          return open.ticketId;
        }).finally(() => {
          if (openings.current.get(null) === opening) openings.current.delete(null);
        });
        openings.current.set(null, opening);
        tid = await opening;
        if (named.saved) {
          const result = await named.saved.outcome;
          return result.status === 'ok' ? result.ticket : rt.localTicket(named.saved.stored);
        }
      }
      tid = rt.engine.ticketAlias(tid);
      const line = lineId ? optimisticNow().lines.find((l) => l.id === lineId) : undefined;
      const { outcome } = await submit({
        ...(shownAt && (cmd.type === 'ADD_ITEM' || cmd.type === 'UPDATE_LINE') ? { pricedAt: shownAt } : {}),
        opId: newOpId(),
        terminalId: rt.terminalId,
        ticketId: tid,
        kind: 'COMMAND',
        cmd,
        base: cmd.type === 'SET_TICKET_NOTE' ? { note: serverRef.current?.ticketNote ?? null }
          : lineId ? { lineId, quantity: line?.quantity, note: line?.note ?? null, sent: line?.sent, name: line?.name, fromTmp: isTmpLine(lineId) } : undefined,
        membershipId: staff.membershipId,
        staffName: staff.name,
        createdAt: new Date().toISOString(),
        offline,
      });
      const res = await outcome;
      if (res.status !== 'ok') return optimisticNow();
      // POS-4b: çevrimiçi yanıtın tamamı (ör. ADD_ITEM `campaignChoices`); kuyruktan sonradan gidende yok.
      if (res.result) optsRef.current?.onResult?.(cmd, res.result);
      return res.ticket;
    },
    [rt, runDirect, optimisticNow, setTicketId, ensureNotPrinting, tr, hasSaleHours],
  );

  /** POS-10b: ödemeyi kalıcı kuyruğa yazar; çevrimiçiyse sunucunun yanıtını bekler, kesikse iyimser (yerelde kapanmış) hali döner. */
  const queuePay = useCallback(
    async (cmd: PayCommand, opId: string, label?: string, force = false, source: 'new' | 'cash' | 'recovery' = 'new', also?: TogetherPay): Promise<{ ticket: Ticket; queued: boolean }> => {
      if (!rt.policy.enabled) throw new ApiError(0, 'Bu işletmede çevrimdışı satış kapalı: ödeme bağlantı gelince alınır.', 'POS_OFFLINE_DISABLED');
      const staff = rt.staff;
      if (!staff) throw new ApiError(401, 'Oturum düştü. PIN ile yeniden giriş yapın.', 'POS_SESSION_REQUIRED');
      const tid0 = idRef.current;
      if (!tid0) throw new ApiError(400, 'Adisyon boş.', 'POS_TICKET_EMPTY');
      const tid = rt.engine.ticketAlias(tid0);
      // Ödeme penceresinden sonra fiyat veya kalan değişmiş olabilir.
      // Ana kasa yanıtı gecikirse fişten önce aynı denetimi tekrarla.
      await rt.outbox.verifyPayments(tid);
      const replayBalance = source === 'recovery' && !rt.offline ? cmd.expectedRemaining : undefined;
      function checkBalance(ticket: Ticket) {
        if (idRef.current !== tid0 || rt.staff?.membershipId !== staff?.membershipId || !ticket || ticket.status !== 'OPEN') {
          throw new ApiError(409, 'Adisyon veya kasiyer değişti. Ödeme gönderilmedi.', 'POS_PAY_CHANGED');
        }
        if (ticket.needsGuestCount) throw new ApiError(409, 'Servis bedeli için kişi sayısını girin.', 'POS_GUEST_COUNT_REQUIRED');
        if (ticket.localPriceIssue || requiresOnlinePrice(rt.pricing)) {
          throw new ApiError(409, 'Net tutar doğrulanamadı. Ana kasadan kontrol etmeden ödeme almayın.', 'POS_HUB_PRICE_UNKNOWN');
        }
        // Sunucuya gönderilmiş nakdin yanıtı kaybolduysa çevrimiçi tekrar,
        // ilk işlem anahtarı ve ilk bakiye ile yapılır. Yerel tahsilat ve
        // fişte ise her zaman eldeki güncel bakiyeyi doğrula.
        const left = replayBalance ?? amountsOf(ticket).remaining;
        if (!Number.isSafeInteger(left) || left <= 0 || (cmd.expectedRemaining != null && cmd.expectedRemaining !== left) ||
          !Number.isSafeInteger(cmd.amount) || (cmd.amount ?? 0) <= 0 || (cmd.amount ?? 0) > left) {
          throw new ApiError(409, 'Hesap değişti. Para almadan tutarı yeniden girin.', 'POS_HUB_PAY_STALE');
        }
        return left;
      }
      const before = optimisticNow();
      const left = checkBalance(before);
      const closes = (cmd.amount ?? 0) >= left && rt.autoCloseOnPaid;
      const draft: NewOutboxEntry = {
        opId, terminalId: rt.terminalId, ticketId: tid, kind: 'COMMAND', cmd, membershipId: staff.membershipId, staffName: staff.name,
        // Harici cihazdan kesintide çekilen kart, bağlantı dönse de eşleme kuyruğuna aittir.
        createdAt: new Date().toISOString(), offline: rt.offline || !!cmd.matchLater, closes,
        paymentCurrency: before.currency ?? optsRef.current?.currency,
      };
      // §24: ikinci kasa ana kasa yolundaysa nakit, parayı almadan (fiş, çekmece) ÖNCE ana kasadan
      // kısa süreli ayırma istenir (ödeme oluşmaz). Para alınınca kesin kayıt fiş işaretiyle gider.
      let viaHub = false;
      const warning = paymentWarning.current;
      paymentWarning.current = null;
      // İnternet açıkken de hizmet yanıt vermeyebilir. Kuyruktaki nakit
      // ödemede ana kasanın bildiği bakiyeyi atlama.
      const verifyAfterReload = rt.hub.needsPaymentCheck;
      // Daha önce açılmış bir hesap başka kasada ödenmiş olabilir. Bağlantı
      // geçişinde yol henüz seçilmemişse veya yanıt kayıpsa eski bakiyeyi alma.
      const entries = rt.outbox.forTicket(tid);
      const localOpen = !rt.hub.mirror.get(tid) &&
        !entries.some(e => e.terminalId !== draft.terminalId || e.relay || e.noRelay || e.maybeSent || e.relayed) &&
        entries.some(e => e.kind === 'OPEN' && !e.relayed && e.terminalId === draft.terminalId);
      const strictClient = rt.hub.role === 'client' && (!rt.offline || (!cmd.matchLater && !localOpen));
      const waitForHub = () => new ApiError(409, (verifyAfterReload ? 'Kasa yeniden açıldı. ' : '') + 'Ana kasada kalan tutarı doğrulamadan para almayın. Bağlantıyı kontrol edin.', 'POS_HUB_PAY_HELD');
      // Yeniden açılışta yalnız bu cihazdan hiç çıkmamış yeni nakit işleminde
      // başka bir kasanın tahsilat yapmış olması mümkün değil.
      const localCash = localOpen && rt.offline && source === 'cash' && !cmd.matchLater && !cmd.externalCardConfirmed && rt.policy.allowCash;
      if ((strictClient || (verifyAfterReload && !localCash)) && (rt.hub.route !== 'hub' || !relayablePay(cmd as unknown as Record<string, unknown>))) throw waitForHub();
      const key = JSON.stringify([tid, staff.membershipId, cmd.paymentMethodId, cmd.amount, left]);
      if (force && (!rt.offline || rt.hub.route !== 'hub' || warning?.key !== key)) {
        throw new ApiError(409, 'Ödeme koşulları değişti. Para almadan önce hesabı kontrol edin.', 'POS_PAY_CHANGED');
      }
      if (rt.hub.route === 'hub' && relayablePay(cmd as unknown as Record<string, unknown>)) {
        // Eski uyarı açıkken diğer kasa tahsilata başlamış veya hesabı kapatmış olabilir.
        const answer = await rt.hub.payCheck(draft);
        if (!force && answer.kind === 'unreachable') throw waitForHub();
        if (force && answer.kind === 'unreachable') {
          throw new ApiError(409, 'Ana kasa yanıt vermedi. Para almadan önce bağlantıyı kontrol edin.', 'POS_HUB_PAY_HELD');
        }
        if (answer.kind === 'rejected' && answer.response.code === 'PAY_BUSY' && !answer.response.paymentInProgress) {
          const h = answer.response.ticket;
          if (!h || h.id !== tid || h.priceIncomplete || h.lines.some(l => l.incomplete) ||
              !Number.isSafeInteger(h.total) || !Number.isSafeInteger(h.paid) || (h.paid ?? -1) < 0 ||
              (h.net !== undefined && h.net !== h.total) || (h.remaining !== undefined && h.remaining !== left) ||
              h.total - (h.paid ?? 0) !== left) {
            throw new ApiError(409, 'Tutar doğrulanamadı. Para almayın. Ana kasada menüyü yenileyip ödeme geçmişini kontrol edin.', 'POS_HUB_PAY_STALE');
          }
        }
        const sameWarning = force && answer.kind === 'rejected' && answer.response.code === 'PAY_BUSY' &&
          !answer.response.paymentInProgress && warning?.boot === answer.response.boot && warning?.message === answer.response.message;
        const r = sameWarning ? ({ kind: 'accepted' } as const) : answer;
        if (r.kind === 'rejected') {
          const h = r.response.ticket?.id === tid ? r.response.ticket : null;
          const own = new Set(rt.outbox.entries().map((e) => e.opId));
          const seen = h ? fromHubTicket(h, own) : null;
          const rest = h ? hubRemaining(h) : null;
          if (h && r.response.code === 'PAY_STALE' && rt.offline && idRef.current === tid0 && rt.staff?.membershipId === staff.membershipId) {
            const entries = rt.outbox.forTicket(tid);
            const local = applyOptimistic(baseOf(entries), opsOf(entries), itemsRef.current, groupsRef.current, rt.pricing, catalogRef.current);
            setCheck({ ticket: h, boot: r.response.boot, stateVersion: r.response.stateVersion, localTotal: local?.total ?? before.total });
          }
          const busy = r.response.code === 'PAY_BUSY';
          if (busy && r.response.paymentInProgress) {
            const terminal = paymentTerminalName(r.response);
            if (r.response.paymentUncertain) {
              const amount = r.response.pendingAmount;
              const label = typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 ? ' · ' + fmtMoney(amount) : '';
              throw new ApiError(409, `${terminal || 'Ana kasa'}${label} · Ödeme belirsiz. Tekrar para almayın.`, 'POS_HUB_PAY_HELD');
            }
            throw new ApiError(409, `Ana kasada ödeme işlemi sürüyor${terminal ? ` (${terminal})` : ''}. İşlem bitene kadar para almayın.`, 'POS_HUB_PAY_HELD');
          }
          if (busy) paymentWarning.current = { key, boot: r.response.boot, message: r.response.message };
          const paidElsewhere = !h && r.response.code === 'PAY_STALE' && r.response.paidElsewhere === true;
          const closed = r.response.code === 'TICKET_CLOSED' || rest === 0;
          const words: { tr: string; en: string; vars: Record<string, string> } | null = busy || closed || seen?.localPriceIssue ? null
            : paidElsewhere ? PAID_ELSEWHERE
            : rest !== null ? { tr: 'Hesap ana kasada değişmiş: kalan {kalan}. Para almayın, önce tutarı yeniden girin.',
              en: 'The bill changed on the main till: {kalan} remaining. Do not collect payment before entering the amount again.', vars: { kalan: fmtMoney(rest) } }
            : null;
          const text = seen?.localPriceIssue && r.response.code === 'PAY_STALE'
            ? 'Hesap değişmiş. Tutar doğrulanamadı. Para almayın. Ana kasada menüyü ve ödeme geçmişini kontrol edin.'
            : busy
            ? (r.response.message ?? 'Başka kasada ödeme alınıyor olabilir. Önce oraya sorun.')
            : closed
              ? 'Bu adisyon ana kasada kapanmış ya da hesabı ödenmiş. Para almayın.'
              : words ? fillWords(words.tr, words.vars) : 'Hesap ana kasada değişmiş. Para almadan tutarı yeniden girin.';
          const code = busy ? 'POS_HUB_PAY_BUSY' : r.response.code === 'TICKET_CLOSED' ? 'POS_HUB_TICKET_CLOSED' : 'POS_HUB_PAY_STALE';
          throw new ApiError(409, text, code, seen || words ? { ...(seen ? { ticket: seen } : {}), ...(words ? { words } : {}) } : undefined);
        }
        if (r.kind === 'waiting') {
          throw new ApiError(409, 'Önceki ödeme ana kasaya iletiliyor. Bu payı henüz almayın. Bağlantıyı kontrol edip tekrar deneyin.', 'POS_HUB_PAY_WAITING');
        }
        if (checkBalance(optimisticNow()) !== left) {
          throw new ApiError(409, 'Hesap değişti. Para almadan tutarı yeniden girin.', 'POS_HUB_PAY_STALE');
        }
        if (r.kind !== 'accepted') throw waitForHub();
        viaHub = true;
      }
      // Birlikte tahsil: ikinci adisyonun kaydı birincininkiyle aynı anda yazılır. Yalnız bu kasanın
      // kesin bildiği hesapta; ana kasada öteki kasalar tahsil edemesin diye ayrılır.
      const other: NewOutboxEntry | null = also ? {
        opId: newOpId(), terminalId: rt.terminalId, ticketId: also.ticketId, kind: 'COMMAND',
        cmd: { type: 'PAY', paymentMethodId: cmd.paymentMethodId, mode: 'AMOUNT', amount: also.remaining, tendered: also.remaining, expectedRemaining: also.remaining, ...(cmd.note ? { note: cmd.note } : {}),
          // Nakit tek seferde alınır: çekmeceyi ekrandaki hesabın ödemesi açar, bu ödeme dönüşte bir daha açmaz.
          localPrinted: ['DRAWER'] },
        membershipId: staff.membershipId, staffName: staff.name, createdAt: draft.createdAt, offline: true, closes: rt.autoCloseOnPaid, paymentCurrency: draft.paymentCurrency,
      } : null;
      const otherChanged = () => new ApiError(409, 'Öteki hesap değişti. İki hesap için de para almadan tutarı yeniden kontrol edin.', 'POS_PAY_TOGETHER');
      // Nakit alındıktan sonra bağlantının gelmesi hesabı değiştirmez: yalnız öteki hesabın aynı kaldığına bakılır.
      const otherSame = () => {
        const due = rt.hub.role !== 'client' && rt.db.persistent ? rt.togetherNow(also!.ticketId) : null;
        return !!due && 'remaining' in due && due.remaining === also!.remaining && (!held || held.check());
      };
      const verifyOther = async () => {
        await rt.outbox.verifyPayments(also!.ticketId);
        const due = await rt.togetherDue(also!.ticketId, also!.version, other!.opId);
        if (!('remaining' in due) || due.remaining !== also!.remaining) throw otherChanged();
      };
      let held: Awaited<ReturnType<typeof rt.hub.holdPayment>> = null;
      if (other) {
        if (!rt.canPayTogether || viaHub || source !== 'cash' || also!.ticketId === tid || !closes && cmd.amount !== left) throw otherChanged();
        await verifyOther();
        if (rt.hub.role === 'hub' && !(held = await rt.hub.holdPayment(other))) throw otherChanged();
        if (!otherSame()) {
          held?.release();
          throw otherChanged();
        }
      }
      let printWarning: string | undefined;
      let reserved = false;
      const verifyCash = source === 'cash' ? async () => {
        // Yeni nakdi fiş veya çekmeceden önce denetle. Daha önce alınmış
        // paranın aynı anahtarla kurtarılmasını bu denetim engellememeli.
        // Açık liste başka sekmede yenilenmiş, ekrandaki eski kopya bellekte kalmış olabilir.
        // Ana kasanın doğruladığı ve henüz yerelde açılan hesaplar bu listede olmayabilir.
        const requireOpen = !viaHub && !serverRef.current?.localOnly && !entries.some(e => e.kind === 'OPEN');
        const latest = await rt.latestCachedTicket(tid, undefined, { requireListed: requireOpen });
        if (rt.terminalId !== draft.terminalId || rt.staff !== staff || idRef.current !== tid0) {
          throw new ApiError(409, 'Adisyon veya kasiyer değişti. Ödeme gönderilmedi.', 'POS_PAY_CHANGED');
        }
        const base = serverRef.current;
        if (requireOpen && !latest) {
          const words = {
            tr: 'Adisyon açık listede yok. Para almadan önce bağlantıyı ve hesabı kontrol edin.',
            en: 'This ticket is no longer listed as open. Check the connection and the ticket before taking payment.',
            vars: {},
          };
          throw new ApiError(409, words.tr, 'POS_HUB_PAY_STALE', { words });
        }
        // Tutar aynı kalsa bile devir, masa veya ürün değişmiş olabilir.
        // Yeni nakitte onaylanan sürümü fiş ve çekmeceden önce yeniden doğrula.
        if (latest && base && latest.version >= base.version && (latest.version !== before.version ||
            latest.status !== 'OPEN' ||
            latest.total !== base.total || latest.paidTotal !== base.paidTotal ||
            (latest.pendingTotal ?? 0) !== (base.pendingTotal ?? 0) ||
            amountsOf(latest).remaining !== amountsOf(base).remaining)) {
          // Sadece aynı görevlinin görmeye yetkili olduğu adisyonu tazele.
          const [visible] = await rt.snapshots.visibleCached(draft.terminalId, staff.membershipId, [latest]);
          const refresh = visible && rt.staff === staff && rt.terminalId === draft.terminalId &&
            tid === idRef.current && !rt.outbox.forTicket(tid).length && latest.version > base.version;
          if (refresh) setServer(prev => newer(prev, latest));
          throw new ApiError(409, 'Hesap değişti. Para almadan tutarı yeniden girin.', 'POS_HUB_PAY_STALE',
            refresh ? { ticket: latest } : undefined);
        }
        if (other) await verifyOther();
      } : null;
      const dropReviews = async () => {
        await rt.printReviews.remove(draft.terminalId, opId);
        if (other) await rt.printReviews.remove(draft.terminalId, other.opId);
      };
      const print = async () => {
        if (verifyCash) await verifyCash();
        // Kesikte fiş ve mutfak fişi kasadan basılır; sonuç ödemeyle birlikte kuyruğa yazılır.
        if (rt.offline && !cmd.localPrinted) {
          const local = await printLocally(opId, sentAtHub(before, rt.hub.mirror.get(tid)), staff.name, { methodId: cmd.paymentMethodId, paymentCurrency: draft.paymentCurrency, amount: cmd.amount ?? left, tendered: cmd.tendered, tip: cmd.tip, closes }, {
            earlier: rt.outbox.forTicket(tid),
            beforePayment: async () => {
              await rt.printReviews.begin({
                opId, ticketId: tid, terminalId: draft.terminalId, ticket: rt.ticketName(tid),
                membershipId: staff.membershipId, staffName: staff.name, amount: cmd.amount ?? left, card: !!cmd.matchLater, at: draft.createdAt, paymentCurrency: draft.paymentCurrency,
              });
              reserved = true;
              // Birlikte alınan nakitte kasa yarıda kapanırsa iki hesap da kendi tutarıyla kontrol listesinde kalır.
              if (other) {
                try {
                  await rt.printReviews.begin({
                    opId: other.opId, ticketId: other.ticketId, terminalId: draft.terminalId, ticket: rt.ticketName(other.ticketId),
                    membershipId: staff.membershipId, staffName: staff.name, amount: also!.remaining, card: false, at: draft.createdAt, paymentCurrency: draft.paymentCurrency,
                  });
                } catch (error) {
                  await rt.printReviews.remove(draft.terminalId, opId);
                  reserved = false;
                  throw error;
                }
              }
              // Disk yazımı beklerken başka sekme ödeme almış olabilir.
              // Bu noktada yazıcıya henüz iş gitmedi. Yalnız bu niyeti kaldır.
              if (verifyCash) {
                try {
                  await verifyCash();
                } catch (error) {
                  await dropReviews();
                  reserved = false;
                  throw error;
                }
              }
              if (!rt.running || rt.terminalId !== draft.terminalId || rt.staff?.membershipId !== staff.membershipId) throw review();
            },
          });
          if (local?.marks.length) cmd = { ...cmd, localPrinted: local.marks };
          // Adisyon değişirse eski kalemlerin adetlerini yalnız basıldıkları yazıcıdan düş.
          if (local.kitchen.length && local.marks.some(mark => mark.includes(':KITCHEN:'))) {
            draft.hubPrint = {
              state: local.unsure ? 'unsure' : 'done', marks: local.marks, routes: local.kitchenRoutes,
              lines: local.kitchen.map(({ id, quantity }) => ({ id, quantity })),
              label: rt.ticketName(tid), at: Date.now(),
            };
          }
          const alerts: string[] = [];
          if (local.missingStations) alerts.push(missingKitchen(local.missingStations, tr));
          if (local.receiptDeferred) alerts.push('Önceki ödeme tutarı doğrulanamadı. Bu cihaz kapanış fişi basmadı. Adisyonu ana kasadan kontrol edin.');
          if (local.pendingPayment) {
            draft.pendingPaymentPrint = local.pendingPayment;
            const held = local.pendingPayment.flatMap(p => p.marks);
            if (held.some(m => m.endsWith(':RECEIPT'))) {
              alerts.push('Fiş sonucu belirsiz. Tekrar basmadan önce yazıcıyı ve çekmeceyi kontrol edin.');
            } else if (held.includes('DRAWER')) {
              alerts.push('Çekmecenin açıldığı doğrulanamadı. Tekrar açmadan önce kontrol edin.');
            }
          }
          if (local.unsure) alerts.push('Mutfak fişinin sonucu belirsiz. Mutfakta kontrol edin.');
          if (local.pendingPayment && viaHub) alerts.push('Ana kasaya iletildikten sonra belirsiz işlem otomatik tekrarlanmaz.');
          if (local.pendingPayment) void rt.log.add('report', `${alerts.join(' ')} · Adisyon ${tid} · İşlem ${opId}`);
          if (local.tillUnavailable) alerts.push(viaHub
            ? 'Fiş bu cihazda basılamadı. Ana kasayı kontrol edin.'
            : 'Fiş bağlantı gelince basılacak.');
          if (local.error) alerts.push(`Fiş kasadan basılamadı (${local.error}). Bağlantı gelince basılacak.`);
          if (alerts.length) printWarning = alerts.join(' ');
          // §24: kesin kayıt fiş sonucunu taşır; boş liste "bu cihaz basamadı, ana kasa bassın" demektir.
          if (viaHub && !cmd.localPrinted) cmd = { ...cmd, localPrinted: [] };
        }
      };
      const submit = () => {
        if (reserved && (!rt.running || rt.terminalId !== draft.terminalId || rt.staff?.membershipId !== staff.membershipId)) throw review();
        // İkinci kasanın interneti açık olsa bile ana kasaya ayrılan
        // ödeme bulut yanıtını beklemez. Kalıcı kayıt sonrası aktarılır.
        if (viaHub && !rt.offline) {
          if (rt.hub.route !== 'hub') throw waitForHub();
          return rt.enqueue({ ...draft, cmd: { ...cmd, localPrinted: cmd.localPrinted ?? [] }, offline: true })
            .then(stored => ({ stored, outcome: Promise.resolve({ status: 'queued' as const, entry: stored }) }));
        }
        if (other && !otherSame()) throw reserved ? review() : otherChanged();
        const entry = { ...draft, cmd };
        return other ? rt.submit(entry, other) : rt.submit(entry);
      };
      const review = (saved = false) => {
        const amount = other ? `${fmtMoney((cmd.amount ?? left) + also!.remaining)} (${rt.ticketName(tid)} + ${rt.ticketName(other.ticketId)})` : fmtMoney(cmd.amount ?? left);
        const message = saved
          ? `${amount} ödeme kaydedildi. Toplamı ve iki kasanın kayıtlarını kontrol edin. Tekrar para almayın.`
          : `${amount} ödeme bu kasaya kaydedilmedi. Çıkan fiş geçersiz. ${cmd.matchLater
            ? 'Kart cihazındaki işlemi kontrol edin. Tekrar çekim yapmayın.'
            : 'Bu işlem için nakit aldıysanız geri verin.'} Tekrar para almayın. Adisyonu ve kasaları kontrol edin.`;
        void rt.log.add('report', `${message} · Adisyon ${tid} · İşlem ${opId}`);
        return new ApiError(409, message, 'POS_PAY_REVIEW');
      };
      const collect = async () => {
        if (rt.hub.role !== 'hub') {
          await print();
          return submit();
        }
        const local = await rt.hub.localPayment({ ...draft, cmd: { ...cmd, expectedRemaining: cmd.expectedRemaining ?? left } }, print, (updated) => {
          if (idRef.current !== tid0 || rt.staff?.membershipId !== staff.membershipId) throw review();
          const current = optimisticNow();
          const remaining = updated ?? left;
          if (!current || current.status !== 'OPEN' || current.localPriceIssue || current.total !== before.total ||
              amountsOf(current).remaining !== remaining || (cmd.amount ?? left) > remaining) throw review();
          if (updated !== undefined) {
            cmd = { ...cmd, expectedRemaining: remaining };
            draft.closes = cmd.amount === remaining && rt.autoCloseOnPaid;
          }
          return submit();
        });
        if (!local || (!local.ok && local.printed)) throw review();
        if (!local.ok) {
          if (local.response.code === 'PAY_BUSY') {
            throw new ApiError(409, local.response.message ?? 'Başka kasada ödeme alınıyor olabilir. Önce oraya sorun.', 'POS_HUB_PAY_HELD');
          }
          throw new ApiError(409, 'Hesap ana kasada değişmiş. Para almadan tutarı yeniden girin.', 'POS_HUB_PAY_STALE');
        }
        if (!local.value) throw review();
        return local.value;
      };
      const { stored, outcome } = await collect().then(async result => {
        // Kuyruğa kalıcı yazı tamamlanmadan inceleme kaydını silme. Temizleme
        // sorunu, yazılmış bir ödemenin tekrar istenmesine yol açmamalı.
        if (reserved) await dropReviews().catch(() => undefined);
        return result;
      }).finally(() => {
        held?.release();
        rt.printReviews.finish(opId);
        if (other) rt.printReviews.finish(other.opId);
      });
      // §24: kesin kayıt hemen ana kasaya gider; ulaşmazsa kuyruk yeniden dener.
      if (viaHub) void rt.hub.sendPay(opId);
      if (label) void rt.trackPayPrint(stored, label);
      // İki kayıt da yazıldı. Ekrandaki hesap reddedilse bile öteki hesabın nakdi alınmıştır.
      const res = await outcome.catch((error: unknown) => {
        throw other ? Object.assign(new ApiError(409, error instanceof Error ? error.message : '', 'POS_PAY_TOGETHER_SAVED'), { cause: error }) : error;
      });
      const ticket = res.status === 'ok' ? res.ticket : optimisticNow();
      if (!ticket || (ticket.paidTotal ?? 0) + (ticket.pendingTotal ?? 0) > ticket.total) throw review(true);
      if (res.status !== 'ok' && !rt.db.persistent && !ticket.queuedClose) {
        printWarning = ['Ödeme yalnızca bellekte. Eşitleme bitene kadar bu sayfayı kapatmayın veya yenilemeyin.', printWarning].filter(Boolean).join(' ');
      }
      return { ticket: printWarning ? { ...ticket, localPrintWarning: printWarning } : ticket, queued: res.status !== 'ok' };
    },
    [rt, optimisticNow, baseOf, opsOf, tr],
  );

  const printAndQueue = useCallback(async (): Promise<LocalSendResult> => {
    const staff = rt.staff;
    const tid0 = idRef.current;
    if (!staff || !tid0) throw new ApiError(409, 'Adisyonu yeniden açın.', 'POS_TICKET_EMPTY');
    if (!rt.offline || !rt.policy.enabled) throw new ApiError(0, ONLINE_ONLY_TEXT, 'OFFLINE');
    const opId = newOpId();
    const entry: NewOutboxEntry = {
      opId, terminalId: rt.terminalId, ticketId: rt.engine.ticketAlias(tid0),
      kind: 'COMMAND', cmd: { type: 'SEND', holdCourses: false },
      membershipId: staff.membershipId, staffName: staff.name, createdAt: new Date().toISOString(), offline: true,
    };
    return rt.hub.withLocalPrint(opId, async () => {
      const view = sentAtHub(optimisticNow(), rt.hub.mirror.get(entry.ticketId));
      const local = await printLocally(opId, view, staff.name, null, {
        earlier: rt.outbox.forTicket(view.id),
        beforeKitchen: async (marks, lines, routes) => {
          // Sırayı ayır. Yazıcı sonucu alınmadan bu kayıt tamamlanmış
          // bir gönderim olarak görünmez ve başka kasaya iletilemez.
          await rt.enqueue({ ...entry, cmd: undefined, hubPrint: {
            localSend: true, state: 'printing', marks, routes, lines: lines.map(({ id, quantity }) => ({ id, quantity })),
            label: view.tableName || staff.name, at: Date.now(),
          } });
        },
      });
      const stored = rt.outbox.byOp(opId);
      if (!local.jobs || !local.marks.length) {
        if (rt.hub.route === 'hub') {
          // Yerel yazıcı işi almadı. Aynı kayıtla ana kasanın basmasını iste.
          if (stored) await rt.outbox.update(stored.seq, { cmd: entry.cmd, hubPrint: undefined });
          else await rt.submit(entry);
          return { warning: null, queuedForHub: true };
        }
        if (stored) await rt.outbox.remove(stored.seq);
        if (!local.jobs && local.missingStations) throw new ApiError(0, missingKitchen(local.missingStations, tr), 'POS_LOCAL_PRINT_FAILED');
        if (!local.jobs) throw new ApiError(400, 'Mutfağa gönderilecek yeni ürün yok ya da bu ürünler için yazıcı tanımlı değil.', 'POS_NOTHING_TO_SEND');
        throw new ApiError(0, `Mutfak fişi basılamadı (${local.error ?? 'kasa yanıt vermedi'}). Yazıcıyı kontrol edip yeniden deneyin.`, 'POS_LOCAL_PRINT_FAILED');
      }
      if (!stored?.hubPrint || stored.hubPrint.state !== 'printing') {
        return { warning: 'Mutfak fişinin sonucu kaydedilemedi. Tekrar göndermeden önce mutfağı kontrol edin.' };
      }
      await rt.outbox.update(stored.seq, {
        cmd: { type: 'SEND', holdCourses: false, localPrinted: local.marks },
        hubPrint: { ...stored.hubPrint, state: local.unsure ? 'unsure' : 'done', marks: local.marks },
      });
      const alerts: string[] = [];
      if (local.missingStations) alerts.push(missingKitchen(local.missingStations, tr));
      if (local.unsure) alerts.push('Yazıcıdan yanıt gelmedi. Fişi tekrar göndermeden önce mutfağı kontrol edin.');
      if (local.error) alerts.push(`Bir yazıcı basamadı (${local.error}). O fiş bağlantı gelince basılacak.`);
      return { warning: alerts.join(' ') || null };
    });
  }, [rt, optimisticNow, tr]);

  type CardHold = NewOutboxEntry & { localReservation?: true };
  const external = useRef<CardHold | undefined>(undefined);
  useEffect(() => () => {
    const pending = external.current;
    if (pending) rt.printReviews.finish(pending.opId);
  }, [rt]);
  const releaseExternal = useCallback(async (hold: CardHold) => {
    try {
      if (!await rt.printReviews.claimExternalCancel(hold.terminalId, hold.opId)) return;
      if (!hold.localReservation) await rt.results.save(hold, { status: 'REJECTED' });
      await rt.printReviews.remove(hold.terminalId, hold.opId);
    } finally { rt.printReviews.finish(hold.opId); }
  }, [rt]);
  const cancelExternal = useCallback((attempted = false) => {
    const saved = external.current;
    external.current = undefined;
    if (saved && !attempted) void releaseExternal(saved).catch(() => {});
    else if (saved) rt.printReviews.finish(saved.opId);
  }, [rt, releaseExternal]);
  useEffect(() => {
    if (external.current && external.current.ticketId !== ticketId) cancelExternal(true);
  }, [ticketId, cancelExternal]);
  const prepareExternal = useCallback(async (methodId: string, amount: number, ticket: Ticket, intent: import('../../lib/pos').PayFields) => {
    const staff = rt.staff;
    const terminalId = rt.terminalId;
    const remaining = amountsOf(ticket).remaining;
    const local = rt.hub.role === 'hub';
    const online = rt.hub.onlineHoldReady;
    if (rt.hub.directCard && rt.hub.unsettledTicket(ticket)) {
      throw new ApiError(409, 'Bu hesapta ana kasanın bekleyen işlemi var. Kart çekmeyin. Ana kasayı bağlayıp ödeme geçmişini kontrol edin.', 'POS_HUB_CARD_HELD');
    }
    const ready = () => local ? rt.hub.role === 'hub' : online ? rt.hub.onlineHoldReady : rt.hub.route === 'hub';
    if (!staff || rt.offline || !rt.db.persistent || !ready() ||
        (!local && rt.hub.mirror.hub?.cloudReservations !== true) || external.current) {
      throw new ApiError(409, 'Ana kasa ayırmaya hazır değil. Kart çekmeyin.', 'POS_HUB_CARD_HELD');
    }
    const current = () => rt.terminalId === terminalId && rt.staff?.membershipId === staff.membershipId &&
      idRef.current === ticket.id && ready() && !rt.offline &&
      serverRef.current?.status === 'OPEN' && !serverRef.current.localOnly &&
      !rt.outbox.forTicket(ticket.id).length && amountsOf(serverRef.current).remaining === remaining;
    await rt.verifyBeforePayment(ticket.id);
    if (!current()) throw new ApiError(409, 'Hesap değişti. Kart çekmeyin.', 'POS_PAY_CHANGED');
    const applied = new Set(serverRef.current?.appliedOps?.map(id => id.toLowerCase()));
    if (Object.keys(rt.hub.mirror.get(ticket.id)?.paidOps ?? {}).some(id => !applied.has(id.toLowerCase()))) {
      throw new ApiError(409, PAID_ELSEWHERE.tr, 'POS_HUB_PAY_STALE', { words: PAID_ELSEWHERE });
    }
    const hold: NewOutboxEntry = {
      paymentCurrency: ticket.currency ?? optsRef.current?.currency,
      opId: newOpId(), terminalId, ticketId: ticket.id, kind: 'COMMAND', membershipId: staff.membershipId,
      staffName: staff.name, createdAt: new Date().toISOString(), offline: false,
      cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: methodId, amount, expectedRemaining: remaining },
    };
    // Pencere gösterilmeden önce aynı kimlikle yeniden bulunabilecek bir iz bırak.
    await rt.printReviews.begin({
      opId: hold.opId, paymentCurrency: hold.paymentCurrency, ticketId: ticket.id, terminalId, membershipId: staff.membershipId, staffName: staff.name,
      amount, at: hold.createdAt, ticket: rt.ticketName(ticket.id), card: true, confirmation: true,
      external: 'ASK', ...(local ? { reservedHere: true } : { reservedHub: true }), methodId, expectedRemaining: remaining, scope: externalScope(ticket), recovery: recoveryFields(intent),
    });
    if (local) {
      const saved = { ...hold, localReservation: true as const };
      if (!current()) {
        await releaseExternal(saved);
        throw new ApiError(409, 'Hesap değişti. Kart çekmeyin.', 'POS_PAY_CHANGED');
      }
      external.current = saved;
      return;
    }
    const ack = await rt.hub.payCheck(hold, undefined, online ? 'onlineHold' : 'hold').catch(() => null);
    if (!current() || ack?.kind !== 'accepted' || ack.response.cloudHeld !== true || ack.response.opId !== hold.opId) {
      await releaseExternal(hold).catch(() => {});
      throw new ApiError(409, ack?.kind === 'rejected' && ack.response.message || 'Hesap ayrılamadı. Kart çekmeyin.', 'POS_HUB_CARD_HELD');
    }
    external.current = hold;
  }, [rt, releaseExternal]);

  const runPay = useCallback(
    async (cmd: PayCommand, o: { queue: boolean; cash?: boolean; card?: boolean; cashFallback?: boolean; cashMethod?: boolean; label?: string; force?: boolean; also?: TogetherPay }): Promise<{ ticket: Ticket; queued: boolean; paymentId?: string | null }> => {
      ensureNotPrinting();
      const ticketId = idRef.current;
      const staff = rt.staff;
      if (!ticketId || !staff) throw new ApiError(409, 'Adisyonu yeniden açın.', 'POS_TICKET_EMPTY');
      // Capture the cashier's balance before awaiting anything. A live update
      // during PAY/status lookup must not silently rebase a cash replay.
      const seen = serverRef.current;
      if (seen?.hubTypeUnknown && catalogRef.current?.menu.typePrices?.length) {
        throw new ApiError(409, tr('Hesap tutarı doğrulanamadı. Bağlantı gelene kadar ödeme almayın.', 'The total could not be verified. Wait for the connection before taking payment.'), 'POS_HUB_ORDER_TYPE');
      }
      const expectedRemaining = cmd.expectedRemaining ?? (seen?.id === ticketId ? amountsOf(seen).remaining : undefined);
      const terminalId = rt.terminalId;
      const unchanged = (current: Ticket | null) => {
        if (!seen || !current || current.id !== ticketId || seen.id !== ticketId ||
            current.status !== 'OPEN' || current.tableId !== seen.tableId ||
            current.customerLabel !== seen.customerLabel || current.total !== seen.total ||
            amountsOf(current).remaining !== amountsOf(seen).remaining) return false;
        // Hızlı ödemede sıradaki tek değişiklik masanın ödeme aşamasına geçişi olabilir.
        return current.version === seen.version || (!!seen.tableId && !seen.payingAt &&
          !!current.payingAt && current.version === seen.version + 1);
      };
      // Aynı oturumda kayıtlı belirsiz işlemi yalnız sorgula. Bu dokunuş
      // sırasında eski işlem çözülse bile yeni bir ödeme oluşturulmaz.
      if (rt.hasLostPayment(ticketId)) {
        await rt.verifyBeforePayment(ticketId);
        throw new ApiError(409, 'Ödeme geçmişini kontrol edin. Yeni tahsilat yapılmadı.', 'POS_PAY_REVIEW');
      }
      // Eşitlemeden önce sayfa kapanırsa bellek kuyruğu geri getirilemez.
      if (o.queue && !rt.db.persistent && !window.confirm(
        tr('{tutar} ödeme yalnızca bellekte tutulacak. Bağlantı gelmeden sayfayı yeniler veya kapatırsanız kayıt kaybolur. Devam edilsin mi?', 'The {tutar} payment will be kept only in memory. If you refresh or close the page before the connection is back, the record is lost. Continue?', { tutar: fmtMoney(cmd.amount ?? expectedRemaining ?? 0) })
      )) throw new ApiError(409, 'Ödeme kaydedilmedi. Bağlantı gelince tekrar deneyin.', 'POS_MEMORY_CANCELLED');
      const verify = (current: Ticket | null) => {
        if (ticketId !== idRef.current || rt.staff?.membershipId !== staff.membershipId ||
            rt.terminalId !== terminalId ||
            (cmd.matchLater && (!o.queue || !rt.policy.cardLater || rt.hub.role === 'client' || rt.hub.needsPaymentCheck)) ||
            ((!o.queue || cmd.matchLater) && (!unchanged(current) || !unchanged(serverRef.current)))) {
          throw new ApiError(409, 'Adisyon veya kasiyer değişti. Ödeme gönderilmedi.', 'POS_PAY_CHANGED');
        }
        if (cmd.foreign && (rt.offline || rt.hub.route === 'hub' || o.cashFallback || o.queue)) {
          throw new ApiError(409, 'Döviz için bağlantıyı kontrol edin.', 'POS_PAY_CHANGED');
        }
        // Yalnız ana kasa kesikse sunucudaki kalan eskidir: ana kasada bekleyen para henüz ona ulaşmadı.
        const applied = new Set(current?.appliedOps?.map(id => id.toLowerCase()));
        if (!rt.offline && Object.keys(rt.hub.mirror.get(ticketId)?.paidOps ?? {}).some(id => !applied.has(id.toLowerCase()))) {
          throw new ApiError(409, PAID_ELSEWHERE.tr, 'POS_HUB_PAY_STALE', { words: PAID_ELSEWHERE });
        }
        // Ana kasa kapalıyken son yayınında bekleyen işlemi olan adisyonun
        // sunucudaki kalanı eski olabilir. Özel düğmeler de bu kontrolden geçer.
        if (!o.queue && current && rt.hub.role === 'client' && rt.hub.route !== 'hub' &&
            rt.hub.unsettledTicket(current)) {
          throw new ApiError(409, 'Bu hesapta ana kasanın bekleyen işlemi var. Ödeme almayın. Ana kasayı bağlayıp ödeme geçmişini kontrol edin.', 'POS_HUB_PAY_STALE');
        }
        if (!o.queue && o.cashFallback && rt.hub.route === 'hub') {
          throw new ApiError(409, 'Ana kasa bağlantısı değişti. Tutarı yeniden kontrol edin.', 'POS_PAY_CHANGED');
        }
      };
      const prepared = external.current;
      const paymentCurrency = prepared?.paymentCurrency ?? (seen?.id === ticketId ? seen.currency : undefined) ?? optsRef.current?.currency;
      if (prepared && (prepared.cmd?.type !== 'PAY' || prepared.terminalId !== terminalId ||
          prepared.membershipId !== staff.membershipId || prepared.ticketId !== ticketId || o.queue ||
          prepared.cmd.paymentMethodId !== cmd.paymentMethodId || prepared.cmd.amount !== cmd.amount ||
          prepared.cmd.expectedRemaining !== expectedRemaining || (prepared.localReservation ? rt.hub.role !== 'hub' : rt.hub.route !== 'hub' && !rt.hub.onlineHoldReady))) {
        if (cmd.externalCardConfirmed && !o.queue && prepared.cmd?.type === 'PAY' &&
            prepared.terminalId === terminalId && prepared.ticketId === ticketId && prepared.membershipId === staff.membershipId &&
            prepared.cmd.paymentMethodId === cmd.paymentMethodId && prepared.cmd.amount === cmd.amount) {
          await rt.printReviews.retainCharge(terminalId, prepared.opId);
        }
        throw new ApiError(409, 'Hesap değişti. Kartı yeniden çekmeyin.', 'POS_PAY_CHANGED');
      }
      // Pay yalnız çevrimiçi yeniden doğrulanabilir. Düz nakit kuyruğuna dönüştürme.
      const cashShare = o.cashFallback && !cmd.approval && cmd.mode === 'SPLIT' && !cmd.lines?.length &&
        !cmd.splitLabel && seen?.split?.mode === 'EQUAL' && seen.split.nextShare === cmd.amount
        ? { parts: seen.split.parts, paidParts: seen.split.paidParts, nextShare: seen.split.nextShare } : undefined;
      const simpleCash = !!o.cashFallback && !cmd.approval && (!cmd.mode || cmd.mode === 'AMOUNT' || cmd.mode === 'FULL') && !cmd.lines?.length;
      const opId = prepared?.opId ?? newOpId();
      return rt.printReviews.confirm({
        paymentCurrency,
        ...(!o.queue && !o.card && { simpleCash, expectedRemaining,
          ...((o.cashMethod || o.cashFallback) && !simpleCash && !cashShare && { manualCash: true }),
          ...(cashShare && { cashShare }),
          ...((cashShare || simpleCash) && cmd.tendered !== undefined && { tendered: cmd.tendered }) }),
        ...(cmd.externalCardConfirmed && { external: 'CHARGED' as const, reservedHub: !!prepared && !prepared.localReservation, reservedHere: prepared?.localReservation,
          expectedRemaining, scope: seen ? externalScope(seen) : undefined, recovery: recoveryFields(cmd) }),
        terminalId, opId, ticketId, membershipId: staff.membershipId, staffName: staff.name, ticket: rt.ticketName(ticketId),
        methodId: cmd.paymentMethodId, tip: cmd.tip ?? 0,
        amount: cmd.amount ?? expectedRemaining ?? 0, card: !!(o.card || cmd.matchLater), at: new Date().toISOString(),
      }, async retain => {
        await rt.verifyBeforePayment(ticketId);
        verify(serverRef.current);
        if (o.queue) return queuePay(cmd, opId, o.label, !!o.force, o.cash ? 'cash' : 'new', o.also);
        let hold: NewOutboxEntry | undefined = prepared?.localReservation ? undefined : prepared;
        const report = async (ticket: Ticket, paymentId?: string) => {
          const p = ticket.payments.find(p => p.id === paymentId);
          if (!hold || hold.cmd?.type !== 'PAY' || !p?.id || p.amount !== hold.cmd.amount ||
              (p.paymentMethodId && p.paymentMethodId !== cmd.paymentMethodId)) return;
          const status = p.status ?? 'SUCCESS';
          const remaining = amountsOf(ticket).remaining;
          if (status === 'PENDING' || status === 'PENDING_DEVICE_VOID' ||
              (status === 'SUCCESS' && !consistentBalance(ticket))) {
            await rt.results.watch(hold, p.id, ticket.version);
            const latest = rt.engine.knownTicket(ticket.id);
            if (latest && latest.version > ticket.version) await rt.results.observe(latest);
          } else if ((status === 'SUCCESS' && remaining > 0) || status === 'FAILED' || status === 'VOIDED') {
            const proof = status === 'SUCCESS' && rt.hub.mirror.hub?.settlementProof ? settlementProof(ticket, p.id) : undefined;
            await rt.results.save(hold, { status, paymentId: p.id, version: ticket.version, remaining, ...(proof && { proof }) }, p.tip).catch(() => {});
          } else void rt.hub.payCheck(hold, undefined, 'check').catch(() => {});
        };
        try {
          const heldError = () => new ApiError(409, 'Ana kasada ödeme doğrulanamadı. Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.', 'POS_HUB_CARD_HELD');

          if (prepared?.localReservation) {
            external.current = undefined;
          } else if (prepared) {
            const beforeSendFailure = async (): Promise<never> => {
              if (cmd.externalCardConfirmed) await rt.printReviews.markUnsentCharge(terminalId, opId).catch(() => {});
              throw heldError();
            };
            if (cmd.externalCardConfirmed && rt.hub.mirror.hub?.chargeNotice) {
              const ack = await rt.hub.payCheck(prepared, undefined, 'charged').catch(() => null);
              if (ack?.kind !== 'accepted' || !ack.response.cloudHeld || ack.response.opId !== opId) return beforeSendFailure();
            }
            const check = await rt.hub.payCheck(prepared, undefined, 'check').catch(() => null);
            if (check?.kind !== 'accepted' || check.response.opId !== prepared.opId) return beforeSendFailure();
            external.current = undefined;
          } else if (rt.hub.route === 'hub') {
            // Yalnız tutar ve işlem kimliği. Kalemler, kart bilgileri ve onay ana kasaya gitmez.
            hold = {
              opId, terminalId, ticketId, kind: 'COMMAND', membershipId: staff.membershipId,
              staffName: staff.name, createdAt: new Date().toISOString(), offline: false,
              cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: cmd.paymentMethodId,
                amount: cmd.amount ?? expectedRemaining, expectedRemaining },
            };
            const ack = await rt.hub.payCheck(hold, undefined, cmd.externalCardConfirmed ? 'notice' : 'hold').catch(() => null);
            if (ack?.kind === 'rejected' && ack.response.message) throw new ApiError(409, ack.response.message, 'POS_HUB_CARD_HELD');
            if (ack?.kind !== 'accepted' || ack.response.cloudHeld !== true || ack.response.opId !== opId) throw heldError();
          }
          const ticket = await runDirect(cmd, opId, current => {
            verify(current);
            if ((rt.hub.route === 'hub' || (!!prepared && rt.hub.onlineHoldReady)) !== !!hold) throw heldError();
          }).catch(async err => {
            // Belirsiz sonuç ve devam eden cihaz işlemi ayırmayı korur.
            const rejected = err instanceof ApiError && ([400, 403, 422].includes(err.status) ||
              (err.status === 409 && ['TICKET_VERSION', 'POS_PAY_CHANGED', 'POS_PROMO_CHANGED', 'POS_QUEUE_PENDING'].includes(err.code ?? '')));
            if (hold && !cmd.externalCardConfirmed && rejected) {
              await rt.results.save(hold, { status: 'REJECTED' }).catch(() => {});
            }
            throw err;
          });
          // A replay or another terminal's settlement can add several payments
          // to this snapshot. Resolve the command by key, never by row order.
          const before = new Set(seen?.payments.map(p => p.id));
          const fresh = ticket.payments.filter(p => !before.has(p.id));
          if (fresh.length === 1) {
            const p = fresh[0];
            await report(ticket, p.id);
            return { ticket, queued: false, paymentId: p.id };
          }
          const status = await apiRef.current.opStatus(opId).catch(() => null);
          if (status?.clientOpId !== opId || !status.applied || status.ticket?.id !== ticketId) {
            return { ticket, queued: false, paymentId: null };
          }
          const latest = newer(ticket, status.ticket);
          if (latest.version > ticket.version) {
            rt.noteTicket(latest);
            if (ticketId === idRef.current) setServer(prev => newer(prev, latest));
          }
          await report(latest, status.payment?.id);
          return { ticket: latest, queued: false, paymentId: status.payment?.id ?? null };
        } catch (err) {
          // Gönderilmeden reddedildi (kesik, kuyruk, yerel adisyon) ya da sunucu yanıt verdi: olduğu gibi.
          const sent = err instanceof TypeError || err instanceof SyntaxError || (err instanceof ApiError && (err.status === 0 || err.status >= 500) && !['OFFLINE', 'POS_QUEUE_PENDING', 'POS_TICKET_LOCAL'].includes(err.code ?? ''));
          if (!sent) throw err;
          // Yanıt kayboldu: yeniden denemeden önce aynı anahtarla sorulur (çift tahsilat olmasın).
          const st = await apiRef.current.opStatus(opId).catch(() => null);
          if (st?.clientOpId === opId && st.ticket &&
              paymentProof(st, ticketId, cmd.paymentMethodId, cmd.amount ?? expectedRemaining, cmd.tip)) {
            await report(st.ticket, st.payment?.id);
            rt.noteTicket(st.ticket);
            if (st.ticket.id === idRef.current) setServer((prev) => newer(prev, st.ticket!));
            return { ticket: st.ticket, queued: false, paymentId: st.payment?.id ?? null };
          }
          // Sunucuya sorulamadı: nakit aynı anahtarla kuyruğa (sunucuya ulaşmışsa tekrar sayılır); diğerleri bilinmiyor.
          // Kalem veya kişi dağılımını düz tutar olarak yeniden göndermek
          // aynı bakiye ile farklı bir ödeme kaydı yaratabilir.
          const missing = !st || (st.clientOpId === opId && st.applied === false && !st.hidden && !st.abandoned &&
            (!st.type || st.type === 'PAY') && (!st.ticketId || st.ticketId === ticketId) &&
            !st.ticket && !st.payment && !st.cashDiff && !st.cashDiffRest && !st.print);
          if (o.cashFallback && rt.db.persistent && simpleCash && !cmd.approval && missing && terminalId === rt.terminalId && ticketId === idRef.current && rt.staff?.membershipId === staff.membershipId &&
              rt.policy.enabled && rt.policy.allowCash && expectedRemaining !== undefined) {
            try {
              return await queuePay({ ...cmd, mode: 'AMOUNT', expectedRemaining }, opId, o.label, false, 'recovery');
            } catch {
              // A failed enqueue cannot tell us whether the original PAY reached
              // the server. Preserve that original key for reconciliation below.
            }
          }
          retain();
          await rt.rememberLostOp({ opId, paymentCurrency, ticketId, terminalId, methodId: cmd.paymentMethodId, tip: cmd.tip ?? 0, amount: cmd.amount ?? expectedRemaining, card: o.card, label: o.label ?? 'Ödeme', at: new Date().toISOString(), membershipId: staff.membershipId });
          throw new ApiError(409, 'Ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin. Bağlantıyı ve ödeme geçmişini kontrol edin.', 'POS_PAY_UNKNOWN', { reviewOpId: opId });
        }
      });
    },
    [rt, runDirect, queuePay, ensureNotPrinting, tr],
  );

  const switchTo = useCallback(
    (ticket: Ticket | null) => {
      const shown = ticket && !(ticket as LocalTicket).localOnly ? rt.beforeOwnOps(ticket) : ticket;
      if (ticket && !(ticket as LocalTicket).localOnly) rt.noteTicket(ticket);
      openings.current.delete(null);
      setTicketId(ticket?.id ?? null);
      serverRef.current = shown;
      setServer(shown);
      setDirect([]);
      queueRef.current = null;
    },
    [rt, setTicketId],
  );

  const adopt = useCallback(
    (ticket: Ticket) => {
      if (rt.noteTicket(ticket) && ticket.id === idRef.current) setServer((prev) => newer(prev, ticket));
    },
    [rt],
  );

  const sendLocal = useCallback(async () => {
    ensureNotPrinting();
    printing.current = true;
    try {
      return await printAndQueue();
    } finally {
      printing.current = false;
    }
  }, [ensureNotPrinting, printAndQueue]);

  // Yerel adisyonun kuyruğu tümden vazgeçildiyse ekran boş satışa döner.
  useEffect(() => {
    if (server?.localOnly && !ticketEntries.some((e) => e.kind === 'OPEN') && !rt.engine.knownTicket(server.id) && rt.engine.ticketAlias(server.id) === server.id && !rt.hub.hubTicket(server.id)) {
      setTicketId(null);
      setServer(null);
    }
  }, [server, ticketEntries, rt, setTicketId]);

  const base = useMemo(() => {
    if (server && !server.localOnly) return server;
    const open = ticketEntries.find((e) => e.kind === 'OPEN');
    return open ? rt.localTicket(open) : server;
  }, [server, ticketEntries, rt, pricing]);
  const pendingOps = useMemo(() => [...opsOf(ticketEntries), ...direct], [ticketEntries, direct, opsOf, off.hub]);
  const local = rt.offline || ticketEntries.length > 0 || !!base?.localOnly;
  const view = useMemo(() => {
    const v = checkedView(withHub(base), pendingOps, items, groups, off.offline ? check : null, rt.hub.mirror, pricing, catalog);
    if (local && v?.status === 'OPEN' && !v.localPriceIssue && requiresOnlinePrice(pricing)) {
      return { ...v, localPriceIssue: 'INCOMPLETE' as const };
    }
    return v;
  }, [base, withHub, pendingOps, items, groups, pricing, catalog, local, off.offline, check, rt, off.hub]);
  const busy = direct.length > 0 || ticketEntries.some(e => inFlight(e) || e.hubPrint?.state === 'printing');
  const queued = ticketEntries.filter((e) => !inFlight(e)).length;
  // D1-15: bu adisyonun gönderilmeyi bekleyen bütün komutları (kalıcı kuyruk + sunucuya giden).
  const pendingCount = ticketEntries.length + direct.length;
  return useMemo(() => ({ view, server: base, busy, queued, pendingCount, run, runPackage, prepareExternal, cancelExternal, runPay, sendLocal, switchTo, adopt }), [view, base, busy, queued, pendingCount, run, runPackage, prepareExternal, cancelExternal, runPay, sendLocal, switchTo, adopt]);
}
