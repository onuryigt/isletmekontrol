import { Autocomplete, TextField } from '@mui/material';
import { Link } from 'react-router-dom';
import { t as translate, tx } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import { panelPath, panelWhen, type FeedbackTopic, type QrReport } from './types';

const MAX_ITEMS = 100;
const TOP = 20;

/** Raporun tıklama sayılarını seçilen ürünlere daraltır; hiçbiri seçili değilken bütün ürünler sayılır. */
export function ProductFilter({ products, value, onChange }: { products: Map<string, string>; value: string[]; onChange: (ids: string[]) => void }) {
  return <Autocomplete multiple size="small" disableCloseOnSelect limitTags={2} sx={{ flex: '1 1 260px', maxWidth: 520 }}
    options={[...products.keys()]} value={value} onChange={(_, ids) => onChange(ids)}
    getOptionLabel={id => products.get(id) ?? id} getOptionKey={id => id}
    getOptionDisabled={id => value.length >= MAX_ITEMS && !value.includes(id)}
    noOptionsText={translate('Bu aralıkta ürün tıklaması yok.')}
    renderInput={params => <TextField {...params} label={translate('Ürün süzgeci')} placeholder={value.length ? undefined : translate('Bütün ürünler')} />} />;
}

/** Tek menü varken seçim gösterilmez. Ana menü `main` diye gönderilir. */
export function MenuFilter({ menus, value, onChange }: { menus: NonNullable<QrReport['menus']>; value: string; onChange: (id: string) => void }) {
  if (menus.length < 2 && !value) return null;
  return <label>{translate('Menü')} <select value={value} onChange={e => onChange(e.target.value)}>
    <option value="">{translate('Bütün menüler')}</option>
    {menus.map(m => <option key={m.id ?? 'main'} value={m.id ?? 'main'}>{m.id ? m.name : translate('Ana menü')}</option>)}
  </select></label>;
}

/** Sunucu ürünleri tıklamaya göre azalan sırada gönderir. */
export function TopProducts({ products }: { products: QrReport['products'] }) {
  const rows = products.filter(p => p.clicks).slice(0, TOP);
  if (!rows.length) return null;
  const title = translate('En çok tıklanan {n} ürün', { n: TOP });
  return <section className="card stack" aria-label={title}><h2>{title}</h2>
    <ol className="p7-top">{rows.map((p, i) => <li key={p.itemId ?? i}>
      <span className="row spread"><bdi>{p.name}</bdi><strong>{p.clicks}</strong></span>
      <progress value={p.clicks} max={rows[0].clicks} aria-hidden="true" />
    </li>)}</ol>
  </section>;
}

/** Bakışı satışa dönmeyen ürünler ve düzeltilebilecek eksikleri; satırdan ürüne gidilir. */
export function LookedNotSold({ rows, search }: { rows: NonNullable<QrReport['looked']>; search: string }) {
  if (!rows.length) return null;
  const title = translate('Çok bakılıp az satılanlar');
  return <section className="card stack" aria-label={title}><h2>{title}</h2>
    <small>{translate('Garsona söylenenler dahil bütün satışla karşılaştırılır. Ölçü, ürünün kendi kategorisindeki olağan satıştır.')}</small>
    {rows.map(r => <div key={r.itemId} className="rule">
      <div className="row"><Link className="link" to={'/panel/satis-ekrani/katalog/urun/' + r.itemId + search}><bdi>{r.name}</bdi></Link></div>
      <p>{translate('{views} ziyarette bakıldı, {sold} satıldı; bu ilgiyle olağanı {usual}.', { views: r.views, sold: r.sold, usual: r.usual })}</p>
      {!!r.reasons.length && <p>{[
        r.reasons.includes('PHOTO') && translate('Fotoğrafı yok.'),
        r.reasons.includes('DESCRIPTION') && translate('Açıklaması yok.'),
        r.reasons.includes('PRICE') && r.price != null && r.categoryPrice != null && translate('Fiyatı {price}; kategorisinde olağan fiyat {usual}.', { price: fmtMoney(r.price), usual: fmtMoney(r.categoryPrice) }),
      ].filter(Boolean).join(' ')}</p>}
    </div>)}
  </section>;
}

