/**
 * qr2: QR menünün ek araçları: özel menü adresi, menü görünümleri (çoklu QR menü),
 * basılı menü PDF'i ve Excel ile ürün içe aktarma. Ürün, fiyat ve stok tek kaynak
 * olan satış kataloğundan gelir; görünümler yalnız süzgeçtir.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { errorText, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { ProductImportStep } from '../../panel/pos/ProductImportStep';
import { useRead } from './shared';
import type { Client } from './types';
import { currentLocale, dateFormat, t as translate, tx } from '../../../i18n';
import { searchKey } from '../../../lib/searchKey';

export type QrView = {
  id: string; name: string; active: boolean; categoryIds: string[]; itemIds: string[]; areaIds: string[]; tableIds: string[];
  startTime: string | null; endTime: string | null; days: number[]; sortOrder: number; updatedAt: string; updatedByName: string | null;
  hours: string | null; slug: string | null; itemCount: number; categoryCount: number;
};
export type QrMenuOverview = {
  baseUrl: string; suggestion: string; branchUrl: string;
  slugs: { slug: string; viewId: string | null; url: string; active: boolean; redirectUntil: string | null }[];
  categories: { id: string; name: string; parentId: string | null }[];
  areas: { id: string; name: string }[];
  tables: { id: string; name: string; areaId: string }[];
  items: { id: string; name: string; categoryId: string | null }[];
  views: QrView[];
};
type Download = (query: string) => Promise<{ blob: Blob; filename: string }>;

export const DAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
const RESERVED = ['admin', 'api', 'app', 'assets', 'auth', 'destek', 'demo', 'giris', 'help', 'kayit', 'kurye', 'login', 'm', 'menu', 'menuler',
  'numarator', 'odeme', 'panel', 'pos', 'qr', 'resmi', 'sadakat', 'satis', 'static', 'support', 'test', 'www', 'yardim', 'yonetim'];
/** Sunucudaki kuralın aynısı; yalnız erken uyarı içindir. */
export function slugProblem(slug: string) {
  if (!/^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/.test(slug)) return translate('3–40 karakter; yalnız küçük harf, rakam ve tek tire. Tireyle başlayıp bitemez.');
  if (RESERVED.includes(slug)) return translate('Bu adres sistem tarafından ayrılmış.');
  return '';
}
export function toSlug(text: string) {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
  return text.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, c => map[c] ?? c).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40);
}

async function copy(text: string, done: (msg: string) => void) {
  try { await navigator.clipboard.writeText(text); done(translate('Bağlantı kopyalandı.')); }
  catch { done(translate('Kopyalanamadı. Bağlantıyı seçip elle kopyalayın.')); }
}

