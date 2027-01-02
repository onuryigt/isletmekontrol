import { deviceLanguage, type GuestPhrase, knownPhrase, say, sayHours } from './guestSay';
import { guestFind } from './guestSearch';
import { guestWords } from './guestWords';
import { NoteKeyboard } from '../NoteKeyboard';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createApi } from '../../../api/client';
import { errorText } from '../../../components/common';
import { API_BASE } from '../../../config';
import { parseKg, kgText, weightChoices } from '../../../lib/posCatalog';
import { fmtMoney } from '../../../lib/format';
import type { OptionPick, SaleOptionGroup } from '../../../lib/pos';
import { UserError } from '../../../lib/userError';
import { newOpId } from '../posApi';
import { Feedback, Tracking, type Receipt } from './GuestActions';
import { type LoyaltyQuote, type Member, MemberBox, MemberEntry, type Spend } from './KioskMember';
import { KioskPlan, same as sameTable } from './KioskPlan';
import type { KioskStep } from './KioskVoice';
import { AllergyPicker, guestAllergen, useAllergy } from './GuestAllergens';
import { GuestBill } from './GuestBill';
import { type Banner, GuestBanners } from './GuestBanners';
import { GuestSuggest } from './GuestSuggest';
import { Approx, CurrencyPicker, usableRates } from './GuestCurrency';
import type { Rate } from '../payment/foreignCash';
import { cartOffers, KioskHome, type KioskSettings, Offers, oneTouch, type Place, PlaceChoice, under } from './KioskParts';
import { useRead } from './shared';
import type { Client, Line, Style } from './types';
import { type CallReply, useCallSeen } from './useCallSeen';

type Names = Record<string, string>;
type Group = Omit<SaleOptionGroup, 'options'> & { prompt?: string | null; nameI18n?: Names; promptI18n?: Names; options: { id: string; active: boolean; name: string; names?: Names; priceDelta: number; isDefault: boolean; imageUrl?: string }[] };
export type Item = {
  id: string; name: string; saleUnit?: string; names?: Names; category?: string; categoryNames?: Names; description?: string; imageUrl?: string; wideImageUrl?: string; calories?: number;
  /** Hazırlama süresi (dakika); girilmemişse gelmez. */
  prepMinutes?: number;
  /** O anda yanında önerilebilecek ürünler (sırayla) ve bugün satılan adet; yoksa hiçbir şey yazılmaz. */
  suggestions?: string[]; soldToday?: number;
  /** Paketin içindekiler bu menüdeki fiyatlarla tek tek alınsa tutacağı para; paket daha ucuzsa gelir. */
  separately?: number;
  /** M11: kökten yaprağa kategori yolu. M31: katalog açıklamasının çevirileri ve alerjen kodları. */
  categoryPath?: string[]; categoryPathNames?: Names[]; descriptions?: Record<string, string>; allergenCodes?: string[];
  tag?: string; tagIds?: string[]; allergens?: string; soldOut: boolean; price: number | null; discount: number; groups: Group[];
  /** qr2: ürün şu an saat aralığı dışında; yalnız bu saatlerde sipariş edilir. */
  availableAt?: string;
  slots: { id: string; name: string; prompt?: string | null; nameI18n?: Names; promptI18n?: Names; minSelect?: number; maxSelect?: number; allowRepeat?: boolean; alternativeGroup?: string; components: { menuItemId: string; name: string; names?: Names; priceDelta: number; isDefault: boolean; groups: Group[] }[] }[]
};
/** u-sadakat-qr 53: şubenin Wi-Fi ağı ve standart Wi-Fi karekodu (SVG veri adresi). */
export type GuestWifi = { ssid: string; label: string | null; password: string | null; qr: string };
/** Menüdeki ürünlerde kullanılan etiketler (docs/sozlesme/urun-etiketleri.md); `quick` olan menünün üstünde düğmedir. */
export type GuestTag = { id: string; name: string; names?: Names; quick: boolean; group?: string; groupNames?: Names };
/** `menuId`: gösterilen menü görünümü (ana menüde null); eski sunucu göndermez. */
export type Menu = { menuId?: string | null; /** Sunucu görüşte `ticketToken` kabul ediyor. */ feedbackTicket?: boolean; /** Sunucu siparişte `offers` kabul ediyor. */ offerStats?: boolean; currency?: string; /** Döviz karşılığı açıksa kasanın kurları. */ currencies?: Rate[]; tags?: GuestTag[]; minimum?: number; session?: string; ticketToken?: string | null; name: string; table?: string; open: boolean; /** Mutfak yoğun: eklenen dakika ya da duran sipariş. */ busy?: { extra: number; stop: boolean }; items: Item[]; style: Style; wifiNetworks?: GuestWifi[]; kioskSettings?: KioskSettings; banners?: Banner[] };

/** Ağ karekodu: başka cihazın kamerası okutunca ağa katılır; bu telefonda şifre kopyalanır. */
export function WifiCards({ networks, lang = 'tr' }: { networks: GuestWifi[]; lang?: string }) {
  const [copied, setCopied] = useState('');
  if (!networks.length) return null;
  async function copy(w: GuestWifi) {
    try { await navigator.clipboard.writeText(w.password ?? ''); setCopied(w.ssid); } catch { setCopied(''); }
  }
  return <section className="card stack" aria-label="Wi-Fi">
    <h2>Wi-Fi</h2>
    {networks.map(w => <div key={w.ssid} className="row">
      <img src={w.qr} alt={say(lang, '{ad} ağına bağlanma karekodu', { ad: w.ssid })} width={132} height={132} />
      <div className="stack">
        <strong>{w.label ? w.label + ' · ' : ''}{w.ssid}</strong>
        <small>{say(lang, 'Telefon kamerasıyla karekodu okutun; telefon ağa katılmayı önerir.')}</small>
        {w.password ? <>
          <span>{say(lang, 'Şifre')}: <code>{w.password}</code></span>
          <button type="button" onClick={() => void copy(w)}>{say(lang, copied === w.ssid ? 'Şifre kopyalandı' : 'Şifreyi kopyala')}</button>
        </> : <small>{say(lang, 'Şifresiz ağ.')}</small>}
      </div>
    </div>)}
  </section>;
}
/** Dilin kendi dilindeki adı ("de" → "Deutsch"); misafir kendi dilini tanısın. */
function ownName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code.toUpperCase();
  }
}
/** Seçilen dilde karşılık varsa onu, yoksa Türkçe adı gösterir. */
export const local = (text: string, names: Names | undefined, lang: string) => (lang !== 'tr' && names?.[lang]) || text;