/** Düşük puan veren masaların hesabında ötekilerden çok geçenler. */
export function LowScores({ data, search }: { data: NonNullable<QrReport['lowScores']>; search: string }) {
  const title = translate('Düşük puanlarda öne çıkanlar');
  const found = !!data.products.length || !!data.hours.length || !!data.wait;
  const of = (x: { bills: number; low: number }) => translate('{n} hesabın {low} tanesi düşük puan verdi.', { n: x.bills, low: x.low });
  const hour = (n: number) => String(n % 24).padStart(2, '0') + '.00';
  return <section className="stack" aria-label={title}><h3>{title}</h3>
    <small>{translate('Puan veren {n} hesabın {low} tanesi düşük.', { n: data.bills, low: data.low })}</small>
    {!found && <p>{translate('Belirgin bir ürün, saat ya da bekleme farkı yok.')}</p>}
    {data.products.map(p => <div key={p.itemId} className="rule">
      <div className="row"><Link className="link" to={'/panel/satis-ekrani/katalog/urun/' + p.itemId + search}><bdi>{p.name}</bdi></Link></div>
      <p>{of(p)}</p>
    </div>)}
    {data.hours.map(h => <p key={h.from} className="rule"><strong>{hour(h.from)}–{hour(h.to)}</strong> · {of(h)}</p>)}
    {data.wait && <p className="rule">{translate('Mutfakta en uzun bekleme: düşük puan verenlerde {a} dk, ötekilerde {b} dk.', { a: data.wait.low, b: data.wait.others })}</p>}
    {found && <small>{translate('Birlikte görülmesi nedeni kanıtlamaz; önce buralara bakın.')}</small>}
  </section>;
}

const TOPIC_LABEL: Record<FeedbackTopic, string> = {
  WAIT: tx('Bekleme süresi'), COLD: tx('Yemeğin sıcaklığı'), TASTE: tx('Yemeğin tadı'), PRICE: tx('Fiyatlar hakkında'), PORTION: tx('Porsiyonun büyüklüğü'),
  CLEAN: tx('Temizlik ve hijyen'), STAFF: tx('Garson ve hizmet'), WRONG: tx('Yanlış ya da eksik ürün'), NOISE: tx('Gürültü ve müzik'),
};

/** Memnun kalmayanların yorumlarında tekrar eden konular; dokununca yalnız o yorumlar listelenir. */
export function FeedbackTopics({ data, value, latest, onPick }: { /** Liste aralığın tümünü taşımıyorsa taşıdığı görüş sayısı. */ latest?: number; data: NonNullable<QrReport['topics']>; value: FeedbackTopic | null; onPick(key: FeedbackTopic | null): void }) {
  const title = translate('Memnun kalmayanlar en çok hangi konuyu yazdı');
  return <section className="stack" aria-label={title}><h3>{title}</h3>
    <div className="row">{data.topics.map(x => <button type="button" key={x.key} aria-pressed={value === x.key} onClick={() => onPick(value === x.key ? null : x.key)}>{translate(TOPIC_LABEL[x.key])} ({x.count})</button>)}</div>
    <small>{translate('3 yıldız ve altı ya da olumsuz {n} yoruma bakıldı. Sayı, konunun geçtiği yorumlardır; içinde övgü de olabilir. Okumak için konuya dokunun.', { n: data.comments })}</small>
    {!!value && !!latest && <small role="note">{translate('Liste yalnız son {n} görüşü taşır; daha eski yorumlar sayıya girer, listede görünmez.', { n: latest })}</small>}
  </section>;
}

const OFFER_ROWS = 20;

