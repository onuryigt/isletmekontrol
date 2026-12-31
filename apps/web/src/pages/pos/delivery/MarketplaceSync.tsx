import { useEffect, useRef, useState } from 'react';
import { useDs } from '../../../design/ds';
import { ApiError } from '../../../api/client';
import { type Say, useLanguage } from '../terminalLanguage';
import { bridgeChannels, type Board, type Client, type Inbox } from './types';

interface SyncProps {
  api: Client;
  board: Board;
  refresh: () => Promise<boolean | void>;
  onFatal: (e: unknown) => boolean;
}

/** Only a visible package desk, never a courier view, admin report or demo. */
export function MarketplaceSync({ board, api, refresh, onFatal }: SyncProps) {
  const { t: tr } = useLanguage();
  if (!board.bridgeMode) return null;
  const active = bridgeChannels.filter(channel => board.bridgePlatforms?.includes(channel) &&
    board.platforms.some(p => p.platform === channel && p.state === 'OPEN'));
  if (!active.length) return null;
  return <>
    <small>{tr('Test bağlantısı · Bu ekran açıkken siparişler 30 saniyede bir kontrol edilir. Mali fiş kesilemez.', 'Test connection · While this screen is open, orders are checked every 30 seconds. Fiscal receipts cannot be issued.')}</small>
    {active.map(channel => <ChannelSync key={channel} api={api} channel={channel}
      label={board.labels[channel] ?? channel} refresh={refresh} onFatal={onFatal} />)}
  </>;
}

type ChannelProps = Omit<SyncProps, 'board'> & { channel: string; label: string; watch?: boolean };

type WatchProps = Omit<SyncProps, 'board'> & {
  summary: NonNullable<Inbox['marketplace']>;
  readFailed: boolean;
};

/** Kasa yalnız anonim sayaçları gösterir. Pano, eylemler ve müşteri verileri burada açılmaz. */
export function MarketplaceWatch({ summary, api, refresh, onFatal, readFailed }: WatchProps) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const channels = bridgeChannels.filter(c => Array.isArray(summary.channels) && summary.channels.includes(c));
  const pending = Number.isSafeInteger(summary.pending) && summary.pending > 0 ? summary.pending : 0;
  const cancelled = Number.isSafeInteger(summary.cancelled) && summary.cancelled > 0 ? summary.cancelled : 0;
  if (!channels.length && !pending && !cancelled) return null;
  return <div className="marketplace-watch" role="status" aria-live="polite" aria-atomic="true"
    style={{ color: cancelled ? ds.crit : pending ? ds.warn : ds.ink2,
      background: cancelled ? ds.critSoft : pending ? ds.warnSoft : ds.surface2, pointerEvents: 'none' }}>
    <strong>{tr('Paket · {pending} bekliyor · {cancelled} iptal', 'Delivery · {pending} waiting · {cancelled} cancelled', { pending, cancelled })}</strong>
    {readFailed && <span>{tr('Güncel değil', 'Out of date')}</span>}
    {channels.map(channel => <ChannelSync key={channel} watch api={api} channel={channel} label={channel}
      refresh={refresh} onFatal={onFatal} />)}
  </div>;
}

/** Eşitleme sorunu; okuma sürerken dil değişirse uyarı da değişir. */
const ISSUES = {
  OFFLINE: (tr: Say) => tr('Çevrimdışı. Bağlantı geri geldiğinde siparişler kontrol edilecek.', 'Offline. Orders will be checked when the connection is back.'),
  CONFLICT: (tr: Say) => tr('Sipariş numarası aynı ancak mağaza veya içerik farklı. Platformla karşılaştırın.', 'The order number is the same but the store or contents differ. Compare with the platform.'),
  FAILED: (tr: Say) => tr('Siparişler alınamadı. Platform ekranını kontrol edin. Otomatik olarak tekrar denenecek.', 'Orders could not be received. Check the platform screen. It will be retried automatically.'),
};

