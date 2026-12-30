/**
 * Şubenin kiosk ayarları (docs/sozlesme/oneri-ve-kiosk.md, 2. bölüm) ve menüdeki
 * "bugün satılan" sayacı (satis-sayaci.md). QR menü taslağından ayrı, kaydedince geçer.
 */
import { useState } from 'react';

import { errorText, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { categoryPath } from '../../../lib/menuTree';
import type { MenuAdmin } from '../../../lib/pos';
import { usePosMenu } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useSortable } from '../../panel/pos/Sortable';
import { PRICE_SOURCE_LABEL } from './draftContent';

type HomeRef = { kind: 'CATEGORY' | 'ITEM'; id: string };
export interface KioskState {
  outOfService: boolean; idleSeconds: number | null; callNumber: 'OFF' | 'OPTIONAL' | 'REQUIRED'; callNumberKind: 'MARKER' | 'TABLE'; askPlace: boolean; suggestions: boolean;
  memberLogin?: 'OFF' | 'CARD' | 'SMS' | 'BOTH'; memberSpend?: boolean;
  /** Yalnız yanıtta varsa gösterilir: müşteri masasını salon planında seçer. */
  tablePlan?: boolean;
  /** Yalnız yanıtta varsa gösterilir: kioska özel menüler ve personel siparişinin türü. */
  menuIds?: string[]; staffOrderType?: string | null;
  /** Yalnız yanıtta varsa gönderilir. */
  receiptFooter?: string | null;
  priceSource?: string | null; theme: string | null; color: string | null; categoryIds: string[]; home: HomeRef[];
}
type Choices = { menus: { id: string; name: string }[]; orderTypes: string[] };
const HOME_LIMIT = 9;
const keyOf = (h: HomeRef) => `${h.kind}:${h.id}`;

/** Sürüklenerek sıralanan, tek tek çıkarılan seçim listesi ve altında ekleme kutusu. */
function PickList({ legend, hint, add, value, options, limit, onChange }: {
  legend: string; hint: string; add: string; value: string[]; limit: number; onChange(v: string[]): void;
  options: { label: string; rows: { key: string; name: string }[] }[];
}) {
  const names = new Map(options.flatMap((g) => g.rows.map((r) => [r.key, r.name])));
  const sort = useSortable<string>({ items: value, getId: (k) => k, getLabel: (k) => names.get(k) ?? '', onReorder: (ids) => onChange(ids) });
  const left = options.map((g) => ({ ...g, rows: g.rows.filter((r) => !value.includes(r.key)) })).filter((g) => g.rows.length);
  const choices = (g: (typeof left)[number]) => g.rows.map((r) => <option key={r.key} value={r.key}>{r.name}</option>);
  return <fieldset className="card stack">
    <legend>{legend} · {value.length}</legend>
    <small>{hint}</small>
    {sort.live}
    {!!value.length && <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{sort.ordered.map((k) => <li key={k} className="row rule" {...sort.rowProps(k)}>
      {sort.handle(k)}<span style={{ flex: 1, minWidth: 0 }}>{names.get(k) ?? t('Artık satılmıyor')}</span>
      <button type="button" aria-label={t('{ad}: kaldır', { ad: names.get(k) ?? t('Artık satılmıyor') })} onClick={() => onChange(value.filter((x) => x !== k))}>{t('Kaldır')}</button>
    </li>)}</ul>}
    {value.length < limit && !!left.length && <label>{add}<select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
      <option value="">{t('Seçin')}</option>
      {left.length === 1 && options.length === 1 ? choices(left[0]) : left.map((g) => <optgroup key={g.label} label={g.label}>{choices(g)}</optgroup>)}
    </select></label>}
  </fieldset>;
}
const categoryRows = (menu: MenuAdmin) => menu.categories.filter((c) => !c.archived).map((c) => ({ key: c.id, name: categoryPath(menu.categories, c.id) }));