function SlugEditor({ api, data, viewId, refresh, label = translate('Menü adresi') }: { api: Client; data: QrMenuOverview; viewId: string | null; refresh: () => Promise<unknown>; label?: string }) {
  const current = data.slugs.find(s => s.active && s.viewId === viewId)?.slug ?? '';
  const [value, setValue] = useState(current || (viewId ? '' : data.suggestion));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const problem = value ? slugProblem(value) : '';
  async function save(slug: string | null) {
    if (slug === null && !confirm(translate('Adres kaldırılsın mı? Eski adres 90 gün boyunca bulunamadı sayfası yerine yönlendirme yapmaz; menü masa QR kodlarıyla açılmaya devam eder.'))) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await api.post('/qr-menu/slug', { viewId, slug });
      await refresh();
      setMessage(slug ? translate('Adres kaydedildi. Eski adres 90 gün yeni adrese yönlendirir.') : translate('Adres kaldırıldı.'));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  const url = current ? data.baseUrl + current : '';
  return <div className="stack">
    <label>{translate('Menü adresi')}
      <span className="row" style={{ flexWrap: 'wrap', minWidth: 0 }}>
        <small style={{ overflowWrap: 'anywhere' }}>{data.baseUrl}</small>
        <input aria-label={label} value={value} maxLength={40} inputMode="url" autoCapitalize="none" spellCheck={false} aria-invalid={!!problem}
          aria-describedby={'slug-hint-' + (viewId ?? 'main')} onChange={e => setValue(toSlug(e.target.value))} style={{ minWidth: 0, flex: '1 1 160px' }} />
      </span>
    </label>
    <small id={'slug-hint-' + (viewId ?? 'main')} role={problem ? 'alert' : undefined}>{problem || translate('Küçük harf, rakam ve tire. Masa QR kodlarının bağlantıları değişmez.')}</small>
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <button type="button" className="go" disabled={busy || !value || !!problem || value === current} onClick={() => save(value)}>{translate('Adresi kaydet')}</button>
      {current && <>
        <a className="link" href={url} target="_blank" rel="noreferrer">{translate('Önizle ↗')}</a>
        <button type="button" onClick={() => copy(url, setMessage)}>{translate('Bağlantıyı kopyala')}</button>
        <button type="button" disabled={busy} onClick={() => save(null)}>{translate('Adresi kaldır')}</button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function MenuAddress({ api, data, refresh }: { api: Client; data: QrMenuOverview; refresh: () => Promise<unknown> }) {
  const redirects = data.slugs.filter(s => !s.active);
  const [message, setMessage] = useState('');
  return <section className="card stack" aria-labelledby="qr-slug-title">
    <h2 id="qr-slug-title">{translate('Özel menü adresi')}</h2>
    <p className="hint">{translate('Paylaşılabilir kısa adres; menüyü sipariş vermeden görüntüler. Misafir sipariş için masadaki kodu okutur.')}</p>
    <SlugEditor api={api} data={data} viewId={null} refresh={refresh} />
    <details><summary>{translate('Adressiz şube bağlantısı')}</summary>
      <p style={{ overflowWrap: 'anywhere' }}><small>{data.branchUrl}</small></p>
      <button type="button" onClick={() => copy(data.branchUrl, setMessage)}>{translate('Şube bağlantısını kopyala')}</button>
      {message && <p role="status">{message}</p>}
    </details>
    {!!redirects.length && <details><summary>{translate('Yönlendiren eski adresler')} · {redirects.length}</summary>
      <ul>{redirects.map(r => <li key={r.slug}>{r.slug} · {r.redirectUntil ? translate('{tarih} tarihine kadar', { tarih: dateFormat().format(new Date(r.redirectUntil)) }) : ''}</li>)}</ul>
    </details>}
  </section>;
}

const LANGS: [string, string][] = [['tr', tx('Türkçe')], ['en', tx('İngilizce')], ['ru', tx('Rusça')], ['uz', tx('Özbekçe')], ['pl', tx('Lehçe')], ['ro', tx('Romence')], ['sr', tx('Sırpça')], ['nl', tx('Felemenkçe')], ['de', tx('Almanca')], ['fr', tx('Fransızca')], ['ar', tx('Arapça')], ['es', tx('İspanyolca')]];
export function PrintedMenu({ data, download }: { data: QrMenuOverview; download: Download }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const q = new URLSearchParams({ lang: String(f.get('lang') ?? 'tr') });
    for (const k of ['description', 'allergens', 'calories', 'qr']) q.set(k, f.has(k) ? '1' : '0');
    if (f.get('view')) q.set('view', String(f.get('view')));
    setBusy(true); setError('');
    try { const file = await download(q.toString()); saveBlob(file.blob, file.filename); }
    catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return <form className="card stack" onSubmit={submit} aria-labelledby="qr-pdf-title">
    <h2 id="qr-pdf-title">{translate('Basılı menü (PDF)')}</h2>
    <p className="hint">{translate('Kategorili ve şube fiyatlı A4 menü. Gizlenen ve satışta olmayan ürünler basılmaz; çevirisi olmayan ad Türkçe kalır.')}</p>
    <div className="grid">
      <label>{translate('Dil')}<select name="lang" defaultValue="tr">{LANGS.map(([v, l]) => <option key={v} value={v}>{translate(l)}</option>)}</select></label>
      <label>{translate('Menü')}<select name="view" defaultValue=""><option value="">{translate('Bütün menü')}</option>{data.views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
    </div>
    <div className="grid">
      <label><input type="checkbox" name="description" defaultChecked />{translate('Açıklama')}</label>
      <label><input type="checkbox" name="allergens" defaultChecked />{translate('Alerjenler')}</label>
      <label><input type="checkbox" name="calories" />{translate('Kalori')}</label>
      <label><input type="checkbox" name="qr" defaultChecked />{translate('Menü QR kodu')}</label>
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="go" disabled={busy}>{busy ? translate('Hazırlanıyor…') : translate('Menü PDF indir')}</button>
  </form>;
}

const emptyView = (): Omit<QrView, 'id' | 'updatedAt' | 'updatedByName' | 'hours' | 'slug' | 'itemCount' | 'categoryCount'> => ({
  name: '', active: true, categoryIds: [], itemIds: [], areaIds: [], tableIds: [], startTime: null, endTime: null, days: [], sortOrder: 0,
});
function Picks({ legend, options, value, onChange }: { legend: string; options: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [search, setSearch] = useState('');
  const shown = options.filter(o => searchKey(o.name).includes(searchKey(search)));
  return <fieldset className="stack" style={{ minWidth: 0 }}>
    <legend>{legend} · {value.length ? translate('{n} seçili', { n: value.length }) : translate('hepsi')}</legend>
    {options.length > 8 && <input type="search" aria-label={translate('{ad} ara', { ad: legend })} placeholder={translate('Ara')} value={search} onChange={e => setSearch(e.target.value)} />}
    <div style={{ maxHeight: 180, overflowY: 'auto' }}>
      {shown.map(o => <label key={o.id} style={{ display: 'block' }}><input type="checkbox" checked={value.includes(o.id)}
        onChange={e => onChange(e.target.checked ? [...value, o.id] : value.filter(v => v !== o.id))} />{o.name}</label>)}
      {!options.length && <small>{translate('Seçenek yok.')}</small>}
    </div>
  </fieldset>;
}
export function ViewEditor({ data, view, save, cancel }: { data: QrMenuOverview; view?: QrView; save: (body: ReturnType<typeof emptyView>) => Promise<void>; cancel: () => void }) {
  const [v, set] = useState(() => view ? { ...emptyView(), ...view } : emptyView());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tables = data.tables.map(t => ({ id: t.id, name: (data.areas.find(a => a.id === t.areaId)?.name ?? '') + ' · ' + t.name }));
  const timed = !!v.startTime || !!v.endTime;
  return <form className="card stack" aria-label={view ? translate('{ad} görünümünü düzenle', { ad: view.name }) : translate('Yeni menü görünümü')} onSubmit={async e => {
    e.preventDefault();
    if (!!v.startTime !== !!v.endTime || (v.startTime && v.startTime === v.endTime)) return setError(translate('Başlangıç ve bitiş saatini birlikte ve farklı girin.'));
    setBusy(true); setError('');
    const { name, active, categoryIds, itemIds, areaIds, tableIds, startTime, endTime, days, sortOrder } = v;
    try { await save({ name: name.trim(), active, categoryIds, itemIds, areaIds, tableIds, startTime: startTime || null, endTime: endTime || null, days, sortOrder }); }
    catch (err) { setError(errorText(err)); setBusy(false); }
  }}>
    <div className="grid">
      <label>{translate('Görünüm adı')}<input required maxLength={80} value={v.name} onChange={e => set({ ...v, name: e.target.value })} placeholder={translate('Ör. Öğle menüsü')} /></label>
      <label><input type="checkbox" checked={v.active} onChange={e => set({ ...v, active: e.target.checked })} />{translate('Etkin')}</label>
      <label>{translate('Başlangıç')}<input type="time" value={v.startTime ?? ''} onChange={e => set({ ...v, startTime: e.target.value || null })} /></label>
      <label>{translate('Bitiş')}<input type="time" value={v.endTime ?? ''} onChange={e => set({ ...v, endTime: e.target.value || null })} /></label>
    </div>
    <fieldset><legend>{translate('Günler')} · {v.days.length ? translate('{n} gün', { n: v.days.length }) : translate('her gün')}</legend>
      <div className="row" style={{ flexWrap: 'wrap' }}>{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={v.days.includes(i + 1)}
        onChange={e => set({ ...v, days: e.target.checked ? [...v.days, i + 1].sort() : v.days.filter(x => x !== i + 1) })} />{translate(d)}</label>)}</div>
    </fieldset>
    <small>{timed || v.days.length ? translate('Saat dışında masa bütün menüyü görür.') : translate('Saat girilmezse görünüm her zaman geçerlidir.')} {translate('Kategori ve ürün seçilmezse bütün katalog gösterilir.')}</small>
    <div className="grid">
      <Picks legend={translate('Kategoriler')} options={data.categories} value={v.categoryIds} onChange={categoryIds => set({ ...v, categoryIds })} />
      <Picks legend={translate('Ek ürünler')} options={data.items} value={v.itemIds} onChange={itemIds => set({ ...v, itemIds })} />
      <Picks legend={translate('Bölümler')} options={data.areas} value={v.areaIds} onChange={areaIds => set({ ...v, areaIds })} />
      <Picks legend={translate('Masalar')} options={tables} value={v.tableIds} onChange={tableIds => set({ ...v, tableIds })} />
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="row"><button className="go" disabled={busy || !v.name.trim()}>{view ? translate('Görünümü kaydet') : translate('Görünümü ekle')}</button><button type="button" onClick={cancel}>{translate('Vazgeç')}</button></div>
  </form>;
}

export function MenuViews({ api, data, refresh }: { api: Client; data: QrMenuOverview; refresh: () => Promise<unknown> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const names = (ids: string[], list: { id: string; name: string }[]) => ids.map(id => list.find(x => x.id === id)?.name).filter(Boolean).join(', ');
  async function archive(view: QrView) {
    if (!confirm(translate('"{ad}" görünümü kaldırılsın mı? Bağlı masalar bütün menüyü görür, adresi çalışmaz.', { ad: view.name }))) return;
    setError('');
    try { await api.post('/qr-menu/views/' + view.id + '/archive', {}); await refresh(); setNotice(translate('Görünüm kaldırıldı.')); }
    catch (e) { setError(errorText(e)); }
  }
  return <section className="card stack" aria-labelledby="qr-views-title">
    <div className="row spread"><h2 id="qr-views-title">{translate('Menüler')} · {data.views.length}</h2>
      {editing !== 'new' && <button type="button" onClick={() => { setEditing('new'); setNotice(''); }}>{translate('+ Yeni menü görünümü')}</button>}</div>
    <p className="hint">{translate('Aynı katalogdan süzülmüş menüler (ör. öğle, bar). Fiyat ve stok katalogdan gelir; ayrı eşitleme gerekmez. Masaya, bölüme ya da özel adrese bağlayın.')}</p>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {editing === 'new' && <ViewEditor data={data} cancel={() => setEditing(null)} save={async body => {
      await api.post('/qr-menu/views', body); await refresh(); setEditing(null); setNotice(translate('Görünüm eklendi.'));
    }} />}
    {!data.views.length && editing !== 'new' && <p>{translate('Henüz menü görünümü yok. Bütün masalar tek menüyü görür.')}</p>}
    {data.views.map(v => editing === v.id
      ? <ViewEditor key={v.id} data={data} view={v} cancel={() => setEditing(null)} save={async body => {
        await api.post('/qr-menu/views/' + v.id, body); await refresh(); setEditing(null); setNotice(translate('Görünüm kaydedildi.'));
      }} />
      : <article key={v.id} className="rule stack" aria-label={v.name}>
        <div className="row spread" style={{ flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>{v.name}</h3>
          <span className={'tag'}>{v.active ? translate('Etkin') : translate('Pasif')}</span>
        </div>
        <small>{translate('{n} ürün', { n: v.itemCount })} · {translate('{n} kategori', { n: v.categoryCount })} · {v.hours ?? translate('Her saat')} · {translate('Güncelleme')} {new Date(v.updatedAt).toLocaleString(currentLocale())}{v.updatedByName ? ' · ' + v.updatedByName : ''}</small>
        {(!!v.areaIds.length || !!v.tableIds.length) && <small>{translate('Bağlı')}: {[names(v.areaIds, data.areas), names(v.tableIds, data.tables)].filter(Boolean).join(' · ')}</small>}
        <details><summary>{translate('Özel adres')} · {v.slug || translate('yok')}</summary><SlugEditor api={api} data={data} viewId={v.id} refresh={refresh} label={translate('{ad} menü adresi', { ad: v.name })} /></details>
        <div className="row"><button type="button" onClick={() => { setEditing(v.id); setNotice(''); }}>{translate('Düzenle')}</button>
          <button type="button" onClick={() => archive(v)}>{translate('Kaldır')}</button></div>
      </article>)}
  </section>;
}

export function QrMenuTools({ api, businessId, download }: { api: Client; businessId: string; download: Download }) {
  const { data, error, refresh } = useRead<QrMenuOverview>(api, '/qr-menu');
  const reload = useMemo(() => () => refresh(), [refresh]);
  if (!data) return error ? <p role="alert">{error} <button onClick={() => void refresh()}>{translate('Yenile')}</button></p> : <Loading />;
  return <div className="stack">
    <MenuAddress api={api} data={data} refresh={reload} />
    <MenuViews api={api} data={data} refresh={reload} />
    <PrintedMenu data={data} download={download} />
    <details className="card"><summary>{translate('Excel ile ürün içe aktar')}</summary>
      <p className="hint">{translate('Kategori, ürün adı ve fiyat sütunlarını eşleyin; önizlemede hatalı ve zaten var olan (aynı adlı) satırlar ayrı gösterilir. Ürünler satış kataloğuna eklenir ve QR menüde hemen görünür.')}</p>
      <ProductImportStep businessId={businessId} />
    </details>
  </div>;
}
