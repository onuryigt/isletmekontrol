/**
 * QR menü içeriği taslakta düzenlenir, tek düğmeyle yayımlanır ve son yayın
 * geri alınır (docs/sozlesme/qr-menu-taslagi.md, qr-menu-icerigi.md). Taslak
 * misafire, siparişe ve kioska geçmez.
 */
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { type ReactNode, useState, useRef } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, errorText, Loading } from '../../../components/common';
import { API_BASE } from '../../../config';
import { t } from '../../../i18n';
import { fmtDateTime, fmtPct } from '../../../lib/format';
import { languageName } from '../../../lib/itemInfo';
import { categoryPath } from '../../../lib/menuTree';
import type { MenuAdmin, MenuItem } from '../../../lib/pos';
import { parsePercent } from '../../../lib/posCatalog';
import { usePosMenu } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { searchKey } from '../../../lib/searchKey';
import { UserError } from '../../../lib/userError';
import { useSortable } from '../../panel/pos/Sortable';
import { blankRow, changeText, type MenuContent, type MenuDraftState, newRanks, PRICE_SOURCE_LABEL } from './draftContent';
import { GuestMenu, type Menu } from './MobileMenu';
import { ProductHours } from './ProductHours';
import type { ChannelContent, Panel, QrProduct } from './types';
import { WideCrop } from './WideCrop';