function locationOf(lang: string): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new UserError(say(lang, 'Cihaz konum bilgisi sağlayamıyor.')));
    navigator.geolocation.getCurrentPosition(p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      // 1: izin yok; 2 ve 3: izin var ama konum bulunamadı ya da süre doldu.
      e => reject(new UserError(say(lang, e?.code > 1 ? 'Cihaz konum bilgisi sağlayamıyor.' : 'Sipariş ve çağrı için konum izni verin.'))), { timeout: 10000 });
  });
}
function RepeatCount({ lang, label, name, max }: { lang: string; label: string; name: string; max: number }) {
  const w = guestWords(lang);
  const [count, setCount] = useState(1);
  return <div className="row">
    <button type="button" aria-label={label + ' ' + w.less} disabled={count <= 1} onClick={() => setCount(count - 1)}>−</button>
    <span>{count}{w === guestWords('tr') ? ' adet' : ''}</span>
    <input type="hidden" name={name} value={count} />
    <button type="button" aria-label={label + ' ' + w.more} disabled={count >= Math.min(20, max)} onClick={() => setCount(count + 1)}>+</button>
  </div>;
}
function Choices({ currency, groups, prefix, show, lang = 'tr' }: { currency?: string; groups: Group[]; prefix: string; show: boolean; lang?: string }) {
  const [chosen, set] = useState(() => groups.flatMap(g => g.options.filter(o => o.isDefault).map(o => o.id)));
  return <>{groups.filter(g => !g.showWhen?.length || g.showWhen.some(id => chosen.includes(id))).map(g => <fieldset className="card" key={g.id} lang={lang}>
    <legend>{local(g.name, g.nameI18n, lang)} · {g.minSelect}–{g.maxSelect ?? say(lang, 'çok')}</legend>
    {g.prompt && <p className="hint">{local(g.prompt, g.promptI18n, lang)}</p>}
    {g.options.filter(o => o.active).map(o => <div key={o.id}><label><input type="checkbox" name={prefix} value={o.id} checked={chosen.includes(o.id)}
      onChange={e => set(e.target.checked ? [...chosen.filter(id => g.maxSelect !== 1 || !g.options.some(x => x.id === id)), o.id] : chosen.filter(id => id !== o.id))} />
      {o.imageUrl && <img loading="lazy" className="option-photo" src={API_BASE + o.imageUrl} alt="" />}
      {local(o.name, o.names, lang)} {show && o.priceDelta !== 0 && fmtMoney(o.priceDelta, currency)}</label>
      {g.allowRepeat && g.maxSelect !== 1 && chosen.includes(o.id) &&
        <RepeatCount lang={lang} name={prefix + ':' + o.id} label={local(o.name, o.names, lang)} max={g.maxSelect ?? 20} />}
    </div>)}
  </fieldset>)}</>;
}
function choicesOf(item: Item | undefined, line: Line, lang: string) {
  if (!item) return '';
  const counted = (name: string, count = 1) => count > 1 ? count + ' × ' + name : name;
  const labels = (groups: Group[], picks?: OptionPick[]) => groups.flatMap(g =>
    g.options.filter(o => picks?.some(p => p.optionId === o.id)).map(o => counted(local(o.name, o.names, lang), picks?.find(p => p.optionId === o.id)?.quantity)));
  return [...labels(item.groups, line.options), ...(line.components ?? []).flatMap(p => {
    const part = item.slots.find(s => s.id === p.slotId)?.components.find(c => c.menuItemId === p.menuItemId);
    return part ? [counted(local(part.name, part.names, lang), p.quantity), ...labels(part.groups, p.options)] : [];
  })].join(' · ');
}
/** Önceki siparişin satırı bugünkü menüyle hâlâ verilebilir mi: ürün satışta, seçtikleri duruyor. */
function repeatable(item: Item | undefined, line: Line, lang: string) {
  if (!item || item.soldOut || item.availableAt) return false;
  const kept = (groups: Group[], picks: OptionPick[] = []) => picks.every(p => groups.some(g => g.options.some(o => o.id === p.optionId && o.active))) && !invalidChoices(groups, picks, lang);
  // Sete sonradan zorunlu bölüm eklendiyse ya da sayısı değiştiyse eski seçim artık geçmez.
  const fits = item.slots.every(s => {
    const count = (line.components ?? []).filter(c => c.slotId === s.id).reduce((n, c) => n + (c.quantity ?? 1), 0);
    return (count >= (s.minSelect ?? 0) || (!!s.alternativeGroup && !count)) && count <= (s.maxSelect ?? Infinity);
  });
  return fits && kept(item.groups, line.options) && (line.components ?? []).every(p => {
    const part = item.slots.find(s => s.id === p.slotId)?.components.find(c => c.menuItemId === p.menuItemId);
    return !!part && kept(part.groups, p.options);
  });
}
function invalidChoices(groups: Group[], picks: OptionPick[], lang: string) {
  const chosen = new Map(picks.map(p => [p.optionId, p.quantity ?? 1]));
  for (const g of groups) {
    if (g.showWhen?.length && !g.showWhen.some(id => chosen.has(id))) continue;
    const count = g.options.reduce((n, o) => n + (chosen.get(o.id) ?? 0), 0);
    const min = g.kind === 'PORTION' ? 1 : g.minSelect;
    const max = g.kind === 'PORTION' ? 1 : g.maxSelect;
    if (count < min) return say(lang, '{ad}: en az {n} adet seçin.', { ad: local(g.name, g.nameI18n, lang), n: min });
    if (max != null && count > max) return say(lang, '{ad}: en fazla {n} adet seçin.', { ad: local(g.name, g.nameI18n, lang), n: max });
  }
  return '';
}

function GuestForm({ currency, item, send, quick, busy, lang = 'tr' }: { currency?: string; item: Item; quick: boolean; send: (line: Line, quick: boolean) => void; busy: boolean; lang?: string }) {
  const w = guestWords(lang);
  const [note, setNote] = useState('');
  const weighted = item.saleUnit === 'KG';
  const [weight, setWeight] = useState('');
  const kg = parseKg(weight);
  const invalidWeight = weighted && (!kg || kg > 100);
  const [error, setError] = useState('');
  const [selected, set] = useState(() => item.slots.flatMap(s => s.components.filter(c => c.isDefault).map(c => s.id + c.menuItemId)));
  return <form className="stack" onSubmit={e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (invalidWeight) return;
    const repeat = (name: string) => Number(f.get(name)) > 1 ? { quantity: Number(f.get(name)) } : {};
    const picks = (key: string): OptionPick[] => f.getAll(key).map(id => ({ optionId: String(id), ...repeat(key + ':' + id) }));
    const components = item.slots.flatMap(s => s.components.filter(c => selected.includes(s.id + c.menuItemId)).map(c => ({
      slotId: s.id, menuItemId: c.menuItemId, options: picks(s.id + c.menuItemId), ...repeat(s.id + c.menuItemId + ':count'),
    })));
    const options = picks('options');
    const invalid = invalidChoices(item.groups, options, lang);
    if (invalid) return setError(invalid);
    for (const slot of item.slots) {
      for (const part of slot.components) {
        const picked = components.find(c => c.slotId === slot.id && c.menuItemId === part.menuItemId);
        if (!picked) continue;
        const warning = invalidChoices(part.groups, picked.options, lang);
        if (warning) return setError(local(part.name, part.names, lang) + ' · ' + warning);
      }
      const count = components.filter(c => c.slotId === slot.id).reduce((n, c) => n + (c.quantity ?? 1), 0);
      if (count < (slot.minSelect ?? 0) && (!slot.alternativeGroup || count)) return setError(say(lang, '{ad}: en az {n} adet seçin.', { ad: local(slot.name, slot.nameI18n, lang), n: slot.minSelect ?? 0 }));
      if (count > (slot.maxSelect ?? Infinity)) return setError(say(lang, '{ad}: en fazla {n} adet seçin.', { ad: local(slot.name, slot.nameI18n, lang), n: slot.maxSelect ?? 0 }));
    }
    setError('');
    send({ menuItemId: item.id, quantity: weighted ? kg! : Number(f.get('qty')), note: String(f.get('note')), options, components }, (e.nativeEvent as SubmitEvent).submitter?.id === 'quick-order');
  }}>
    <Choices currency={currency} groups={item.groups} prefix="options" show={item.price !== null} lang={lang} />
    {item.slots.map(s => <fieldset className="card" key={s.id} lang={lang}><legend>{local(s.name, s.nameI18n, lang)}{s.minSelect != null && ' · ' + s.minSelect + '–' + s.maxSelect}</legend>
      {s.prompt && <p className="hint">{local(s.prompt, s.promptI18n, lang)}</p>}
      {s.components.map(c => {
        const key = s.id + c.menuItemId;
        return <div key={key}><label><input type="checkbox" checked={selected.includes(key)} onChange={e => set(e.target.checked ? [...selected, key] : selected.filter(v => v !== key))} />
          {local(c.name, c.names, lang)} {item.price !== null && !!c.priceDelta && fmtMoney(c.priceDelta, currency)}</label>
          {s.allowRepeat && s.maxSelect !== 1 && selected.includes(key) &&
            <RepeatCount lang={lang} label={local(c.name, c.names, lang)} name={key + ':count'} max={s.maxSelect ?? 20} />}
          {selected.includes(key) && <Choices currency={currency} groups={c.groups} prefix={key} show={item.price !== null} lang={lang} />}</div>;
      })}
    </fieldset>)}
    <div className="grid">{weighted
      ? <label>{say(lang, 'Miktar (kg)')}<input inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)} placeholder="0,500" required /></label>
      : <label>{w.quantity}<input name="qty" type="number" min={1} max={100} defaultValue={1} required /></label>}
      <NoteKeyboard value={note} onChange={setNote} label={w.note} maxLength={140}><label>{w.note}<input name="note" maxLength={140} value={note} onChange={e => setNote(e.target.value)} /></label></NoteKeyboard></div>
    {invalidWeight && weightChoices(weight, 100).map(value =>
      <button key={value} type="button" disabled={busy} onClick={() => setWeight(value)}>{value} kg</button>)}
    {invalidWeight && weight && <p role="alert">{say(lang, '0,001 ile 100 kg arasında bir miktar girin.')}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="row"><button className="go" disabled={busy || invalidWeight}>{w.add}</button>
      {quick && <button id="quick-order" disabled={busy || invalidWeight}>{w.approve}</button>}</div>
  </form>;
}
/** M11: ürünün kategori yolu ("Ana › Alt › Alt2"); yol yoksa boş. */
/** Kategori yolu misafirin dilinde; çevrilmemiş basamak Türkçe kalır. */
export const pathIn = (i: Pick<Item, 'categoryPath' | 'categoryPathNames'>, lang: string) => (i.categoryPath ?? []).map((name, n) => local(name, i.categoryPathNames?.[n], lang)).join(' › ');
export const pathOf = (i: Pick<Item, 'categoryPath'>) => (i.categoryPath?.length ? i.categoryPath.join(' › ') : '');

