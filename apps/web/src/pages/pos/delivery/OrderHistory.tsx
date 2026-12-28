import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { errorText, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { t, tx } from '../../../i18n';
import { fmtMoney, fmtPct } from '../../../lib/format';
import { Detail } from './shared';
import { carriers, payments, statuses, panelWhen as when, type Board, type Client, type Order } from './types';
import './order-history.css';

export type CourierState = 'UNASSIGNED' | 'ASSIGNED' | 'ROAD' | 'DELIVERED' | 'NONE';
export interface HistoryRow {
  id: string; number: number; total: number; createdAt: string; completedAt: string | null; channel: string; status: string; group: string;
  paymentChannel: string; collected: boolean; courier: string; courierName: string | null; courierState: CourierState; externalId: string | null; name: string | null;
}
type Tally = { key: string; count: number; revenue: number };
export interface HistoryPage {
  page: number; pageSize: number; total: number; range: { from: string; to: string } | null; timezone: string; labels: Record<string, string>; channels: string[];
  branch: { assign: boolean }; canFixPayment: boolean; orders: HistoryRow[];
  stats: { count: number; delivered: number; cancelled: number; revenue: number; averageBasket: number | null; cancelBp: number; byChannel: Tally[]; byStatus: Tally[]; byPayment: Tally[] };
}
type HistoryDetail = Order & { shift: { id: string; name: string } | null; courierState: CourierState; createdAt: string; completedAt: string | null; canFixPayment: boolean; zoneName?: string; deliveryFee?: number };

export type Period = 'today' | '7' | '30' | 'all' | 'custom';
export interface Filters { period: Period; from: string; to: string; channels: string[]; status: string[]; courier: string[]; payment: string[]; q: string }

const GROUPS = ['PENDING', 'PREPARING', 'ROAD', 'DONE', 'CANCELLED'];
export const courierStates: Record<string, string> = { UNASSIGNED: tx('Kurye atanmamış'), ASSIGNED: tx('Kurye atanmış'), ROAD: tx('Kurye yolda'), DELIVERED: tx('Kurye teslim etti'), NONE: tx('Kurye yok') };
const periods: [Period, string][] = [['today', tx('Bugün')], ['7', tx('Son 7 gün')], ['30', tx('Son 30 gün')], ['all', tx('Tüm zamanlar')], ['custom', tx('Tarih seç')]];

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function emptyFilters(now = new Date()): Filters {
  return { period: '30', from: day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)), to: day(now), channels: [], status: [], courier: [], payment: [], q: '' };
}
/** Süzgeçlerden sorgu dizgesi (sunucudaki `parseHistoryQuery` ile aynı adlar). */
export function historyQuery(f: Filters, page = 0, now = new Date()) {
  const p = new URLSearchParams();
  if (f.period === 'all') p.set('all', '1');
  else {
    const back = f.period === 'today' ? 0 : f.period === '7' ? 6 : f.period === '30' ? 29 : null;
    const from = back === null ? f.from : day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
    const to = back === null ? f.to : day(now);
    p.set('from', from); p.set('to', to);
  }
  if (f.channels.length) p.set('channel', f.channels.join(','));
  if (f.status.length) p.set('status', f.status.join(','));
  if (f.courier.length) p.set('courier', f.courier.join(','));
  if (f.payment.length) p.set('payment', f.payment.join(','));
  if (f.q.trim()) p.set('q', f.q.trim());
  if (page) p.set('page', String(page));
  return p.toString();
}
const activeCount = (f: Filters) => f.channels.length + f.status.length + f.courier.length + f.payment.length + (f.q.trim() ? 1 : 0) + (f.period !== '30' ? 1 : 0);
const toggle = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

function Chips({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string[]; onChange: (v: string[]) => void }) {
  return <div className="oh-chips" role="group" aria-label={label}>
    <span className="oh-chips__label">{label}</span>
    {options.map(([key, text]) => <button type="button" key={key} className="oh-chip" aria-pressed={value.includes(key)} onClick={() => onChange(toggle(value, key))}>{text}</button>)}
  </div>;
}