type Upload = (file: File) => Promise<string>;
const KEY = 'pos-qr-draft';
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function MenuDraft({ p, branchId, businessId, upload, onPublished }: { p: Panel; branchId: string; businessId: string; upload: Upload; onPublished(): void }) {
  const base = `/pos/delivery/${branchId}/qr-menu/draft`;
  const q = useAccountQuery<MenuDraftState>(KEY, base, true, [branchId]);
  const menuQ = usePosMenu(businessId);
  // Kaydedilmemiş değişiklik, başladığı taslağın sürümüyle durur; arada değişen taslağın üstüne sessizce yazılmaz.
  const [edit, setEdit] = useState<{ content: MenuContent; revision: number | null } | null>(null);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<{ menu: Menu; channel: 'QR' | 'APP' } | null>(null);
  const [ask, setAsk] = useState<'publish' | 'force' | 'discard' | { undo: string; force?: boolean } | null>(null);

  const request = useAccountMutation(async (api, v: { do: 'save' | 'publish' | 'discard' | 'undo' | 'preview'; force?: boolean; id?: string; channel?: 'QR' | 'APP' }) => {
    let revision = q.data?.draft?.revision ?? null;
    if (edit && v.do !== 'discard' && v.do !== 'undo') {
      const saved = await api.put<{ revision: number }>(base, { revision: edit.revision, content: edit.content });
      revision = saved.revision;
      // Ardından gelen adım kalırsa da ekran kaydedilen taslağı bilsin.
      await q.refetch();
      setEdit(null);
    }
    if (v.do === 'publish') await api.post(`${base}/publish`, { revision, ...(v.force ? { force: true } : {}) });
    if (v.do === 'undo') await api.post(`${base}/undo`, { id: v.id, ...(v.force ? { force: true } : {}) });
    if (v.do === 'discard') await api.delete(base);
    if (v.do === 'preview') return api.get<Menu>(`${base}/preview?channel=${v.channel}`);
    return null;
  }, [KEY]);
  // Çift dokunuşta düğme henüz kilitlenmemiş olabilir; ikinci istek hiç gitmez.
  const busy = useRef(false);
  const run = { ...request, mutate: ((v, o) => {
    if (busy.current) return;
    busy.current = true;
    request.mutate(v, { ...o, onSettled: () => { busy.current = false; } });
  }) as typeof request.mutate };

  if (q.isPending || menuQ.isPending) return <Loading />;
  if (!q.data || !menuQ.data) return <p role="alert" className="card">{errorText(q.error ?? menuQ.error)} <button type="button" onClick={() => void (q.refetch(), menuQ.refetch())}>{t('Yenile')}</button></p>;
  const { live, draft, history } = q.data;
  const content = edit?.content ?? draft?.content ?? live;
  const set = (patch: Partial<MenuContent>) => {
    setNotice('');
    setEdit((e) => ({ content: { ...(e?.content ?? draft?.content ?? live), ...patch }, revision: e ? e.revision : (draft?.revision ?? null) }));
  };
  const done = (text: string) => {
    setAsk(null);
    setNotice(text);
  };
  const publish = (force: boolean) =>
    run.mutate({ do: 'publish', force }, {
      onSuccess: () => {
        done(t('Menü yayımlandı. Misafirler yeni hâlini görüyor.'));
        onPublished();
      },
      onError: (e) => setAsk(codeOf(e) === 'QR_MENU_CHANGED' ? 'force' : null),
    });
  const undo = (id: string, force?: boolean) =>
    run.mutate({ do: 'undo', id, force }, {
      onSuccess: () => {
        done(t('Son yayın geri alındı. Geri alınan içerik taslakta duruyor.'));
        onPublished();
      },
      onError: (e) => setAsk(codeOf(e) === 'QR_MENU_CHANGED' ? { undo: id, force: true } : null),
    });
  const openPreview = (channel: 'QR' | 'APP') => run.mutate({ do: 'preview', channel }, { onSuccess: (menu) => setPreview({ menu: menu as Menu, channel }) });
  const conflict = codeOf(run.error) === 'QR_DRAFT_CHANGED';
  const changes = draft ? changeText(draft.changes) : '';

  return (
    <section className="card stack" aria-labelledby="qr-draft-title" inert={run.isPending}>
      <div className="row spread">
        <h2 id="qr-draft-title">{t('Menü içeriği')}</h2>
        <span className="tag">{edit ? t('Kaydedilmemiş değişiklik var') : changes ? t('Taslak yayımlanmadı') : t('Yayındaki menüyle aynı')}</span>
      </div>
      <small>{t('Değişiklikler taslakta birikir; Yayımla deyince QR menü, uygulama ve kiosk birlikte değişir. Fiyat ve ürün adı satış kataloğundan gelir.')}</small>
      {draft && !!changes && <p>{t('Taslakta değişen: {liste}', { liste: changes })} <small>{fmtDateTime(draft.updatedAt)}{draft.updatedByName ? ` · ${draft.updatedByName}` : ''}</small></p>}
      {draft?.stale && <p className="card warn" role="alert">{t('Taslak açıldıktan sonra yayındaki menü değişti. Yayımlarsanız o değişikliğin yerine taslak geçer.')}</p>}
      {notice && <p role="status">{notice}</p>}
      {!!run.error && !ask && <p className="card warn" role="alert">{errorText(run.error)}{conflict && <> <button type="button" onClick={() => { setEdit(null); run.reset(); void q.refetch(); }}>{t('Değişikliğimi bırak, son taslağı aç')}</button></>}</p>}

      <Look content={content} p={p} set={set} upload={upload} />
      <Products content={content} p={p} menu={menuQ.data} set={set} upload={upload} />

      <div className="row" data-tour="c-qr-kaydet">
        <button type="button" className="go" disabled={!edit && !changes} onClick={() => setAsk('publish')}>{t('Yayımla')}</button>
        <button type="button" disabled={!edit} onClick={() => run.mutate({ do: 'save' }, { onSuccess: () => done(t('Taslak kaydedildi; misafirler henüz görmüyor.')) })}>{t('Taslağı kaydet')}</button>
        <button type="button" onClick={() => openPreview('QR')}>{t('Ön izle')}</button>
        {(edit || draft) && <button type="button" onClick={() => setAsk('discard')}>{t('Taslağı sil')}</button>}
      </div>

      {history.length > 0 && <details><summary>{t('Yayın geçmişi')}</summary>
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>{history.map((h) => <li key={h.id} className="row spread">
          <span>{fmtDateTime(h.publishedAt)}{h.publishedByName ? ` · ${h.publishedByName}` : ''}{h.undoneAt ? ` · ${t('Geri alındı: {ad}', { ad: h.undoneByName ?? fmtDateTime(h.undoneAt) })}` : ''}</span>
          {h.canUndo && <button type="button" onClick={() => setAsk({ undo: h.id })}>{t('Bu yayını geri al')}</button>}
        </li>)}</ul>
      </details>}

      <ConfirmDialog
        open={ask === 'publish' || ask === 'force'}
        title={t('Menüyü yayımla')}
        text={ask === 'force' || draft?.stale ? t('Yayındaki menü bu arada değişti. Devam ederseniz o değişikliğin yerine taslak geçer. Son yayını geri alabilirsiniz.') : t('Taslaktaki içerik misafirlere hemen görünür. Son yayını geri alabilirsiniz.')}
        confirmLabel={t('Yayımla')}
        busy={run.isPending}
        onConfirm={() => publish(ask === 'force' || !!draft?.stale)}
        onClose={() => setAsk(null)}
      />
      <ConfirmDialog
        open={ask === 'discard'}
        title={t('Taslağı sil')}
        text={t('Yayımlanmamış bütün değişiklikler silinir. Yayındaki menü değişmez.')}
        confirmLabel={t('Taslağı sil')}
        danger
        busy={run.isPending}
        onConfirm={() => {
          const drop = () => { setEdit(null); done(t('Taslak silindi.')); };
          if (draft) run.mutate({ do: 'discard' }, { onSuccess: drop, onError: () => setAsk(null) });
          else drop();
        }}
        onClose={() => setAsk(null)}
      />
      <ConfirmDialog
        open={!!ask && typeof ask === 'object'}
        title={t('Yayını geri al')}
        text={ask && typeof ask === 'object' && ask.force ? t('Bu yayından sonra menü yeniden değişti. Devam ederseniz o değişiklik de silinir.') : t('Menü bu yayından önceki hâline döner. Sipariş alma gibi ayarlar değişmez.')}
        confirmLabel={t('Geri al')}
        busy={run.isPending}
        onConfirm={() => ask && typeof ask === 'object' && undo(ask.undo, ask.force)}
        onClose={() => setAsk(null)}
      />
      {preview && <Preview {...preview} busy={run.isPending} onChannel={openPreview} onClose={() => setPreview(null)} />}
    </section>
  );
}

