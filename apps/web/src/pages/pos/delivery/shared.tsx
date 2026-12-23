import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { kgText } from '../../../lib/posCatalog';
import { fmtMoney } from '../../../lib/format';
import { carriers, payments, statuses, timelineActions, when, type Board, type Client, type Order } from './types';
import './delivery.css';

export function useRead<T>(api: Client, path: string, interval = 0, onFatal?: (err: unknown) => boolean) {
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
    if (active.current !== scope) return Promise.resolve(undefined);
    const current = ++sequence.current;
    // Araya yeni bir okuma girdiyse bekleyen işlem onun yanıtını alır; "doğrulanamadı" sanılmaz.
    const replaced = () => active.current === scope && latest.current?.current === sequence.current ? latest.current.result : undefined;
    async function read(): Promise<T | undefined> {
      try {
        const result = await scope.api.get<T>(scope.path);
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
    own.result = read();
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
function deliveryTime(order: Order, zone: string) {
  if (!order.promisedAt) return '';
  const label = order.timeSource === 'ESTIMATED' ? 'Tahmini teslim' : order.timeSource === 'CHOSEN' ? 'Seçilen teslim saati' : 'Kayıtlı saat';
  return label + ' ' + when(order.promisedAt, zone);
}

export function useBoard(api: Client, terminal: boolean, onFatal?: (err: unknown) => boolean, mine = false, period?: { from: string; to: string }) {
  const [filter, setFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const read = useRead<Board>(api, (terminal ? '' : '/orders') + '?filter=' + filter + '&page=' + page + (mine ? '&mine=1' : '') + (period ? '&from=' + encodeURIComponent(period.from) + '&to=' + encodeURIComponent(period.to) : ''), 10000, onFatal);
  const [id, select] = useState('');
  const data = read.data;
  const order = data?.orders.find(o => o.id === id);
  const tabs = data && <nav aria-label="Sipariş durumları">
    {Object.entries(data.counts).filter(([key, n]) => (key !== 'REMOTE_STOP' && (key !== 'SCHEDULED' || data.branch.scheduledOrders !== false)) || n > 0 || filter === key).map(([key, n]) => <button key={key} aria-pressed={key === filter} className={(key === 'LATE' || key === 'REMOTE_STOP') && n ? 'warn' : ''} onClick={() => { setFilter(key); setPage(0); select(''); }}>{statuses[key]} · {n}</button>)}
    <button onClick={read.refresh}>Yenile</button>
  </nav>;
  const pagination = data && data.counts[filter] > 25 && <div className="row"><button disabled={!page} onClick={() => setPage(page - 1)}>Önceki</button>{page + 1}<button disabled={(page + 1) * 25 >= data.counts[filter]} onClick={() => setPage(page + 1)}>Sonraki</button></div>;
  const list = data && <div className="stack">
    <div className="stack list">
      {!data.orders.length && <p className="card">Bu grupta sipariş yok.</p>}
      {data.orders.map(o => <button key={o.id} className={'order ' + (o.remoteCancelled || o.late || o.urgent ? 'warn' : '')} aria-pressed={id === o.id} onClick={() => select(o.id)}>
        {o.remoteCancelled ? <span className="band cancelled">Platform iptali · Hazırlamayın</span>
          : o.group === 'CANCELLED' ? <span className="band cancelled">İptal · {statuses[o.status]}</span>
          : o.scheduled && <span className="band scheduled">İleri tarihli</span>}
        <span className="row spread"><strong>#{o.number} · {data.labels[o.channel]}</strong>{fmtMoney(o.total)}</span>
        <span>{o.name ?? o.externalId ?? (o.courier === 'OWN' && !data.branch.assign ? 'Paket' : carriers[o.courier])} · {statuses[o.status]}</span>
        <span>{o.urgent ? 'Acil · ' : ''}{o.late ? 'Gecikti · ' : ''}{o.age} dk {o.promisedAt && ' · ' + deliveryTime(o, data.timezone)}</span>
      </button>)}
    </div>
    {pagination}
  </div>;
  return { ...read, tabs, list, order, pagination, select: (id: string) => { setFilter('ALL'); setPage(0); select(id); } };
}
export function Detail({ o, b }: { o: Order; b: Board }) {
  const shift = b.couriers.find(c => c.id === o.shiftId);
  return <>
    <div className="row spread"><h2>#{o.number} · {b.labels[o.channel]} {o.externalId}</h2><span className="tag">{statuses[o.status]}</span></div>
    {o.remoteCancelled && <div role="alert" className="card warn">
      <strong>Platform siparişi iptal etti.</strong> Hazırlamayın, teslim etmeyin. Kuryeyi ve ödemeyi kontrol edin.
    </div>}
    <p>{o.name} {o.phone && <a href={'tel:+' + o.phone}>{o.phone}</a>} {o.courier === 'OWN' && !b.branch.assign && !o.shiftId ? null : <> · {carriers[o.courier]} {shift?.name}</>}</p>
    {o.contact && <a href={'tel:+' + o.contact}>Adres irtibatı · {o.contact}</a>}
    {o.address && <p><b>{o.addressLabel}</b> {o.address} {o.location} · {o.addressNote}</p>}
    {o.note && <strong>{o.note}</strong>}
    <div>{o.lines.map((l, i) => <div key={i} className="row spread rule"><span>{l.saleUnit === 'KG' ? kgText(l.quantity) + ' kg' : l.quantity} × {l.name} {l.note}</span>{fmtMoney(l.total)}</div>)}</div>
    <div className="row spread"><span>{payments[o.paymentChannel]} · {o.collected ? 'Tahsil edildi' : o.remoteCancelled ? 'Yeni tahsilat yapmayın' : 'Tahsilat bekliyor'}</span><span className="amount">{fmtMoney(o.total)}</span></div>
    {!o.remoteCancelled && o.promisedAt && <p>{deliveryTime(o, b.timezone)} · {o.kitchenAt ? 'Mutfağa iletildi' : o.kitchenDue ? 'Mutfağa gönderim ' + when(o.kitchenDue, b.timezone) : 'Onay bekliyor'}</p>}
    {o.reason && <p>{statuses[o.status]} · {o.reason}</p>}
    <details><summary>İşlem geçmişi</summary>{o.timeline.map(t => <p key={t.action}>{when(t.at, b.timezone)} · {timelineActions[t.action] ?? t.action} · {t.by}</p>)}</details>
  </>;
}
