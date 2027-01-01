import { CourierLimitAdvice } from './CourierLimitAdvice';
import { CommissionSettings } from './CommissionSettings';
import { NoteKeyboard } from '../NoteKeyboard';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { API_BASE } from '../../../config';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { tlInput } from '../../../lib/finance';
import { readKurus } from '../../../lib/numberInput';
import { currentLocale, t as translate } from '../../../i18n';
import { bridgeChannels, carriers, type Panel, type Client, type Platform, type QrProduct } from './types';
import { ProductHours } from './ProductHours';
import { searchKey } from '../../../lib/searchKey';

export type SettingsProps = { p: Panel; save: (path: string, body: unknown) => Promise<boolean | void> };
const checked = (f: FormData, k: string) => f.has(k);
const number = (f: FormData, k: string) => Number(f.get(k));
const field = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
function submit(fn: (f: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); fn(new FormData(e.currentTarget)); };
}
function Check({ label, name, value }: { label: string; name: string; value: boolean }) {
  return <label><input type="checkbox" defaultChecked={value} name={name} />{label}</label>;
}

export function BranchSettings({ p, save, api }: SettingsProps & { api?: Client }) {
  const limit = useRef<HTMLInputElement>(null);
  const b = p.branch;
  const [assign, setAssign] = useState(b.assign);
  const [print, setPrint] = useState(b.printOnAccept);
  const [error, setError] = useState('');
  const policy = p.printPolicy;
  const state = (value: 'ON' | 'OFF' | 'NO_RULE', enabled = true) =>
    !enabled ? translate('şubede kapalı') : value === 'OFF' ? translate('işletmede kapalı') : value === 'NO_RULE' ? translate('eşleşen yazdırma kuralı yok') : translate('kural etkin');
  return <form className="stack card" data-tour="f-teslimat-sube-kurallari" onSubmit={submit(f => {
    const minimum = readKurus(field(f, 'min'));
    const valid = minimum !== null && minimum >= 0;
    setError(valid ? '' : translate('En az sepeti TL olarak yazın (ör. 150).'));
    if (valid) void save('/settings', {
    phone: checked(f, 'phone'), assign, scheduledOrders: checked(f, 'scheduledOrders'), printOnAccept: checked(f, 'print'), requireMinutes: checked(f, 'require'),
    minimum, alertMinutes: number(f, 'alert'), retention: number(f, 'days'), couriers: f.getAll('courier'),
    ...(f.has('courierMinutes') ? { courierMinutes: number(f, 'courierMinutes') } : {}),
    ...(f.has('limit') ? { courierLimit: number(f, 'limit') } : {}),
    });
  })}>
    <h2>{translate('Şube kuralları')}</h2>
    <div className="p7-admin__features">
      <Check name="phone" label={translate('Telefon siparişi')} value={b.phone} />
      <Check name="scheduledOrders" label={translate('Teslim saati seçimi')} value={b.scheduledOrders ?? true} />
      <Check name="require" label={translate('Onayda hazırlama süresini sor')} value={b.requireMinutes} />
      <label><input type="checkbox" name="print" checked={print} onChange={e => setPrint(e.target.checked)} />{translate('Onaydan sonra paket çıktısı')}</label>
      <label><input type="checkbox" name="assign" checked={assign} onChange={e => setAssign(e.target.checked)} />{translate('Kendi kuryeme ata')}</label>
    </div>
    <div role="status" className={print && policy && (policy.delivery !== 'ON' || policy.takeaway !== 'ON') ? 'card warn' : 'hint'}>
      {policy ? <>
        <div>{translate('Onay fişi')} · {translate('Paket')} {state(policy.delivery, print)} · {translate('Gel-al')} {state(policy.takeaway, print)}</div>
        <div>{translate('İptal fişi')} · {translate('Paket')} {state(policy.cancelDelivery)} · {translate('Gel-al')} {state(policy.cancelTakeaway)}</div>
      </> : <div>{translate('İşletmenin yazdırma kuralları doğrulanamadı.')}</div>}
      <small>{translate('Onay fişi için şube ve işletme ayarları birlikte açık olmalı. İptal fişi ayrı yönetilir. İşletme kurallarını ve yazıcı bağlantısını Yazdırma ayarlarından kontrol edin.')}</small>
    </div>
    <p className="hint">{assign ? translate('Vardiya açabilecek kuryeleri seçin.') : translate('Kurye seçmeden teslimatı tamamlayabilirsiniz. Dış kurye servislerini bağlantılardan ayrıca açabilirsiniz.')}</p>
    {/* Keep the checkboxes mounted so turning off dispatch preserves the roster. */}
    <div hidden={!assign}>
      <fieldset className="p7-admin__roster">
        <legend>{translate('Kurye olarak çalışanlar')}</legend>
        {p.staff.map(m => <label key={m.membershipId}><input name="courier" type="checkbox" value={m.membershipId} defaultChecked={b.couriers.includes(m.membershipId)} />{m.name}</label>)}
        {!p.staff.length && <p className="hint">{translate('Bu şubede satış yetkisi olan personel bulunamadı.')}</p>}
      </fieldset>
    </div>
    <div className="grid">
      <label>{translate('En az sepet (TL)')}<input name="min" inputMode="decimal" required defaultValue={tlInput(b.minimum)} /></label>
      <label>{translate('Acil uyarısı (dk)')}<input name="alert" type="number" required min={1} max={180} defaultValue={b.alertMinutes} /></label>
      <label>{translate('Adres saklama (gün)')}<input name="days" type="number" required min={1} max={3650} defaultValue={b.retention} /></label>
      {assign && Number.isInteger(b.courierMinutes) && <label>
        {translate('Kurye bekleme uyarısı (dk, 0: kapalı)')}
        <input key={b.courierMinutes} name="courierMinutes" type="number" required min={0} max={180} step={1} defaultValue={b.courierMinutes} />
      </label>}
      {p.acceptsZones && assign && <label>{translate('Kurye başına en çok paket (0: sınır yok)')}<input ref={limit} name="limit" type="number" required min={0} max={100} defaultValue={b.courierLimit ?? 0} /></label>}
    </div>
    {api && p.acceptsZones && p.courierLimitAdvice && assign && <CourierLimitAdvice api={api} saved={b.courierLimit ?? 0} onUse={n => { if (limit.current) limit.current.value = String(n); }} />}
    {error && <p role="alert">{error}</p>}
    <button className="go">{translate('Şube kurallarını kaydet')}</button>
  </form>;
}