/** Misafir ekranının taslakla hâli; sipariş ve çağrı gönderilmez. */
function Preview({ menu, channel, busy, onChannel, onClose }: { menu: Menu; channel: 'QR' | 'APP'; busy: boolean; onChannel(c: 'QR' | 'APP'): void; onClose(): void }) {
  const [api] = useState(() => ({
    get: () => Promise.reject(new UserError(t('Ön izlemede sipariş ve çağrı gönderilmez.'))),
    post: () => Promise.reject(new UserError(t('Ön izlemede sipariş ve çağrı gönderilmez.'))),
  }));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="qr-preview-title">
      <DialogTitle id="qr-preview-title">{t('Taslağın ön izlemesi')}</DialogTitle>
      <DialogContent>
        <div className="p7 stack">
          <div className="row spread">
            <div className="row" role="group" aria-label={t('Menü')}>
              {(['QR', 'APP'] as const).map((c) => <button key={c} type="button" aria-pressed={channel === c} disabled={busy} onClick={() => onChannel(c)}>{c === 'QR' ? t('QR menü') : t('Uygulama')}</button>)}
            </div>
            <button type="button" onClick={onClose}>{t('Kapat')}</button>
          </div>
        </div>
        <GuestMenu key={channel} menu={menu} api={api} />
      </DialogContent>
    </Dialog>
  );
}

