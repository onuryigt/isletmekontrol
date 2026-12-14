/**
 * POS-3: adisyonun düzenleme kirası (kilit). Ekranda açık adisyon için kira
 * alınır ve 20 sn'de bir yenilenir (sunucuda 60 sn). Başka personel
 * düzenliyorsa ekran salt okunur olur ve kimin, hangi terminalde
 * düzenlediği gösterilir; yetkili kişi "Devral" ile alır. Adisyondan
 * çıkınca kira bırakılır. Devralma bildirimi canlı akıştan gelir.
 *
 * POS-10a: kesikken kira yerelde tutulur (salt okunura düşülmez; yenileme
 * denenmez); bağlantı gelince hemen yeniden alınır. Bu arada başka cihaz
 * almışsa salt okunur şeridi çıkar ve kuyruktaki işlemler çakışma ekranına
 * düşer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import type { Ticket } from '../../lib/pos';
import type { TicketLock } from '../../lib/posFloor';
import type { LiveHub } from './floorHooks';
import { useOfflineOptional } from './offline/OfflineContext';
import type { PosApi } from './posApi';

export const LEASE_RENEW_MS = 20_000;

export interface ReadOnlyReason {
  kind: 'locked' | 'taken';
  name: string | null;
  terminalName: string | null;
  /** Kira aynı kişinin başka terminaline geçti. */
  sameStaff?: boolean;
}

export function lockedReason(err: unknown): ReadOnlyReason | null {
  if (!(err instanceof ApiError) || err.code !== 'TICKET_LOCKED') return null;
  const lock = (err.details as { lock?: TicketLock } | undefined)?.lock;
  return { kind: 'locked', name: lock?.name ?? null, terminalName: lock?.terminalName ?? null };
}

export function useLease(
  api: PosApi,
  ticket: Ticket | null,
  live: LiveHub,
  opts: { terminalId: string; onTicket(t: Ticket): void; onFatal(err: unknown): boolean; renewMs?: number },
) {
  const [readOnly, setReadOnly] = useState<ReadOnlyReason | null>(null);
  const [takingOver, setTakingOver] = useState(false);
  const id = ticket && ticket.status === 'OPEN' ? ticket.id : null;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const held = useRef<string | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const off = useOfflineOptional();
  const offlineRef = useRef(!!off?.offline);
  offlineRef.current = !!off?.offline;
  const connState = off?.conn.state;

  const acquire = useCallback(
    async (ticketId: string, takeover = false) => {
      try {
        const res = await api.lock(ticketId, takeover);
        held.current = ticketId;
        setReadOnly(null);
        optsRef.current.onTicket(res.ticket);
        return true;
      } catch (err) {
        const reason = lockedReason(err);
        if (reason) {
          held.current = null;
          setReadOnly(reason);
          const fresh = (err as ApiError).details as { ticket?: Ticket } | undefined;
          if (fresh?.ticket) optsRef.current.onTicket(fresh.ticket);
          return false;
        }
        if (optsRef.current.onFatal(err)) return false;
        // Kapanmış adisyon ya da ağ hatası: kira alınamadı; komutlar sunucuda yine denetlenir.
        if (takeover) throw err;
        return false;
      }
    },
    [api],
  );

  // Adisyon değişince kira al; çıkınca bırak.
  useEffect(() => {
    if (!id) return;
    setReadOnly(null);
    void acquire(id);
    const renew = setInterval(() => {
      if (!readOnlyRef.current && !offlineRef.current) void acquire(id);
    }, optsRef.current.renewMs ?? LEASE_RENEW_MS);
    return () => {
      clearInterval(renew);
      if (held.current === id) {
        held.current = null;
        void api.unlock(id).catch(() => undefined);
      }
    };
  }, [id, api, acquire]);

  // POS-10a: bağlantı geri geldi: kira hemen yeniden alınır (yerelde tutulan kira sunucuda düşmüş olabilir).
  const prevConn = useRef(connState);
  useEffect(() => {
    const was = prevConn.current;
    prevConn.current = connState;
    if (id && was === 'offline' && connState && connState !== 'offline') void acquire(id);
  }, [connState, id, acquire]);

  // Devralındı: salt okunura düş.
  useEffect(
    () =>
      live.subscribe((e) => {
        if (e.type === 'takeover' && e.ticketId && e.ticketId === id && e.terminalId === optsRef.current.terminalId) {
          held.current = null;
          setReadOnly({ kind: 'taken', name: e.byName ?? null, terminalName: e.byTerminalName ?? null, sameStaff: e.sameStaff });
        }
      }),
    [live, id],
  );

  const takeover = useCallback(async () => {
    if (!id) return;
    setTakingOver(true);
    try {
      await acquire(id, true);
    } finally {
      setTakingOver(false);
    }
  }, [id, acquire]);

  /** Komut TICKET_LOCKED ile reddedildiğinde. */
  const markLocked = useCallback((err: unknown) => {
    const reason = lockedReason(err);
    if (reason) {
      held.current = null;
      setReadOnly(reason);
    }
    return !!reason;
  }, []);

  const release = useCallback(async () => {
    const current = held.current;
    if (!current) return;
    held.current = null;
    await api.unlock(current).catch(() => undefined);
  }, [api]);

  /** Gönderme başarılı olunca çıkış temizliği aynı kirayı ikinci kez bırakmaz. */
  const sendOrder = useCallback(async (ticketId: string) => {
    const saved = await api.unlock(ticketId);
    if (!saved.released) throw new Error('Sipariş kayda geçmedi. Adisyonu yeniden açın.');
    if (held.current === ticketId) held.current = null;
    return saved.ticket;
  }, [api]);

  return { sendOrder, readOnly, takingOver, takeover, markLocked, release, retry: () => (id ? acquire(id) : Promise.resolve(false)), local: !!id && !!off?.offline };
}