function ServerWatch({ channel, saved, active }: { channel: Platform; saved: boolean; active: boolean }) {
  const status = channel.serverStatus;
  const last = status?.lastOk ? Date.parse(status.lastOk) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const remaining = last + 120_001 - Date.now();
    setNow(Date.now());
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 120_001) return;
    const timer = setTimeout(() => setNow(Date.now()), remaining);
    return () => clearTimeout(timer);
  }, [last]);
  const stale = Number.isFinite(last) && now - last > 120_000;
  const countsValid = !!status && [status.waiting, status.conflicts].every(n => Number.isSafeInteger(n) && n >= 0);
  const samples = Array.isArray(status?.samples) ? status.samples.slice(0, 10).filter(row =>
    row && typeof row.externalId === 'string' && row.externalId.trim() && typeof row.conflict === 'boolean') : [];
  const reconcile = samples.length > 0 || (countsValid && (status.waiting > 0 || status.conflicts > 0));
  return <div className="stack rule">
    <label><input key={channel.platform + String(saved) + String(active)} type="checkbox" name="serverWatch"
      defaultChecked={active && saved} disabled={!active} />{translate('Kasa kapalıyken sunucuda takip et')}</label>
    {!active && <p className="hint">{translate('Sunucu takibi için önce bu kanaldan sipariş alımını açın.')}</p>}
    <p className="hint">{translate('Kanal açıksa sunucu, kasalar kapalıyken de sipariş numaralarını ve iptalleri kaydeder. Adisyon açmak için kasada paket servisi açın ve siparişi platformdan yeniden alın.')}</p>
    {(status || saved) && <div className={status?.failed || stale || reconcile ? 'card warn' : 'hint'} aria-live="polite">
      <strong>{saved ? translate('Kayıtlı ayar · Sunucu takibi açık') : translate('Kayıtlı ayar · Sunucu takibi kapalı')}</strong>
      {status?.failed && <p>{translate('Son sunucu kontrolü başarısız. Platform bağlantısını kontrol edin.')}</p>}
      {Number.isFinite(last) ? <p>{translate('Son başarılı kontrol')} · {new Date(last).toLocaleString(currentLocale())}</p>
        : <p>{translate('Başarılı bir kontrol henüz doğrulanmadı.')}</p>}
      {stale && <p>{translate('Son başarılı kontrolün üzerinden 2 dakikadan fazla geçti. Durumu yenileyin.')}</p>}
      {countsValid && <p>{translate('{n} bekleyen sipariş', { n: status.waiting })} · {translate('{n} çakışma', { n: status.conflicts })}</p>}
      {reconcile && <p>{translate('Kasadaki siparişleri platformla karşılaştırın. Aynı sipariş için ikinci adisyon açmayın.')}</p>}
      {samples.length > 0 && <details>
        <summary>{translate('Platform sipariş numaraları')} · {translate('{n} kayıt', { n: samples.length })}</summary>
        <ul aria-label={translate('Karşılaştırılacak siparişler')} style={{ padding: 0, margin: 0, listStyle: 'none' }}>
          {samples.map((sample, index) => {
            const at = Date.parse(sample.receivedAt);
            return <li className="rule" key={index} style={{ paddingBlock: 6, minWidth: 0 }}>
              <div className="row spread">
                <strong>{sample.conflict ? translate('Çakışma') : translate('Bekliyor')}</strong>
                {Number.isFinite(at) && <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString(currentLocale())}</time>}
              </div>
              <bdi style={{ display: 'block', overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{sample.externalId}</bdi>
            </li>;
          })}
        </ul>
      </details>}
    </div>}
  </div>;
}