function Look({ content: c, p, set, upload }: { content: MenuContent; p: Panel; set(patch: Partial<MenuContent>): void; upload: Upload }) {
  const slides = c.slides ?? [];
  const link = (key: 'instagram' | 'facebook' | 'website' | 'social' | 'reviews', label: string) => {
    const bad = !!c[key] && !/^https:\/\/\S+$/.test(c[key]!);
    return <label>{label}<input type="url" inputMode="url" maxLength={400} value={c[key] ?? ''} aria-invalid={bad} onChange={(e) => set({ [key]: e.target.value.trim() })} />{bad && <small role="alert">{t('Adres https:// ile başlamalı.')}</small>}</label>;
  };
  return <>
    <details open><summary>{t('Görünüm ve fiyat')}</summary>
      <div className="grid top">
        <label>{t('Tema')}<select value={c.theme} onChange={(e) => set({ theme: e.target.value })}><option value="LIGHT">{t('Açık|tema')}</option><option value="DARK">{t('Koyu')}</option>
          <option value="OLIVE">{t('Zeytin')}</option><option value="SEA">{t('Deniz')}</option><option value="SPICE">{t('Baharat')}</option></select></label>
        <label>{t('Vurgu rengi')}<input type="color" value={c.color} onChange={(e) => set({ color: e.target.value })} /></label>
        {!!p.priceSources?.length && <label>{t('Fiyat kaynağı')}<select value={c.priceSource ?? 'QR_ORDER'} onChange={(e) => set({ priceSource: e.target.value === 'QR_ORDER' ? null : e.target.value })}>
          {p.priceSources.map((s) => <option key={s} value={s}>{t(PRICE_SOURCE_LABEL[s] ?? s)}</option>)}</select></label>}
        <label><input type="checkbox" checked={c.showRequestPrice} onChange={(e) => set({ showRequestPrice: e.target.checked })} />{t('Fiyatları göster')}</label>
        <label><input type="checkbox" checked={c.suggestions !== false} onChange={(e) => set({ suggestions: e.target.checked })} />{t('Ürün önerilerini göster')}</label>
        {p.acceptsForeignPrices && <label><input type="checkbox" checked={!!c.foreignPrices} disabled={!c.showRequestPrice} onChange={(e) => set({ foreignPrices: e.target.checked })} />{t('Misafir fiyatın döviz karşılığını görebilsin')}</label>}
        <ImageField label={t('Logo')} value={c.logo} p={p} upload={upload} onChange={(logo) => set({ logo })} />
        <ImageField label={t('Kapak')} value={c.cover} p={p} upload={upload} onChange={(cover) => set({ cover })} />
      </div>
      {p.acceptsForeignPrices && c.foreignPrices && <small>{t('Karşılık, kasadaki döviz kurlarından yaklaşık hesaplanır; kur girilmemişse görünmez. Sipariş ve ödeme işletmenin para biriminde kalır.')}</small>}
      {!!p.priceSources?.length && <small>{t('Seçilen kanala fiyat yazılmamış ürün şube fiyatından satılır.')}</small>}
    </details>
    <details><summary>{t('Bağlantılar ve Wi-Fi')}</summary>
      <div className="grid top">
        {link('instagram', t('Instagram'))}{link('facebook', t('Facebook'))}{link('website', t('Web sitesi'))}{link('social', t('Sosyal bağlantı'))}{link('reviews', t('Google yorum bağlantısı'))}
        <label>{t('Konuk Wi-Fi bilgileri')}<input maxLength={120} value={c.wifi} onChange={(e) => set({ wifi: e.target.value })} /></label>
        <label><input type="checkbox" checked={!!c.wifiQr} onChange={(e) => set({ wifiQr: e.target.checked })} />{t('Wi-Fi karekodunu menüde göster')}</label>
      </div>
      <small>{t('Wi-Fi karekodu şubenin Yazdırma ayarlarındaki Wi-Fi ağlarından üretilir; ağ adı ve şifre menüde herkese görünür.')}</small>
    </details>
    <details id="kiosk" open={location.hash === '#kiosk'}><summary>{t('Kiosk slaytları')} · {slides.length} / 12</summary>
      <p>{t('Boştayken görseller 6 saniyede bir değişir. En çok 2 MB, JPEG, PNG veya WebP.')}</p>
      {slides.map((url, i) => <div key={url + i} className="row">
        <img alt={t('Slayt {n}', { n: i + 1 })} className="photo" src={API_BASE + url} />
        <button type="button" disabled={!i} onClick={() => set({ slides: [...slides.slice(0, i - 1), url, slides[i - 1], ...slides.slice(i + 1)] })}>{t('Öne al')}</button>
        <button type="button" onClick={() => set({ slides: slides.filter((_, j) => j !== i) })}>{t('Kaldır')}</button>
      </div>)}
      {slides.length < 12 && <FileButton label={t('Slayt')} upload={upload} onDone={(url) => set({ slides: [...slides, url] })} />}
    </details>
  </>;
}

