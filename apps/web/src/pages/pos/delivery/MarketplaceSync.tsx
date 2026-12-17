import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { bridgeChannels, type Board, type Client } from './types';

interface SyncProps {
  api: Client;
  board: Board;
  refresh: () => Promise<void>;
  onFatal: (e: unknown) => boolean;
}

/** Only a visible package desk, never a courier view, admin report or demo. */
export function MarketplaceSync({ board, api, refresh, onFatal }: SyncProps) {
  if (!board.bridgeMode) return null;
  const active = bridgeChannels.filter(channel => board.bridgePlatforms?.includes(channel) &&
    board.platforms.some(p => p.platform === channel && p.state === 'OPEN'));
  if (!active.length) return null;
  return <>
    <small>Test bağlantısı · Bu ekran açıkken siparişler 30 saniyede bir kontrol edilir. Mali fiş kesilemez.</small>
    {active.map(channel => <ChannelSync key={channel} api={api} channel={channel}
      label={board.labels[channel] ?? channel} refresh={refresh} onFatal={onFatal} />)}
  </>;
}

function ChannelSync({ channel, label, api, refresh, onFatal }: Omit<SyncProps, 'board'> & { channel: string; label: string }) {
  const [issue, setIssue] = useState('');
  const [uncertain, setUncertain] = useState(false);
  // Board filters and the current staff session can change while a pull is in flight.
  const handlers = useRef({ refresh, onFatal });
  handlers.current = { refresh, onFatal };
  useEffect(() => {
    let stopped = false;
    const offline = () => navigator.onLine === false;
    let busy = false;
    let timer: number | undefined;
    async function sync() {
      if (stopped) return;
      clearTimeout(timer);
      if (offline()) {
        setIssue('Çevrimdışı. Bağlantı geri geldiğinde siparişler kontrol edilecek.');
        return;
      }
      if (document.hidden || busy) return;
      busy = true;
      try {
        const result = await api.post<{ imported: number }>('/sync/' + channel, {});
        if (stopped || offline()) return;
        setIssue('');
        if (result.imported > 0) await handlers.current.refresh();
      } catch (error) {
        if (stopped) return;
        if (handlers.current.onFatal(error)) stopped = true;
        else {
          // A failed approval response can follow an already committed ticket.
          if (error instanceof ApiError && error.code === 'BRIDGE_APPROVAL_UNCERTAIN') {
            setUncertain(true);
            setIssue('');
          } else if (error instanceof ApiError && error.code === 'BRIDGE_ORDER_CONFLICT') {
            setIssue('Sipariş numarası aynı ancak mağaza veya içerik farklı. Platformla karşılaştırın.');
          } else {
            setIssue('Siparişler alınamadı. Platform ekranını kontrol edin. Otomatik olarak tekrar denenecek.');
          }
          try { await handlers.current.refresh(); }
          catch (readError) { if (!stopped && handlers.current.onFatal(readError)) stopped = true; }
        }
      } finally {
        busy = false;
        if (!stopped) timer = window.setTimeout(sync, 30_000);
      }
    }
    // Defer the first POST so a StrictMode mount/cleanup does not double-submit.
    timer = window.setTimeout(sync, 0);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [api, channel]);
  return <>
    {uncertain && <div className="warn" role="alert">
      {label} · Sipariş kasaya kaydedildi. Otomatik kabul doğrulanamadı. Bekleyen siparişi işlem yapmadan önce platformla karşılaştırın. Kabul otomatik olarak tekrarlanmayacak.
      <button type="button" onClick={() => setUncertain(false)}>Uyarıyı kapat</button>
    </div>}
    {issue && <p className="warn" role="alert">{label} · {issue}</p>}
  </>;
}
