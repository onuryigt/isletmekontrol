import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { kgText } from '../../../lib/posCatalog';
import { fmtMoney } from '../../../lib/format';
import { type SharedText, useSharedLocale, useSharedText } from '../terminalLanguage';
import { carriers, payments, statuses, timelineActions, when, type Board, type Client, type Order } from './types';
import './delivery.css';

export function useRead<T>(api: Client, path: string, interval = 0, onFatal?: (err: unknown) => boolean) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  const tryRefresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await api.get<T>(path);
      if (sequence.current === current) { setData(result); setError(''); return true; }
    } catch (e) { if (sequence.current === current && !fatal.current?.(e)) setError(errorText(e)); }
    return false;
  }, [api, path]);
  const refresh = useCallback(async () => { await tryRefresh(); }, [tryRefresh]);
  useEffect(() => {
    void refresh();
    const timer = interval ? setInterval(refresh, interval) : undefined;
    return () => { sequence.current++; clearInterval(timer); };
  }, [refresh, interval]);
  return { data, refresh, tryRefresh, error, setError };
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
  const data = read.data;
  const order = data?.orders.find(o => o.id === id);
  const tabs = data && <nav aria-label={t('Sipariş durumları')}>
    {Object.entries(data.counts).filter(([key, n]) => (key !== 'REMOTE_STOP' && (key !== 'SCHEDULED' || data.branch.scheduledOrders !== false)) || n > 0 || filter === key).map(([key, n]) => <button key={key} aria-pressed={key === filter} className={(key === 'LATE' || key === 'REMOTE_STOP') && n ? 'warn' : ''} onClick={() => { setFilter(key); setPage(0); select(''); }}>{t(statuses[key])} · {n}</button>)}
    <button onClick={read.refresh}>{t('Yenile')}</button>
  </nav>;
  const pagination = data && data.counts[filter] > 25 && <div className="row"><button disabled={!page} onClick={() => setPage(page - 1)}>{t('Önceki')}</button>{page + 1}<button disabled={(page + 1) * 25 >= data.counts[filter]} onClick={() => setPage(page + 1)}>{t('Sonraki')}</button></div>;
  const list = data && <div className="stack">
    <div className="stack list">
      {!data.orders.length && <p className="card">{t('Bu grupta sipariş yok.')}</p>}
      {data.orders.map(o => <button key={o.id} className={'order ' + (o.remoteCancelled || o.late || o.urgent ? 'warn' : '')} aria-pressed={id === o.id} onClick={() => select(o.id)}>
        {o.remoteCancelled ? <span className="band cancelled">{t('Platform iptali')} · {t('Hazırlamayın')}</span>
          : o.group === 'CANCELLED' ? <span className="band cancelled">{t('İptal|durum')} · {t(statuses[o.status])}</span>
          : o.scheduled && <span className="band scheduled">{t('İleri tarihli')}</span>}
        <span className="row spread"><strong>#{o.number} · {t(data.labels[o.channel])}</strong>{fmtMoney(o.total)}</span>
        <span>{o.name ?? o.externalId ?? (o.courier === 'OWN' && !data.branch.assign ? t('Paket') : t(carriers[o.courier]))} · {t(statuses[o.status])}</span>
        <span>{o.urgent ? t('Acil') + ' · ' : ''}{o.late ? t('Gecikti') + ' · ' : ''}{t('{n} dk', { n: o.age })} {o.promisedAt && ' · ' + deliveryTime(o, data.timezone, t, locale)}</span>
      </button>)}
    </div>
    {pagination}
  </div>;
  return { ...read, tabs, list, order, pagination, select: (id: string) => { setFilter('ALL'); setPage(0); select(id); } };
}
export function Detail({ o, b }: { o: Order; b: Board }) {
  const t = useSharedText();
  const locale = useSharedLocale();
  const shift = b.couriers.find(c => c.id === o.shiftId);
  return <>
    <div className="row spread"><h2>#{o.number} · {t(b.labels[o.channel])} {o.externalId}</h2><span className="tag">{t(statuses[o.status])}</span></div>
    {o.remoteCancelled && <div role="alert" className="card warn">
      <strong>{t('Platform siparişi iptal etti.')}</strong> {t('Hazırlamayın, teslim etmeyin. Kuryeyi ve ödemeyi kontrol edin.')}
    </div>}
    <p>{o.name} {o.phone && <a href={'tel:+' + o.phone}>{o.phone}</a>} {o.courier === 'OWN' && !b.branch.assign && !o.shiftId ? null : <> · {t(carriers[o.courier] ?? '')} {shift?.name}</>}</p>
    {o.contact && <a href={'tel:+' + o.contact}>{t('Adres irtibatı')} · {o.contact}</a>}
    {o.address && <p><b>{o.addressLabel}</b> {o.address} {o.location} · {o.addressNote}</p>}
    {o.note && <strong>{o.note}</strong>}
    <div>{o.lines.map((l, i) => <div key={i} className="row spread rule"><span>{l.saleUnit === 'KG' ? kgText(l.quantity) + ' kg' : l.quantity} × {l.name} {l.note}</span>{fmtMoney(l.total)}</div>)}</div>
    <div className="row spread"><span>{t(payments[o.paymentChannel] ?? '')} · {o.collected ? t('Tahsil edildi') : o.remoteCancelled ? t('Yeni tahsilat yapmayın') : t('Tahsilat bekliyor')}</span><span className="amount">{fmtMoney(o.total)}</span></div>
    {!o.remoteCancelled && o.promisedAt && <p>{deliveryTime(o, b.timezone, t, locale)} · {o.kitchenAt ? t('Mutfağa iletildi') : o.kitchenDue ? t('Mutfağa gönderim') + ' ' + when(o.kitchenDue, b.timezone, locale) : t('Onay bekliyor')}</p>}
    {o.reason && <p>{t(statuses[o.status])} · {o.reason}</p>}
    <details><summary>{t('İşlem geçmişi')}</summary>{o.timeline.map(e => <p key={e.action}>{when(e.at, b.timezone, locale)} · {t(timelineActions[e.action] ?? e.action)} · {e.by}</p>)}</details>
  </>;
}
