import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorText, ErrorAlert, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { BranchPicker, NoUnits, usePosBranch } from '../../panel/pos/common';
import { CallerDevices } from './CallerDevices';
import { Reconcile } from './Reconcile';
import { AddressBook } from './AddressBook';
import { BranchSettings, ChannelPrices, Connection, MenuSettings } from './Settings';
import { Detail, useBoard, useRead } from './shared';
import { bridgeChannels, panelPath, payments, statuses, when, carriers, type Panel, type Client, type QrReport } from './types';
import './delivery-admin.css';

const sections = { siparisler: 'Paket siparişler', mutabakat: 'Sipariş karşılaştırma', adresler: 'Adres defteri', ayarlar: 'Teslimat ayarları', fiyatlar: 'Kanal fiyatları', menu: 'QR ve mobil menü', rapor: 'QR raporları' };
export default function DeliveryPanel() {
  const { units, branch, setBranchId } = usePosBranch();
  const { accountId, user } = useSession();
  const { section = 'siparisler' } = useParams();
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  return <main className="p7 stack p7-admin">
    <header className="p7-admin__header">
      <div><p className="p7-admin__eyebrow">SATIŞ KANALLARI</p><h1>Paket ve QR</h1><p className="hint">Sipariş kanallarını, kurye operasyonlarını ve QR menüyü yönetin.</p></div>
      <div className="p7-admin__branch"><span>ÇALIŞILAN ŞUBE</span><BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} /></div>
    </header>
    <nav className="p7-admin__nav" aria-label="Paket ve QR yönetimi">{Object.entries(sections).map(([key, label]) => <Link className="link" to={panelPath + key} key={key} aria-current={section === key ? 'page' : undefined}>{label}</Link>)}</nav>
    <Section key={JSON.stringify([accountId, user?.id, branch.id, section])} branchId={branch.id} section={section} />
  </main>;
}
function Section({ branchId, section }: { branchId: string; section: string }) {
  const { api } = useSession();
  const base = '/pos/delivery/' + branchId;
  const client = useMemo<Client>(() => ({ get: path => api.get(base + path), post: (path, body) => api.post(base + path, body) }), [base, api]);
  const [error, setError] = useState('');
  async function download(type: 'codes' | 'export', card?: string) {
    try {
      const file = await api.download(base + '/' + type + (card ? '?card=' + encodeURIComponent(card) : ''), type === 'codes' ? 'masalar.pdf' : 'adresler.xlsx');
      saveBlob(file.blob, file.filename);
    } catch (e) { setError(errorText(e)); }
  }
  if (section === 'siparisler') return <OrdersPanel api={client} download={(from, to) => api.download(base + '/orders/export?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to), `teslimat_kanal_${from}_${to}.csv`)} />;
  if (section === 'mutabakat') return <Reconcile branchId={branchId} api={client} />;
  if (section === 'rapor') return <Reports api={client} />;
  return <>
    {error && <p role="alert">{error}</p>}
    {section === 'adresler' ? <AddressBook api={client} download={() => download('export')} /> : <Config api={client} section={section} download={card => download('codes', card)} upload={async file => {
        const form = new FormData();
        form.append('file', file);
        return (await api.upload<{ url: string }>(base + '/image', form)).url;
      }} />}
  </>;
}
function Config({ api, section, download, upload }: { api: Client; section: string; download: (card?: string) => void; upload: (file: File) => Promise<string> }) {
  const { data: p, error, setError, refresh } = useRead<Panel>(api, '');
  const [notice, setNotice] = useState('');
  async function save(path: string, body: unknown) {
    setNotice('');
    try { await api.post(path, body); await refresh(); setNotice('Değişiklikler kaydedildi.'); }
    catch (e) { setError(errorText(e)); }
  }
  if (!p) return error ? <p role="alert">{error}</p> : <Loading />;
  return <>
    {error && <p className="card warn" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {section === 'menu' ? <MenuSettings p={p} save={save} download={download} upload={upload} /> : section === 'fiyatlar' ? <ChannelPrices p={p} save={save} /> : <div className="p7-admin__settings">
      <div className="stack">
        <BranchSettings p={p} save={save} />
        <CallerDevices api={api} enabled={p.branch.phone} />
      </div>
      <section className="card stack p7-admin__connections" aria-labelledby="channel-heading">
        <div className="p7-admin__section-head"><div><p className="p7-admin__eyebrow">ENTEGRASYONLAR</p><h2 id="channel-heading">Kanal ve kurye bağlantıları</h2><p className="hint">Bağlantı durumunu görüntüleyin, ürün eşleştirmelerini yönetin ve kurulumu sınayın.</p></div></div>
        <div className="p7-admin__connection-group"><h3>Sipariş platformları</h3>{p.bridgeMode
            ? <p className="hint">Test ortamında önce şube kodunu, aracı servis anahtarını ve ürün kodlarını kaydedin. Bağlantıyı sınadıktan sonra sipariş alımını açın. Paket servis ekranı açıkken siparişler alınır.</p>
            : <p className="hint">Bu kanallardan gelen siparişleri kabul etmek için bağlantıyı açın.</p>}
          <div className="p7-admin__connection-grid">{p.platforms.filter(c => !carriers[c.platform] && (!p.bridgeMode || bridgeChannels.includes(c.platform))).map(c => <Connection key={c.platform} c={c} p={p} save={save} api={api} />)}</div>
        </div>
        {!p.bridgeMode && <div className="p7-admin__connection-group"><h3>Kurye servisleri</h3><p className="hint">Kendi kuryeniz olmasa da her servisi ayrı açabilirsiniz.</p>
          <div className="p7-admin__connection-grid">{p.platforms.filter(c => carriers[c.platform]).map(c => <Connection key={c.platform} c={c} p={p} save={save} api={api} />)}</div>
        </div>}
        <small className="p7-admin__notice">{p.bridgeMode
          ? 'Yalnızca test şubesi ve test anahtarı kullanın. Mali fiş ve dış kurye bağlantıları hazır değil.'
          : 'Deneme sürücüsü kullanılır. Gerçek erişim anahtarlarını bu ortamda kaydetmeyin.'}</small>
      </section>
    </div>}

  </>;
}
export function OrdersPanel({ api, download }: { api: Client; download?: (from: string, to: string) => Promise<{ blob: Blob; filename: string }> }) {
  const today = new Date().toLocaleDateString('sv-SE');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [exportError, setExportError] = useState('');
  const { data: b, error, tabs, list, order } = useBoard(api, false, undefined, false, { from, to });
  async function exportReport() {
    if (!download || from > to) return;
    try { const file = await download(from, to); saveBlob(file.blob, file.filename); setExportError(''); }
    catch (e) { setExportError(errorText(e)); }
  }
  if (!b) return error ? <p role="alert">{error}</p> : <Loading />;
  return <>
    <div className="row spread"><h2>Bugün ve açık siparişler</h2><a href="/satis/paket">Paket servise git</a></div>
    <section className="row" aria-label="Kanal raporu tarih aralığı">
      <label>Başlangıç <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
      <label>Bitiş <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
      <button disabled={!download || from > to} onClick={() => void exportReport()}>Kanal raporunu CSV indir</button>
      {exportError && <p role="alert">{exportError}</p>}
    </section>
    {error && <p role="alert">{error}</p>}{tabs}
    <div className="layout">{list}<div className="card stack">{order ? <Detail o={order} b={b} /> : <p>Ayrıntılar için sipariş seçin.</p>}</div></div>
    <h2>Kapanış · deneme</h2>
    <div className="grid">{b.closing?.payments.map(r => <div key={r.paymentChannel} className="card">{payments[r.paymentChannel]}<p className="amount">{fmtMoney(r.total)}</p></div>)}
      {(b.branch.assign || !!b.closing?.cashFromCouriers) && <div className="card">Kurye nakit devri<p className="amount">{fmtMoney(b.closing?.cashFromCouriers ?? 0)}</p><small>Kapıda nakit toplamının parçasıdır.</small></div>}
    </div>
    <section className="card stack scroll"><h2>Kanal performansı · {from} – {to}</h2>
      <table><thead><tr>{['Kanal', 'Adet', 'Pay', 'Ciro', 'Komisyon', 'Net ciro', 'Kâr', 'Kabul (sn)', 'Ret', 'İptal', 'İptal oranı'].map(t => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>{b.channels?.map(c => <tr key={c.channel}><td>{b.labels[c.channel]}</td><td>{c.count}</td><td>%{c.shareBp / 100}</td><td>{fmtMoney(c.gross)}</td><td>{fmtMoney(c.commission)}</td><td>{fmtMoney(c.net)}</td><td>{c.profit == null ? 'Maliyet eksik' : fmtMoney(c.profit)}</td><td>{c.acceptSeconds ?? '—'}</td><td>{c.rejected}</td><td>{c.cancelled}</td><td>%{c.cancelBp / 100}</td></tr>)}</tbody>
      </table>
      <small>Ciro teslim edilen siparişleri, kâr komisyon, KDV ve reçete maliyeti düşüldükten sonra kalan tutarı gösterir.</small>
      {b.channels?.map(c => Object.entries(c.reasons).map(([key, n]) => <p key={c.channel + key}>{b.labels[c.channel]} · {key.replace(/^\w+/, s => statuses[s])} × {n}</p>))}
    </section>
    {b.couriers.length > 0 && <h2>Kurye teslim süreleri</h2>}{b.couriers.map(c => <p key={c.id}>{c.name} · {c.averageMinutes ?? '—'} dk · {c.daily} paket · {fmtMoney(c.cash)} {c.closedAt ? 'devredildi' : 'kuryede'}</p>)}
  </>;
}
export function Reports({ api }: { api: Client }) {
  const { data: r, error } = useRead<QrReport>(api, '/report');
  if (!r) return error ? <p role="alert">{error}</p> : <Loading />;
  return <div className="grid">
    <section className="card stack"><h2>Misafir görüşleri</h2>
      {!r.feedback?.length && <p>Henüz görüş yok.</p>}
      {r.feedback?.map((entry, i) => <article key={i} className="rule">
        <small>{when(entry.createdAt, r.timezone)}</small>
        <p>{entry.stars && entry.stars + ' / 5 ★'} {entry.mood && ({ GOOD: '🙂 İyi', OK: '😐 Orta', BAD: '🙁 Kötü' } as Record<string, string>)[entry.mood]}
          {entry.recommend != null && (entry.recommend ? ' · Tavsiye ediyor' : ' · Tavsiye etmiyor')}</p>
        {entry.comment}
      </article>)}
    </section>
    <section className="card stack"><h2>Ürün ilgisi</h2><small>Çerezsiz oturumlar · Ödenen adisyonlar satış sayılır.</small>
      {r.products.map((p, i) => <div key={i} className="rule"><strong>{p.name}</strong><p>{p.views} baktı · {p.bought} aldı · %{p.missedBp / 100} bakıp almadı</p><progress value={p.bought} max={p.views} aria-label={p.name} /></div>)}
      <p>Ortalama çağrı yanıtı · {r.answerSeconds ?? '—'} sn</p>
    </section>
    <section className="card"><h2>Saatlik QR trafiği</h2>
      <table><thead><tr><th>Saat</th><th>Açılış</th><th>Ürün tıklaması</th><th>Açılışta masa doluluğu</th></tr></thead><tbody>{r.hours.map(h => <tr key={h.hour}><td>{h.hour}.00</td><td>{h.opens}</td><td>{h.clicks}</td><td>{h.occupancyBp == null ? '—' : '%' + h.occupancyBp / 100}</td></tr>)}</tbody></table>
    </section>
  </div>;
}