/** Misafir aramasının baktığı metin: ürün ve kategori adı (Türkçe ve seçilen dilde) ile kategori yolu (iki dilde). */
export function searchText(i: Pick<Item, 'name' | 'names' | 'category' | 'categoryNames' | 'categoryPath' | 'categoryPathNames'>, lang: string): string {
  const tr = lang !== 'tr';
  return [
    i.name,
    tr ? i.names?.[lang] : '',
    i.category,
    tr ? i.categoryNames?.[lang] : '',
    pathOf(i),
    tr ? (i.categoryPathNames ?? []).map((n) => n?.[lang] ?? '').join(' ') : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Misafir menüsünü kategori yoluna göre bölümler (bölüm sırası ilk ürünün
 * sırası; bölüm içinde verilen sıra korunur).
 */
export function menuSections<T extends Pick<Item, 'categoryPath' | 'category'>>(items: T[]) {
  const out = new Map<string, T[]>();
  for (const i of items) {
    const key = pathOf(i);
    out.set(key, [...(out.get(key) ?? []), i]);
  }
  return [...out].map(([path, list]) => ({ path, items: list }));
}

type BranchMenu ={ name: string; branches: { name: string; token: string }[] };
export function BranchChoices({ menu }: { menu: BranchMenu }) {
  const [lang] = useState(() => deviceLanguage());
  return <main className="p7 full" lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'}><div className="guest stack">
    <h1>{menu.name}</h1><h2>{say(lang, 'Şube seçin')}</h2>
    {menu.branches.map(b => <a className="link card" key={b.token} href={'#' + b.token}>{b.name}</a>)}
    <p>{say(lang, 'Sipariş için masadaki kodu okutun.')}</p>
  </div></main>;
}
/** Menü gelmeden önce: yükleniyor ya da açılamadı. */
function MenuWait({ lang, error, refresh }: { lang: string; error: string; refresh(): void }) {
  return <main className="p7 full" lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'}><h1>{say(lang, 'Menü')}</h1>{error
    ? <p role="alert">{error} <button onClick={refresh}>{guestWords(lang).refresh}</button></p> : say(lang, 'Yükleniyor…')}</main>;
}
/** Menü telefonun dilinde açılır; sunucu iletileri de misafirin seçtiği dilde istenir. */
function useGuestLanguage() {
  const [first] = useState(() => deviceLanguage());
  const chosen = useRef(first);
  const open = useCallback((menu: Menu) => (chosen.current = deviceLanguage(menuLanguages(menu))), []);
  const change = useCallback((lang: string) => { chosen.current = lang; }, []);
  const headers = useCallback(() => ({ 'Accept-Language': chosen.current }), []);
  return { first, open, change, headers };
}
export default function MobileMenu() {
  const [token, setToken] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    const changed = () => setToken(window.location.hash.slice(1));
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return <LinkedMenu key={token} token={token} />;
}

function LinkedMenu({ token }: { token: string }) {
  const { first, open, change, headers } = useGuestLanguage();
  const api = useMemo<Client>(() => {
    const client = createApi({ getAccountId: () => null, getToken: () => null });
    const init = () => ({ account: false, headers: { 'x-menu-token': token, ...headers() } });
    return { get: path => client.get('/pos/qr' + path, init()), post: (path, body) => client.post('/pos/qr' + path, body, init()) };
  }, [token, headers]);
  const { data, error, refresh } = useRead<Menu | BranchMenu>(api, '');
  if (!data) return <MenuWait lang={first} error={error} refresh={refresh} />;
  if ('branches' in data) return <BranchChoices menu={data} />;
  return <OpenedMenu menu={data} api={api} open={open} onLanguage={change} />;
}
/** Dil yalnız menü ilk açılırken seçilir; sonrası misafirin seçimidir. */
function OpenedMenu({ menu, api, open, onLanguage, note }: { menu: Menu; api: Client; open(menu: Menu): string; onLanguage(lang: string): void; note?: GuestPhrase }) {
  const [lang, setLang] = useState(() => open(menu));
  return <><GuestMenu menu={menu} api={api} initialLanguage={lang} onLanguage={l => { setLang(l); onLanguage(l); }} />
    {note && <p className="hint" lang={lang} style={{ textAlign: 'center' }}>{say(lang, note)}</p>}</>;
}
type SlugResult = (Menu & { token: string; slug: string }) | { redirect: string };
/** qr2: özel menü adresi (/menu/<ad>). Masa bağlamı yoktur; misafir menüyü görür, sipariş için masadaki kodu okutur. */
export function SlugMenu({ slug: given }: { slug?: string }) {
  const [slug, setSlug] = useState(() => given ?? decodeURIComponent(window.location.pathname.split('/').filter(Boolean)[1] ?? ''));
  const { first, open, change, headers } = useGuestLanguage();
  const anon = useMemo(() => createApi({ getAccountId: () => null, getToken: () => null }), []);
  const reader = useMemo<Client>(() => ({ get: path => anon.get('/pos/qr/m/' + encodeURIComponent(slug) + path, { account: false, headers: headers() }), post: () => Promise.reject(new Error('Salt okunur')) }), [anon, slug, headers]);
  const { data, error, refresh } = useRead<SlugResult>(reader, '');
  useEffect(() => {
    if (data && 'redirect' in data) {
      window.history.replaceState(null, '', '/menu/' + data.redirect);
      setSlug(data.redirect);
    }
  }, [data]);
  const api = useMemo<Client | null>(() => {
    if (!data || 'redirect' in data) return null;
    const init = () => ({ account: false, headers: { 'x-menu-token': data.token, ...headers() } });
    return { get: path => anon.get('/pos/qr' + path, init()), post: (path, body) => anon.post('/pos/qr' + path, body, init()) };
  }, [anon, data, headers]);
  if (!data || !api || 'redirect' in data) return <MenuWait lang={first} error={error} refresh={refresh} />;
  return <OpenedMenu key={slug} menu={data} api={api} open={open} onLanguage={change} note="Sipariş için masadaki kodu okutun." />;
}
/** Etiket süzgeci: hızlı etiketler düğme, öbürleri "Süzgeç" altında grup başlığıyla. */
function TagFilter({ tags, value, onChange, lang }: { tags: GuestTag[]; value: string[]; onChange(ids: string[]): void; lang: string }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(v => v !== id) : [...value, id]);
  const rest = new Map<string, GuestTag[]>();
  for (const tag of tags) if (!tag.quick) rest.set(tag.group ?? '', [...(rest.get(tag.group ?? '') ?? []), tag]);
  return <div className="stack" role="group" aria-label={say(lang, 'Süzgeç')}>
    <div className="row">
      {tags.filter(tag => tag.quick).map(tag => <button key={tag.id} type="button" lang={lang} className={value.includes(tag.id) ? 'go' : undefined}
        aria-pressed={value.includes(tag.id)} onClick={() => toggle(tag.id)}>{local(tag.name, tag.names, lang)}</button>)}
      {!!value.length && <button type="button" onClick={() => onChange([])}>{say(lang, 'Süzgeci temizle')}</button>}
    </div>
    {!!rest.size && <details className="card"><summary>{say(lang, 'Süzgeç')}</summary>
      {[...rest].map(([group, list]) => <fieldset key={group} lang={lang}>
        <legend>{group ? local(group, list[0].groupNames, lang) : say(lang, 'Diğer')}</legend>
        {list.map(tag => <label key={tag.id}><input type="checkbox" checked={value.includes(tag.id)} onChange={() => toggle(tag.id)} /> {local(tag.name, tag.names, lang)}</label>)}
      </fieldset>)}
    </details>}
  </div>;
}
export interface TipOptions { kind: 'PERCENT' | 'AMOUNT'; options: { value: number; amount: number }[]; default: number | null }
/** Üye uygulamasında karttan çekilecek bahşiş; `whole`: çekilecek toplam sepetle aynıdır (masada adisyonun kalanı çekilir). */
export type PayTips = TipOptions & { whole: boolean };
/** Üyenin bu siparişle kazanacağı (docs/sozlesme/uygulama-kazanim.md). */
interface Earn { type: 'POINTS' | 'STAMP'; points: number; left?: number; missing?: number }
function earnText({ type, points, left, missing }: Earn, lang: string, currency?: string) {
  if (missing) return say(lang, type === 'STAMP' ? 'Damga kazanmak için {x} daha ekleyin.' : 'Puan kazanmak için {x} daha ekleyin.', { x: fmtMoney(missing, currency) });
  if (type === 'POINTS') return say(lang, 'Bu siparişle {x} puan kazanırsınız.', { x: fmtMoney(points, currency) });
  if (left === undefined) return say(lang, 'Bu siparişle damga kazanırsınız.');
  return left ? say(lang, 'Bu siparişle damga kazanırsınız, ödüle {n} damga kalır.', { n: left }) : say(lang, 'Bu siparişle ödülünüzü kazanırsınız.');
}
interface Quote { earn?: Earn; tips?: { percent: number; amount: number }[]; tipOptions?: TipOptions; payTips?: PayTips; subtotal: number; discount: number; service: number; /** Yalnız eve serviste. */ deliveryFee?: number; total: number | null; /** Sepet bir kampanyanın alt sınırına yakınsa eksik tutar ve en az kazanç; masada başka sipariş varken gelmez. */ nextOffer?: { missing: number; gain?: number }; amounts?: number[]; suggestions?: string[]; loyalty?: LoyaltyQuote }
export const menuLanguages = (menu: Menu) => [...new Set(['tr', ...menu.items.flatMap(i => Object.keys(i.names ?? {}))])];
export function MenuLanguage({ menu, lang, change }: { menu: Menu; lang: string; change(value: string): void }) {
  // Menü telefonun dilinde açıldıysa o dil, ürün adları çevrilmemiş olsa da listede kalır.
  const [first] = useState(lang);
  const langs = [...new Set([...menuLanguages(menu), first, lang])];
  if (langs.length === 1) return null;
  return <select aria-label={guestWords(lang).language} value={lang} onChange={e => change(e.target.value)}>
    {langs.map(l => <option value={l} key={l} lang={l}>{ownName(l)}</option>)}
  </select>;
}