export function Connection({ p, c, api, save }: SettingsProps & { c: Platform; api: Client }) {
  const [test, setTest] = useState('');
  const carrier = !!carriers[c.platform];
  const usesBridge = p.bridgeMode && bridgeChannels.includes(c.platform);
  const configured = c.configured && (c.driver === 'bridge') === !!usesBridge;
  const enabled = configured && !!c.enabled;
  const [mappings, setMappings] = useState(c.mappings ?? []);
  const [active, setActive] = useState(enabled);
  const stateLabel = enabled ? (carrier ? translate('Servis açık') : translate('Sipariş alımı açık')) : configured ? translate('Bağlı, kapalı') : translate('Kurulum gerekli');
  const stateClass = !configured ? 'NONE' : enabled ? 'OPEN' : 'CLOSED';
  return <details className="card p7-admin__connection">
    <summary className="p7-admin__connection-summary">
      <span className={'p7-admin__state dot ' + stateClass}>{stateLabel}</span>
      <span className="p7-admin__connection-title">{translate(p.labels[c.platform])}</span>
      <span className="p7-admin__connection-meta">{carrier ? translate('Kurye servisi') : translate('{n} ürün eşlemesi eksik', { n: c.unmatched })}</span>
      <span className="p7-admin__disclosure" aria-hidden="true">{translate('Ayarları düzenle')} <span>⌄</span></span>
    </summary>
    <form className="stack" onSubmit={submit(f => save('/platform', {
      platform: c.platform, remoteBranch: field(f, 'branch'), key: field(f, 'key') || undefined, enabled: checked(f, 'enabled'),
      ...(usesBridge ? { serverWatch: checked(f, 'enabled') && checked(f, 'serverWatch') } : {}),
      autoAccept: checked(f, 'auto'), mappings,
      // Legacy API requires numeric platform fields even for courier-only connections.
      ...(carrier ? { minutes: c.minutes ?? 15, alertMinutes: c.alertMinutes ?? 10, commissionBp: c.commissionBp ?? 0 }
        : { minutes: number(f, 'min'), alertMinutes: number(f, 'alert'), ...(c.commission ? {} : { commissionBp: number(f, 'bp') }) }),
    }))}>
      {usesBridge && <p className="hint">{translate('Her ürünü platform koduyla eşleştirin. Otomatik kabul açıksa siparişler siz onaylamadan aracı servise bildirilir.')}</p>}
      <p className="hint">{carrier ? (configured ? translate('Şubenizin kurye bağlantısını yönetin.') : translate('Kurye çağırabilmek için bağlantı bilgilerini kaydedin.')) : configured ? translate('Son sipariş: {tarih}.', { tarih: c.last ? new Date(c.last).toLocaleString(currentLocale()) : translate('henüz alınmadı') }) : translate('Sipariş almaya başlamadan önce erişim bilgilerini girip bağlantıyı kaydedin.')}</p>
      <div className="grid p7-admin__toggles">
        <label><input type="checkbox" name="enabled" checked={active} onChange={e => setActive(e.target.checked)} />
          {carrier ? translate('Kurye servisini kullan') : translate('Bu kanaldan sipariş al')}</label>
        {!carrier && <Check name="auto" label={translate('Otomatik kabul')} value={configured && !!c.autoAccept} />}
      </div>
      {usesBridge && <ServerWatch channel={c} active={active} saved={enabled && c.serverWatch === true} />}
      <div className="grid">
        <label>{translate('Platform şube kodu')}<input name="branch" defaultValue={c.remoteBranch} required /></label>
        <label>{usesBridge ? translate('Aracı servis test anahtarı') : translate('Erişim anahtarı')}<input type="password" autoComplete="new-password" name="key" required={!configured} placeholder={configured ? translate('Kayıtlı anahtar korunur') : translate('Bağlantı anahtarını girin')} /></label>
        {carrier ? <p className="hint">{translate('Kurye bağlantısı siparişin hazırlık süresini ve uyarı ayarlarını değiştirmez. Kurye bedeli platform komisyonuna dahil edilmez.')}</p> : <>
        <label>{translate('Varsayılan hazırlık (dk)')}<select name="min" defaultValue={c.minutes ?? 15}>{[10, 15, 20, 30].map(m => <option key={m}>{m}</option>)}</select></label>
        <label>{translate('Yanıt uyarısı (dk)')}<input name="alert" type="number" min={1} max={180} defaultValue={c.alertMinutes ?? 10} required /></label>
        {!c.commission && <label>{translate('Komisyon (100 = %1)')}<input name="bp" type="number" min={0} max={10000} defaultValue={c.commissionBp ?? 0} required /></label>}
        </>}
      </div>
      {!carrier && <details className="p7-admin__mapping"><summary>{translate('Ürün eşleştirmeleri')} · {translate('{n} tanımlı', { n: mappings.length })} · {translate('{n} eksik', { n: c.unmatched })}</summary>
        <p className="hint">{translate('Dış platformdaki ürün kodunu şube kataloğundaki ürüne bağlayın. Eşleşmeyen sipariş kalemlerini kontrol edin.')}</p>
        {mappings.map((m, i) => <div className="row rule" key={i}>
          <input required aria-label={translate('Platform ürün kodu')} placeholder={translate('Platform ürün kodu')} value={m.code} onChange={e => setMappings(mappings.map((x, n) => i === n ? { ...x, code: e.target.value } : x))} />
          <select required aria-label={translate('Katalog ürünü')} value={m.itemId} onChange={e => setMappings(mappings.map((x, n) => i === n ? { ...x, itemId: e.target.value } : x))}>
            <option value="">{translate('Katalogdan seçin')}</option>{p.items.map(it => <option key={it.id} value={it.id}>{it.name}</option>)}</select>
          <button type="button" onClick={() => setMappings(mappings.filter((_, n) => i !== n))}>{translate('Kaldır')}</button>
        </div>)}
        <button type="button" onClick={() => setMappings([...mappings, { code: '', itemId: '' }])}>{translate('+ Ürün eşlemesi ekle')}</button>
      </details>}
      <div className="row p7-admin__actions"><button className="go">{translate('Ayarları kaydet')}</button>
        <button type="button" disabled={!configured} onClick={async () => {
          try { setTest((await api.post<{ ok: boolean }>('/test/' + c.platform, {})).ok ? translate('Bağlantı başarılı.') : translate('Bağlantı kurulamadı.')); }
          catch (e) { setTest(usesBridge ? translate('Bağlantı doğrulanamadı. Şube kodunu ve anahtarı kontrol edin.') : errorText(e)); }
        }}>{translate('Bağlantıyı sına')}</button><span role="status" aria-live="polite">{test}</span>
      </div>
      <small>{translate('Test başarısızsa platform şube kodunu ve erişim bilgisini gözden geçirin. Anahtar alanını boş bırakarak kayıtlı anahtarı koruyabilirsiniz.')}</small>
    </form>
    {!carrier && c.commission && <CommissionSettings platform={c.platform} commission={c.commission} save={save} />}
  </details>;
}