export function OrderHistory({ api, download }: { api: Client; download?: (query: string) => Promise<{ blob: Blob; filename: string }> }) {
  const [filters, setFilters] = useState<Filters>(() => emptyFilters());
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const invalid = filters.period === 'custom' && (!filters.from || !filters.to || filters.from > filters.to);
  const query = invalid ? '' : historyQuery(filters, page);
  const [state, setState] = useState<{ query: string; data?: HistoryPage; error?: string }>({ query: '' });
  const [selected, setSelected] = useState('');
  const [exportError, setExportError] = useState('');
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!query) return;
    const n = ++seq.current;
    setState(s => ({ ...s, query, error: undefined }));
    try {
      const data = await api.get<HistoryPage>('/history?' + query);
      if (n === seq.current) setState({ query, data });
    } catch (e) { if (n === seq.current) setState(s => ({ ...s, query, error: errorText(e) })); }
  }, [api, query]);
  useEffect(() => { void load(); }, [load]);

  function update(change: Partial<Filters>) { setFilters(f => ({ ...f, ...change })); setPage(0); setSelected(''); setExportError(''); }
  function clearAll() { setFilters(emptyFilters()); setSearch(''); setPage(0); setSelected(''); }
  function submit(e: FormEvent) { e.preventDefault(); update({ q: search }); }
  async function exportXlsx() {
    if (!download || !query) return;
    try { const file = await download(historyQuery(filters)); saveBlob(file.blob, file.filename); setExportError(''); }
    catch (e) { setExportError(errorText(e)); }
  }

  const data = state.data;
  const loading = !!query && (state.query !== query || (!data && !state.error));
  const labels = data?.labels ?? {};
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <section className="stack oh" aria-labelledby="oh-heading">
    <div className="row spread"><h2 id="oh-heading">{t('Geçmiş siparişler')}</h2>
      <button type="button" disabled={!download || !data || invalid || !data.total} onClick={() => void exportXlsx()}>{t('Excel\'e aktar')}</button></div>
    {exportError && <p role="alert">{exportError}</p>}
    <div className="card stack oh-filters">
      <form className="row" role="search" onSubmit={submit}>
        <label className="oh-search">{t('Ara')} <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Sipariş no, müşteri adı ya da telefonun son 4 hanesi')} /></label>
        <button type="submit">{t('Ara')}</button>
      </form>
      <div className="oh-chips" role="group" aria-label={t('Tarih')}>
        <span className="oh-chips__label">{t('Tarih')}</span>
        {periods.map(([key, text]) => <button type="button" key={key} className="oh-chip" aria-pressed={filters.period === key} onClick={() => update({ period: key })}>{t(text)}</button>)}
      </div>
      {filters.period === 'custom' && <div className="row">
        <label>{t('Başlangıç')} <input type="date" value={filters.from} max={filters.to} onChange={e => update({ from: e.target.value })} /></label>
        <label>{t('Bitiş')} <input type="date" value={filters.to} min={filters.from} onChange={e => update({ to: e.target.value })} /></label>
        {invalid && <p role="alert">{t('Başlangıç bitişten sonra olamaz.')}</p>}
      </div>}
      {!!data?.channels.length && <Chips label={t('Kanal')} options={data.channels.map(c => [c, t(labels[c] ?? c)])} value={filters.channels} onChange={channels => update({ channels })} />}
      <Chips label={t('Durum')} options={GROUPS.map(g => [g, t(statuses[g])])} value={filters.status} onChange={status => update({ status })} />
      <Chips label={t('Kurye')} options={(['UNASSIGNED', 'ASSIGNED', 'ROAD', 'DELIVERED'] as const).map(k => [k, t(courierStates[k])])} value={filters.courier} onChange={courier => update({ courier })} />
      <Chips label={t('Ödeme')} options={Object.entries(payments).map(([k, v]) => [k, t(v)])} value={filters.payment} onChange={payment => update({ payment })} />
      {activeCount(filters) > 0 && <div className="row"><button type="button" className="link" onClick={clearAll}>{t('Tümünü temizle')} ({activeCount(filters)})</button></div>}
    </div>

    {state.error && <div className="card warn" role="alert">{state.error} <button type="button" onClick={() => void load()}>{t('Yeniden dene')}</button></div>}
    {loading && !data && <Loading label={t('Siparişler yükleniyor')} />}
    {loading && data && <p role="status">{t('Yükleniyor…')}</p>}

    {data && <>
      <div className="grid oh-stats" aria-label={t('Geçmiş sipariş özeti')}>
        <div className="card">{t('Sipariş')}<p className="amount">{data.stats.count}</p><small>{data.range ? `${data.range.from} – ${data.range.to}` : t('Tüm zamanlar')}</small></div>
        <div className="card">{t('Ciro')}<p className="amount">{fmtMoney(data.stats.revenue)}</p><small>{t('{n} teslim edilen', { n: data.stats.delivered })}</small></div>
        <div className="card">{t('Ortalama sepet')}<p className="amount">{data.stats.averageBasket == null ? '—' : fmtMoney(data.stats.averageBasket)}</p><small>{t('Teslim edilenlerden')}</small></div>
        <div className="card">{t('İptal oranı')}<p className="amount">{fmtPct(data.stats.cancelBp / 100, 2)}</p><small>{t('{n} iptal ya da ret', { n: data.stats.cancelled })}</small></div>
      </div>
      {data.stats.count > 0 && <details className="card"><summary>{t('Kanal, durum ve ödeme dağılımı')}</summary>
        <div className="grid">
          {([[t('Kanala göre'), t('Kanal'), data.stats.byChannel, labels], [t('Duruma göre'), t('Durum'), data.stats.byStatus, statuses], [t('Ödemeye göre'), t('Ödeme'), data.stats.byPayment, payments]] as const).map(([title, head, rows, names]) =>
            <table key={title}><caption>{title}</caption><thead><tr><th>{head}</th><th>{t('Adet')}</th><th>{t('Ciro')}</th></tr></thead>
              <tbody>{rows.map(r => <tr key={r.key}><td>{t(names[r.key] ?? r.key)}</td><td>{r.count}</td><td>{fmtMoney(r.revenue)}</td></tr>)}</tbody></table>)}
        </div>
      </details>}
      <div className="oh-layout">
        <div className="stack">
          {!data.orders.length && <p className="card">{activeCount(filters) ? t('Bu süzgeçlere uyan sipariş yok. Süzgeçleri gevşetin ya da temizleyin.') : t('Bu aralıkta paket sipariş yok.')}</p>}
          {!!data.orders.length && <ul className="oh-list" aria-label={t('Geçmiş sipariş listesi')}>
            {data.orders.map(o => <li key={o.id}>
              <button type="button" className={'oh-row' + (o.group === 'CANCELLED' ? ' oh-row--cancelled' : '')} aria-pressed={selected === o.id} aria-label={`${t('Sipariş {n}', { n: o.number })}, ${t(labels[o.channel] ?? o.channel)}, ${t(statuses[o.status] ?? o.status)}, ${fmtMoney(o.total)}`} onClick={() => setSelected(o.id)}>
                <span className="oh-row__main"><strong>#{o.number}</strong> · {t(labels[o.channel] ?? o.channel)}{o.externalId ? ' · ' + o.externalId : ''}</span>
                <span className="oh-row__when">{when(o.createdAt, data.timezone)}</span>
                <span className="oh-row__status"><span className="tag">{t(statuses[o.status] ?? o.status)}</span> {o.courierState !== 'NONE' && t(courierStates[o.courierState])}{o.courierName ? ' · ' + o.courierName : ''}</span>
                <span className="oh-row__pay">{t(payments[o.paymentChannel] ?? o.paymentChannel)}</span>
                <span className="oh-row__total amount">{fmtMoney(o.total)}</span>
                {o.name && <span className="oh-row__name">{o.name}</span>}
              </button>
            </li>)}
          </ul>}
          {data.total > data.pageSize && <nav className="row" aria-label={t('Sayfalar')}>
            <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>{t('Önceki')}</button>
            <span>{page + 1} / {pages} · {t('{n} sipariş', { n: data.total })}</span>
            <button type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('Sonraki')}</button>
          </nav>}
        </div>
        <div className="card stack oh-detail">{selected
          ? <OrderDetail key={selected} api={api} id={selected} page={data} onChanged={() => void load()} />
          : <p>{t('Ayrıntılar için listeden sipariş seçin.')}</p>}</div>
      </div>
    </>}
  </section>;
}