/** "Yanına ister misiniz?" önerisinin sonucu; hiç alınmayan öneride hangi ürünün yanından kaldırılacağı yazar. */
export function OfferResults({ data, search }: { data: NonNullable<QrReport['offers']>; search: string }) {
  const title = translate('Önerilerin sonucu');
  const pct = (n: number, all: number) => Math.round(n * 100 / all);
  const link = (x: { itemId: string; name: string }) => <Link key={x.itemId} className="link" to={'/panel/satis-ekrani/katalog/urun/' + x.itemId + search}><bdi>{x.name}</bdi></Link>;
  const [ignored, rows] = [data.products.filter(p => p.ignored), data.products.filter(p => !p.ignored).slice(0, OFFER_ROWS)];
  return <section className="card stack" aria-label={title}><h2>{title}</h2>
    <small>{translate('Misafire "Yanına ister misiniz?" diye gösterilen ürünler. Sipariş vermeden ayrılanlar sayılmaz.')} {translate('Kampanya indirimi ve ücretli seçenekler tutara girmez.')}</small>
    {data.channels.map(c => <p key={String(c.kiosk)}>{translate(c.kiosk ? 'Kiosk: öneri gösterilen {n} siparişin {taken} tanesinde alındı (%{pct}).' : 'QR menü: öneri gösterilen {n} siparişin {taken} tanesinde alındı (%{pct}).', { n: c.orders, taken: c.taken, pct: pct(c.taken, c.orders) })}</p>)}
    {data.revenue > 0 && <p><strong>{translate('Öneri gösterildikten sonra eklenip ödenen: {tutar}', { tutar: fmtMoney(data.revenue) })}</strong></p>}
    {rows.map(p => <div key={p.itemId} className="rule">
      <div className="row">{link(p)}</div>
      <p>{translate('{n} siparişte gösterildi, {taken} siparişte alındı (%{pct}).', { n: p.shown, taken: p.taken, pct: pct(p.taken, p.shown) })}{p.revenue > 0 && ' ' + fmtMoney(p.revenue)}</p>
    </div>)}
    {!!ignored.length && <h3>{translate('Gösterilip hiç alınmayanlar')}</h3>}
    {ignored.slice(0, OFFER_ROWS).map(p => <div key={p.itemId} className="rule">
      <p><bdi>{p.name}</bdi> · {translate('{n} siparişte gösterildi.', { n: p.shown })}</p>
      {!!p.beside.length && <><small>{translate('Yanında önerildiği ürünlerden değiştirebilirsiniz:')}</small><div className="row">{p.beside.map(link)}</div></>}
    </div>)}
  </section>;
}

/** Öteki masaların misafiri menüyü açarken kodu açılmayan masalar: kod düşmüş ya da yıpranmış olabilir. */
export function RareTableCodes({ data, timezone, search }: { data: NonNullable<QrReport['tableCodes']>; timezone: string; search: string }) {
  if (!data.rare.length) return null;
  const title = translate('Karekodu az okutulan masalar');
  return <section className="card stack" aria-label={title}><h2>{title}</h2>
    <small>{translate('Öteki masaların olağan açılışıyla karşılaştırılır. Sayım başlangıcı: {tarih}.', { tarih: panelWhen(data.since, timezone) })}</small>
    {data.rare.map(t => <div key={t.id} className="rule">
      <strong><bdi>{t.name}</bdi></strong> <small><bdi>{t.area}</bdi></small>
      <p>{translate('{seated} hesapta menü {scans} kez açıldı; olağanı {usual}.', { seated: t.seated, scans: t.scans, usual: t.usual })}</p>
    </div>)}
    <p>{translate('Kodun yerinde ve okunur olduğuna bakın; gerekiyorsa yeniden basın.')}</p>
    <div className="row"><Link className="link" to={panelPath + 'menu' + search}>{translate('Masa kodlarını indir')}</Link></div>
  </section>;
}
