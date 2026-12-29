import { format } from '../../../i18n';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { kgText } from '../../../lib/posCatalog';
import { fmtMoney } from '../../../lib/format';
import { type SharedText, useSharedLocale, useSharedText } from '../terminalLanguage';
import { carriers, payments, statuses, timelineActions, when, type Board, type Client, type Order } from './types';
import './delivery.css';

export function useRead<T>(api: Client, path: string | null, interval = 0, onFatal?: (err: unknown) => boolean) {
  // Önceki ekranın kaydetme/yenileme işlemi yeni şubenin isteğini geçersiz kılamaz.
  const scope = useMemo(() => ({ api, path }), [api, path]);
  const active = useRef<typeof scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; data: T }>();
  const data = snapshot?.scope === scope ? snapshot.data : undefined;
  const [error, writeError] = useState('');
  const setError = useCallback((message: string) => {
    if (active.current === scope) writeError(message);
  }, [scope]);
  const sequence = useRef(0);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  useLayoutEffect(() => {
    active.current = scope;
    writeError('');
    return () => { active.current = null; sequence.current++; };
  }, [scope]);
  const latest = useRef<{ current: number; since: number; done: boolean; result: Promise<T | undefined> }>(undefined);
  const readLatest = useCallback((): Promise<T | undefined> => {
    // null: geçersiz süzgeç. Boş yol ise terminalin geçerli ana sorgusudur.
    if (scope.path === null || active.current !== scope) return Promise.resolve(undefined);
    const current = ++sequence.current;
    // Araya yeni bir okuma girdiyse bekleyen işlem onun yanıtını alır; "doğrulanamadı" sanılmaz.
    const replaced = () => active.current === scope && latest.current?.current === sequence.current ? latest.current.result : undefined;
    async function read(target: string): Promise<T | undefined> {
      try {
        const result = await scope.api.get<T>(target);
        if (sequence.current !== current) return replaced();
        setSnapshot({ scope, data: result }); setError('');
        return result;
      } catch (e) {
        if (sequence.current !== current) return replaced();
        if (!fatal.current?.(e)) setError(errorText(e));
      } finally { own.done = true; }
    }
    const own = { current, since: Date.now(), done: false, result: Promise.resolve(undefined) as Promise<T | undefined> };
    latest.current = own;
    own.result = read(scope.path);
    return own.result;
  }, [scope, setError]);
  const tryRefresh = useCallback(async () => (await readLatest()) !== undefined, [readLatest]);
  const refresh = useCallback(async () => { await tryRefresh(); }, [tryRefresh]);
  useEffect(() => {
    void refresh();
    // Yavaş bağlantıda süren okuma yenilemeyle düşürülmez. Yanıt hiç gelmezse üçüncü turda yeniden denenir.
    const timer = interval ? setInterval(() => {
      const reading = latest.current;
      if (reading?.current === sequence.current && !reading.done && Date.now() - reading.since < interval * 3) return;
      void refresh();
    }, interval) : undefined;
    return () => { sequence.current++; clearInterval(timer); };
  }, [refresh, interval]);
  return { data, refresh, tryRefresh, readLatest, error, setError };
}
function deliveryTime(order: Order, zone: string, t: SharedText, locale: string) {
  if (!order.promisedAt) return '';
  const label = order.timeSource === 'ESTIMATED' ? t('Tahmini teslim') : order.timeSource === 'CHOSEN' ? t('Seçilen teslim saati') : t('Kayıtlı saat');
  return label + ' ' + when(order.promisedAt, zone, locale);
}