/** Üyenin uygulamadan verdiği eski sepet (docs/sozlesme/uygulama-gecen-siparis.md). */
export type PastBasket = { at: string; times: number; names?: Record<string, string>; lines: Line[] };
/** Sepete ekleyince liste kapanır ve yerine sepet gelir: çift dokunuşun ikincisi "Temizle"ye ya da göndermeye gitmez. */
const SETTLE_MS = 600;

/** Rezervasyonda önceden seçim: masa ve açık adisyon aranmaz, eski seçim sepette gelir, mutfağa gitmez. */
export type Preselect = { lines: Line[] };

export function GuestMenu({ menu: m, api, reset, onStep, onLanguage, past, preselect, initialLanguage = 'tr' }: { preselect?: Preselect; past?: PastBasket[]; initialLanguage?: string; onLanguage?: (lang: string) => void; menu: Menu; api: Client; reset?: () => void; onStep?: (step: KioskStep) => void }) {
  const settling = useRef(0);
  const [session] = useState(() => m.session ?? newOpId());
  const [lang, setLang] = useState(initialLanguage);
  const rates = usableRates(m.currencies);
  const [shownIn, showIn] = useState('');
  const foreign = rates.find(r => r.code === shownIn);
  const w = guestWords(lang);
  /** Uyarı ekranda kaldığı sürece seçilen dilde yazılır; sunucu iletisi geldiği gibi. */
  const tell = (text: string) => (knownPhrase(text) ? say(lang, text) : text);
  const countUnit = w === guestWords('tr') ? ' ürün' : '';
  const [current, setCurrent] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const opened = useRef(false);
  const basketTitle = useRef<HTMLHeadingElement>(null);
  const [cart, setCart] = useState<Line[]>(() => preselect?.lines.filter(l => m.items.some(i => i.id === l.menuItemId)) ?? []);
  const [price, setPrice] = useState<Quote>();
  // Eski sunucu yalnız yüzde listesini yollar.
  const tips = price?.tipOptions ?? (price?.tips && { kind: 'PERCENT', options: price.tips.map(t => ({ value: t.percent, amount: t.amount })), default: null });
  // Seçim önerinin kendisidir: sepet değişince yüzdenin tutarı da değişir.
  const [tipChoice, setTipChoice] = useState<number>();
  const payTips = price?.total != null ? price.payTips : undefined;
  const tip = payTips?.options.find(o => o.value === tipChoice)?.amount ?? 0;
  const [receipts, setReceipts] = useState<(Receipt & { lines: Line[] })[]>([]);
  const requestId = useRef('');
  /** Bu siparişe kadar gösterilen öneriler; hesap gelmeden bir an görünen liste, dokunulmadıysa sayılmaz. */
  const offers = useRef(new Set<string>());
  // Konum izni eski masa kapandıktan sonra da sonuçlanabilir. Aynı masada yenilenen ticketToken bağlamı değiştirmez.
  const menuRevision = useRef(0);
  useLayoutEffect(() => () => { menuRevision.current++; }, [api, session, m.table]);
  const [quoteError, setQuoteError] = useState('');
  // Üye teslimat adresini değiştirdi: sepet durur, hesap yeni adrese göre yeniden gelir.
  useEffect(() => { setPrice(undefined); setQuoteError(''); }, [api]);
  const [revision, retry] = useState(0);
  // qr2: siparişte ad (yalnız ad; telefon istenmez).
  const [guestName, setGuestName] = useState('');
  // Kiosk: siparişte sorulanlar. Ayar menü açıkken değişebilir; sunucunun hata kodu soruyu açar ya da kapatır.
  const [callNumber, askNumber] = useState(m.kioskSettings?.callNumber);
  const [number, setNumber] = useState('');
  const [numberError, setNumberError] = useState('');
  const [askPlace, setAskPlace] = useState(!!m.kioskSettings?.askPlace);
  const [place, setPlace] = useState<Place>();
  const [staffOrder, setStaffOrder] = useState(!!m.kioskSettings?.staffOrder);
  // Kioskta tanınan üye. Yol kapatılırsa düğme kalkar, sipariş üyesiz sürer.
  const [login, setLogin] = useState(reset && m.kioskSettings?.memberLogin);
  const [entry, setEntry] = useState<'any' | 'sms'>();
  const [member, setMember] = useState<Member>();
  const [spend, setSpend] = useState<Spend>({ on: false });
  const spendRef = useRef(spend);
  spendRef.current = spend;
  const home = m.kioskSettings?.home;
  /** null: ana sayfa; boş yol: bütün menü. */
  const [area, setArea] = useState<string[] | null>(home?.length ? null : []);
  const [target, setTarget] = useState('');
  const q = m.style;
  const tagsOf = (i: Item) => (m.tags ?? []).filter(tag => i.tagIds?.includes(tag.id));
  // Menü yenilenince kalkan etiket süzmeye devam etmesin.
  const filter = picked.filter(id => m.tags?.some(tag => tag.id === id));
  // Arama ve etiket süzgeci bütün menüde çalışır.
  const narrowed = !!search.trim() || !!filter.length;
  const allergy = useAllergy(m.items);
  const visible = allergy.items.filter(i => filter.every(id => i.tagIds?.includes(id)) && (narrowed || under(area ?? [])(i)));
  const found = guestFind(visible, i => [searchText(i, lang), ...tagsOf(i).map(tag => tag.name + ' ' + local(tag.name, tag.names, lang))].join(' '),
    i => [i.description, i.descriptions?.[lang]].filter(Boolean).join(' '), search);
  const numberLabel = callNumber?.kind === 'TABLE' ? w.table : w.marker;
  const plan = callNumber?.kind === 'TABLE' ? callNumber.plan : undefined;
  /** Planlı kioskta masa adı yazılır: boşluk içerebilir, zil numarasından uzun olabilir. */
  const numberLimit = plan ? 40 : callNumber?.maxLength ?? 12;
  const typeNumber = (v: string) => { setNumber(v.replace(plan ? /[^\p{L}\p{N} -]/gu : /[^\p{L}\p{N}-]/gu, '').slice(0, numberLimit)); setNumberError(''); };
  const pickTable = (name: string) => { setNumber(name); setNumberError(''); };
  const planned = !!(reset && plan);
  const nameMissing = !!q.requireName && !guestName.trim();
  const languagePicker = <MenuLanguage menu={m} lang={lang} change={l => { setLang(l); onLanguage?.(l); }} />;
  useEffect(() => {
    if (!target) return;
    document.getElementById('guest-item-' + target)?.scrollIntoView?.({ block: 'center' });
    setTarget('');
  }, [target]);
  // Rapor menüye göre süzülür. Alanı göndermeyen eski sunucu bilmediği alanı geri çevirir.
  const seenMenu = m.menuId === undefined ? {} : { menuId: m.menuId };
  function openItem(i: Item) {
    // Ürün seçili etiketleri taşıyorsa süzgeç kalır; yoksa ürün listede görünmezdi.
    setSearch(''); setPicked(p => (p.every(id => i.tagIds?.includes(id)) ? p : [])); setArea([]); setCurrent(i.id); setTarget(i.id);
  }
  useEffect(() => {
    if (reset || opened.current) return;
    opened.current = true;
    void api.post('/visit', { session, ...seenMenu }).catch(() => undefined);
  }, [session, api, reset]);
  useEffect(() => {
    if (!cart.length || (reset && askPlace && !place)) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const coords = q.gps ? await locationOf(lang) : {};
        if (stale) return;
        const result = await api.post<Quote>('/quote', { ...coords, session, lines: cart, ticketToken: m.ticketToken, requestId: requestId.current, ...(askPlace && place ? { place } : {}),
          ...(member ? { member: true, ...(spend.amount ? { loyaltyAmount: spend.amount } : {}), ...(spend.line !== undefined ? { loyaltyLine: spend.line } : {}) } : {}) });
        if (stale) return;
        setPrice(result);
        const now = spendRef.current;
        if (now.on && !(result.loyalty?.canSpend && result.loyalty.amount === now.seen)) {
          setSpend({ on: false }); setNotice('Kullanabileceğiniz tutar değişti. Puanınızı kullanmak için yeniden seçin.');
        }
      } catch (e) {
        if (stale) return;
        const code = e instanceof ApiError ? e.code : undefined;
        if (reset && code === 'POS_KIOSK_OUT_OF_SERVICE') return reset();
        if (code === 'POS_KIOSK_PLACE_OFF') return changePlaceRule(false);
        if (code === 'POS_KIOSK_STAFF_OFF') { setStaffOrder(false); return changePlaceRule(true); }
        if (code === 'POS_KIOSK_MEMBER_EXPIRED') { signIn(undefined); return setNotice(errorText(e)); }
        setQuoteError(errorText(e));
      }
    }, 150);
    return () => { stale = true; clearTimeout(timer); };
  }, [cart, q.gps, revision, session, m.ticketToken, api, askPlace, place, reset, member, spend.amount, spend.line]);
  function changePlaceRule(required: boolean) {
    setAskPlace(required);
    setPlace(undefined);
    setPrice(undefined);
    setQuoteError('');
  }
  function signIn(who: Member | undefined) {
    // "Giriş yap"a çift dokunuş, yerine gelen geçen siparişi sepete eklemesin.
    settling.current = performance.now() + SETTLE_MS;
    setMember(who); setSpend({ on: false }); setPrice(undefined); setQuoteError(''); setEntry(undefined);
  }
  function spendAs(next: Spend) {
    if (next.amount !== spend.amount || next.line !== spend.line) setPrice(undefined);
    setSpend(next);
  }
  function change(lines: Line[]) {
    // Sepet kapanınca geçen siparişler parmağın altına gelir; "Temizle"ye çift dokunuş onları eklemesin.
    if (!lines.length) settling.current = performance.now() + SETTLE_MS;
    setCart(lines); setPrice(undefined); setSpend({ on: false }); setQuoteError('');
    setNotice(spend.on && lines.length ? 'Sepetiniz değişti. Puanınızı kullanmak için yeniden seçin.' : ''); requestId.current = newOpId();
  }
  /** Önceki sipariş sepete eklenir; fiyatı yeniden hesaplanır, misafir göndermeden mutfağa gitmez. */
  function repeat(lines: Line[], names: Record<string, string> = {}) {
    settling.current = performance.now() + SETTLE_MS;
    const item = (l: Line) => m.items.find(i => i.id === l.menuItemId);
    const ready = lines.filter(l => repeatable(item(l), l, lang));
    const missing = lines.filter(l => !ready.includes(l)).map(l => itemName(l.menuItemId) ?? names[l.menuItemId] ?? '');
    change([...cart, ...ready].slice(0, 40)); setCurrent('');
    const known = [...new Set(missing.filter(Boolean))].join(', ');
    if (missing.length) setNotice(known ? say(lang, 'Şu an verilemeyen ürünler eklenmedi: {adlar}', { adlar: known }) : say(lang, 'Bazı ürünler şu an verilemiyor, sepete eklenmedi.'));
  }
  const called = useCallSeen(api, session, () => setNotice('Çağrınız görüldü. Garson masanıza geliyor.'));
  async function send(kind: string, line?: Line) {
    if (kind === 'ORDER' && q.validateProductRequest && !confirm(say(lang, q.direct ? 'Siparişi mutfağa gönderelim mi?' : 'Seçiminiz garson onayına gönderilsin mi?'))) return;
    setBusy(true); setNotice(''); setNumberError('');
    try {
      const revisionAtClick = menuRevision.current;
      const coords = q.gps ? await locationOf(lang) : {};
      if (revisionAtClick !== menuRevision.current) return;
      if (kind === 'ORDER') {
        requestId.current ||= newOpId();
        const points = member && spend.on && price?.loyalty?.canSpend ? price.loyalty : undefined;
        const result = await api.post<Receipt>('/order', { session, ...coords, ...(line ? { line } : { lines: cart }), ticketToken: m.ticketToken, requestId: requestId.current,
          ...(guestName.trim() ? { guestName: guestName.trim() } : {}), ...(askPlace && place ? { place } : {}), ...(callNumber && number ? { callNumber: number } : {}),
          ...(member ? { member: true } : {}), ...(points ? { loyaltyAmount: points.amount } : {}), ...(points?.rewards ? { loyaltyLine: spend.line ?? points.rewards[0].line } : {}), ...(!line && tip ? { tip } : {}),
          ...(m.offerStats && !line && offers.current.size ? { offers: { shown: [...offers.current].slice(0, 100), taken: [...offers.current].slice(0, 100).filter(id => cart.some(l => l.menuItemId === id)) } } : {}) });
        offers.current = new Set();
        setTipChoice(undefined);
        const lines = line ? [line] : cart;
        change([]); setCurrent(''); setReceipts(prev => [{ ...result, lines, currency: result.currency ?? m.currency, id: result.id || requestId.current, status: result.status ?? 'PENDING' }, ...prev]);
      } else {
        called(await api.post<CallReply>('/call', { session, ...coords, kind })); setNotice('İsteğiniz iletildi.');
      }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (reset && code === 'POS_KIOSK_OUT_OF_SERVICE') return reset();
      if (code === 'POS_KIOSK_CALL_NUMBER_REQUIRED') askNumber(prev => ({ kind: 'MARKER', maxLength: 12, ...prev, required: true }));
      if (code === 'POS_KIOSK_CALL_NUMBER_OFF') { askNumber(undefined); setNumber(''); }
      if (code === 'POS_KIOSK_PLACE_REQUIRED') changePlaceRule(true);
      if (code === 'POS_KIOSK_PLACE_OFF') changePlaceRule(false);
      if (code === 'POS_KIOSK_STAFF_OFF') { setStaffOrder(false); changePlaceRule(true); }
      if (code === 'POS_KIOSK_MEMBER_EXPIRED') signIn(undefined);
      // Yeni tutar görülmeden yeniden gönderilemez.
      if (code === 'APP_TOTAL_CHANGED' || code === 'APP_TIP_OFF' || code === 'APP_TIP_LIMIT') { setPrice(undefined); retry(n => n + 1); }
      if (code === 'POS_KIOSK_LOYALTY_CHANGED') {
        setPrice(undefined); setSpend({ on: false }); retry(n => n + 1);
        setNotice('Kullanabileceğiniz puan değişti, siparişiniz gönderilmedi. Puanınızı yeniden seçip gönderin.');
      } else if (code === 'POS_CALL_NUMBER_TAKEN' || code === 'POS_CALL_NUMBER_INVALID' || code === 'POS_KIOSK_CALL_NUMBER_REQUIRED') {
        setNumberError(errorText(e));
        // Menü açıkken silinen masa plandan da kalkar.
        if (plan && code === 'POS_CALL_NUMBER_INVALID') {
          askNumber(prev => prev && { ...prev, plan: prev.plan?.map(a => ({ ...a, tables: a.tables.filter(x => !sameTable(x.name, number)) })).filter(a => a.tables.length) });
          setNumber('');
        }
      }
      else setNotice(errorText(e));
    }
    finally { setBusy(false); }
  }
  const step: KioskStep = receipts[0] ? 'track' : askPlace && !place ? 'place' : login && entry ? 'member'
    : !m.open || (!m.ticketToken && !preselect) || !q.orders ? 'closed' : numberError || quoteError || notice ? 'check'
    : current ? 'option' : !cart.length ? (area === null && !narrowed ? 'home' : 'menu')
    : nameMissing ? 'name' : callNumber?.required && !number ? 'number'
    : spend.on && spend.draft ? 'points' : 'basket';
  useEffect(() => { if (reset && (step !== 'basket' || price)) onStep?.(step); }, [reset, step, price, onStep]);
  const [basketTitleVisible, setBasketTitleVisible] = useState(false);
  const watchBasket = !!reset && !!cart.length && !receipts[0] && !(askPlace && !place) && !(login && entry);
  useEffect(() => {
    const node = basketTitle.current;
    if (!watchBasket || !node || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    // Gönder düğmesi görünürken ürün adedi ekranın üstünde kalabilir.
    const threshold = 0.95;
    const observer = new IntersectionObserver(entries => {
      if (active && entries.length) setBasketTitleVisible(entries[entries.length - 1].intersectionRatio >= threshold);
    }, { threshold });
    observer.observe(node);
    return () => { active = false; observer.disconnect(); setBasketTitleVisible(false); };
  }, [watchBasket]);
  if (reset && receipts[0]) return <main className="p7 full kiosk"><Tracking lang={lang} api={api} session={session} receipt={receipts[0]} reset={reset} /></main>;
  if (reset && askPlace && !place) return <PlaceChoice staff={staffOrder} lang={lang} name={m.name} theme={q.theme} onPick={setPlace} onCancel={reset} languagePicker={languagePicker} />;
  if (reset && login && entry) return <MemberEntry lang={lang} login={login} only={entry === 'sms' ? 'sms' : undefined} theme={q.theme} api={api} auth={{ session, ticketToken: m.ticketToken }} reset={reset}
    onDone={who => { setNotice(''); signIn(who); }} onClose={() => setEntry(undefined)}
    onOff={() => { setLogin(undefined); setEntry(undefined); setNotice('Üye girişi şu an kapalı. Siparişinize üyeliksiz devam edebilirsiniz.'); }} />;
  const orderable = m.open && (preselect || ((m.table || reset) && m.ticketToken)) && q.orders;
  const canOrder = orderable;
  const weighted = (id: string) => m.items.some(i => i.id === id && i.saleUnit === 'KG');
  const itemCount = cart.reduce((n, l) => n + (weighted(l.menuItemId) ? 1 : l.quantity), 0);
  const itemName = (id: string) => {
    const item = m.items.find(i => i.id === id);
    return item?.names?.[lang] || item?.name;
  };
  const orderedText = (l: Line, names?: Record<string, string>) => {
    const amount = weighted(l.menuItemId) ? kgText(l.quantity) + ' kg ' : l.quantity + ' × ';
    return [amount + (itemName(l.menuItemId) ?? names?.[l.menuItemId] ?? say(lang, 'Artık satılmayan ürün')), choicesOf(m.items.find(i => i.id === l.menuItemId), l, lang), l.note].filter(Boolean).join(' · ');
  };
  // Bugünkü menüde hiçbir ürünü verilemeyen eski sepet önerilmez.
  const again = orderable ? (past ?? member?.past ?? []).filter(p => !p.lines.some(allergy.inLine) && p.lines.some(l => repeatable(m.items.find(i => i.id === l.menuItemId), l, lang))).slice(0, 3) : [];
  return <main data-basket-fields={reset && (callNumber || q.requireName) ? true : undefined} lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'} className={'p7 full ' + (q.theme ?? '').toLowerCase()} style={{ borderTop: '6px solid ' + q.color }}>
    <div className="guest stack">
      {q.cover && <img className="cover" src={API_BASE + q.cover} alt="" />}
      <header className="row spread">{q.logo && <img alt="" src={API_BASE + q.logo} className="photo" />}
        <h1>{m.name} {m.table && '· ' + m.table}</h1>
        {languagePicker}
      </header>
      {reset && <div className="row">
        <button disabled={busy} onClick={reset}>{w.cancel}</button>
        {askPlace && place && <button disabled={busy} onClick={() => changePlaceRule(true)}>{place === 'HERE' ? w.here : place === 'STAFF' ? w.staff : w.away} · {w.change}</button>}
        {login && orderable && !member && <button disabled={busy} onClick={() => setEntry('any')}>{say(lang, 'Üye girişi')}</button>}
        {/* Sepet boşken de kimin girdiği görünür ve ortak ekrandan çıkılır; sepet doluyken üyelik kutusu bunu yapar. */}
        {member && !cart.length && <><strong>{member.name}</strong><button disabled={busy} onClick={() => signIn(undefined)}>{say(lang, 'Üyelikten çık')}</button></>}
        {!!home?.length && (area || narrowed) && <button onClick={() => { setSearch(''); setPicked([]); setCurrent(''); setArea(null); }}>{w.home}</button>}
      </div>}
      {receipts.map(r => <Tracking lang={lang} key={r.id} receipt={r} api={api} session={session}
        items={r.lines.map(l => orderedText(l))}
        onRepeat={orderable && !busy && cart.length < 40 && r.lines.some(l => repeatable(m.items.find(i => i.id === l.menuItemId), l, lang)) ? () => repeat(r.lines) : undefined} />)}
      {m.wifiNetworks?.length ? <WifiCards lang={lang} networks={m.wifiNetworks} /> : q.wifi && <details><summary>Wi-Fi</summary>{q.wifi}</details>}
      {q.calls && m.table && <nav>{[['WAITER', w.waiter], ['BILL', w.bill], ['WATER', w.water]].map(([k, t]) => <button key={k} disabled={busy} onClick={() => send(k)}>{t}</button>)}</nav>}
      {q.showBill && m.table && !reset && <GuestBill api={api} session={session} ticketToken={m.ticketToken} shared={q.billShared} shares={q.billShares} onCalled={r => { setNotice(''); called(r); }} lang={lang} calls={!!q.calls}
        locate={async () => (q.gps ? locationOf(lang) : {})} nameOf={name => m.items.find(i => i.name === name)?.names?.[lang] || name} />}
      {m.table && q.orders && !m.ticketToken && <p>{say(lang, 'Masada açık adisyon yok.')} <button onClick={() => window.location.reload()}>{w.refresh}</button></p>}
      {!m.open && !m.busy?.stop && <p>{w.kitchenClosed}</p>}
      {m.busy?.stop && <p role="status">{say(lang, 'Mutfak şu an çok yoğun, yeni sipariş alınmıyor. Kısa süre sonra yeniden deneyin.')} {!reset && <button onClick={() => window.location.reload()}>{w.refresh}</button>}</p>}
      {m.open && !!m.busy?.extra && <p role="status">{say(lang, 'Mutfak şu an yoğun. Siparişiniz her zamankinden yaklaşık {n} dakika geç hazır olabilir.', { n: m.busy.extra })}</p>}
      <CurrencyPicker rates={rates} value={foreign} lang={lang} own={m.currency ?? 'TRY'} onChange={showIn} />
      {canOrder && !!m.minimum && q.showRequestPrice && <p>{say(lang, 'En az sepet tutarı')} · {fmtMoney(m.minimum, m.currency)}</p>}
      {preselect?.lines.some(l => !itemName(l.menuItemId)) && <p role="status" className="card">{say(lang, 'Artık menüde olmayan ürün seçiminizden çıkarıldı.')}</p>}
      {preselect && <p>{say(lang, 'Seçiminiz masaya oturunca sipariş edilir. Fiyatlar ve ürünler o günkü menüye göre kesinleşir.')}</p>}
      {notice && <p role="status" className="card" style={{ position: 'sticky', top: 'calc(4px + var(--rp-demo-height, 0px))' }}>{tell(notice)}</p>}
      {!narrowed && !cart.length && !!m.banners?.length && <GuestBanners banners={m.banners} items={allergy.offered} lang={lang} currency={m.currency} onPick={openItem} />}
      {!narrowed && !cart.length && !current && !receipts.length && !!again.length && <section className="card stack past" onClickCapture={e => { if (e.detail > 0 && performance.now() < settling.current) { e.preventDefault(); e.stopPropagation(); } }} aria-label={say(lang, 'Geçen siparişleriniz')}>
        <h2>{say(lang, 'Geçen siparişleriniz')}</h2>
        {again.map((p, i) => <div className="row spread rule" key={p.at + i}>
          <span>{p.lines.map(l => orderedText(l, p.names)).join(', ')}{p.times > 1 && <> <small>{say(lang, '{n} kez', { n: p.times })}</small></>}</span>
          <button disabled={busy} aria-label={w.add + ': ' + p.lines.map(l => orderedText(l, p.names)).join(', ')} onClick={() => repeat(p.lines, p.names)}>{w.add}</button>
        </div>)}
      </section>}
      <input type="search" aria-label={w.search} placeholder={w.hint} value={search} onChange={e => setSearch(e.target.value)} />
      {!!m.tags?.length && <TagFilter tags={m.tags} value={filter} onChange={setPicked} lang={lang} />}
      <AllergyPicker allergy={allergy} lang={lang} />
      {q.suggest && !reset && !search.trim() && <GuestSuggest menu={m.items} items={allergy.offered.filter(i => filter.every(id => i.tagIds?.includes(id)))} lang={lang} currency={m.currency} canAdd={!!orderable && cart.length < 39} busy={busy} onOpen={openItem}
        onAdd={list => {
          change([...cart, ...list.map(i => ({ menuItemId: i.id, quantity: 1 }))]);
          for (const i of list) void api.post('/visit', { session, itemId: i.id, ...seenMenu }).catch(() => undefined);
        }} />}
      {!!(filter.length || allergy.avoid.length) && !visible.length && <p role="status">{say(lang, 'Bu seçime uyan ürün yok.')}</p>}
      {!!visible.length && (found.near || !found.items.length) && <p role="status">{say(lang, found.near ? 'Tam eşleşme yok, benzerleri gösteriliyor.' : 'Aradığınız ürün menüde bulunamadı.')}</p>}
      {!!cart.length && <section className={'card stack basket' + (member ? ' member' : '') + (payTips ? ' paying' : '')}
        onClickCapture={e => { if (e.detail > 0 && performance.now() < settling.current) { e.preventDefault(); e.stopPropagation(); } }}>
        <div className="row spread"><h2 ref={basketTitle} tabIndex={reset ? -1 : undefined}>{w.cart} · {itemCount}{countUnit}</h2>
          <button disabled={busy} onClick={() => change([])}>{w.clear}</button></div>
        <div className="scroll">{cart.map((l, i) => <div className="row spread rule" key={i}>
          <span>{itemName(l.menuItemId)} <small>{choicesOf(m.items.find(i => i.id === l.menuItemId), l, lang)}</small> {l.note} {price?.amounts?.[i] != null && fmtMoney(price.amounts[i], m.currency)}</span>
          {weighted(l.menuItemId) ? <div className="row">
            <span>{kgText(l.quantity)} kg</span>
            <button disabled={busy} onClick={() => change(cart.filter((_, n) => n !== i))}>{w.remove}</button>
          </div> : <div className="row">
            <button aria-label={itemName(l.menuItemId) + ' ' + w.less} disabled={busy} onClick={() => change(cart.flatMap((r, n) => i !== n ? [r] : r.quantity === 1 ? [] : [{ ...r, quantity: r.quantity - 1 }]))}>−</button>
            {l.quantity}
            <button aria-label={itemName(l.menuItemId) + ' ' + w.more} disabled={busy || l.quantity >= 100} onClick={() => change(cart.map((r, n) => i === n ? { ...r, quantity: r.quantity + 1 } : r))}>+</button>
          </div>}
        </div>)}</div>
        {cart.some(allergy.inLine) && <p role="alert">{say(lang, 'Sepetinizde seçtiğiniz alerjeni içeren ürün var: {adlar}', { adlar: [...new Set(cart.filter(allergy.inLine).map(l => itemName(l.menuItemId)))].join(', ') })}</p>}
        {cart.some(allergy.unsure) && <p role="alert">{say(lang, 'Sepetinizde alerjen bilgisi eksik ürün var, personele sorun: {adlar}', { adlar: [...new Set(cart.filter(allergy.unsure).map(l => itemName(l.menuItemId)))].join(', ') })}</p>}
        {quoteError && <p role="alert">{quoteError} <button onClick={() => { setQuoteError(''); retry(n => n + 1); }}>{w.retry}</button></p>}
        {price?.total != null && <div className="row spread">
          {price.discount > 0 && <span className="tag">{say(lang, 'Promosyon')} −{fmtMoney(price.discount, m.currency)}</span>}
          {price.service > 0 && <span>{say(lang, 'Servis')} {fmtMoney(price.service, m.currency)}</span>}
          {!!price.deliveryFee && <span>{say(lang, 'Teslimat ücreti')} {fmtMoney(price.deliveryFee, m.currency)}</span>}
          <strong>{w.total} · {fmtMoney(price.total, m.currency)} <Approx amount={price.total} rate={foreign} /></strong></div>}
        {orderable && price?.earn && !spend.on && <p role="status">{earnText(price.earn, lang, m.currency)}</p>}
        {orderable && price?.nextOffer && <p role="status" className="tag">{say(lang, price.nextOffer.gain ? '{x} daha ekleyin, en az {y} indirim kazanın' : '{x} daha ekleyin, indirim başlasın', { x: fmtMoney(price.nextOffer.missing, m.currency), y: fmtMoney(price.nextOffer.gain ?? 0, m.currency) })}</p>}
        {orderable && cart.length < 40 && <Offers currency={m.currency} ids={price ? price.suggestions ?? [] : cartOffers(m.items, cart)} items={allergy.offered} lang={lang} busy={busy}
          onShown={ids => { if (price || quoteError) ids.forEach(id => offers.current.add(id)); }}
          onPick={i => { offers.current.add(i.id); if (oneTouch(i)) change([...cart, { menuItemId: i.id, quantity: 1 }]); else openItem(i); }} />}
        {!!payTips?.options.length && price?.total != null && <fieldset className="tips">
          <legend>{say(lang, 'Bahşiş eklemek ister misiniz?')}</legend>
          <div className="row">
            <button type="button" aria-pressed={!tip} disabled={busy} onClick={() => setTipChoice(undefined)}>{say(lang, 'Bahşiş yok')}</button>
            {payTips.options.map(o => <button type="button" key={o.value} aria-pressed={!!tip && o.value === tipChoice} disabled={busy} onClick={() => setTipChoice(o.value)}>
              {payTips.kind === 'PERCENT' && `%${o.value} · `}{fmtMoney(o.amount, m.currency)}{o.value === payTips.default && ' · ' + say(lang, 'Önerilen')}</button>)}
          </div>
          {payTips.whole ? <p role="status">{say(lang, 'Karttan çekilecek')} · <strong>{fmtMoney(price.total + tip, m.currency)}</strong></p>
            : !!tip && <p role="status">{say(lang, 'Bahşiş, hesabınızla birlikte karttan çekilir.')}</p>}
        </fieldset>}
        {!reset && !payTips?.options.length && !!tips?.options.length && <details className="card">
          <summary>{say(lang, 'Bahşiş seçenekleri')}</summary>
          <p>{say(lang, 'Kasada iletebilirsiniz. Sepete eklenmez.')}</p>
          <div className="row">{tips.options.map(o => <span className="tag" key={o.value}>{tips.kind === 'PERCENT' && `%${o.value} · `}{fmtMoney(o.amount, m.currency)}{o.value === tips.default && ' · ' + say(lang, 'Önerilen')}</span>)}</div>
        </details>}
        {q.requireName && <label>{w.guestName}
          <input name="guestName" autoComplete="given-name" maxLength={40} required value={guestName} onChange={e => setGuestName(e.target.value.replace(/\d/g, ''))}
            aria-describedby="guest-name-hint" />
          <small id="guest-name-hint">{w.guestHint}</small></label>}
        {member && <MemberBox lang={lang} currency={m.currency} member={member} loyalty={price?.loyalty} spend={spend} busy={busy} canVerify={!!login?.sms} onSpend={spendAs} onVerify={() => setEntry('sms')} onLeave={() => signIn(undefined)} />}
        {reset && callNumber && <div className="stack">
          <NoteKeyboard value={number} onChange={typeNumber} label={numberLabel} maxLength={numberLimit}><label>{numberLabel}{!callNumber.required && ' (' + w.optional + ')'}
            <input autoComplete="off" inputMode={plan ? 'text' : 'numeric'} maxLength={numberLimit} required={callNumber.required} value={number} aria-invalid={!!numberError} aria-describedby="kiosk-number-hint"
              onChange={e => typeNumber(e.target.value)} /></label></NoteKeyboard>
          {numberError ? <small id="kiosk-number-hint" role={planned ? undefined : 'alert'}>{numberError}</small>
            : <small id="kiosk-number-hint">{callNumber.kind === 'TABLE' ? w.tableHint : w.markerHint}</small>}
          {!!plan?.length && <KioskPlan key={plan.length} areas={plan} value={number} lang={lang} onPick={pickTable} />}
        </div>}
        {/* Plan uzundur: uyarı alanın altında kalsa düğmeye basan görmez. */}
        {planned && numberError && <p role="alert">{numberError}</p>}
        <button className="go" disabled={!price || busy || nameMissing || (spend.on && !!spend.draft) || !!(reset && callNumber?.required && !number)} onClick={() => send('ORDER')}>{!price && !quoteError ? w.calc : preselect ? say(lang, 'Seçimi kaydet') : q.direct ? w.send : w.approve}</button>
      </section>}
      {!!preselect?.lines.length && !cart.length && <section className="card stack">
        <p>{say(lang, 'Sepetiniz boş. Kaydederseniz önceki seçiminiz silinir.')}</p>
        <button className="go" disabled={busy} onClick={() => send('ORDER')}>{say(lang, 'Seçimi kaydet')}</button>
      </section>}
      {area === null && !narrowed ? <KioskHome currency={m.currency} home={home ?? []} items={allergy.items} lang={lang} onCategory={setArea} onItem={openItem} onAll={() => setArea([])} />
      : menuSections(found.items).map(({ path, items }, _n, all) => {
        const grouped = all.length > 1 || !!path;
        const Title = grouped ? 'h3' : 'h2';
        const list = items.map(i => {
        const name = i.names?.[lang] || i.name;
        const category = i.category && local(i.category, i.categoryNames, lang);
        // qr2: saat aralığı dışındaki ürün görünür ama sipariş edilemez.
        const canOrder = orderable && !i.availableAt;
        const description = i.descriptions?.[lang] || i.description;
        const allergens = i.allergens || (i.allergenCodes?.length ? i.allergenCodes.map(code => guestAllergen(code, lang)).join(', ') : '');
        return <article className="card stack" key={i.id} id={'guest-item-' + i.id}>
          {i.wideImageUrl && <img loading="lazy" className="wide-photo" src={API_BASE + i.wideImageUrl} alt="" />}
          <div className="row spread">
            <div>{!grouped && category && <small>{category}</small>}<Title lang={lang}>{name}</Title>{i.tag && <span className="tag">{i.tag}</span>}{tagsOf(i).map(tag => <span className="tag" key={tag.id} lang={lang}>{local(tag.name, tag.names, lang)}</span>)}
              {i.availableAt && <span className="tag">{say(lang, 'Şu saatlerde: {saat}', { saat: sayHours(lang, i.availableAt) })}</span>}
              {i.price !== null && <span className="amount">{fmtMoney(i.price, m.currency)}{i.saleUnit === 'KG' && ' / kg'} {i.discount > 0 && <small><s>{fmtMoney(i.price + i.discount, m.currency)}</s></small>} <Approx amount={i.price} rate={foreign} perKg={i.saleUnit === 'KG'} /></span>}
            </div>
            {!i.wideImageUrl && i.imageUrl && <img loading="lazy" className="photo" src={API_BASE + i.imageUrl} alt="" />}
          </div>
          {!!i.separately && <small>{w.separately} <s>{fmtMoney(i.separately, m.currency)}</s></small>}
          {(description || i.calories != null) && <p lang={i.descriptions?.[lang] ? lang : undefined}>{description} {i.calories != null && i.calories + ' kcal'}</p>}
          {i.prepMinutes != null && <small>{say(lang, 'Yaklaşık {n} dakikada hazır', { n: i.prepMinutes })}</small>}
          {!!i.soldToday && <small>{say(lang, 'Bugün {n} adet satıldı', { n: i.soldToday })}</small>}
          {allergens && <strong>{say(lang, 'Alerjenler')} · {allergens}</strong>}
          {allergy.state.get(i.id) === 'UNKNOWN' && <strong>{say(lang, 'Alerjen bilgisi girilmemiş. Personele sorun.')}</strong>}
          {allergy.state.get(i.id) === 'CHOICE' && <strong>{say(lang, 'Seçtiklerinizde alerjen olabilir. Personele sorun.')}</strong>}
          <button aria-expanded={i.id === current} onClick={() => {
            if (current === i.id) return setCurrent('');
            setCurrent(i.id);
            if (!reset) void api.post('/visit', { session, itemId: i.id, ...seenMenu }).catch(() => undefined);
          }}>{i.soldOut ? w.sold : current === i.id ? w.close : name + ' · ' + (canOrder && i.saleUnit === 'KG' ? w.weight : w.details)}</button>
          {canOrder && !i.soldOut && current !== i.id && oneTouch(i) &&
            <button className="go" disabled={busy || cart.length >= 40} onClick={() => {
              change([...cart, { menuItemId: i.id, quantity: 1 }]);
              if (!reset) void api.post('/visit', { session, itemId: i.id, ...seenMenu }).catch(() => undefined);
            }}>{name} · {w.add}</button>}
          {current === i.id && (canOrder && !i.soldOut ? <GuestForm currency={m.currency} item={i} lang={lang} quick={!cart.length && !q.direct && !q.requireName} busy={busy || cart.length >= 40} send={(line, quick) => {
            if (quick) void send('ORDER', line);
            else { change([...cart, line]); setCurrent(''); }
          }} /> : <p>{i.soldOut ? say(lang, 'Ürün tükendi.') : i.availableAt ? say(lang, 'Bu ürün şu saatlerde sipariş edilebilir: {saat}.', { saat: sayHours(lang, i.availableAt) }) : description || name}</p>)}
        </article>;
        });
        return grouped
          ? <section className="stack" key={path || '-'} aria-label={pathIn(items[0], lang) || say(lang, 'Diğer')}><h2>{pathIn(items[0], lang) || say(lang, 'Diğer')}</h2>{list}</section>
          : <div className="stack" key="-">{list}</div>;
      })}
      {!reset && !preselect && <Feedback api={api} session={session} lang={lang} ticketToken={m.feedbackTicket ? m.ticketToken : null} />}
      {!reset && <footer className="row">
        {q.instagram && <a href={q.instagram} rel="noreferrer">Instagram</a>}
        {q.facebook && <a href={q.facebook} rel="noreferrer">Facebook</a>}
        {q.website && <a href={q.website} rel="noreferrer">{say(lang, 'Web sitesi')}</a>}{q.social && <a href={q.social} rel="noreferrer">{say(lang, 'Sosyal medya')}</a>}{q.reviews && <a href={q.reviews} rel="noreferrer">{say(lang, "Google'da yorum yap")}</a>}</footer>}
    </div>
    {watchBasket && !basketTitleVisible && <button type="button" className="go kiosk-basket-link" onClick={() => {
      basketTitle.current?.focus({ preventScroll: true });
      basketTitle.current?.scrollIntoView?.({ block: 'start' });
    }}>
      <span aria-live="polite" aria-atomic="true">{w.view} · {itemCount}{countUnit}{price?.total != null && ' · ' + fmtMoney(price.total, m.currency)}</span>
    </button>}
  </main>;
}
