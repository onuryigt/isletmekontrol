import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { carriers, payments, statuses, timelineActions, when, type Board, type Client, type Order } from './types';
import './delivery.css';

export function useRead<T>(api: Client, path: string, interval = 0, onFatal?: (err: unknown) => boolean) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await api.get<T>(path);
      if (sequence.current === current) { setData(result); setError(''); }
    } catch (e) { if (sequence.current === current && !fatal.current?.(e)) setError(errorText(e)); }
  }, [api, path]);
  useEffect(() => {
    void refresh();
    const timer = interval ? setInterval(refresh, interval) : undefined;
    return () => { sequence.current++; clearInterval(timer); };
  }, [refresh, interval]);
  return { data, refresh, error, setError };
}
export function useBoard(api: Client, terminal: boolean, onFatal?: (err: unknown) => boolean, mine = false, period?: { from: string; to: string }) {
  const [filter, setFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const read = useRead<Board>(api, (terminal ? '' : '/orders') + '?filter=' + filter + '&page=' + page + (mine ? '&mine=1' : '') + (period ? '&from=' + encodeURIComponent(period.from) + '&to=' + encodeURIComponent(period.to) : ''), 10000, onFatal);
  const [id, select] = useState('');
  const data = read.data;
  const order = data?.orders.find(o => o.id === id);
  const tabs = data && <nav aria-label="Sipariş durumları">
    {Object.entries(data.counts).filter(([key, n]) => key !== 'SCHEDULED' || data.branch.scheduledOrders !== false || n > 0 || filter === key).map(([key, n]) => <button key={key} aria-pressed={key === filter} className={key === 'LATE' && n ? 'warn' : ''} onClick={() => { setFilter(key); setPage(0); select(''); }}>{statuses[key]} · {n}</button>)}
    <button onClick={read.refresh}>Yenile</button>
  </nav>;
  const pagination = data && data.counts[filter] > 25 && <div className="row"><button disabled={!page} onClick={() => setPage(page - 1)}>Önceki</button>{page + 1}<button disabled={(page + 1) * 25 >= data.counts[filter]} onClick={() => setPage(page + 1)}>Sonraki</button></div>;
  const list = data && <div className="stack">
    <div className="stack list">
      {!data.orders.length && <p className="card">Bu grupta sipariş yok.</p>}
      {data.orders.map(o => <button key={o.id} className={'order ' + (o.late || o.urgent ? 'warn' : '')} aria-pressed={id === o.id} onClick={() => select(o.id)}>
        {o.group === 'CANCELLED' ? <span className="band cancelled">İptal · {statuses[o.status]}</span>
          : o.scheduled && <span className="band scheduled">İleri tarihli</span>}
        <span className="row spread"><strong>#{o.number} · {data.labels[o.channel]}</strong>{fmtMoney(o.total)}</span>
        <span>{o.name ?? o.externalId ?? (o.courier === 'OWN' && !data.branch.assign ? 'Paket' : carriers[o.courier])} · {statuses[o.status]}</span>
        <span>{o.urgent ? 'Acil · ' : ''}{o.late ? 'Gecikti · ' : ''}{o.age} dk {o.promisedAt && ' · ' + when(o.promisedAt, data.timezone)}</span>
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
    <p>{o.name} {o.phone && <a href={'tel:+' + o.phone}>{o.phone}</a>} {o.courier === 'OWN' && !b.branch.assign && !o.shiftId ? null : <> · {carriers[o.courier]} {shift?.name}</>}</p>
    {o.contact && <a href={'tel:+' + o.contact}>Adres irtibatı · {o.contact}</a>}
    {o.address && <p><b>{o.addressLabel}</b> {o.address} {o.location} · {o.addressNote}</p>}
    {o.note && <strong>{o.note}</strong>}
    <div>{o.lines.map((l, i) => <div key={i} className="row spread rule"><span>{l.quantity} × {l.name} {l.note}</span>{fmtMoney(l.total)}</div>)}</div>
    <div className="row spread"><span>{payments[o.paymentChannel]} · {o.collected ? 'Tahsil edildi' : 'Tahsilat bekliyor'}</span><span className="amount">{fmtMoney(o.total)}</span></div>
    {o.promisedAt && <p>Teslim {when(o.promisedAt, b.timezone)} · {o.kitchenAt ? 'Mutfağa iletildi' : o.kitchenDue ? 'Mutfağa gönderim ' + when(o.kitchenDue, b.timezone) : 'Onay bekliyor'}</p>}
    {o.reason && <p>{statuses[o.status]} · {o.reason}</p>}
    <details><summary>İşlem geçmişi</summary>{o.timeline.map(t => <p key={t.action}>{when(t.at, b.timezone)} · {timelineActions[t.action] ?? t.action} · {t.by}</p>)}</details>
  </>;
}
