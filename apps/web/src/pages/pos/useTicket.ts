/**
 * Etkin adisyonun React durumu: komut kuyruğu + iyimser görünüm. Her adisyon
 * kendi kuyruğunu alır; "Beklet" ya da "Devam et" ile adisyon değişince eski
 * kuyruk arka planda biter ama sonucu ekrandaki adisyonu değiştirmez.
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../lib/pos';
import { CommandQueue, type CommandQueueOptions } from './commandQueue';
import { newOpId, type PosApi } from './posApi';
import { applyOptimistic, type PendingOp, type TicketView } from './ticketModel';

export interface UseTicket {
  /** Ekranda gösterilen (iyimser) adisyon; null: boş yeni satış. */
  view: TicketView | null;
  /** Sunucunun bildiği son hal. */
  server: Ticket | null;
  /** Bekleyen komut var mı (ödeme düğmeleri kapalı). */
  busy: boolean;
  /** D1-15: kuyrukta (gönderilmeyi bekleyen) komut sayısı. */
  pendingCount?: number;
  run(cmd: TicketCommand): Promise<Ticket>;
  /** Başka bir adisyona geç (null: yeni boş satış). */
  switchTo(ticket: Ticket | null): void;
  /** POS-3: dışarıdan gelen güncel hal (canlı akış, kira); yalnız daha yeni sürüm alınır. */
  adopt(ticket: Ticket): void;
}

export function useTicket(
  api: PosApi,
  items: ReadonlyMap<string, SaleItem>,
  opts?: Pick<CommandQueueOptions, 'retryDelays' | 'sleep' | 'onResult'>,
  groups?: ReadonlyMap<string, SaleOptionGroup>,
  /** POS-3: masa planından açılan adisyonla başla. */
  initial: Ticket | null = null,
): UseTicket {
  const [server, setServer] = useState<Ticket | null>(initial);
  const [pending, setPending] = useState<PendingOp[]>([]);
  const apiRef = useRef(api);
  apiRef.current = api;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const make = useCallback((ticket: Ticket | null): CommandQueue => {
    const q: CommandQueue = new CommandQueue(ticket, {
      open: (id) => apiRef.current.openTicket(id),
      send: (id, body) => apiRef.current.command(id, body),
      ...optsRef.current,
      onTicket: (t) => {
        if (queueRef.current === q) setServer(t);
      },
      // POS-4b: yanıtın tamamı (yalnız ekrandaki adisyonun kuyruğundan); son verilen işleyici çağrılır.
      onResult: (cmd, res) => {
        if (queueRef.current === q) optsRef.current?.onResult?.(cmd, res);
      },
    });
    return q;
  }, []);
  const queueRef = useRef<CommandQueue | null>(null);
  if (!queueRef.current) queueRef.current = make(initial);

  const run = useCallback((cmd: TicketCommand) => {
    const q = queueRef.current!;
    const opId = newOpId();
    setPending((p) => [...p, { opId, cmd }]);
    return q.run(cmd, opId).finally(() => setPending((p) => p.filter((x) => x.opId !== opId)));
  }, []);

  const switchTo = useCallback(
    (ticket: Ticket | null) => {
      queueRef.current = make(ticket);
      setServer(ticket);
      setPending([]);
    },
    [make],
  );

  const adopt = useCallback((ticket: Ticket) => queueRef.current?.adopt(ticket), []);

  const view = useMemo(() => applyOptimistic(server, pending, items, groups), [server, pending, items, groups]);
  const busy = pending.length > 0;
  const pendingCount = pending.length;
  return useMemo(() => ({ view, server, busy, pendingCount, run, switchTo, adopt }), [view, server, busy, pendingCount, run, switchTo, adopt]);
}
