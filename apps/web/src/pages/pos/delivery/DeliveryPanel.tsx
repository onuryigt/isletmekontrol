import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { errorText, ErrorAlert, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { BranchPicker, NoUnits, usePosBranch } from '../../panel/pos/common';
import { CallerDevices } from './CallerDevices';
import { FeedbackForms } from './FeedbackForms';
import { Reconcile } from './Reconcile';
import { OrderHistory } from './OrderHistory';
import { PanelAddressBook } from './PanelAddressBook';
import { QrMenuTools } from './QrMenuTools';
import { BranchSettings, ChannelPrices, type CodeFormat, Connection, MenuSettings } from './Settings';
import { Detail, useBoard, useRead } from './shared';
import { bridgeChannels, panelPath, payments, statuses, when, carriers, type Panel, type Client, type QrReport } from './types';
import './delivery-admin.css';

const sections = { siparisler: 'Paket siparişler', gecmis: 'Geçmiş siparişler', mutabakat: 'Sipariş karşılaştırma', adresler: 'Adres defteri', ayarlar: 'Teslimat ayarları', fiyatlar: 'Kanal fiyatları', menu: 'QR ve mobil menü', rapor: 'QR raporları', formlar: 'Geri bildirim formları' };
export default function DeliveryPanel() {
  const { units, branch, setBranchId } = usePosBranch();
  const { accountId, user } = useSession();
  const { section = 'siparisler' } = useParams();
  const [params] = useSearchParams();
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  // Menüden giren kişi geri döndüğünde ortak şube seçimi geçerli kalır.
  // Yalnız açıkça şubeye bağlanmış bağlantılarda şubeyi adreste tut.
  const scope = new URLSearchParams();
  if (params.has('sube') || params.has('rehber')) {
    scope.set('sube', branch.id);
    if (params.has('isletme')) scope.set('isletme', branch.businessId);
    if (params.has('rehber')) scope.set('rehber', '1');
  }
  return <main className="p7 stack p7-admin">
    <header className="p7-admin__header">
      <div><p className="p7-admin__eyebrow">SATIŞ KANALLARI</p><h1>Paket ve QR</h1><p className="hint">Sipariş kanallarını, kurye operasyonlarını ve QR menüyü yönetin.</p></div>
      <div className="p7-admin__branch" data-tour="c-paket-sube"><span>ÇALIŞILAN ŞUBE</span><BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} /></div>
    </header>
    <nav className="p7-admin__nav" aria-label="Paket ve QR yönetimi" data-tour="c-paket-bolumler">{Object.entries(sections).map(([key, label]) => <Link className="link" to={{ pathname: panelPath + key, search: scope.size ? '?' + scope : '' }} key={key} aria-current={section === key ? 'page' : undefined}>{label}</Link>)}</nav>
    <Section key={JSON.stringify([accountId, user?.id, branch.id, section])} branchId={branch.id} businessId={branch.businessId} section={section} scope={scope.toString()} />
  </main>;
}
function Section({ branchId, businessId, section, scope }: { scope: string; branchId: string; businessId?: string; section: string }) {
  const { api } = useSession();
  const base = '/pos/delivery/' + branchId;
  const client = useMemo<Client>(() => ({ get: path => api.get(base + path), post: (path, body) => api.post(base + path, body) }), [base, api]);
  const [error, setError] = useState('');
  async function download(type: 'codes' | 'export', card?: string, format: CodeFormat = 'pdf') {
    try {
      const query = [card ? 'card=' + encodeURIComponent(card) : '', format !== 'pdf' ? 'format=' + format : ''].filter(Boolean).join('&');
      const file = await api.download(base + '/' + type + (query ? '?' + query : ''), type === 'codes' ? 'masalar.' + format : 'adresler.xlsx');
      saveBlob(file.blob, file.filename);
    } catch (e) { setError(errorText(e)); }
  }
  if (section === 'siparisler') return <OrdersPanel api={client} download={(from, to) => api.download(base + '/orders/export?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to), `teslimat_kanal_${from}_${to}.csv`)} />;
  if (section === 'gecmis') return <OrderHistory api={client} download={query => api.download(base + '/history/export?' + query, 'paket_gecmisi.xlsx')} />;
  if (section === 'mutabakat') return <Reconcile branchId={branchId} api={client} />;
  if (section === 'formlar') return <FeedbackForms api={client} />;
  if (section === 'rapor') return <Reports scope={scope} api={client} convert={id => api.post('/pos/complaints/' + branchId + '/from-feedback/' + id, {})} />;
  return <>
    {error && <p role="alert">{error}</p>}
    {section === 'adresler' ? <PanelAddressBook api={client} download={() => download('export')} /> : <Config api={client} section={section} download={(card, format) => download('codes', card, format)} upload={async file => {
        const form = new FormData();
        form.append('file', file);
        return (await api.upload<{ url: string }>(base + '/image', form)).url;
      }} />}
    {section === 'menu' && businessId && <QrMenuTools api={client} businessId={businessId} download={query => api.download(base + '/qr-menu/pdf?' + query, 'menu.pdf')} />}
  </>;
}
/** menu2: fiyat versiyonu açıkken kanal fiyatı taslağa yazılır; kullanıcıya yayında olmadığı söylenir. */
export function saveNotice(r: unknown): string {
  const draft = (r as { draft?: { number?: number } } | null)?.draft;
  return draft ? `Fiyat henüz yayında değil: fiyat versiyonu #${draft.number} taslağına yazıldı. Yayınlamak için Fiyat versiyonları sayfasını açın.` : 'Değişiklikler kaydedildi.';
}
function Config({ api, section, download, upload }: { api: Client; section: string; download: (card?: string, format?: CodeFormat) => void; upload: (file: File) => Promise<string> }) {
  const { data: p, error, setError, refresh } = useRead<Panel>(api, '');
  const [notice, setNotice] = useState('');
  async function save(path: string, body: unknown) {
    setNotice('');
    try { const r = await api.post(path, body); await refresh(); setNotice(saveNotice(r)); }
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
      <section className="card stack p7-admin__connections" aria-labelledby="channel-heading" data-tour="f-teslimat-baglantilar">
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
  // Leave the initial day to the branch clock, including after midnight.
  const [period, setPeriod] = useState<{ from: string; to: string }>();
  const [exportError, setExportError] = useState('');
  const invalid = !!period && (!period.from || !period.to || period.from > period.to ||
    Date.parse(period.to) - Date.parse(period.from) >= 366 * 86400000);
  const { data: b, error, tabs, list, order } = useBoard(api, false, undefined, false, invalid ? undefined : period);
  const { from, to } = period ?? b?.reportRange ?? { from: '', to: '' };
  const ready = !invalid && !error && b?.reportRange?.from === from && b.reportRange.to === to;
  function changeRange(range: { from: string; to: string }) {
    setExportError('');
    setPeriod(range);
  }
  async function exportReport() {
    if (!download || !ready) return;
    try { const file = await download(from, to); saveBlob(file.blob, file.filename); setExportError(''); }
    catch (e) { setExportError(errorText(e)); }
  }
  if (!b) return error ? <p role="alert">{error}</p> : <Loading />;
  return <>
    <div className="row spread"><h2>Bugün ve açık siparişler</h2><a href="/satis/paket">Paket servise git</a></div>
    {error && <p role="alert">{error}</p>}{tabs}
    <div className="layout" data-tour="c-paket-siparis-liste">{list}<div className="card stack">{order ? <Detail o={order} b={b} /> : <p>Ayrıntılar için sipariş seçin.</p>}</div></div>
    <section className="row" aria-label="Kanal raporu tarih aralığı" data-tour="c-paket-kanal-rapor">
      <label>Başlangıç <input type="date" value={from} max={to} onChange={e => changeRange({ from: e.target.value, to })} /></label>
      <label>Bitiş <input type="date" value={to} min={from} onChange={e => changeRange({ from, to: e.target.value })} /></label>
      <button disabled={!download || !ready} onClick={() => void exportReport()}>Kanal raporunu CSV indir</button>
      {invalid && <p role="alert">Başlangıç ve bitiş için en fazla 366 günlük geçerli bir aralık seçin.</p>}
      {exportError && <p role="alert">{exportError}</p>}
    </section>
    {!error && !invalid && !ready && (b.reportRange
      ? <p role="status">Seçilen tarih aralığı yükleniyor…</p>
      : <p role="alert">Raporun tarih aralığı doğrulanamadı.</p>)}
    {ready && <>
      <h2>Teslim edilen siparişler · {from} – {to}</h2>
      <div className="grid">{b.closing?.payments.map(r => <div key={r.paymentChannel} className="card">{payments[r.paymentChannel]}<p className="amount">{fmtMoney(r.total)}</p></div>)}
      </div>
      <section className="card stack scroll"><h2>Kanal performansı · {from} – {to}</h2>
        <p className="hint">Sipariş payı, seçilen tarihlerde oluşturulan tüm siparişlere göre hesaplanır. Brüt ciro yalnızca teslim edilen siparişleri kapsar. İadeler düşülmemiştir. Bu rapor platform ödemesini doğrulamaz.</p>
        <table><thead><tr>{['Kanal', 'Adet', 'Sipariş payı', 'İade öncesi brüt ciro', 'Tahmini komisyon', 'Tahmini net ciro', 'Tahmini kâr', 'Kabul (sn)', 'Ret', 'İptal', 'İptal oranı'].map(t => <th key={t}>{t}</th>)}</tr></thead>
          <tbody>{b.channels?.map(c => <tr key={c.channel}><td>{b.labels[c.channel]}</td><td>{c.count}</td><td>%{c.shareBp / 100}</td><td>{fmtMoney(c.gross)}</td><td>{fmtMoney(c.commission)}</td><td>{fmtMoney(c.net)}</td><td>{c.profit == null ? 'Maliyet eksik' : fmtMoney(c.profit)}</td><td>{c.acceptSeconds ?? '—'}</td><td>{c.rejected}</td><td>{c.cancelled}</td><td>%{c.cancelBp / 100}</td></tr>)}</tbody>
        </table>
        <small>Tahmini net ciro için brüt cirodan kanal komisyonu düşülür. Tahmini kâr için ayrıca KDV ve reçete maliyeti düşülür.</small>
        {b.channels?.map(c => Object.entries(c.reasons).map(([key, n]) => <p key={c.channel + key}>{b.labels[c.channel]} · {key.replace(/^\w+/, s => statuses[s])} × {n}</p>))}
      </section>
    </>}
    {(b.branch.assign || !!b.closing?.cashFromCouriers) && <div className="card">Kurye nakit devri<p className="amount">{fmtMoney(b.closing?.cashFromCouriers ?? 0)}</p><small>Bugünkü ve açık kurye vardiyalarını kapsar.</small></div>}
    {b.couriers.length > 0 && <h2>Kurye teslim süreleri</h2>}{b.couriers.map(c => <p key={c.id}>{c.name} · {c.averageMinutes ?? '—'} dk · {c.daily} paket · {fmtMoney(c.cash)} {c.closedAt ? 'devredildi' : 'kuryede'}</p>)}
  </>;
}
const moods: Record<string, string> = { GOOD: '🙂 İyi', OK: '😐 Orta', BAD: '🙁 Kötü' };
type Feedback = QrReport['feedback'][number];
const negativeEntry = (f: Feedback) => (f.stars != null && f.stars <= 2) || f.mood === 'BAD' || f.recommend === false;
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function feedbackCsv(rows: Feedback[], timezone: string) {
  const head = ['Tarih', 'Masa', 'Yıldız', 'Ruh hali', 'Tavsiye', 'Görüş', 'Şikâyet no'];
  const body = rows.map(f => [when(f.createdAt, timezone), f.table ?? '', f.stars ?? '', f.mood ? moods[f.mood].slice(3) : '',
    f.recommend == null ? '' : f.recommend ? 'Evet' : 'Hayır', f.comment ?? '', f.complaint?.number ?? ''].map(csvCell).join(';'));
  return '\uFEFF' + [head.join(';'), ...body].join('\n');
}
export function Reports({ api, convert, scope }: { scope?: string; api: Client; convert?: (feedbackId: string) => Promise<unknown> }) {
  const [period, setPeriod] = useState<{ from: string; to: string }>();
  const [show, setShow] = useState<'ALL' | 'NEGATIVE' | 'COMMENT'>('ALL');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const invalid = !!period && (!period.from || !period.to || period.from > period.to);
  const { data: r, error, refresh, setError } = useRead<QrReport>(api, '/report' + (period && !invalid ? '?from=' + period.from + '&to=' + period.to : ''));
  if (!r) return error ? <p role="alert">{error}</p> : <Loading />;
  const range = period ?? r.range;
  const t = r.totals;
  const list = (r.feedback ?? []).filter(f => show === 'ALL' || (show === 'NEGATIVE' ? negativeEntry(f) : !!f.comment?.trim()));
  async function toComplaint(id: string) {
    if (!convert) return;
    setBusy(id); setNotice('');
    try { await convert(id); await refresh(); setNotice('Görüş şikâyet kaydına çevrildi.'); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }
  return <div className="stack">
    {range && <section className="row" aria-label="QR raporu tarih aralığı">
      <label>Başlangıç <input type="date" value={range.from} max={range.to} onChange={e => setPeriod({ from: e.target.value, to: range.to })} /></label>
      <label>Bitiş <input type="date" value={range.to} min={range.from} onChange={e => setPeriod({ from: range.from, to: e.target.value })} /></label>
      {invalid && <p role="alert">Başlangıç bitişten sonra olamaz.</p>}
    </section>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {t && <div className="grid" aria-label="QR özet">
      <div className="card">Menü açılışı<p className="amount">{t.opens}</p><small>{t.sessions} farklı oturum</small></div>
      <div className="card">Ürün tıklaması<p className="amount">{t.clicks}</p><small>Açılış başına {t.opens ? (t.clicks / t.opens).toFixed(1) : '—'}</small></div>
      <div className="card">Ortalama puan<p className="amount">{t.avgStars == null ? '—' : t.avgStars + ' / 5'}</p><small>{t.feedback} görüş</small></div>
      <div className="card">Tavsiye oranı<p className="amount">{t.recommendBp == null ? '—' : '%' + t.recommendBp / 100}</p><small>🙂 {t.moods.GOOD} · 😐 {t.moods.OK} · 🙁 {t.moods.BAD}</small></div>
      <div className="card">Şikâyete dönen<p className="amount">{t.complaints}</p><small><Link className="link" to="/panel/satis-ekrani/sikayetler">Şikâyetlere git</Link></small></div>
    </div>}
    <div className="grid">
      <section className="card stack"><div className="row spread"><h2>Misafir görüşleri</h2>
        {!!r.feedback?.length && <button type="button" onClick={() => saveBlob(new Blob([feedbackCsv(list, r.timezone)], { type: 'text/csv;charset=utf-8' }), `qr_gorusler_${range?.from ?? ''}_${range?.to ?? ''}.csv`)}>CSV indir</button>}</div>
        {!!r.feedback?.length && <div className="row" role="group" aria-label="Görüş süzgeci">
          {([['ALL', 'Tümü'], ['NEGATIVE', 'Olumsuz'], ['COMMENT', 'Yorumlu']] as const).map(([k, label]) => <button type="button" key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{label}</button>)}
        </div>}
        <small>Soru bazlı sonuçlar için <a className="link" href={panelPath + 'formlar' + (scope ? '?' + scope : '')}>Geri bildirim formları</a>.</small>
        {!r.feedback?.length && <p>Bu aralıkta görüş yok. Görüşler QR menüdeki “Geri bildirim ver” düğmesinden gelir.</p>}
        {!!r.feedback?.length && !list.length && <p>Bu süzgece uyan görüş yok.</p>}
        {list.map((entry, i) => <article key={entry.id ?? i} className="rule">
          <small>{when(entry.createdAt, r.timezone)}{entry.table ? ' · Masa ' + entry.table : ''}</small>
          <p>{entry.stars && entry.stars + ' / 5 ★'} {entry.mood && moods[entry.mood]}
            {entry.recommend != null && (entry.recommend ? ' · Tavsiye ediyor' : ' · Tavsiye etmiyor')}</p>
          {entry.comment}
          {entry.complaint ? <p><Link className="link" to="/panel/satis-ekrani/sikayetler">Şikâyet #{entry.complaint.number}</Link></p>
            : convert && entry.id && <p><button type="button" disabled={busy === entry.id} onClick={() => void toComplaint(entry.id!)}>Şikâyete çevir</button></p>}
        </article>)}
      </section>
      <section className="card stack"><h2>Ürün ilgisi</h2><small>Çerezsiz oturumlar · Ödenen adisyonlar satış sayılır.</small>
        {!r.products.length && <p>Bu aralıkta ürün tıklaması yok.</p>}
        {r.products.map((p, i) => <div key={i} className="rule"><strong>{p.name}</strong>{p.category && <small> · {p.category}</small>}<p>{p.clicks != null && p.clicks + ' tıklama · '}{p.views} baktı · {p.bought} aldı · %{p.missedBp / 100} bakıp almadı</p><progress value={p.bought} max={p.views} aria-label={p.name} /></div>)}
        <p>Ortalama çağrı yanıtı · {r.answerSeconds ?? '—'} sn</p>
      </section>
      {!!r.categories?.length && <section className="card"><h2>Kategori ilgisi</h2>
        <table><thead><tr><th>Kategori</th><th>Tıklama</th><th>Pay</th></tr></thead><tbody>{r.categories.map(c => <tr key={c.name ?? '-'}><td>{c.name ?? 'Kategorisiz'}</td><td>{c.clicks}</td><td>%{c.shareBp / 100}</td></tr>)}</tbody></table>
      </section>}
      <section className="card"><h2>Saatlik QR trafiği</h2>
        <table><thead><tr><th>Saat</th><th>Açılış</th><th>Ürün tıklaması</th><th>Pay</th><th>Açılışta masa doluluğu</th></tr></thead><tbody>{r.hours.map(h => <tr key={h.hour}><td>{h.hour}.00</td><td>{h.opens}</td><td>{h.clicks}</td><td>{h.shareBp == null ? '—' : '%' + h.shareBp / 100}</td><td>{h.occupancyBp == null ? '—' : '%' + h.occupancyBp / 100}</td></tr>)}</tbody></table>
      </section>
    </div>
  </div>;
}