export function ChannelPrices({ p, save }: SettingsProps) {
  const [channel, setChannel] = useState('DELIVERY');
  const [search, setSearch] = useState('');
  return <section className="card stack" data-tour="f-kanal-fiyat">
    <h2>{translate('Kanal fiyatları')}</h2>
    <div className="grid" data-tour="f-kanal-fiyat-suzgec">
      <label>{translate('Satış kanalı')}<select value={channel} onChange={e => setChannel(e.target.value)}>
        {Object.keys(p.labels).filter(c => !carriers[c]).map(c => <option key={c} value={c}>{translate(p.labels[c])}</option>)}
      </select></label><label>{translate('Ürün, seçenek veya menü bölümü')}<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    <small>{translate('Fiyatlar kuruş cinsindendir. Alanı boş kaydederseniz şube fiyatı geçerli olur. Seçenek ve menü bölümlerinde yalnız fiyat farkını girin.')}</small>
    {p.targets.filter(t => searchKey(t.name).includes(searchKey(search))).map(t => {
      const value = p.prices.find(r => r.channel === channel && r.target === t.target)?.price;
      return <form className="row spread rule" key={channel + t.target + value} onSubmit={submit(f => save('/prices', { channel, target: t.target, price: field(f, 'price') ? number(f, 'price') : null }))}>
        <span>{t.name} · {fmtMoney(value ?? t.price)} {value == null ? translate('(varsayılan)') : ''}</span>
        <div className="row"><input name="price" type="number" min={0} aria-label={translate('{ad} kuruş', { ad: t.name })} defaultValue={value} placeholder={String(t.price)} /><button>{translate('Kaydet')}</button></div>
      </form>;
    })}
  </section>;
}

