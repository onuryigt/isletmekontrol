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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../lib/pos';
import { CommandQueue, type CommandQueueOptions } from './commandQueue';
import { useOffline } from './offline/OfflineContext';
import { cmdLineId, isTmpLine, type OutboxEntry } from './offline/outbox';
import { QUEUEABLE_COMMANDS } from './offline/rebase';
import type { LocalTicket } from './offline/runtime';
import { newOpId, type PosApi } from './posApi';
import { applyOptimistic, type PendingOp, type TicketView } from './ticketModel';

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
  /** Başka bir adisyona geç (null: yeni boş satış). */
  switchTo(ticket: Ticket | null): void;
  /** POS-3: dışarıdan gelen güncel hal (canlı akış, kira); yalnız daha yeni sürüm alınır. */
  adopt(ticket: Ticket): void;
}

const newer = (prev: LocalTicket | null, t: Ticket): LocalTicket => (!prev || prev.localOnly || prev.id !== t.id || t.version >= prev.version ? t : prev);

export function useTicket(
  api: PosApi,
  items: ReadonlyMap<string, SaleItem>,
  opts?: Pick<CommandQueueOptions, 'retryDelays' | 'sleep' | 'onResult'>,
  groups?: ReadonlyMap<string, SaleOptionGroup>,
  /** POS-3: masa planından açılan adisyonla başla. */
  initial: Ticket | null = null,
): UseTicket {
  const off = useOffline();
  const rt = off.rt;
  const [ticketId, setTicketIdState] = useState<string | null>(initial?.id ?? null);
  const [server, setServer] = useState<LocalTicket | null>(initial);
  const [direct, setDirect] = useState<PendingOp[]>([]);
  const idRef = useRef(ticketId);
  const serverRef = useRef(server);
  serverRef.current = server;
  const apiRef = useRef(api);
  apiRef.current = api;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  const setTicketId = useCallback((id: string | null) => {
    idRef.current = id;
    setTicketIdState(id);
  }, []);

  useEffect(() => {
    if (initial && !(initial as LocalTicket).localOnly) rt.noteTicket(initial);
    // yalnız açılışta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sunucudan gelen haller (eşitleme, canlı akış).
  useEffect(
    () =>
      rt.onTicket((t) => {
        if (t.id === idRef.current) setServer((prev) => newer(prev, t));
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
  const openingRef = useRef<Promise<string> | null>(null);
  const directQueue = useCallback((): CommandQueue => {
    const cur = serverRef.current && !serverRef.current.localOnly ? serverRef.current : null;
    let q = queueRef.current;
    if (!q || (cur && q.ticket && q.ticket.id !== cur.id) || (!cur && q.ticket)) {
      const made: CommandQueue = new CommandQueue(cur, {
        open: (id) => apiRef.current.openTicket(id),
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
    async (cmd: TicketCommand): Promise<Ticket> => {
      if (rt.offline) throw new ApiError(0, ONLINE_ONLY_TEXT, 'OFFLINE');
      const cur = serverRef.current;
      if (cur?.localOnly) throw new ApiError(0, 'Bu adisyon henüz sunucuya ulaşmadı; bağlantı gelince yeniden deneyin.', 'POS_TICKET_LOCAL');
      if (cur && rt.outbox.forTicket(cur.id).length) {
        await rt.engine.drain();
        if (rt.outbox.forTicket(cur.id).length) throw new ApiError(0, 'Kuyruktaki işlemler henüz gönderilmedi; gönderilince yeniden deneyin.', 'POS_QUEUE_PENDING');
      }
      const q = directQueue();
      const opId = newOpId();
      setDirect((p) => [...p, { opId, cmd }]);
      try {
        return await q.run(cmd, opId);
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
    (entries: OutboxEntry[]): PendingOp[] => entries.filter((e) => e.kind === 'COMMAND' && e.cmd).map((e) => ({ opId: e.opId, cmd: e.cmd!, queued: !inFlight(e) })),
    [inFlight],
  );

  /** Şu anki iyimser hal (React durumu güncellenmeden önce de doğru). */
  const optimisticNow = useCallback((): Ticket => {
    const id = idRef.current;
    const entries = id ? rt.outbox.forTicket(id) : [];
    const v = applyOptimistic(baseOf(entries), opsOf(entries), itemsRef.current, groupsRef.current);
    return (v ?? baseOf(entries)) as Ticket;
  }, [rt, baseOf, opsOf]);

  const run = useCallback(
    async (input: TicketCommand): Promise<Ticket> => {
      if (QUEUEABLE_COMMANDS.has(input.type) && !rt.policy.enabled && rt.offline) {
        throw new ApiError(0, 'Bu işletmede çevrimdışı satış kapalı: işlem kuyruğa alınmadı. Bağlantı gelince yeniden deneyin.', 'POS_OFFLINE_DISABLED');
      }
      if (!QUEUEABLE_COMMANDS.has(input.type) || !rt.policy.enabled) return runDirect(input);
      const staff = rt.staff;
      if (!staff) throw new ApiError(401, 'Oturum düştü. PIN ile yeniden giriş yapın.', 'POS_SESSION_REQUIRED');
      const cmd = rt.engine.aliasCmd(input);
      const offline = rt.offline;
      const lineId = cmdLineId(cmd);

      // Henüz gönderilmemiş eklemenin kalemi siliniyorsa ekleme kuyruktan çıkar (sunucuya hiç gitmez).
      // Hiç gönderilmemişse ekleme kuyruktan çıkar; gönderilmiş olabilirse REMOVE_LINE eklemenin arkasına yazılır.
      if (cmd.type === 'REMOVE_LINE' && isTmpLine(lineId) && (await rt.engine.cancelQueuedAdd(lineId))) return optimisticNow();

      let tid = idRef.current;
      if (!tid) {
        // Hızlı satış: adisyon ilk komutla açılır (istemci kimliğiyle); art arda dokunuşta tek açılış.
        openingRef.current ??= (async () => {
          const open = await rt.newOpenEntry({}, offline);
          setTicketId(open.ticketId);
          try {
            const { stored, outcome } = await rt.submit(open);
            outcome.catch(() => undefined); // hata komutun sonucuyla da gelir
            if (idRef.current === open.ticketId) setServer((prev) => (prev && !prev.localOnly ? prev : rt.localTicket(stored)));
          } catch (err) {
            if (idRef.current === open.ticketId) setTicketId(null);
            throw err;
          }
          return open.ticketId;
        })().finally(() => {
          openingRef.current = null;
        });
        tid = await openingRef.current;
      }
      tid = rt.engine.ticketAlias(tid);
      const line = lineId ? optimisticNow().lines.find((l) => l.id === lineId) : undefined;
      const { outcome } = await rt.submit({
        opId: newOpId(),
        terminalId: rt.terminalId,
        ticketId: tid,
        kind: 'COMMAND',
        cmd,
        base: lineId ? { lineId, quantity: line?.quantity, note: line?.note ?? null, sent: line?.sent, name: line?.name, fromTmp: isTmpLine(lineId) } : undefined,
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
    [rt, runDirect, optimisticNow, setTicketId],
  );

  const switchTo = useCallback(
    (ticket: Ticket | null) => {
      if (ticket && !(ticket as LocalTicket).localOnly) rt.noteTicket(ticket);
      setTicketId(ticket?.id ?? null);
      setServer(ticket);
      setDirect([]);
      queueRef.current = null;
    },
    [rt, setTicketId],
  );

  const adopt = useCallback(
    (ticket: Ticket) => {
      rt.noteTicket(ticket);
      if (ticket.id === idRef.current) setServer((prev) => newer(prev, ticket));
    },
    [rt],
  );

  // Yerel adisyonun kuyruğu tümden vazgeçildiyse ekran boş satışa döner.
  useEffect(() => {
    if (server?.localOnly && !ticketEntries.some((e) => e.kind === 'OPEN') && !rt.engine.knownTicket(server.id) && rt.engine.ticketAlias(server.id) === server.id) {
      setTicketId(null);
      setServer(null);
    }
  }, [server, ticketEntries, rt, setTicketId]);

  const base = useMemo(() => {
    if (server && !server.localOnly) return server;
    const open = ticketEntries.find((e) => e.kind === 'OPEN');
    return open ? rt.localTicket(open) : server;
  }, [server, ticketEntries, rt]);
  const pendingOps = useMemo(() => [...opsOf(ticketEntries), ...direct], [ticketEntries, direct, opsOf]);
  const view = useMemo(() => applyOptimistic(base, pendingOps, items, groups), [base, pendingOps, items, groups]);
  const busy = direct.length > 0 || ticketEntries.some(inFlight);
  const queued = ticketEntries.filter((e) => !inFlight(e)).length;
  // D1-15: bu adisyonun gönderilmeyi bekleyen bütün komutları (kalıcı kuyruk + sunucuya giden).
  const pendingCount = ticketEntries.length + direct.length;
  return useMemo(() => ({ view, server: base, busy, queued, pendingCount, run, switchTo, adopt }), [view, base, busy, queued, pendingCount, run, switchTo, adopt]);
}