function FileButton({ label, upload, onDone, crop }: { label: string; upload: Upload; onDone(url: string): void; /** Yüklemeden önce 7:2 kırptırır. */ crop?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cropping, setCropping] = useState<File | null>(null);
  const send = async (file: File) => {
    setCropping(null);
    setBusy(true);
    setError('');
    try { onDone(await upload(file)); } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return <>
    <label>{t('{ad} yükle', { ad: label })}<input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={(e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setError('');
      if (crop) setCropping(file);
      else void send(file);
    }} />{busy && <small role="status">{t('Yükleniyor')}</small>}{error && <small role="alert">{error}</small>}</label>
    {cropping && <WideCrop file={cropping} onDone={(file) => void send(file)} onClose={() => setCropping(null)} />}
  </>;
}

function ImageField({ label, value, p, upload, onChange, empty = t('Görsel yok'), wide }: { wide?: boolean; label: string; value: string; p: Panel; upload: Upload; onChange(url: string): void; empty?: string }) {
  return <div className="stack">
    <label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{empty}</option>
      {value && !p.items.some((i) => i.imageUrl === value) && <option value={value}>{t('Yüklenen görsel')}</option>}
      {p.items.filter((i) => i.imageUrl).map((i) => <option value={i.imageUrl} key={i.id}>{i.name}</option>)}</select></label>
    <FileButton label={label} upload={upload} onDone={onChange} crop={wide} />
    {value && <img className={wide ? 'wide-photo' : 'photo'} src={API_BASE + value} alt={label} />}
    {wide && <small>{t('Ürün kartının üstünde boydan boya görünür. Yüklerken görünecek bölümü siz seçersiniz; en iyi sonuç için en az 1050 piksel genişlikte görsel kullanın.')}</small>}
  </div>;
}

type Row = { item: MenuItem; row: QrProduct; saved: boolean };

function Products({ content, p, menu, set, upload }: { content: MenuContent; p: Panel; menu: MenuAdmin; set(patch: Partial<MenuContent>): void; upload: Upload }) {
  const [search, setSearch] = useState('');
  /** Boş: bütün menülerin ortak sırası. */
  const [channel, setChannel] = useState('');
  // Ayrı sıra bütün ürünlere satır yazar; sunucu bir menüde en çok 1000 satır alır.
  const channels = p.channelRank && p.items.length <= 1000 ? (p.contentChannels ?? []) : [];
  const rankOf = (row: QrProduct) => (channel ? row.channels?.[channel]?.rank : null) ?? row.rank;
  const own = new Map(content.products.map((r) => [r.itemId, r]));
  const sellable = new Set(p.items.map((i) => i.id));
  const rows: Row[] = menu.items.filter((i) => sellable.has(i.id)).map((item) => ({ item, row: own.get(item.id) ?? blankRow(item.id, item.sortOrder), saved: own.has(item.id) })).sort((a, b) => rankOf(a.row) - rankOf(b.row));
  const sections = new Map<string, Row[]>();
  for (const r of rows) sections.set(r.item.menuCategoryId ?? '', [...(sections.get(r.item.menuCategoryId ?? '') ?? []), r]);
  const write = (changed: Map<string, QrProduct>) => set({ products: [...content.products.map((r) => changed.get(r.itemId) ?? r), ...[...changed.values()].filter((r) => !own.has(r.itemId))] });
  /** Bütün menünün yeni sırası; yalnız numarası değişen satır yazılır. */
  const reorder = (order: string[]) => {
    // Menünün kendi sırası bütün ürünlere yazılır; sonradan değişen ortak sıra araya karışmaz.
    if (channel) {
      const at = new Map(order.map((id, i) => [id, i]));
      write(new Map(rows.map((r) => [r.item.id, { ...r.row, channels: { ...r.row.channels, [channel]: { ...r.row.channels?.[channel], rank: at.get(r.item.id)! } } }])));
      return;
    }
    const ranks = newRanks(rows.map((r) => ({ id: r.item.id, rank: r.row.rank })), order);
    write(new Map(rows.filter((r) => ranks.has(r.item.id)).map((r) => [r.item.id, { ...r.row, rank: ranks.get(r.item.id)! }])));
  };
  const ranked = !!channel && content.products.some((r) => r.channels?.[channel]?.rank != null);
  const shared = () => write(new Map(content.products.filter((r) => r.channels?.[channel]?.rank != null).map((r) => {
    const { rank: _rank, ...rest } = r.channels![channel]!;
    return [r.itemId, { ...r, channels: { ...r.channels, [channel]: rest } }];
  })));
  const keys = [...sections.keys()];
  const orderSections = (next: string[]) => reorder(next.flatMap((k) => sections.get(k)!.map((r) => r.item.id)));
  const nameOf = (key: string) => (menu.categories.some((c) => c.id === key) ? categoryPath(menu.categories, key) : t('Kategorisiz'));
  const q = searchKey(search);
  const hidden = rows.filter((r) => r.row.hidden).length;
  return <details open data-tour="c-qr-urunler"><summary>{t('Ürünler')} · {rows.length}{hidden ? ` · ${t('{adet} gizli', { adet: hidden })}` : ''}</summary>
    <div className="stack">
      <small>{t('Tutamaçtan sürükleyerek sıralayın. Kategoriler ilk ürünlerinin sırasıyla dizilir.')}</small>
      {channels.length > 0 && <div className="row">
        <label>{t('Sıralanan menü')}<select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">{t('Bütün menüler')}</option>{channels.map((c) => <option key={c} value={c}>{CHANNEL_LABEL(c)}</option>)}</select></label>
        {ranked && <button type="button" onClick={shared}>{t('Ortak sıraya dön')}</button>}
      </div>}
      {!!channel && <small role="status">{ranked ? t('{menu} kendi sırasıyla görünür; ortak sıra değişince etkilenmez.', { menu: CHANNEL_LABEL(channel) }) : t('{menu} ortak sırayı izliyor. Sıralayınca yalnız bu menüde değişir.', { menu: CHANNEL_LABEL(channel) })}</small>}
      <label>{t('Ürün ara')}<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {!q && keys.length > 1 && <details><summary>{t('Kategori sırası')}</summary><SortedCategories rows={keys.map((id) => ({ id, name: nameOf(id) }))} onOrder={orderSections} /></details>}
      {keys.map((key, at) => {
        const all = sections.get(key)!;
        const list = q ? all.filter((r) => searchKey(r.item.name).includes(q)) : all;
        if (!list.length) return null;
        const category = menu.categories.find((c) => c.id === key);
        const move = (to: number) => {
          const next = [...keys];
          next.splice(to, 0, ...next.splice(at, 1));
          orderSections(next);
        };
        const name = nameOf(key);
        return <section key={key} className="stack" aria-label={name}>
          <div className="row spread"><h3>{name}{category?.showOnQr === false ? <small> · {t('Kategori QR menüde gizli')}</small> : null}</h3>
            {!q && <div className="row">
              <button type="button" disabled={!at} aria-label={t('{ad} kategorisini yukarı taşı', { ad: name })} onClick={() => move(at - 1)}>↑</button>
              <button type="button" disabled={at === keys.length - 1} aria-label={t('{ad} kategorisini aşağı taşı', { ad: name })} onClick={() => move(at + 1)}>↓</button>
            </div>}
          </div>
          <SortedProducts rows={list} fixed={!!q} p={p} languages={menu.contentLanguages ?? []} upload={upload} onRow={(r) => write(new Map([[r.itemId, r]]))}
            onOrder={(ids) => reorder(keys.flatMap((k) => (k === key ? ids : sections.get(k)!.map((r) => r.item.id))))} />
        </section>;
      })}
      {q && !rows.some((r) => searchKey(r.item.name).includes(q)) && <p>{t('Aramaya uyan ürün yok.')}</p>}
    </div>
  </details>;
}

/** Ürünleriyle birlikte taşınır; uzun bölümler yerine kısa listede sürüklenir. */
function SortedCategories({ rows, onOrder }: { rows: { id: string; name: string }[]; onOrder(ids: string[]): void }) {
  const sort = useSortable({ items: rows, getId: (r) => r.id, getLabel: (r) => r.name, onReorder: onOrder });
  return <>{sort.live}<ul aria-label={t('Kategori sırası')} style={{ listStyle: 'none', padding: 0, margin: 0 }}>{sort.ordered.map((r) => <li key={r.id} className="row rule" {...sort.rowProps(r)}>
    {sort.handle(r)}<span style={{ flex: 1, minWidth: 0 }}>{r.name}</span>
  </li>)}</ul></>;
}

function SortedProducts({ rows, fixed, p, languages, upload, onRow, onOrder }: { rows: Row[]; fixed: boolean; p: Panel; languages: string[]; upload: Upload; onRow(r: QrProduct): void; onOrder(ids: string[]): void }) {
  const sort = useSortable<Row>({ items: rows, getId: (r) => r.item.id, getLabel: (r) => r.item.name, onReorder: onOrder, disabled: fixed });
  return <>{sort.live}<ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{sort.ordered.map((r) => <li key={r.item.id} className="rule" aria-label={r.item.name} {...sort.rowProps(r)}>
    <ProductRow {...r} handle={sort.handle(r)} p={p} languages={languages} upload={upload} onChange={onRow} />
  </li>)}</ul></>;
}

const CHANNEL_LABEL = (c: string) => (c === 'QR' ? t('QR menü') : c === 'APP' ? t('Uygulama') : t('Kiosk'));

function ProductRow({ item, row, handle, p, languages, upload, onChange }: Row & { handle: ReactNode; p: Panel; languages: string[]; upload: Upload; onChange(r: QrProduct): void }) {
  const set = (patch: Partial<QrProduct>) => onChange({ ...row, ...patch });
  const prep = row.prepMinutes ?? null;
  return <>
    <div className="row">
      {handle}
      <strong style={{ flex: '1 1 140px', minWidth: 0 }}>{item.name}{row.tag && <> <span className="tag">{row.tag}</span></>}</strong>
      <label><input type="checkbox" checked={!row.hidden} aria-label={t('{ad}: QR menüde göster', { ad: item.name })} onChange={(e) => set({ hidden: !e.target.checked })} />{t('QR menüde')}</label>
      <select value={row.showOnApp == null ? '' : row.showOnApp ? '1' : '0'} aria-label={t('{ad}: uygulamada', { ad: item.name })} onChange={(e) => set({ showOnApp: e.target.value === '' ? null : e.target.value === '1' })}>
        <option value="">{t('Uygulama: QR menüyle aynı')}</option><option value="1">{t('Uygulama: göster')}</option><option value="0">{t('Uygulama: gizle')}</option>
      </select>
    </div>
    <details><summary>{t('{ad}: ayrıntılar', { ad: item.name })}</summary>
      <div className="stack">
        <div className="grid top">
          <label>{t('Ürün etiketi')}<input maxLength={48} value={row.tag ?? ''} onChange={(e) => set({ tag: e.target.value })} /></label>
          <label>{t('Açıklama')}<input maxLength={300} value={row.description} placeholder={item.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></label>
          <label>{t('Alerjenler')}<input maxLength={160} value={row.allergens} onChange={(e) => set({ allergens: e.target.value })} /></label>
          <label>{t('Kalori')}<input type="number" min={0} max={50000} value={row.calories ?? ''} onChange={(e) => set({ calories: e.target.value ? Number(e.target.value) : undefined })} /></label>
          <label>{t('Hazırlama süresi (dakika)')}<input type="number" min={1} max={600} value={prep ?? ''} placeholder={item.prepMinutes ? String(item.prepMinutes) : ''} onChange={(e) => set({ prepMinutes: e.target.value ? Number(e.target.value) : null })} /></label>
        </div>
        <small>{t('Boş bırakılan alan satış kataloğundaki değeri gösterir.')}</small>
        {p.acceptsWideImage && <ImageField label={t('Geniş görsel')} value={row.wideImageUrl ?? ''} p={p} upload={upload} wide onChange={(url) => set({ wideImageUrl: url || null })} />}
        <ProductHours row={row} update={onChange} name={item.name} />
        {(p.contentChannels ?? []).map((c) => <ChannelFields key={c} channel={c} item={item} value={row.channels?.[c]} p={p} languages={languages} upload={upload} onChange={(v) => set({ channels: { ...row.channels, [c]: v } })} />)}
      </div>
    </details>
  </>;
}

/** Bir menüde görünen ad, çevirileri ve görsel; adisyon ve mutfak ürünün asıl adını kullanır. */
function ChannelFields({ channel, item, value, p, languages, upload, onChange }: { channel: string; item: MenuItem; value: ChannelContent | null | undefined; p: Panel; languages: string[]; upload: Upload; onChange(v: ChannelContent): void }) {
  const v = value ?? {};
  const label = CHANNEL_LABEL(channel);
  const aria = (field: string) => t('{ad}, {menu}: {alan}', { ad: item.name, menu: label, alan: field });
  return <details><summary>{t('{menu} için ayrı ad ve görsel', { menu: label })}{v.name ? ` · ${v.name}` : ''}</summary>
    <div className="stack">
      <div className="grid top">
        <label>{t('Görünen ad')}<input maxLength={120} value={v.name ?? ''} placeholder={item.name} aria-label={aria(t('Görünen ad'))} onChange={(e) => onChange({ ...v, name: e.target.value })} /></label>
        <ImageField label={t('Görsel')} value={v.imageUrl ?? ''} empty={t('Ürünün görseli')} p={p} upload={upload} onChange={(imageUrl) => onChange({ ...v, imageUrl })} />
      </div>
      {!!v.name && <div className="grid top">{languages.map((l) => <label key={l}>{languageName(l)}<input lang={l} maxLength={120} value={v.names?.[l] ?? ''} aria-label={aria(languageName(l))} onChange={(e) => onChange({ ...v, names: { ...v.names, [l]: e.target.value } })} /></label>)}</div>}
      <small>{t('Yalnız bu menüde görünür. Adisyon, mutfak ve raporlar ürünün asıl adını kullanır.')}</small>
    </div>
  </details>;
}

interface AppDiscount { target: string; percentBp: number }
interface AppSettings { pickup: boolean; hideImages: boolean; priceSource: string | null; /** Yalnız yanıtta varsa gösterilir. */ discounts?: AppDiscount[] }

/** Uygulamadan verilen gel-al siparişinde geçen indirim: ürün ya da kategori başına yüzde. */
function AppDiscounts({ businessId, value, busy, onChange }: { businessId: string; value: AppDiscount[]; busy: boolean; onChange(v: { target: string; percentBp: number | null }, done?: () => void): void }) {
  const { data: menu } = usePosMenu(businessId);
  const [target, setTarget] = useState('');
  const [rate, setRate] = useState('');
  if (!menu) return null;
  const categories = menu.categories.filter((c) => !c.archived).map((c) => ({ target: 'category:' + c.id, name: categoryPath(menu.categories, c.id) }));
  const items = menu.items.filter((i) => i.active && !i.archived).map((i) => ({ target: 'item:' + i.id, name: i.name }));
  const names = new Map([...categories, ...items].map((x) => [x.target, x.name]));
  const nameOf = (id: string) => names.get(id) ?? t('Artık satılmıyor');
  const percent = parsePercent(rate);
  const bad = !!rate && (percent === null || percent < 0 || percent > 90);
  const options = (rows: typeof items) => rows.map((x) => <option key={x.target} value={x.target}>{x.name}</option>);
  const add = () => onChange({ target, percentBp: Math.round(percent! * 100) }, () => { setTarget(''); setRate(''); });
  return <fieldset className="card stack">
    <legend>{t('Uygulamadan gel-al indirimi')}</legend>
    <small>{t('Yalnız uygulamadan verilen gel-al siparişinde geçer; masadan verilen sipariş QR menü fiyatıyla kalır. Menüde normal fiyat üstü çizili yazar. Ürüne verilen oran kategorininkinin yerine geçer, 0 yazılan ürün indirimsiz kalır.')}</small>
    {!!value.length && <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{value.map((r) => <li key={r.target} className="row rule">
      <span style={{ flex: 1, minWidth: 0 }}>{nameOf(r.target)}</span><strong>{fmtPct(r.percentBp / 100, 2)}</strong>
      <button type="button" aria-label={t('{ad}: kaldır', { ad: nameOf(r.target) })} onClick={() => onChange({ target: r.target, percentBp: null })}>{t('Kaldır')}</button>
    </li>)}</ul>}
    <div className="grid top">
      <label>{t('Ürün ya da kategori')}<select value={target} onChange={(e) => setTarget(e.target.value)}>
        <option value="">{t('Seçin')}</option><optgroup label={t('Kategoriler')}>{options(categories)}</optgroup><optgroup label={t('Ürünler')}>{options(items)}</optgroup></select></label>
      <label>{t('İndirim (%)')}<input inputMode="decimal" maxLength={5} value={rate} aria-invalid={bad} onChange={(e) => setRate(e.target.value)} />
        {bad && <small role="alert">{t('0 ile 90 arasında yazın.')}</small>}</label>
    </div>
    <div className="row"><button type="button" disabled={busy || !target || percent === null || bad} onClick={add}>{t('Ekle')}</button></div>
  </fieldset>;
}

/** Uygulama menüsünün şube ayarı: gel-al, görseller, fiyat kaynağı. Seçilince hemen geçer. */
export function AppMenuSettings({ branchId, businessId, priceSources }: { branchId: string; businessId?: string; priceSources: string[] }) {
  const path = `/pos/delivery/${branchId}/app`;
  const q = useAccountQuery<AppSettings>('pos-app-menu', path, true, [branchId]);
  const save = useAccountMutation((api, v: Partial<Omit<AppSettings, 'discounts'>> & { discount?: { target: string; percentBp: number | null } }) => api.put(path, v), ['pos-app-menu']);
  if (!q.data) return q.isPending ? <Loading /> : <p role="alert" className="card">{errorText(q.error)}</p>;
  const a = q.data;
  return <section className="card stack" aria-labelledby="app-menu-title" inert={save.isPending}>
    <h2 id="app-menu-title">{t('Uygulama menüsü')}</h2>
    <small>{t('Seçimler hemen geçer; QR menü ve kiosk değişmez.')}</small>
    <div className="grid top">
      <label><input type="checkbox" checked={a.pickup} onChange={(e) => save.mutate({ pickup: e.target.checked })} />{t('Uygulamadan gel-al siparişi al')}</label>
      <label><input type="checkbox" checked={!a.hideImages} onChange={(e) => save.mutate({ hideImages: !e.target.checked })} />{t('Uygulamada görselleri göster')}</label>
      <label>{t('Uygulamadaki fiyat')}<select value={a.priceSource ?? ''} onChange={(e) => save.mutate({ priceSource: e.target.value || null })}>
        <option value="">{t('QR menüyle aynı')}</option>{priceSources.map((s) => <option key={s} value={s}>{t(PRICE_SOURCE_LABEL[s] ?? s)}</option>)}</select></label>
    </div>
    {a.discounts && businessId && <AppDiscounts businessId={businessId} value={a.discounts} busy={save.isPending} onChange={(discount, done) => save.mutate({ discount }, { onSuccess: done })} />}
    {save.isSuccess && <small role="status">{t('Kaydedildi.')}</small>}
    {!!save.error && <p role="alert">{errorText(save.error)}</p>}
  </section>;
}