/** Masa kodu biçimi (u-sadakat-qr 22): PDF, tek masa SVG, bütün masalar SVG zip. */
export type CodeFormat = 'pdf' | 'svg' | 'zip';
export function MenuSettings({ p, save, download, upload, businessId, switchesOnly = false }: { businessId?: string; /** İçerik taslakta düzenleniyor; bu form yalnız hemen geçen anahtarları gösterir. */ switchesOnly?: boolean; download: (card?: string, format?: CodeFormat) => void; upload: (file: File) => Promise<string> } & SettingsProps) {
  const q = p.qr;
  const [calls, setCalls] = useState(!!q.calls);
  const fallback = p.fallbackReceivers ?? [];
  const receivers = [...p.receivers, ...fallback.map(name => name + ' (' + translate('Otomatik') + ')')];
  const preferences = new URLSearchParams({ ayar: 'waiterCalls' });
  if (businessId) preferences.set('isletme', businessId);
  const [products, setProducts] = useState(q.products);
  const [images, setImages] = useState({ logo: q.logo, cover: q.cover });
  const [slides, setSlides] = useState(q.slides ?? []);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [notice, info] = useState('');
  function picker(label: string, done: (url: string) => void) {
    return <label>{translate('{ad} yükle', { ad: label })}<input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      wait(true); fail('');
      try { done(await upload(file)); } catch (err) { fail(errorText(err)); } finally { wait(false); }
    }} /></label>;
  }
  function update(row: QrProduct) {
    setProducts(prev => [...prev.filter(p => p.itemId !== row.itemId), row]);
  }
  return <>
    <form className="stack card" onSubmit={submit(f => save('/menu', {
      ...q, kiosk: checked(f, 'kiosk'), direct: checked(f, 'direct'), published: checked(f, 'published'), orders: checked(f, 'orders'), calls: checked(f, 'calls'),
      validateProductRequest: checked(f, 'validate'), gps: checked(f, 'gps'), requireName: checked(f, 'requireName'), ...(p.acceptsGuestBill ? { showBill: checked(f, 'showBill') } : {}), start: field(f, 'start'), end: field(f, 'end'),
      ...(switchesOnly ? {} : {
        ...images, slides, products: products.filter(x => p.items.some(i => i.id === x.itemId)), showRequestPrice: checked(f, 'show'), wifiQr: checked(f, 'wifiQr'),
        ...Object.fromEntries(['theme', 'color', 'instagram', 'facebook', 'website', 'wifi', 'social', 'reviews'].map(k => [k, field(f, k)])),
      }),
    }))}>
      <h2>{switchesOnly ? translate('Menü ayarları') : translate('QR ve mobil menü')}</h2>
      {switchesOnly && <small>{translate('Bu ayarlar kaydedince hemen geçer; taslağı beklemez.')}</small>}
      <small>{translate('Ürünler satış kataloğundan güncel okunur. Masadan siparişlerde varsayılan olarak garson onayı gerekir. Kiosk siparişleri doğrudan mutfağa gider. Yazdırma ayarlarında hızlı satışta mutfağa gönderimi açın.')}</small>
      <div className="grid" data-tour="c-qr-secenekler">
        <Check name="published" label={translate('Yayında')} value={q.published} /><Check name="orders" label={translate('Masadan sipariş')} value={q.orders} />
        <Check name="direct" label={translate('Masadan doğrudan mutfağa gönder')} value={!!q.direct} />
        <Check name="kiosk" label={translate('Kiosk siparişlerini aç')} value={!!q.kiosk} />
        <label><input type="checkbox" name="calls" checked={calls} onChange={e => setCalls(e.target.checked)} />{translate('Garson çağırma')}</label>{!switchesOnly && <Check name="show" label={translate('Fiyatları göster')} value={q.showRequestPrice} />}
        <Check name="validate" label={translate('Göndermeden önce müşteriye doğrulat')} value={q.validateProductRequest} />
        <Check name="gps" label={translate('Şube konumunu doğrula')} value={q.gps} />
        <Check name="requireName" label={translate('Siparişte ad zorunlu')} value={!!q.requireName} />
        {p.acceptsGuestBill && <Check name="showBill" label={translate('Misafir hesabını menüde görsün')} value={!!q.showBill} />}
        {!switchesOnly && <Check name="wifiQr" label={translate('Wi-Fi karekodunu menüde göster')} value={!!q.wifiQr} />}
      </div>
      {!switchesOnly && <small>{translate('Wi-Fi karekodu şubenin Yazdırma ayarlarındaki Wi-Fi ağlarından üretilir; ağ adı ve şifre menüde herkese görünür.')}</small>}
      <small>{translate('Ad zorunluysa misafir yalnız adını yazar (telefon istenmez); ad mutfak fişinde ve adisyonda satır notunun başında görünür.')}</small>
      {p.acceptsGuestBill && <small>{translate('Hesap açıkken masadaki karekodu okutan herkes o masanın ürünlerini, ödeneni ve kalanı görür; ad ve not görünmez. Masadan uzakta açılmasın isterseniz “Şube konumunu doğrula” seçeneğini de açın.')}</small>}
      {calls && !receivers.length ? (
        <div role="alert" className="card call-receivers">
          <strong>{translate('Uyarı')} · {translate('Bildirim alan terminaller')} · {translate('Henüz yok')}</strong>
          <a href={`/panel/satis-ekrani/ayarlar?${preferences}`} target="_blank" rel="noopener noreferrer">
            {translate('İşletme geneli')} → {translate('Cihaz')} → {translate('Garson çağrısı bildirimi alır')}
            <span aria-label={translate('Yeni sekmede aç')} role="img"> ↗</span>
          </a>
        </div>
      ) : (
        <small>{translate('Bildirim alan terminaller')} · {receivers.join(', ') || translate('Henüz yok')} · <a href={`/panel/satis-ekrani/ayarlar?${preferences}`} target="_blank" rel="noopener noreferrer">{translate('Terminal tercihleri')}</a></small>
      )}
      <div className="grid">
        <label>{translate('Mutfak açılışı')}<input type="time" name="start" defaultValue={q.start} required /></label>
        <label>{translate('Mutfak kapanışı')}<input type="time" name="end" defaultValue={q.end} required /></label>
        {!switchesOnly && <>
        <label>{translate('Tema')}<select name="theme" defaultValue={q.theme}><option value="LIGHT">{translate('Açık|tema')}</option><option value="DARK">{translate('Koyu')}</option>
          <option value="OLIVE">{translate('Zeytin')}</option><option value="SEA">{translate('Deniz')}</option><option value="SPICE">{translate('Baharat')}</option></select></label>
        <label>{translate('Vurgu rengi')}<input type="color" name="color" defaultValue={q.color} /></label>
        {(['logo', 'cover'] as const).map(k => {
          const label = k === 'logo' ? translate('Logo') : translate('Kapak');
          const choose = (url: string) => setImages(prev => ({ ...prev, [k]: url }));
          return <div key={k} className="stack">
            <label>{label}<select value={images[k]} onChange={e => choose(e.target.value)}><option value="">{translate('Görsel yok')}</option>
              {images[k] && !p.items.some(i => i.imageUrl === images[k]) && <option value={images[k]}>{translate('Yüklenen görsel')}</option>}
              {p.items.filter(i => i.imageUrl).map(i => <option value={i.imageUrl} key={i.id}>{i.name}</option>)}</select></label>
            {picker(label, choose)}
            {images[k] && <img className="photo" src={API_BASE + images[k]} alt={label} />}
          </div>;
        })}
        <label>{translate('Instagram')}<input name="instagram" type="url" defaultValue={q.instagram} /></label>
        <label>{translate('Facebook')}<input name="facebook" type="url" defaultValue={q.facebook} /></label>
        <label>{translate('Web sitesi')}<input name="website" type="url" defaultValue={q.website} /></label>
        <label>{translate('Konuk Wi-Fi bilgileri')}<input name="wifi" defaultValue={q.wifi} /></label>
        <label>{translate('Sosyal bağlantı')}<input name="social" type="url" defaultValue={q.social} /></label>
        <label>{translate('Google yorum bağlantısı')}<input name="reviews" type="url" defaultValue={q.reviews} /></label>
        </>}
      </div>
      <small>{translate('Şube çalışma saatleri de uygulanır. Eşit saatler mutfak için ek kısıt koymaz. Wi-Fi bilgisi menüde herkese görünür.')}</small>
      {error && <p role="alert">{error}</p>}
      {!switchesOnly && <>
      <details id="kiosk" open={location.hash === '#kiosk'}><summary>{translate('Kiosk slaytları')} · {slides.length} / 12</summary>
        <p>{translate('Boştayken görseller 6 saniyede bir değişir. En çok 2 MB, JPEG, PNG veya WebP.')}</p>
        {slides.map((url, i) => <div key={url + i} className="row">
          <img alt={translate('Slayt {n}', { n: i + 1 })} className="photo" src={API_BASE + url} />
          <button type="button" disabled={!i} onClick={() => {
            const next = [...slides];
            [next[i - 1], next[i]] = [next[i], next[i - 1]];
            setSlides(next);
          }}>{translate('Öne al')}</button>
          <button type="button" onClick={() => setSlides(slides.filter((_, j) => j !== i))}>{translate('Kaldır')}</button>
        </div>)}
        {slides.length < 12 && picker(translate('Slayt'), url => setSlides(prev => [...prev, url]))}
      </details>
      <button type="button" onClick={() => {
        const added = p.items.filter(i => !products.some(x => x.itemId === i.id)).map((i, n) => ({
          itemId: i.id, rank: products.length + n, description: '', allergens: '', hidden: false,
        }));
        setProducts([...products, ...added]);
        info(translate('{n} ürün eklendi. Önceki etiketler ve görünürlük korundu.', { n: added.length }));
      }}>{translate('Satış kataloğundan içe aktar')}</button>
      {notice && <small role="status">{notice}</small>}
      <details data-tour="c-qr-urunler"><summary>{translate('Ürün sırası, görünürlük ve alerjenler')}</summary>
        {p.items.map((item, i) => {
          const r = products.find(x => x.itemId === item.id) ?? { itemId: item.id, hidden: false, rank: i, description: '', allergens: '', calories: undefined };
          return <div className="rule" key={item.id}><h3>{item.name}</h3><div className="grid">
            <label><input type="checkbox" checked={r.hidden} onChange={e => update({ ...r, hidden: e.target.checked })} />{translate('Gizle')}</label>
            <label>{translate('Sıra')}<input type="number" min={0} value={r.rank} onChange={e => update({ ...r, rank: Number(e.target.value) })} /></label>
            <label>{translate('Ürün etiketi')}<input maxLength={48} value={r.tag ?? ''} onChange={e => update({ ...r, tag: e.target.value })} /></label>
            <NoteKeyboard value={r.description} onChange={description => update({ ...r, description })} label={translate('Açıklama')}><label>{translate('Açıklama')}<input value={r.description} onChange={e => update({ ...r, description: e.target.value })} /></label></NoteKeyboard>
            <label>{translate('Alerjenler')}<input value={r.allergens} onChange={e => update({ ...r, allergens: e.target.value })} /></label>
            <label>{translate('Kalori')}<input type="number" min={0} value={r.calories ?? ''} onChange={e => update({ ...r, calories: e.target.value ? Number(e.target.value) : undefined })} /></label>
          </div><ProductHours row={r} update={update} name={item.name} /></div>;
        })}
      </details>
      </>}
      <button className={switchesOnly ? undefined : 'go'} disabled={busy} data-tour={switchesOnly ? undefined : 'c-qr-kaydet'}>{switchesOnly ? translate('Ayarları kaydet') : translate('Menüyü kaydet')}</button>
    </form>
    <section className="card stack" data-tour="c-qr-masa-kodlari"><div className="row spread"><h2>{translate('Kalıcı masa kodları')}</h2>
      <div className="row"><button onClick={() => download()}>{translate('Toplu QR PDF indir')}</button><button onClick={() => download(undefined, 'zip')}>{translate('Toplu SVG indir (zip)')}</button></div></div>
      <small>{translate('SVG vektördür; basımevinde istenen boyuta bozulmadan büyütülür. Zip her masa için ayrı SVG dosyası içerir.')}</small>
      <div className="row">{p.links.map(l => <div key={l.url} className="row"><a className="link" target="_blank" rel="noreferrer" href={l.url}>{l.name} ↗</a>
        <button onClick={() => download(l.id ?? 'branch')}>{translate('{ad} QR indir', { ad: l.name })}</button>
        <button onClick={() => download(l.id ?? 'branch', 'svg')} aria-label={translate('{ad} QR SVG indir', { ad: l.name })}>{translate('SVG')}</button></div>)}</div>
    </section>
  </>;
}
