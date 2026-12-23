/**
 * POS-3: adisyonun düzenleme kirası (kilit). Ekranda açık adisyon için kira
 * alınır ve 4 sn'de bir yenilenir (sunucuda 60 sn). Başka personel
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

export const LEASE_RENEW_MS = 4_000;

export interface ReadOnlyReason {
  kind: 'locked' | 'taken' | 'device';
  name: string | null;
  terminalName: string | null;
  /** Kira aynı kişinin başka terminaline geçti. */
  sameStaff?: boolean;
}

export function lockedReason(err: unknown): ReadOnlyReason | null {
  if (err instanceof ApiError && err.code === 'TICKET_FISCAL_LOCKED') {
    return { kind: 'device', name: err.message, terminalName: null };
  }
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
  const releasing = useRef<number | null>(null);
  const released = useRef(false);
  const generation = useRef(0);
  const acquiring = useRef<number | undefined>(undefined);
  const held = useRef<string | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const off = useOfflineOptional();
  const offlineRef = useRef(!!off?.offline);
  offlineRef.current = !!off?.offline;
  const connState = off?.conn.state;

  const acquire = useCallback(
    async (ticketId: string, takeover = false) => {
      if (releasing.current !== null || offlineRef.current) return false;
      released.current = false;
      const request = ++generation.current;
      acquiring.current = request;
      try {
        const res = await api.lock(ticketId, takeover);
        if (request !== generation.current) return false;
        held.current = ticketId;
        setReadOnly(null);
        optsRef.current.onTicket(res.ticket);
        return true;
      } catch (err) {
        if (request !== generation.current) return false;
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
      } finally {
        if (acquiring.current === request) acquiring.current = undefined;
      }
    },
    [api],
  );

  // Adisyon değişince kira al; çıkınca bırak.
  useEffect(() => {
    releasing.current = null;
    released.current = false;
    if (!id) return;
    setReadOnly(null);
    void acquire(id);
    const renew = setInterval(() => {
      if (!released.current && !readOnlyRef.current && !offlineRef.current && acquiring.current === undefined) void acquire(id);
    }, optsRef.current.renewMs ?? LEASE_RENEW_MS);
    return () => {
      generation.current++;
      clearInterval(renew);
      if (held.current === id) {
        held.current = null;
        if (!offlineRef.current) void api.unlock(id).catch(() => undefined);
      }
    };
  }, [id, api, acquire]);

  // POS-10a: bağlantı geri geldi: kira hemen yeniden alınır (yerelde tutulan kira sunucuda düşmüş olabilir).
  const prevConn = useRef(connState);
  useEffect(() => {
    const was = prevConn.current;
    prevConn.current = connState;
    if (id && !released.current && was === 'offline' && connState && connState !== 'offline') void acquire(id);
  }, [connState, id, acquire]);

  // Devralındı: salt okunura düş.
  useEffect(
    () =>
      live.subscribe((e) => {
        if (e.type === 'takeover' && e.ticketId && e.ticketId === id && e.terminalId === optsRef.current.terminalId) {
          held.current = null;
          generation.current++;
          setReadOnly({ kind: 'taken', name: e.byName ?? null, terminalName: e.byTerminalName ?? null, sameStaff: e.sameStaff });
        }
      }),
    [live, id],
  );

  const takeover = useCallback(async () => {
    if (!id || readOnlyRef.current?.kind === 'device') return;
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
      generation.current++;
      if (reason.kind !== 'device') held.current = null;
      setReadOnly(reason);
    }
    return !!reason;
  }, []);

  // Son komutun ardından yenilemeyi durdur. Eski kilit yanıtı yeni oturuma taşınmaz.
  const sendOrder = useCallback(async (ticketId: string) => {
    if (releasing.current !== null || released.current || id !== ticketId) throw new Error('Adisyon kilidi değişti.');
    const request = ++generation.current;
    releasing.current = request;
    try {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (request !== generation.current) throw new Error('Adisyon kilidi değişti.');
      // İstek sürerken ekran kapanabilir. Temizlik aynı kilidi ikinci kez bırakmasın.
      const owned = held.current === ticketId;
      if (owned) held.current = null;
      let saved;
      try {
        saved = await api.unlock(ticketId);
        if (!saved.released) throw new Error('Sipariş kayda geçmedi. Adisyonu yeniden açın.');
      } catch (err) {
        if (owned && request === generation.current) held.current = ticketId;
        throw err;
      }
      // Masalara dönerken çalışan zamanlayıcı eski adisyonu yeniden kilitlemesin.
      // "Satışta kal" akışında retry() açıkça yeni bir kira başlatır.
      if (request === generation.current) released.current = true;
      return saved.ticket;
    } finally {
      if (releasing.current === request) releasing.current = null;
    }
  }, [api, id]);

  const release = useCallback(async () => {
    if (held.current) await sendOrder(held.current);
  }, [sendOrder]);

  // Başka hesaba geçiş sonuçlanmadıysa yalnız bizim bıraktığımız kilidi iste.
  // Bir başka terminalin devraldığı hesabı zorla geri alma.
  const restoreReleased = useCallback(() => {
    if (id && released.current && !readOnlyRef.current && !offlineRef.current) void acquire(id);
  }, [acquire, id]);

  return { restoreReleased, sendOrder, readOnly, takingOver, takeover, markLocked, release, retry: () => (id ? acquire(id) : Promise.resolve(false)), local: !!id && !!off?.offline };
}