function OrderDetail({ api, id, page, onChanged }: { api: Client; id: string; page: HistoryPage; onChanged: () => void }) {
  const [o, setO] = useState<HistoryDetail>();
  const [error, setError] = useState('');
  const [method, setMethod] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const read = useCallback(async () => {
    try { const d = await api.get<HistoryDetail>('/history/' + id); setO(d); setError(''); }
    catch (e) { setError(errorText(e)); }
  }, [api, id]);
  useEffect(() => { void read(); }, [read]);
  if (!o) return error ? <div role="alert">{error} <button type="button" onClick={() => void read()}>{t('Yeniden dene')}</button></div> : <Loading label={t('Sipariş yükleniyor')} rows={2} />;
  const board = { labels: page.labels, timezone: page.timezone, branch: page.branch, couriers: o.shift ? [{ id: o.shift.id, name: o.shift.name }] : [] } as unknown as Board;
  async function fix(e: FormEvent) {
    e.preventDefault();
    if (!method) return;
    setBusy(true); setNotice(''); setError('');
    try {
      await api.post('/history/' + id + '/payment', { paymentChannel: method, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setNotice(t('Ödeme yöntemi {ad} olarak düzeltildi.', { ad: t(payments[method]) }));
      setMethod(''); setReason('');
      await read(); onChanged();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <>
    <Detail o={o} b={board} />
    <p className="hint">{t('Oluşturma')} {when(o.createdAt, page.timezone)}{o.completedAt ? ' · ' + t('Kapanış') + ' ' + when(o.completedAt, page.timezone) : ''} · {t(courierStates[o.courierState])}{o.courier ? ' · ' + t(carriers[o.courier] ?? o.courier) : ''}</p>
    {o.zoneName && <p className="hint">{t('Teslimat bölgesi: {ad}', { ad: o.zoneName })} · {o.deliveryFee ? t('Teslimat ücreti {tutar}, toplamın içinde', { tutar: fmtMoney(o.deliveryFee) }) : t('Ücretsiz teslimat')}</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {o.canFixPayment && <form className="stack oh-fix" onSubmit={e => void fix(e)} aria-labelledby={'oh-fix-' + id}>
      <h3 id={'oh-fix-' + id}>{t('Ödeme atama')}</h3>
      <p className="hint">{t('Teslimde yanlış seçilen ödeme yöntemini düzeltin. Adisyon, satış kaydı ve açık kurye vardiyasının nakit toplamı birlikte güncellenir; işlem denetim kaydına yazılır. Kasa kapanışı onaylanmış günde düzeltme yapılamaz.')}</p>
      <label>{t('Doğru ödeme yöntemi')} <select value={method} onChange={e => setMethod(e.target.value)} required>
        <option value="">{t('Seçin')}</option>
        {Object.entries(payments).filter(([k]) => k !== o.paymentChannel).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
      </select></label>
      <label>{t('Gerekçe (isteğe bağlı)')} <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
      <button type="submit" disabled={!method || busy}>{busy ? t('Kaydediliyor…') : t('Ödemeyi düzelt')}</button>
    </form>}
  </>;
}
