import { errorCode } from '../../../lib/posTicketOps';
import { useEffect, useRef, useState } from 'react';
import { device, deviceHeaders, ring } from '../deviceScreen';
import type { PosLanguage } from '../../../lib/posFloor';
import { useSteadyText } from '../terminalLanguage';
import { connectLive } from '../liveStream';

const FULL_REFRESH_MS = 30_000;

export interface Item {
  menuItemId?: string | null;
  sentAt?: string | null; targetMinutes?: number; warnMinutes?: number;
  id: string; name: string; quantity: number; version: number; status: string; note?: string;
  detail: { name: string; group?: string | null; kind?: string; quantity?: number }[]; changeNote?: string; voidReason?: string;
}
export interface Order {
  course?: number | null;
  sentAt?: string;
  remoteCancelled?: boolean; ticketId?: string;
  id: string; number: string; stationId: string; courseName?: string; tableName?: string;
  channel?: string; ticketNote?: string; waiterName?: string; ageSec: number | null; items: Item[];
}
interface State {
  cardFields?: { waiter?: boolean; channel?: boolean; station?: boolean };
  screens: { id: string; name: string; stationId: string | null }[];
  /** Panelde bu cihaz için seçilen açılış ekranı. */
  homeScreen?: { id: string; stationId: string | null } | null;
  stations: { id: string; name: string; warnMinutes: number; targetMinutes: number }[];
  counters: { active: number; done: number }; orders: Order[]; removed?: string[];
  cursor: number; bell: boolean;
  /** Açık diller, ilki açılış dili; eski sunucu göndermez. */
  languages?: PosLanguage[];
  notifications: { itemId: string; orderId: string; at: string; name: string; number: string; kind: string; note?: string }[];
  heldCourses: { ticketId: string; ticketNumber: number; courseName: string }[];
}

// Haritanın mevcut anahtarını yenilemek kartın yerini değiştirmez.
export function mergeOrders(current: Order[], incoming: Order[], removed: string[] = []) {
  const map = new Map(current.map(o => [o.id, o]));
  removed.forEach(id => map.delete(id));
  incoming.forEach(o => map.set(o.id, o));
  return Array.from(map.values());
}

export function useKitchen(station: string, done: boolean, sound?: boolean, language: PosLanguage = 'tr') {
  const say = useSteadyText();
  const spoken = useRef(language);
  spoken.current = language;
  const [data, setData] = useState<State>();
  const [error, setError] = useState<unknown>();
  const [offline, setOffline] = useState(false);
  const [received, setReceived] = useState(Date.now);
  const [notice, notify] = useState('');
  const reload = useRef(() => { });
  const stopReading = useRef(() => { });
  const audible = useRef(sound);
  audible.current = sound;
  useEffect(() => {
    let stopped = false, busy = false, repeat = false, full = true, cursor = 0;
    let previous: State | undefined;
    let reconcile = false;
    let recovered = 0;
    let lastAt = Date.now(), disconnected = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    let close: (() => void) | undefined;
    function stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(poll);
      clearInterval(snapshots);
      close?.();
    }
    setData(undefined);
    notify('');
    // Aynı anda iki çekme yapma. Arada gelen sinyal son çekmeden sonra işlenir.
    async function refresh() {
      if (stopped) return;
      if (busy) { repeat = true; return; }
      busy = true;
      const query = new URLSearchParams({ view: done ? 'done' : 'active' });
      if (station) query.set('stationId', station);
      if (cursor && !disconnected && !full) query.set('since', String(cursor));
      full = false;
      try {
        const comparing = reconcile;
        const page = await device.get<State>('/pos/kds/state?' + query, { headers: { 'Accept-Language': spoken.current } });
        if (stopped) return;
        const elapsed = Math.floor((Date.now() - lastAt) / 1000);
        lastAt += elapsed * 1000;
        const current = (previous?.orders ?? []).map(o => o.ageSec === null ? o : { ...o, ageSec: o.ageSec + elapsed });
        const removed = query.has('since') ? page.removed : current.filter(o => !page.orders.some(v => v.id === o.id)).map(o => o.id);
        const orders = mergeOrders(current, page.orders, removed);
        if (previous) {
          const changes = page.notifications.filter(n => !previous?.notifications.some(p => p.itemId === n.itemId && p.at === n.at));
          const incoming = done ? [] : orders.filter(o => !o.remoteCancelled && !previous?.orders.some(p => p.id === o.id));
          const stoppedOrders = orders.filter(o => o.remoteCancelled && !previous?.orders.some(p => p.id === o.id && p.remoteCancelled));
          if (changes.length || incoming.length || stoppedOrders.length) {
            const messages = changes.map(n => '#' + n.number + ' · ' + n.name + ' ' + (n.kind === 'VOID' ? say('iptal edildi', 'cancelled') : say('değişti', 'changed')));
            if (stoppedOrders.length) messages.unshift(say('Platform iptali · {no} · Hazırlamayın', 'Cancelled by platform · {no} · Do not prepare', { no: [...new Set(stoppedOrders.map(o => '#' + o.number))].join(', ') }));
            if (incoming.length) messages.push(say('Yeni sipariş', 'New order') + ' · ' + [...new Set(incoming.map(o => '#' + o.number))].join(', '));
            if (comparing) {
              recovered += changes.length + incoming.length + stoppedOrders.length;
              messages.unshift(say('Kesintide bulunan bildirim: {n}', 'Alerts found after the outage: {n}', { n: recovered }));
            }
            notify(messages.join(' · '));
            if (audible.current ?? page.bell) ring();
          }
        }
        if (comparing && !disconnected) reconcile = false;
        cursor = page.cursor;
        previous = { ...page, orders };
        setData(previous);
        setReceived(lastAt);
        setError(null);
      } catch (err) {
        if (!stopped) {
          full = true;
          if (errorCode(err) === 'TERMINAL_ROLE') {
            stop();
            setData(undefined);
          }
          setError(err);
        }
      } finally {
        busy = false;
        if (repeat) { repeat = false; void refresh(); }
      }
    }
    function refreshFull() {
      full = true;
      void refresh();
    }
    stopReading.current = () => {
      stop();
      setData(undefined);
    };
    reload.current = refresh;
    // Silinen veya zaman penceresinden çıkan kartlar delta yanıtında bulunmayabilir.
    const snapshots = setInterval(refreshFull, FULL_REFRESH_MS);
    close = connectLive({
      path: '/pos/kds/stream', headers: deviceHeaders, idleMs: 8000,
      onStatus(status) {
        if (stopped) return;
        if (status === 'polling' && !poll) {
          disconnected = true;
          reconcile = true;
          recovered = 0;
          setOffline(true);
          void refresh();
          poll = setInterval(refresh, 6000);
        }
        if (status === 'live') {
          if (disconnected) full = true;
          clearInterval(poll);
          poll = undefined;
          disconnected = false;
          setOffline(false);
        }
      },
      onEvent(e) { if (e.type === 'hello' || e.type === 'kitchen') void refresh(); },
      onFatal(err) { if (stopped) return; stop(); setData(undefined); setError(err); },
    });
    void refresh();
    return stop;
  }, [station, done, say]);
  return { data, error, offline, received, reload, stopReading, notice, dismiss: () => notify('') };
}