export function useBoard(api: Client, terminal: boolean, onFatal?: (err: unknown) => boolean, mine = false, period?: { from: string; to: string }) {
  const t = useSharedText();
  const locale = useSharedLocale();
  const [filter, setFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const read = useRead<Board>(api, (terminal ? '' : '/orders') + '?filter=' + filter + '&page=' + page + (mine ? '&mine=1' : '') + (period ? '&from=' + encodeURIComponent(period.from) + '&to=' + encodeURIComponent(period.to) : ''), 10000, onFatal);
  const [id, select] = useState('');
  // Yalnız süzgeç ya da sayfa değişirken son liste durur; ekran sökülmez, zil ve bildirimler baştan başlamaz.
  // Hesap, şube ve dönem değişince tutulan liste bırakılır.
  const from = period?.from, to = period?.to;
  const source = useMemo(() => ({ api, mine, from, to }), [api, mine, from, to]);
  const held = useRef<{ source: typeof source; data: Board }>(undefined);
  if (read.data) held.current = { source, data: read.data };
  const data = read.data ?? (held.current?.source === source ? held.current.data : undefined);
  const order = data?.orders.find(o => o.id === id);
  const tabs = data && <nav aria-label={t('Sipariş durumları')}>
    {Object.entries(data.counts).filter(([key, n]) => (key !== 'REMOTE_STOP' && (key !== 'SCHEDULED' || data.branch.scheduledOrders !== false)) || n > 0 || filter === key).map(([key, n]) => <button key={key} aria-pressed={key === filter} className={(key === 'LATE' || key === 'REMOTE_STOP') && n ? 'warn' : ''} onClick={() => { setFilter(key); setPage(0); select(''); }}>{t(statuses[key])} · {n}</button>)}
    <button onClick={read.refresh}>{t('Yenile')}</button>
  </nav>;
  const pagination = data && data.counts[filter] > 25 && <div className="row"><button disabled={!page} onClick={() => setPage(page - 1)}>{t('Önceki')}</button>{page + 1}<button disabled={(page + 1) * 25 >= data.counts[filter]} onClick={() => setPage(page + 1)}>{t('Sonraki')}</button></div>;
  const list = data && <div className="stack">
    <div className="stack list">
      {!data.orders.length && <p className="card">{t('Bu grupta sipariş yok.')}</p>}
      {data.orders.map(o => <button key={o.id} className={'order ' + (o.remoteCancelled || o.late || o.urgent || o.courierLate ? 'warn' : '')} aria-pressed={id === o.id} onClick={() => select(o.id)}>
        {o.remoteCancelled ? <span className="band cancelled">{t('Platform iptali')} · {t('Hazırlamayın')}</span>
          : o.group === 'CANCELLED' ? <span className="band cancelled">{t('İptal|durum')} · {t(statuses[o.status])}</span>
          : o.scheduled && <span className="band scheduled">{t('İleri tarihli')}</span>}
        <span className="row spread"><strong>#{o.number} · {t(data.labels[o.channel])}{o.typeName && <> · <bdi>{o.typeName}</bdi></>}</strong>{fmtMoney(o.total)}</span>
        <span>{o.name ?? o.externalId ?? (o.courier === 'OWN' && !data.branch.assign ? t('Paket') : t(carriers[o.courier]))} · {t(statuses[o.status])}</span>
        {o.courierLate && !o.remoteCancelled && o.courierWait != null &&
          <strong>{format(t('Kurye bekliyor · {n} dk', 'Waiting for courier · {n} min'), { n: String(o.courierWait) })}</strong>}
        <span>{o.urgent ? t('Acil') + ' · ' : ''}{o.late ? t('Gecikti') + ' · ' : ''}{t('{n} dk', { n: o.age })} {o.promisedAt && ' · ' + deliveryTime(o, data.timezone, t, locale)}</span>
      </button>)}
    </div>
    {pagination}
  </div>;
  return { ...read, data, tabs, list, order, pagination, select: (id: string) => { setFilter('ALL'); setPage(0); select(id); } };
}
export function Detail({ o, b }: { o: Order; b: Board }) {
  const t = useSharedText();
  const locale = useSharedLocale();
  const shift = b.couriers.find(c => c.id === o.shiftId);
  return <>
    <div className="row spread"><h2>#{o.number} · {t(b.labels[o.channel])}{o.typeName && <> · <bdi>{o.typeName}</bdi></>} {o.externalId}</h2><span className="tag">{t(statuses[o.status])}</span></div>
    {o.remoteCancelled && <div role="alert" className="card warn">
      <strong>{t('Platform siparişi iptal etti.')}</strong> {t('Hazırlamayın, teslim etmeyin. Kuryeyi ve ödemeyi kontrol edin.')}
    </div>}
    <p>{o.name} {o.phone && <a href={'tel:+' + o.phone}>{o.phone}</a>} {o.courier === 'OWN' && !b.branch.assign && !o.shiftId ? null : <> · {t(carriers[o.courier] ?? '')} {shift?.name}</>}</p>
    {o.contact && <a href={'tel:+' + o.contact}>{t('Adres irtibatı')} · {o.contact}</a>}
    {o.zoneName && <p><bdi>{o.zoneName}</bdi> · {t('Teslimat ücreti (toplama dahil)', 'Delivery fee (included in total)')} <bdi>{fmtMoney(o.deliveryFee ?? 0)}</bdi></p>}
    {o.address && <p><b>{o.addressLabel}</b> {o.address} {o.location} · {o.addressNote}</p>}
    {o.note && <strong>{o.note}</strong>}
    <div>{o.lines.map((l, i) => <div key={i} className="row spread rule"><span>{l.saleUnit === 'KG' ? kgText(l.quantity) + ' kg' : l.quantity} × {l.name} {l.note}</span>{fmtMoney(l.total)}</div>)}</div>
    <div className="row spread"><span>{t(payments[o.paymentChannel] ?? '')} · {o.collected ? t('Tahsil edildi') : o.remoteCancelled ? t('Yeni tahsilat yapmayın') : t('Tahsilat bekliyor')}</span><span className="amount">{fmtMoney(o.total)}</span></div>
    {!o.remoteCancelled && o.promisedAt && <p>{deliveryTime(o, b.timezone, t, locale)} · {o.kitchenAt ? t('Mutfağa iletildi') : o.kitchenDue ? t('Mutfağa gönderim') + ' ' + when(o.kitchenDue, b.timezone, locale) : t('Onay bekliyor')}</p>}
    {o.reason && <p>{t(statuses[o.status])} · {o.reason}</p>}
    <details><summary>{t('İşlem geçmişi')}</summary>{o.timeline.map(e => <p key={e.action}>{when(e.at, b.timezone, locale)} · {t(timelineActions[e.action] ?? e.action)} · {e.by}</p>)}</details>
  </>;
}
