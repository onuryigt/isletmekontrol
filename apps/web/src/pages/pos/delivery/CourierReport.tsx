import { useRef, useState } from 'react';
import { Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import { DeliveryDelays } from './DeliveryDelays';
import { useRead } from './shared';
import { panelWhen as when, payments, type Client } from './types';

/** Aralıkta birden çok para birimi varsa sunucu tutarları `null` gönderir; adet kalır. */
type Sums = { delivered: number; total: number | null; cash: number | null; card: number | null; online: number | null; deliveryFee: number | null; returnedTotal: number | null };
type Courier = Sums & { key: string; kind: 'MEMBER' | 'CARRIER' | 'PLATFORM' | 'UNASSIGNED'; name: string; averageMinutes: number | null };
type Report = {
  from: string; to: string; timezone: string; currency: string | null; labels: Record<string, string>; couriers: Courier[]; totals: Sums; page: number; pageSize: number; count: number;
  rows: { id: string; number: number; courierKey: string; courierName: string; channel: string; paymentChannel: string; zoneName: string | null; total: number; deliveryFee: number; refundedTotal: number; closedAt: string; minutes: number | null }[];
};
const MAX_DAYS = 92;

export function CourierReport({ api }: { api: Client }) {
  const [filter, setFilter] = useState<{ courier: string; from: string; to: string }>();
  const [page, setPage] = useState(0);
  const invalid = !!filter && (!filter.from || !filter.to || filter.from > filter.to || (Date.parse(filter.to) - Date.parse(filter.from)) / 86400000 > MAX_DAYS);
  const query = filter ? `${filter.courier ? `courier=${encodeURIComponent(filter.courier)}&` : ''}from=${filter.from}&to=${filter.to}&` : '';
  // İlk günü şubenin saatine göre sunucu belirler.
  const read = useRead<Report>(api, invalid ? null : `/courier-deliveries?${query}page=${page}`);
  const last = useRef<{ api: Client; data: Report }>(undefined);
  if (read.data) last.current = { api, data: read.data };
  // Süzgeç değişirken seçim listesi yerinde kalır; eski tutarlar yeni aralığın altında gösterilmez.
  const known = last.current?.api === api ? last.current.data : undefined;
  if (!known) return read.error ? <div className="card warn" role="alert">{read.error} <button type="button" onClick={() => void read.refresh()}>{t('Yeniden dene')}</button></div> : <Loading />;
  const now = filter ?? { courier: '', from: known.from, to: known.to };
  const change = (part: Partial<typeof now>) => { setFilter({ ...now, ...part }); setPage(0); };
  const r = read.data;
  const money = (v: number | null) => v === null ? '—' : fmtMoney(v, r?.currency);
  const names = known.couriers.some(c => c.key === now.courier) || !now.courier ? known.couriers : [...known.couriers, { key: now.courier, name: t('Seçilen kurye') } as Courier];
  const nameOf = (c: { key: string; kind?: string; name: string }) => c.kind === 'MEMBER' ? c.name : t(c.name);
  const pages = r ? Math.max(1, Math.ceil(r.count / r.pageSize)) : 1;
  return <section className="stack" aria-labelledby="courier-report-heading" data-tour="f-kurye-raporu">
    <div><h2 id="courier-report-heading">{t('Kurye raporu')}</h2><p className="hint">{t('Kuryelerin teslim ettiği paketleri, topladığı nakdi ve kartı seçtiğiniz günlerde gösterir. İadeler toplamdan düşülmez, ayrı sütundadır.')}</p></div>
    <section className="row p7-admin__dates" aria-label={t('Kurye raporu süzgeci')}>
      <label>{t('Kurye')} <select value={now.courier} onChange={e => change({ courier: e.target.value })}>
        <option value="">{t('Tüm kuryeler')}</option>{names.map(c => <option key={c.key} value={c.key}>{nameOf(c)}</option>)}
      </select></label>
      <label>{t('Başlangıç')} <input type="date" value={now.from} max={now.to} onChange={e => change({ from: e.target.value })} /></label>
      <label>{t('Bitiş')} <input type="date" value={now.to} min={now.from} onChange={e => change({ to: e.target.value })} /></label>
    </section>
    {invalid && <p role="alert">{t('Başlangıç ve bitiş için en fazla 92 günlük geçerli bir aralık seçin.')}</p>}
    {read.error && <div className="card warn" role="alert">{read.error} <button type="button" onClick={() => void read.refresh()}>{t('Yeniden dene')}</button></div>}
    {!r && !invalid && !read.error && <p role="status">{t('Yükleniyor…')}</p>}
    {r && r.currency === null && <p className="card warn">{t('Bu aralıkta birden çok para birimi var. Tutarlar toplanmadı; adetler doğrudur.')}</p>}
    {r && !r.couriers.length && <p className="card">{t('Bu aralıkta teslim edilen paket yok.')}</p>}
    {r && !!r.couriers.length && <>
      <div className="grid" aria-label={t('Kurye raporu özeti')}>
        <div className="card">{t('Teslim edilen paket')}<p className="amount">{r.totals.delivered}</p></div>
        <div className="card">{t('Toplam')}<p className="amount">{money(r.totals.total)}</p><small>{t('Teslimat ücreti')}: {money(r.totals.deliveryFee)}</small></div>
        <div className="card">{t('Kapıda nakit')}<p className="amount">{money(r.totals.cash)}</p></div>
        <div className="card">{t('Kapıda kart')}<p className="amount">{money(r.totals.card)}</p></div>
      </div>
      <section className="card stack"><h3>{t('Kurye toplamları')}</h3><div className="scroll" role="region" aria-label={t('Kurye toplamları')} tabIndex={0}>
        <table aria-label={t('Kurye toplamları')}><thead><tr>{[t('Kurye'), t('Paket'), t('Toplam'), t('Nakit'), t('Kart'), t('Çevrimiçi'), t('Teslimat ücreti'), t('İade'), t('Ortalama süre')].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{r.couriers.map(c => <tr key={c.key}><td dir="auto">{nameOf(c)}</td><td>{c.delivered}</td><td>{money(c.total)}</td><td>{money(c.cash)}</td><td>{money(c.card)}</td><td>{money(c.online)}</td>
            <td>{money(c.deliveryFee)}</td><td>{money(c.returnedTotal)}</td><td>{c.averageMinutes === null ? '—' : t('{n} dk', { n: c.averageMinutes })}</td></tr>)}</tbody></table>
      </div></section>
      <DeliveryDelays key={query} api={api} query={query} />
      <section className="card stack"><h3>{t('Teslim edilen paketler')}</h3>
        {!r.rows.length ? <p>{t('Seçilen kuryenin bu aralıkta teslimatı yok.')}</p> : <div className="scroll" role="region" aria-label={t('Teslim edilen paketler')} tabIndex={0}>
          <table aria-label={t('Teslim edilen paketler')}><thead><tr>{[t('Sipariş'), t('Teslim'), t('Kurye'), t('Kanal'), t('Bölge'), t('Ödeme'), t('Tutar'), t('Teslimat ücreti'), t('İade'), t('Süre')].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{r.rows.map(o => <tr key={o.id}><td>#{o.number}</td><td>{when(o.closedAt, r.timezone)}</td><td dir="auto">{nameOf(known.couriers.find(c => c.key === o.courierKey) ?? { key: o.courierKey, kind: 'MEMBER', name: o.courierName })}</td>
              <td>{t(r.labels[o.channel] ?? o.channel)}</td><td dir="auto">{o.zoneName ?? '—'}</td><td>{t(payments[o.paymentChannel] ?? o.paymentChannel)}</td>
              {/* Karışık birimde satırın birimi bilinmez; yanlış simge yazılmaz. */}
              <td>{r.currency === null ? '—' : money(o.total)}</td><td>{r.currency === null ? '—' : money(o.deliveryFee)}</td><td>{!o.refundedTotal || r.currency === null ? '—' : money(o.refundedTotal)}</td><td>{o.minutes === null ? '—' : t('{n} dk', { n: o.minutes })}</td></tr>)}</tbody></table>
        </div>}
        {r.count > r.pageSize && <nav className="row" aria-label={t('Sayfalar')}>
          <button type="button" disabled={!page} onClick={() => { setFilter(now); setPage(page - 1); }}>{t('Önceki')}</button><span>{page + 1} / {pages}</span>
          <button type="button" disabled={page + 1 >= pages} onClick={() => { setFilter(now); setPage(page + 1); }}>{t('Sonraki')}</button>
        </nav>}
      </section>
    </>}
  </section>;
}