function ChannelSync({ channel, label, api, refresh, onFatal, watch = false }: ChannelProps) {
  const { t: tr } = useLanguage();
  const [issue, setIssue] = useState<'' | keyof typeof ISSUES>('');
  const [cancelled, setCancelled] = useState(0);
  const [uncertain, setUncertain] = useState(false);
  // Board filters and the current staff session can change while a pull is in flight.
  const handlers = useRef({ refresh, onFatal });
  handlers.current = { refresh, onFatal };
  useEffect(() => {
    let stopped = false;
    const offline = () => navigator.onLine === false;
    let busy = false;
    let needsRefresh = false;
    let fastPoll = false;
    let timer: number | undefined;
    async function sync() {
      if (stopped) return;
      clearTimeout(timer);
      if (offline()) {
        setIssue('OFFLINE');
        return;
      }
      if (document.hidden || busy) return;
      busy = true;
      const isFollowUp = fastPoll;
      fastPoll = false;
      try {
        const result = await api.post<{ imported: number; cancellations?: number; skipped?: boolean }>((watch ? '/watch/' : '/sync/') + channel, {});
        if (stopped) return;
        const count = result.cancellations ?? 0;
        // Bir sonraki sorgu boş dönse bile kasiyer görene kadar uyarıyı koru.
        const cancelled = Number.isSafeInteger(count) && count > 0;
        if (cancelled && !watch) setCancelled(previous => previous + count);
        needsRefresh ||= cancelled || result.imported > 0;
        if (offline()) return;
        if (!watch || !result.skipped) {
          setIssue('');
          if (watch) setUncertain(false);
        }
        if (needsRefresh) {
          needsRefresh = (await handlers.current.refresh()) === false || offline();
          // İptaller önce işlenir. Ertelenen siparişleri bir kez erken al.
          fastPoll = cancelled && !needsRefresh && !isFollowUp;
        }
      } catch (error) {
        if (stopped) return;
        if (handlers.current.onFatal(error)) stopped = true;
        else {
          // A failed approval response can follow an already committed ticket.
          if (error instanceof ApiError && error.code === 'BRIDGE_APPROVAL_UNCERTAIN') {
            setUncertain(true);
            setIssue('');
          } else if (error instanceof ApiError && error.code === 'BRIDGE_ORDER_CONFLICT') {
            setIssue('CONFLICT');
          } else {
            setIssue('FAILED');
          }
          try { await handlers.current.refresh(); }
          catch (readError) { if (!stopped && handlers.current.onFatal(readError)) stopped = true; }
        }
      } finally {
        busy = false;
        if (!stopped) timer = window.setTimeout(sync, fastPoll ? 2_000 : 30_000);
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
  }, [api, channel, watch]);
  if (watch) return issue || uncertain ? <span>{uncertain ? tr('Kabul belirsiz', 'Acceptance unknown') : tr('Bağlantı sorunu', 'Connection problem')}</span> : null;
  return <>
    {cancelled > 0 && <div className="card row spread warn" role="alert">
      <strong>{tr('{label} · Platform {n} siparişi iptal etti. Hazırlığı durdurun, kuryeyi ve ödemeyi kontrol edin.', '{label} · The platform cancelled {n} orders. Stop preparing, check the courier and the payment.', { label, n: cancelled })}</strong>
      <button type="button" onClick={() => setCancelled(0)}>{tr('İptal uyarısını kapat', 'Dismiss cancellation alert')}</button>
    </div>}
    {uncertain && <div className="warn" role="alert">
      {label} · {tr('Sipariş kasaya kaydedildi. Otomatik kabul doğrulanamadı. Bekleyen siparişi işlem yapmadan önce platformla karşılaştırın. Kabul otomatik olarak tekrarlanmayacak.', 'The order was saved at the till. Automatic acceptance could not be verified. Compare the pending order with the platform before acting. Acceptance will not be repeated automatically.')}
      <button type="button" onClick={() => setUncertain(false)}>{tr('Uyarıyı kapat', 'Dismiss alert')}</button>
    </div>}
    {issue && <p className="warn" role="alert">{label} · {ISSUES[issue](tr)}</p>}
  </>;
}
