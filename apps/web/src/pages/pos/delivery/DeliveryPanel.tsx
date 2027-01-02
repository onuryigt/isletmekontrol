import { OwnChannels } from './CommissionSettings';
import { SeenAll, SeenLine, useSeen } from './FeedbackSeen';
import { useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Alert } from '@mui/material';
import { errorText, ErrorAlert, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { numberFormat, t as translate, tx } from '../../../i18n';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { MODULE_LABEL, moduleOn, MODULES_PATH, type ModuleKey } from '../../../lib/modules';
import { scopeOf } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { BranchPicker, NoUnits, usePosBranch } from '../../panel/pos/common';
import { CallerDevices } from './CallerDevices';
import { FeedbackForms } from './FeedbackForms';
import { KioskSettings, SalesCounterSettings } from './KioskSettings';
import { AppMenuSettings, MenuDraft } from './MenuDraft';
import { type MenuDraftState, withLive } from './draftContent';
import { CourierReport } from './CourierReport';
import { DeliveryZones, type ZoneClient } from './DeliveryZones';
import { Reconcile } from './Reconcile';
import { OrderHistory } from './OrderHistory';
import { PanelAddressBook } from './PanelAddressBook';
import { QrMenuTools } from './QrMenuTools';
import { MenuFilter, ProductFilter, LookedNotSold, LowScores, OfferResults, RareTableCodes, TopProducts, FeedbackTopics } from './QrReportTools';
import { BranchSettings, ChannelPrices, type CodeFormat, Connection, MenuSettings } from './Settings';
import { Detail, useBoard, useRead } from './shared';
import { bridgeChannels, panelPath, payments, statuses, panelWhen as when, carriers, type Panel, type Client, type FeedbackTopic, type QrReport } from './types';
import './delivery-admin.css';

const sections = { siparisler: tx('Paket siparişler'), gecmis: tx('Geçmiş siparişler'), mutabakat: tx('Sipariş karşılaştırma'), adresler: tx('Adres defteri'), ayarlar: tx('Teslimat ayarları'), bolgeler: tx('Teslimat bölgeleri'), kuryeler: tx('Kurye raporu'), fiyatlar: tx('Kanal fiyatları'), menu: tx('QR ve mobil menü'), rapor: tx('QR raporları'), formlar: tx('Geri bildirim formları') };
/** Ek modülle açılan bölümler; modülü kapalıyken sekme gizlenir, bağlantıyla gelene söylenir. */
const sectionModule: Partial<Record<string, ModuleKey>> = { mutabakat: 'CHANNELS', menu: 'QR' };
/** Dar ekranda sekmeler yana kayar; açık olan görünür kalır. */
const showTab = (tab: HTMLElement | null) => tab?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
export default function DeliveryPanel() {
  const { data: access } = useAccess();
  const off = (key: string) => { const m = sectionModule[key]; return m && !moduleOn(access, m) ? m : undefined; };
  const { units, branch, setBranchId } = usePosBranch();
  const { accountId, user, view } = useSession();
  const [params] = useSearchParams();
  const { section = 'siparisler' } = useParams();
  const offModule = off(section);
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  // Rehber ve destek görünümü seçilen şubeyi sekmeler arasında taşır.
  const scope = new URLSearchParams();
  if (view || params.has('sube') || params.has('rehber')) {
    scope.set('sube', branch.id);
    if (params.has('isletme')) scope.set('isletme', branch.businessId);
    if (params.has('rehber')) scope.set('rehber', '1');
  }
  const search = scope.size ? '?' + scope : '';
  return <main className="p7 stack p7-admin">
    <header className="p7-admin__header">
      <div><p className="p7-admin__eyebrow">{translate('SATIŞ KANALLARI')}</p><h1>{translate('Paket ve QR')}</h1><p className="hint">{translate('Sipariş kanallarını, kurye operasyonlarını ve QR menüyü yönetin.')}</p></div>
      <div className="p7-admin__branch" data-tour="c-paket-sube">
        <span>{translate('ÇALIŞILAN ŞUBE')}</span>
        {units.branches.length === 1 ? <strong dir="auto">{branch.name}</strong>
          : <BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} />}
      </div>
    </header>
    <nav className="p7-admin__nav" aria-label={translate('Paket ve QR yönetimi')} data-tour="c-paket-bolumler">{Object.entries(sections).filter(([key]) => !off(key)).map(([key, label]) => <Link className="link" to={panelPath + key + search} key={key} aria-current={section === key ? 'page' : undefined}
      ref={section === key ? showTab : undefined}>{translate(label)}</Link>)}</nav>
    {offModule ? <Alert severity="info">{translate('{modul} modülü bu hesapta kapalı.', { modul: translate(MODULE_LABEL[offModule]) })} <Link className="link" to={`${MODULES_PATH}?modul=${offModule}`}>{translate('Modüller')}</Link></Alert> :
    <Section search={search} key={JSON.stringify([accountId, user?.id, branch.id, section])} branchId={branch.id} businessId={branch.businessId} section={section} />}
  </main>;
}
function Section({ branchId, businessId, section, search }: { search: string; branchId: string; businessId?: string; section: string }) {
  const { api } = useSession();
  const { data: access } = useAccess();
  const base = '/pos/delivery/' + branchId;
  const client = useMemo<ZoneClient>(() => ({ get: path => api.get(base + path), post: (path, body) => api.post(base + path, body), put: (path, body) => api.put(base + path, body), delete: path => api.delete(base + path) }), [base, api]);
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
  if (section === 'kuryeler') return <CourierReport api={client} />;
  if (section === 'formlar') return <FeedbackForms api={client} />;
  if (section === 'rapor') return <Reports search={search} api={client} convert={id => api.post('/pos/complaints/' + branchId + '/from-feedback/' + id, {})}
    download={query => api.download(base + '/report/export?' + query, 'qr_raporu.xlsx')} />;
  return <>
    {error && <p role="alert">{error}</p>}
    {section === 'adresler' ? <PanelAddressBook api={client} download={() => download('export')} branchId={branchId} businessId={businessId} manageTypes={['ACCOUNT', 'BUSINESS'].includes(scopeOf(access, 'POS_MANAGE') ?? '')} /> : <Config branchId={branchId} businessId={businessId} api={client} section={section} download={(card, format) => download('codes', card, format)} upload={async file => {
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
  return draft ? translate('Fiyat henüz yayında değil: fiyat versiyonu #{number} taslağına yazıldı. Yayınlamak için Fiyat versiyonları sayfasını açın.', { number: draft.number ?? '' }) : translate('Değişiklikler kaydedildi.');
}
function Config({ api, section, download, upload, branchId, businessId }: { branchId: string; businessId?: string; api: ZoneClient; section: string; download: (card?: string, format?: CodeFormat) => void; upload: (file: File) => Promise<string> }) {
  const { data: p, error, setError, refresh } = useRead<Panel>(api, '');
  const [notice, setNotice] = useState('');
  async function save(path: string, body: unknown) {
    setNotice('');
    try {
      const r = await api.post(path, typeof body === 'function' ? await (body as () => Promise<unknown>)() : body);
      await refresh();
      const filled = (r as { filled?: number } | null)?.filled;
      setNotice(path === '/commission' && filled && Number.isSafeInteger(filled) && filled > 0
        ? translate('Komisyon kaydedildi. {n} siparişin eksik oranı tamamlandı.', { n: filled }) : saveNotice(r));
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  if (!p) return error ? <p role="alert">{error}</p> : <Loading />;
  return <>
    {error && <p className="card warn" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {section === 'menu' ? <>
      {p.acceptsMenuDraft && businessId && <MenuDraft key={branchId} p={p} branchId={branchId} businessId={businessId} upload={upload} onPublished={refresh} />}
      {p.acceptsAppSettings && p.priceSources && <AppMenuSettings key={'app' + branchId} branchId={branchId} businessId={businessId} priceSources={p.priceSources} />}
      {p.acceptsKioskSettings && businessId && <KioskSettings key={'kiosk' + branchId} members={p.acceptsKioskMembers} menuColor={p.qr.color} branchId={branchId} businessId={businessId} priceSources={p.priceSources} />}
      {p.acceptsSalesCounter && businessId && <SalesCounterSettings key={'sayac' + branchId} branchId={branchId} businessId={businessId} />}
      <MenuSettings businessId={businessId} p={p} switchesOnly={!!p.acceptsMenuDraft && !!businessId} download={download} upload={upload}
        // İçerik başka ekranda yayımlanmış olabilir: anahtarlar o anki içerikle kaydedilir.
        save={(path, body) => save(path, p.acceptsMenuDraft && businessId ? async () => withLive(body as Record<string, unknown>, (await api.get<MenuDraftState>('/qr-menu/draft')).live) : body)} />
    </> : section === 'bolgeler' ? <DeliveryZones api={api} branchMinimum={p.branch.minimum} /> : section === 'fiyatlar' ? <ChannelPrices p={p} save={save} /> : <div className="p7-admin__settings">
      <div className="stack">
        <BranchSettings p={p} save={save} api={api} />
        <CallerDevices api={api} enabled={p.branch.phone} missed={p.missedCallReport} />
      </div>
      <section className="card stack p7-admin__connections" aria-labelledby="channel-heading" data-tour="f-teslimat-baglantilar">
        <div className="p7-admin__section-head"><div><p className="p7-admin__eyebrow">{translate('ENTEGRASYONLAR')}</p><h2 id="channel-heading">{translate('Kanal ve kurye bağlantıları')}</h2><p className="hint">{translate('Bağlantı durumunu görüntüleyin, ürün eşleştirmelerini yönetin ve kurulumu sınayın.')}</p></div></div>
        <div className="p7-admin__connection-group"><h3>{translate('Sipariş platformları')}</h3>{p.bridgeMode
            ? <p className="hint">{translate('Test ortamında önce şube kodunu, aracı servis anahtarını ve ürün kodlarını kaydedin. Bağlantıyı sınadıktan sonra sipariş alımını açın. Paket servis ekranı açıkken siparişler alınır.')}</p>
            : <p className="hint">{translate('Bu kanallardan gelen siparişleri kabul etmek için bağlantıyı açın.')}</p>}
          <div className="p7-admin__connection-grid">{p.platforms.filter(c => !carriers[c.platform] && (!p.bridgeMode || bridgeChannels.includes(c.platform))).map(c => <Connection key={c.platform} c={c} p={p} save={save} api={api} />)}</div>
        </div>
        {!!p.ownChannels?.length && <OwnChannels channels={p.ownChannels} save={save} />}
        {!p.bridgeMode && <div className="p7-admin__connection-group"><h3>{translate('Kurye servisleri')}</h3><p className="hint">{translate('Kendi kuryeniz olmasa da her servisi ayrı açabilirsiniz.')}</p>
          <div className="p7-admin__connection-grid">{p.platforms.filter(c => carriers[c.platform]).map(c => <Connection key={c.platform} c={c} p={p} save={save} api={api} />)}</div>
        </div>}
        <small className="p7-admin__notice">{p.bridgeMode
          ? translate('Yalnızca test şubesi ve test anahtarı kullanın. Mali fiş ve dış kurye bağlantıları hazır değil.')
          : translate('Deneme sürücüsü kullanılır. Gerçek erişim anahtarlarını bu ortamda kaydetmeyin.')}</small>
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
  const rangeLabel = from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
  function changeRange(range: { from: string; to: string }) {
    setExportError('');
    setPeriod(range);
  }
  async function exportReport() {
    if (!download || !ready) return;
    try { const file = await download(from, to); saveBlob(file.blob, file.filename); setExportError(''); }
    catch (e) { setExportError(errorText(e)); }
  }
  if (!b && !period) return error ? <p role="alert">{error}</p> : <Loading />;
  return <>
    <div className="row spread"><h2>{translate('Bugün ve açık siparişler')}</h2><a href="/satis/paket">{translate('Paket servise git')}</a></div>
    {error && <p role="alert">{error}</p>}{tabs}
    {b && <div className="layout" data-tour="c-paket-siparis-liste">{list}<div className="card stack">{order ? <Detail o={order} b={b} /> : <p>{translate('Ayrıntılar için sipariş seçin.')}</p>}</div></div>}
    <section className="row p7-admin__dates" aria-label={translate('Kanal raporu tarih aralığı')} data-tour="c-paket-kanal-rapor">
      <label>{translate('Başlangıç')} <input type="date" value={from} max={to} onChange={e => changeRange({ from: e.target.value, to })} /></label>
      <label>{translate('Bitiş')} <input type="date" value={to} min={from} onChange={e => changeRange({ from, to: e.target.value })} /></label>
      <button disabled={!download || !ready} onClick={() => void exportReport()}>{translate('Kanal raporunu CSV indir')}</button>
      {invalid && <p role="alert">{translate('Başlangıç ve bitiş için en fazla 366 günlük geçerli bir aralık seçin.')}</p>}
      {exportError && <p role="alert">{exportError}</p>}
    </section>
    {!error && !invalid && !ready && (!b || b.reportRange
      ? <p role="status">{translate('Seçilen tarih aralığı yükleniyor…')}</p>
      : <p role="alert">{translate('Raporun tarih aralığı doğrulanamadı.')}</p>)}
    {b && ready && <>
      <h2>{translate('Teslim edilen siparişler')} · {rangeLabel}</h2>
      <div className="grid">{b.closing?.payments.map(r => <div key={r.paymentChannel} className="card">{translate(payments[r.paymentChannel] ?? r.paymentChannel)}<p className="amount">{fmtMoney(r.total)}</p></div>)}
      </div>
      <section className="card stack"><h2>{translate('Kanal performansı')} · {rangeLabel}</h2>
        <p className="hint">{translate('Sipariş payı, seçilen tarihlerde oluşturulan tüm siparişlere göre hesaplanır. Brüt ciro yalnızca teslim edilen siparişleri kapsar. İadeler düşülmemiştir. Bu rapor platform ödemesini doğrulamaz.')}</p>
        <div className="scroll" role="region" aria-label={translate('Kanal performansı')} tabIndex={0}>
          <table><thead><tr>{[translate('Kanal'), translate('Adet'), translate('Sipariş payı'), translate('İade öncesi brüt ciro'), translate('Tahmini komisyon'), translate('Tahmini net ciro'), translate('Tahmini kâr'), translate('Kabul (sn)'), translate('Ret'), translate('İptal|sayı'), translate('İptal oranı')].map(t => <th key={t}>{t}</th>)}</tr></thead>
            <tbody>{b.channels?.map(c => {
              const missing = !!c.commissionMissing || c.commission == null || c.net == null;
              return <tr key={c.channel}><td>{translate(b.labels[c.channel])}</td><td>{c.count}</td><td>{fmtPct(c.shareBp / 100, 2)}</td><td>{fmtMoney(c.gross)}{!!c.deliveryFee && <div><small>{translate('{tutar} teslimat ücreti dahil', { tutar: fmtMoney(c.deliveryFee) })}</small></div>}</td><td>{missing ? (c.commissionMissing ? translate('{n} siparişte oran eksik', { n: c.commissionMissing }) : translate('Oran girilmedi')) : fmtMoney(c.commission!)}</td>
                <td>{missing ? '—' : fmtMoney(c.net!)}</td><td>{missing ? '—' : c.profit == null ? translate('Maliyet eksik') : fmtMoney(c.profit)}</td><td>{c.acceptSeconds ?? '—'}</td><td>{c.rejected}</td><td>{c.cancelled}</td><td>{fmtPct(c.cancelBp / 100, 2)}</td></tr>; })}</tbody>
          </table>
        </div>
        <small>{translate('Tahmini net ciro için brüt cirodan kanal komisyonu düşülür. Tahmini kâr için ayrıca KDV ve reçete maliyeti düşülür.')}</small>
        {b.ownCommission && <small>{translate('Kendi satış kanallarınızın komisyonu bu tabloda düşülmez; satış raporlarındaki Kanal payları raporunda görünür.')}</small>}
        {b.channels?.map(c => Object.entries(c.reasons).map(([key, n]) => <p key={c.channel + key}>{translate(b.labels[c.channel])} · {key.replace(/^\w+/, s => translate(statuses[s]))} × {n}</p>))}
      </section>
    </>}
    {b && b.closing?.cashFromCouriers != null && (b.branch.assign || !!b.closing.cashFromCouriers) && <div className="card">{translate('Kurye nakit devri')}<p className="amount">{fmtMoney(b.closing.cashFromCouriers)}</p><small>{translate('Bugünkü ve açık kurye vardiyalarını kapsar.')}</small></div>}
    {b && b.couriers.length > 0 && <h2>{translate('Kurye teslim süreleri')}</h2>}{b?.couriers.map(c => <p key={c.id}>{c.name} · {translate('{n} dk', { n: c.averageMinutes ?? '—' })} · {translate('{n} paket', { n: c.daily })}{c.cash != null && <> · {fmtMoney(c.cash)} {c.closedAt ? translate('devredildi') : translate('kuryede')}</>}</p>)}
  </>;
}
const moods: Record<string, string> = { GOOD: tx('🙂 İyi'), OK: tx('😐 Orta'), BAD: tx('🙁 Kötü') };
type Feedback = QrReport['feedback'][number];
const negativeEntry = (f: Feedback) => (f.stars != null && f.stars <= 2) || f.mood === 'BAD' || f.recommend === false;
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function feedbackCsv(rows: Feedback[], timezone: string) {
  const head = [translate('Tarih'), translate('Masa'), translate('Yıldız'), translate('Ruh hali'), translate('Tavsiye'), translate('Görüş'), translate('Şikâyet no')];
  const body = rows.map(f => [when(f.createdAt, timezone), f.table ?? '', f.stars ?? '', f.mood ? translate(moods[f.mood]).slice(3) : '',
    f.recommend == null ? '' : f.recommend ? translate('Evet') : translate('Hayır'), f.comment ?? '', f.complaint?.number ?? ''].map(csvCell).join(';'));
  return '\uFEFF' + [head.join(';'), ...body].join('\n');
}
export function Reports({ api, convert, download, search = '' }: {
  search?: string;
  api: Client; convert?: (feedbackId: string) => Promise<unknown>; download?: (query: string) => Promise<{ blob: Blob; filename: string }>;
}) {
  const [period, setPeriod] = useState<{ from: string; to: string }>();
  const [show, setShow] = useState<'ALL' | 'UNSEEN' | 'NEGATIVE' | 'COMMENT'>('ALL');
  const [topic, setTopic] = useState<FeedbackTopic | null>(null);
  const [items, setItems] = useState<string[]>([]);
  const [menu, setMenu] = useState('');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const invalid = !!period && (!period.from || !period.to || period.from > period.to);
  const path = period ? `/report?from=${period.from}&to=${period.to}` : '/report';
  // Süzgeçsiz rapor hep okunur: seçim listesi, menü açılışı ve görüşler ürüne ve menüye bağlı değildir.
  const { data: r, error: readError, refresh, setError } = useRead<QrReport>(api, invalid ? null : path);
  const range = period ?? r?.range;
  const query = range ? `from=${range.from}&to=${range.to}` + (items.length ? '&items=' + items.join(',') : '') + (menu ? '&menu=' + menu : '') : '';
  const filtered = !!items.length || !!menu;
  const narrow = useRead<QrReport>(api, filtered && query && !invalid ? '/report?' + query : null);
  // Görülmemişler sunucudan süzülür: rapor yalnız son 300 görüşü taşır.
  const waiting = useRead<QrReport>(api, show === 'UNSEEN' && range && !invalid ? `/report?from=${range.from}&to=${range.to}&seen=false` : null);
  const seen = useSeen(api, () => Promise.all([refresh(), waiting.refresh()]));
  const products = useRef(new Map<string, string>());
  if (r?.items) products.current = new Map([
    ...items.map(id => [id, products.current.get(id) ?? id] as const),
    ...r.products.flatMap(p => p.itemId ? [[p.itemId, p.name] as const] : []),
  ]);
  const error = readError || (filtered ? narrow.error : '');
  if (!r && !period) return error ? <p role="alert">{error}</p> : <Loading />;
  const shown = filtered ? narrow.data : r;
  const ready = !!r && !!shown && !error && !invalid && [r, shown].every(x => !period || (x.range?.from === period.from && x.range.to === period.to));
  const t = shown?.totals;
  const source = show === 'UNSEEN' ? waiting.data : r;
  const picked = r?.topics?.topics.some(x => x.key === topic) ? topic : null;
  const list = (source?.feedback ?? []).filter(f => (!picked || !!f.topics?.includes(picked)) && (show === 'ALL' || show === 'UNSEEN' || (show === 'NEGATIVE' ? negativeEntry(f) : !!f.comment?.trim())));
  async function toComplaint(id: string) {
    if (!convert) return;
    setBusy(id); setNotice('');
    try { await convert(id); await refresh(); setNotice(translate('Görüş şikâyet kaydına çevrildi.')); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  }
  async function save(kind: string) {
    if (!download) return;
    setBusy(kind); setNotice(''); setSaveError('');
    try { const file = await download(query + '&format=' + kind); saveBlob(file.blob, file.filename); }
    catch (e) { setSaveError(errorText(e)); }
    finally { setBusy(''); }
  }
  const canSave = !!download && !!r?.items;
  const csv = (table: string, name: string) => canSave && <button type="button" disabled={!!busy} aria-label={translate('{label}: CSV indir', { label: name })}
    onClick={() => void save('csv&table=' + table)}>{translate('CSV indir')}</button>;
  return <div className="stack">
    {range && <section className="row" aria-label={translate('QR raporu tarih aralığı')}>
      <label>{translate('Başlangıç')} <input type="date" value={range.from} max={range.to} onChange={e => setPeriod({ from: e.target.value, to: range.to })} /></label>
      <label>{translate('Bitiş')} <input type="date" value={range.to} min={range.from} onChange={e => setPeriod({ from: range.from, to: e.target.value })} /></label>
      {r?.menus && <MenuFilter menus={r.menus} value={menu} onChange={setMenu} />}
      {!!products.current.size && <ProductFilter products={products.current} value={items} onChange={setItems} />}
      {canSave && ready && <button type="button" disabled={!!busy} onClick={() => void save('xlsx')}>{translate('Excel indir')}</button>}
      {invalid && <p role="alert">{translate('Başlangıç bitişten sonra olamaz.')}</p>}
    </section>}
    {error && <p role="alert">{error}</p>}{saveError && <p role="alert">{saveError}</p>}{notice && <p role="status">{notice}</p>}
    {!invalid && !error && !ready && (r && shown
      ? <p role="alert">{translate('Raporun tarih aralığı doğrulanamadı.')}</p>
      : <p role="status">{translate('Seçilen tarih aralığı yükleniyor…')}</p>)}
    {ready && !!menu && !!r?.menuUnknown && <p role="note"><small>{translate('{n} kaydın hangi menüden geldiği bilinmiyor; seçili menünün sayısına girmez.', { n: r.menuUnknown })}</small></p>}
    {ready && t && <div className="grid" aria-label={translate('QR özet')}>
      <div className="card">{translate('Menü açılışı')}<p className="amount">{t.opens}</p><small>{translate('{n} farklı oturum', { n: t.sessions })}</small></div>
      <div className="card">{translate('Ürün tıklaması')}<p className="amount">{t.clicks}</p><small>{translate('Açılış başına {n}', { n: t.opens ? numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(t.clicks / t.opens) : '—' })}</small></div>
      <div className="card">{translate('Ortalama puan')}<p className="amount">{t.avgStars == null ? '—' : numberFormat().format(t.avgStars) + ' / 5'}</p><small>{translate('{n} görüş', { n: t.feedback })}</small></div>
      <div className="card">{translate('Tavsiye oranı')}<p className="amount">{t.recommendBp == null ? '—' : fmtPct(t.recommendBp / 100, 2)}</p><small>🙂 {t.moods.GOOD} · 😐 {t.moods.OK} · 🙁 {t.moods.BAD}</small></div>
      <div className="card">{translate('Şikâyete dönen')}<p className="amount">{t.complaints}</p><div className="row"><Link className="link" to="/panel/satis-ekrani/sikayetler">{translate('Şikâyetlere git')}</Link></div></div>
    </div>}
    {ready && r && shown && <div className="grid wide">
      <section className="card stack"><div className="row spread"><h2>{translate('Misafir görüşleri')}</h2>
        {!!r.feedback?.length && <button type="button" onClick={() => saveBlob(new Blob([feedbackCsv(list, r.timezone)], { type: 'text/csv;charset=utf-8' }), `qr_gorusler_${range?.from ?? ''}_${range?.to ?? ''}.csv`)}>{translate('CSV indir')}</button>}</div>
        {!!r.feedback?.length && <div className="row" role="group" aria-label={translate('Görüş süzgeci')}>
          {([['ALL', translate('Tümü')], ...(r.totals?.unseen === undefined ? [] : [['UNSEEN', translate('Görülmemiş ({n})', { n: r.totals.unseen })] as const]), ['NEGATIVE', translate('Olumsuz')], ['COMMENT', translate('Yorumlu')]] as const).map(([k, label]) => <button type="button" key={k} aria-pressed={!picked && show === k} onClick={() => { setTopic(null); setShow(k); }}>{label}</button>)}
        </div>}
        <div className="row"><small>{translate('Soru bazlı sonuçlar için')}</small> <a className="link" href={panelPath + 'formlar' + search}>{translate('Geri bildirim formları')}</a></div>
        {r.lowScores && <LowScores data={r.lowScores} search={search} />}
        {r.topics && <FeedbackTopics data={r.topics} value={picked} latest={(r.totals?.feedback ?? 0) > r.feedback.length ? r.feedback.length : undefined} onPick={k => { setShow('ALL'); setTopic(k); }} />}
        {!r.feedback?.length && <p>{translate('Bu aralıkta görüş yok. Görüşler QR menüdeki “Geri bildirim ver” düğmesinden gelir.')}</p>}
        <SeenAll rows={list} asOf={source?.asOf} seen={seen} />
        {seen.message}
        {show === 'UNSEEN' && waiting.error && <p role="alert">{waiting.error}</p>}
        {show === 'UNSEEN' && !source && !waiting.error && <p role="status">{translate('Görüşler yükleniyor…')}</p>}
        {!!r.feedback?.length && source && !list.length && <p>{translate('Bu süzgece uyan görüş yok.')}</p>}
        {list.map((entry, i) => <article key={entry.id ?? i} className="rule">
          <small>{when(entry.createdAt, r.timezone)}{entry.table ? ' · ' + translate('Masa') + ' ' + entry.table : ''}</small>
          <p>{entry.stars && entry.stars + ' / 5 ★'} {entry.mood && translate(moods[entry.mood])}
            {entry.recommend != null && ' · ' + (entry.recommend ? translate('Tavsiye ediyor') : translate('Tavsiye etmiyor'))}</p>
          {entry.comment}
          {entry.bill && <p><small>{translate('Adisyon')} #{entry.bill.number}{!!entry.bill.products.length && <> · <bdi>{entry.bill.products.join(', ')}</bdi></>}{entry.bill.wait !== null && ' · ' + translate('mutfakta {n} dk', { n: entry.bill.wait })}</small></p>}
          {entry.complaint ? <div className="row"><Link className="link" to="/panel/satis-ekrani/sikayetler">{translate('Şikâyet #{n}', { n: entry.complaint.number })}</Link></div>
            : convert && entry.id && <p><button type="button" disabled={busy === entry.id} onClick={() => void toComplaint(entry.id!)}>{translate('Şikâyete çevir')}</button></p>}
          <SeenLine id={entry.id} entry={entry} timezone={r.timezone} asOf={source?.asOf} seen={seen} />
        </article>)}
      </section>
      {!!shown.looked && <LookedNotSold rows={shown.looked} search={search} />}
      {!!shown.offers && <OfferResults data={shown.offers} search={search} />}
      {!!shown.tableCodes && <RareTableCodes data={shown.tableCodes} timezone={r.timezone} search={search} />}
      {!!r.items && <TopProducts products={shown.products} />}
      <section className="card stack"><div className="row spread"><h2>{translate('Ürün ilgisi')}</h2>{csv('products', translate('Ürün ilgisi'))}</div><small>{translate('Çerezsiz oturumlar')} · {translate('Ödenen adisyonlar satış sayılır.')}</small>
        {!shown.products.length && <p>{translate('Bu aralıkta ürün tıklaması yok.')}</p>}
        {shown.products.map((p, i) => <div key={i} className="rule"><strong>{p.name}</strong>{p.category && <small> · {p.category}</small>}<p>{p.clicks != null && translate('{n} tıklama', { n: p.clicks }) + ' · '}{translate('{n} baktı', { n: p.views })} · {translate('{n} aldı', { n: p.bought })} · {translate('{oran} bakıp almadı', { oran: fmtPct(p.missedBp / 100, 2) })}</p><progress value={p.bought} max={p.views} aria-label={p.name} /></div>)}
        <p>{translate('Ortalama çağrı yanıtı')} · {translate('{n} sn', { n: r.answerSeconds ?? '—' })}</p>
      </section>
      {!!shown.categories?.length && <section className="card"><div className="row spread"><h2>{translate('Kategori ilgisi')}</h2>{csv('categories', translate('Kategori ilgisi'))}</div>
        <div className="scroll" role="region" aria-label={translate('Kategori ilgisi')} tabIndex={0}><table><thead><tr><th>{translate('Kategori')}</th><th>{translate('Tıklama')}</th><th>{translate('Pay')}</th></tr></thead><tbody>{shown.categories.map(c => <tr key={c.name ?? '-'}><td>{c.name ?? translate('Kategorisiz')}</td><td>{c.clicks}</td><td>{fmtPct(c.shareBp / 100, 2)}</td></tr>)}</tbody></table></div>
      </section>}
      <section className="card"><div className="row spread"><h2>{translate('Saatlik QR trafiği')}</h2>{csv('hours', translate('Saatlik QR trafiği'))}</div>
        <div className="scroll" role="region" aria-label={translate('Saatlik QR trafiği')} tabIndex={0}><table><thead><tr><th>{translate('Saat')}</th><th>{translate('Açılış|menü')}</th><th>{translate('Ürün tıklaması')}</th><th>{translate('Pay')}</th><th>{translate('Açılışta masa doluluğu')}</th></tr></thead><tbody>{shown.hours.map(h => <tr key={h.hour}><td>{h.hour}.00</td><td>{h.opens}</td><td>{h.clicks}</td><td>{h.shareBp == null ? '—' : fmtPct(h.shareBp / 100, 2)}</td><td>{h.occupancyBp == null ? '—' : fmtPct(h.occupancyBp / 100, 2)}</td></tr>)}</tbody></table></div>
      </section>
    </div>}
  </div>;
}