export function KioskSettings({ branchId, businessId, priceSources, menuColor, members }: { /** Sunucu kioskta üye girişini destekliyor. */ members?: boolean; branchId: string; businessId: string; priceSources?: string[]; /** QR menünün rengi; kioska özel renk buradan başlar. */ menuColor: string }) {
  const path = `/pos/delivery/${branchId}/kiosk`;
  const q = useAccountQuery<KioskState>('pos-kiosk-settings', path, true, [branchId]);
  const menuQ = usePosMenu(businessId);
  const choices = useAccountQuery<Choices>('pos-kiosk-choices', path + '/choices', !!q.data?.menuIds, [branchId]).data;
  // Yalnız dokunulan alanlar: başka ekranda değişen ayar ezilmez.
  const [edit, setEdit] = useState<Partial<KioskState>>({});
  const [idle, setIdle] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const save = useAccountMutation((api, v: Partial<KioskState>) => api.put(path, v), ['pos-kiosk-settings']);
  if (q.isPending || menuQ.isPending) return <Loading />;
  if (!q.data || !menuQ.data) return <p role="alert" className="card">{errorText(q.error ?? menuQ.error)} <button type="button" onClick={() => void (q.refetch(), menuQ.refetch())}>{t('Yenile')}</button></p>;
  const saved = q.data, menu = menuQ.data;
  const idleText = idle ?? (saved.idleSeconds == null ? '' : String(saved.idleSeconds));
  const idleSeconds = idleText ? Number(idleText) : null;
  const idleBad = idleSeconds !== null && (idleSeconds < 15 || idleSeconds > 600);
  const wanted: Partial<KioskState> = { ...edit, ...(idle === null ? {} : { idleSeconds }) };
  const body = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k as keyof KioskState] ?? null))) as Partial<KioskState>;
  const s: KioskState = { ...saved, ...edit };
  const set = (patch: Partial<KioskState>) => {
    setNotice('');
    setEdit((e) => ({ ...e, ...patch }));
  };
  const toggleService = () => save.mutate({ outOfService: !saved.outOfService }, { onSuccess: () => setNotice(saved.outOfService ? t('Kiosk yeniden sipariş alıyor.') : '') });
  const categories = categoryRows(menu);
  return <section className="card stack" aria-labelledby="kiosk-settings-title" data-tour="c-qr-kiosk" inert={save.isPending}>
    <div className="row spread">
      <h2 id="kiosk-settings-title">{t('Kiosk ayarları')}</h2>
      <button type="button" onClick={toggleService}>{saved.outOfService ? t('Yeniden aç') : t('Hizmet dışına al')}</button>
    </div>
    <small>{t('Bu şubenin bütün kioskları için geçerlidir; kaydedince hemen geçer. QR menü değişmez.')}</small>
    {saved.outOfService && <p className="card warn" role="status">{t('Kiosk hizmet dışı; sipariş almıyor.')}</p>}
    <div className="grid top">
      <label>{t('Müşteriden numara')}<select value={s.callNumber} onChange={(e) => set({ callNumber: e.target.value as KioskState['callNumber'] })}>
        <option value="OFF">{t('Sorulmaz')}</option><option value="OPTIONAL">{t('Sorulur, boş bırakılabilir')}</option><option value="REQUIRED">{t('Numara zorunlu')}</option></select></label>
      {s.callNumber !== 'OFF' && <label>{t('Numara türü')}<select value={s.callNumberKind} onChange={(e) => set({ callNumberKind: e.target.value as KioskState['callNumberKind'] })}>
        <option value="MARKER">{t('İşaretçi (her numara tek siparişte)')}</option><option value="TABLE">{t('Masa (aynı masadan çok sipariş)')}</option></select></label>}
      <label>{t('Boşta bekleme (sn)')}<input inputMode="numeric" maxLength={3} value={idleText} placeholder="90" aria-invalid={idleBad} onChange={(e) => { setNotice(''); setIdle(e.target.value.replace(/\D/g, '')); }} />
        {idleBad ? <small role="alert">{t('15 ile 600 saniye arasında yazın ya da boş bırakın.')}</small> : <small>{t('Dokunulmazsa sipariş silinir ve başa dönülür.')}</small>}</label>
      {!!priceSources?.length && s.priceSource !== undefined && <label>{t('Kiosktaki fiyat')}<select value={s.priceSource ?? ''} onChange={(e) => set({ priceSource: e.target.value || null })}>
        <option value="">{t('QR menüyle aynı')}</option>{priceSources.map((x) => <option key={x} value={x}>{t(PRICE_SOURCE_LABEL[x] ?? x)}</option>)}</select></label>}
      <label>{t('Kiosk teması')}<select value={s.theme ?? ''} onChange={(e) => set({ theme: e.target.value || null })}><option value="">{t('QR menüyle aynı')}</option><option value="LIGHT">{t('Açık|tema')}</option><option value="DARK">{t('Koyu')}</option>
        <option value="OLIVE">{t('Zeytin')}</option><option value="SEA">{t('Deniz')}</option><option value="SPICE">{t('Baharat')}</option></select></label>
      {members && <label>{t('Üye girişi')}<select value={s.memberLogin ?? 'OFF'} onChange={(e) => set({ memberLogin: e.target.value as KioskState['memberLogin'] })}>
        <option value="OFF">{t('Kapalı')}</option><option value="CARD">{t('Kart koduyla (yalnız kazanır)')}</option><option value="SMS">{t('Telefona gelen kodla')}</option><option value="BOTH">{t('Kart ya da telefonla')}</option></select>
        <small>{t('Sadakat programı etkinse görünür. Telefonla giriş için SMS bağlantısı gerekir.')}</small></label>}
      {members && (s.memberLogin === 'SMS' || s.memberLogin === 'BOTH') && <div className="stack"><label><input type="checkbox" checked={s.memberSpend ?? true} onChange={(e) => set({ memberSpend: e.target.checked })} />{t('Telefonunu doğrulayan üye puanını kioskta kullanabilir')}</label>
        <small>{t('İşletmede sadakat ödeme yöntemi tanımlı olmalıdır.')}</small></div>}
      <div className="stack">
        <label><input type="checkbox" checked={s.color !== null} onChange={(e) => set({ color: e.target.checked ? menuColor : null })} />{t('Kioska özel vurgu rengi')}</label>
        {s.color !== null && <label>{t('Vurgu rengi')}<input type="color" value={s.color} onChange={(e) => set({ color: e.target.value })} /></label>}
      </div>
      {s.tablePlan !== undefined && s.callNumber !== 'OFF' && s.callNumberKind === 'TABLE' && <label><input type="checkbox" checked={s.tablePlan} onChange={(e) => set({ tablePlan: e.target.checked })} />{t('Müşteriye salon planını göster')}</label>}
      <label><input type="checkbox" checked={s.askPlace} onChange={(e) => set({ askPlace: e.target.checked })} />{t('"Burada mı, paket mi" diye sor')}</label>
      {s.askPlace && choices && <label>{t('Personel siparişi')}<select value={s.staffOrderType ?? ''} onChange={(e) => set({ staffOrderType: e.target.value || null })}>
        <option value="">{t('Sorulmaz')}</option>{choices.orderTypes.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <small>{choices.orderTypes.length ? t('Sipariş bu türle kasaya düşer, fiyatı değişmez; indirimi kasada siz verirsiniz.') : t('Önce satış ayarlarında bir sipariş türü ekleyin.')}</small></label>}
      <label><input type="checkbox" checked={s.suggestions} onChange={(e) => set({ suggestions: e.target.checked })} />{t('Ürün önerilerini göster')}</label>
    </div>
    {s.receiptFooter !== undefined && <label>{t('Fişin altındaki yazı')}<textarea maxLength={300} rows={2} value={s.receiptFooter ?? ''} onChange={(e) => set({ receiptFooter: e.target.value || null })} />
      <small>{t('Yalnız kiosk siparişinin fişinde basılır. Boşsa şubenin fiş yazısı kalır.')}</small></label>}
    {choices && s.menuIds && (!!choices.menus.length || !!s.menuIds.length) && <PickList legend={t('Kiosk menüsü')} hint={t('Sırayla, saati uygun olan ilk menü gösterilir. Boşsa ya da hiçbiri açık değilse bütün menü görünür.')} add={t('Menü ekle')} limit={10}
      value={s.menuIds} onChange={(menuIds) => set({ menuIds })} options={[{ label: t('Menüler'), rows: choices.menus.map((m) => ({ key: m.id, name: m.name })) }]} />}
    <PickList legend={t('Ana sayfa')} hint={t('Müşteri önce bunları görür; en çok 9 kategori ya da ürün. Boşsa menü doğrudan açılır.')} add={t('Ana sayfaya ekle')} limit={HOME_LIMIT}
      value={s.home.map(keyOf)} onChange={(keys) => set({ home: keys.map((k) => ({ kind: k.slice(0, k.indexOf(':')) as HomeRef['kind'], id: k.slice(k.indexOf(':') + 1) })) })}
      options={[{ label: t('Kategoriler'), rows: categories.map((c) => ({ ...c, key: 'CATEGORY:' + c.key })) }, { label: t('Ürünler'), rows: menu.items.filter((i) => !i.archived).map((i) => ({ key: 'ITEM:' + i.id, name: i.name })) }]} />
    <PickList legend={t('Kategori sırası')} hint={t('Kioska özel sıra. Eklenmeyen kategoriler bunlardan sonra gelir.')} add={t('Sıraya kategori ekle')} limit={200}
      value={s.categoryIds} onChange={(categoryIds) => set({ categoryIds })} options={[{ label: t('Kategoriler'), rows: categories }]} />
    {!!save.error && <p className="card warn" role="alert">{errorText(save.error)}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="row"><button type="button" className="go" disabled={idleBad || !Object.keys(body).length} onClick={() => save.mutate(body, {
      onSuccess: () => { setEdit({}); setIdle(null); setNotice(t('Kiosk ayarları kaydedildi.')); },
    })}>{t('Kiosk ayarlarını kaydet')}</button></div>
  </section>;
}

type Surface = 'QR' | 'KIOSK' | 'APP';
type Counter = { surfaces: Surface[]; categoryIds: string[]; minimum: number };
const SURFACES: Surface[] = ['QR', 'KIOSK', 'APP'];

export function SalesCounterSettings({ branchId, businessId }: { branchId: string; businessId: string }) {
  const path = `/pos/delivery/${branchId}/sales-counter`;
  const q = useAccountQuery<Counter>('pos-sales-counter', path, true, [branchId]);
  const menuQ = usePosMenu(businessId);
  const [edit, setEdit] = useState<Partial<Omit<Counter, 'minimum'> & { minimum: string }>>({});
  const save = useAccountMutation((api, v: Partial<Counter>) => api.put(path, v), ['pos-sales-counter']);
  if (q.isPending || menuQ.isPending) return <Loading />;
  if (!q.data || !menuQ.data) return <p role="alert" className="card">{errorText(q.error ?? menuQ.error)}</p>;
  const saved = q.data;
  const surfaces = edit.surfaces ?? saved.surfaces, categoryIds = edit.categoryIds ?? saved.categoryIds, text = edit.minimum ?? String(saved.minimum);
  const minimum = Number(text);
  const bad = !text || minimum < 1 || minimum > 10_000;
  const next: Counter = { surfaces, categoryIds, minimum };
  const body = Object.fromEntries((Object.keys(edit) as (keyof Counter)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(saved[k])).map((k) => [k, next[k]])) as Partial<Counter>;
  const label: Record<Surface, string> = { QR: t('QR menü'), KIOSK: t('Kiosk'), APP: t('Uygulama') };
  const set = (patch: typeof edit) => { save.reset(); setEdit((e) => ({ ...e, ...patch })); };
  return <section className="card stack" aria-labelledby="sales-counter-title" inert={save.isPending}>
    <h2 id="sales-counter-title">{t('Bugün satılan sayacı')}</h2>
    <small>{t('Üründe "Bugün 37 adet satıldı" yazar. Sayı şubenin gerçek satışıdır, elle değiştirilemez.')}</small>
    <div className="row" role="group" aria-label={t('Sayacın göründüğü menüler')}>{SURFACES.map((x) => <label key={x}><input type="checkbox" checked={surfaces.includes(x)}
      onChange={(e) => set({ surfaces: SURFACES.filter((y) => (y === x ? e.target.checked : surfaces.includes(y))) })} />{label[x]}</label>)}</div>
    {!!surfaces.length && <>
      <div className="grid"><label>{t('En az adet')}<input inputMode="numeric" maxLength={5} value={text} aria-invalid={bad} onChange={(e) => set({ minimum: e.target.value.replace(/\D/g, '') })} />
        <small role={bad ? 'alert' : undefined}>{bad ? t('1 ile 10.000 arasında yazın.') : t('Bundan az satılan üründe sayı görünmez.')}</small></label></div>
      <PickList legend={t('Kategoriler')} hint={t('Seçilen kategoriler alt kategorileriyle sayılır. Boşsa bütün ürünlerde görünür.')} add={t('Kategori ekle')} limit={200}
        value={categoryIds} onChange={(v) => set({ categoryIds: v })} options={[{ label: t('Kategoriler'), rows: categoryRows(menuQ.data) }]} />
    </>}
    {!!save.error && <p className="card warn" role="alert">{errorText(save.error)}</p>}
    {save.isSuccess && <p role="status">{t('Kaydedildi.')}</p>}
    <div className="row"><button type="button" className="go" disabled={bad || !Object.keys(body).length} onClick={() => save.mutate(body, { onSuccess: () => setEdit({}) })}>{t('Sayacı kaydet')}</button></div>
  </section>;
}
