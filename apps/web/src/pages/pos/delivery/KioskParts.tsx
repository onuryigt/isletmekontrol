import { useEffect } from 'react';
import { guestWords } from './guestWords';
/** Misafir menüsünün öneri şeridi ile kioskun ana sayfası ve "burada mı, paket mi" sorusu (docs/sozlesme/oneri-ve-kiosk.md). */
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import type { MemberLogin } from './KioskMember';
import type { PlanArea } from './KioskPlan';
import type { Item } from './MobileMenu';
import type { Line } from './types';

type Names = Record<string, string>;
export type Place = 'HERE' | 'TAKEAWAY' | 'STAFF';
export type HomeEntry = { kind: 'ITEM'; id: string } | { kind: 'CATEGORY'; id: string; name: string; names?: Names; path: string[]; imageUrl?: string | null };
/** Kiosk menüsünde yalnız doldurulan ayarlar gelir. */
export type KioskSettings = {
  memberLogin?: MemberLogin; outOfService?: boolean; idleSeconds?: number; askPlace?: boolean; staffOrder?: boolean; home?: HomeEntry[];
  callNumber?: { required: boolean; kind: 'MARKER' | 'TABLE'; maxLength: number; plan?: PlanArea[] };
};

/** Şu an tek başına sipariş edilebilir mi. */
const open = (i: Item) => !i.soldOut && !i.availableAt;
/** Seçimsiz, adetle satılan ürün tek dokunuşla sepete girer. */
export const oneTouch = (i: Item) => i.saleUnit !== 'KG' && !i.groups.length && !i.slots.length;

/** Sepetteki ürünlerin menüde bağlı önerileri; sepettekiler (menü bileşeni dahil) çıkar. */
export function cartOffers(items: Item[], cart: Line[]): string[] {
  const inCart = new Set(cart.flatMap(l => [l.menuItemId, ...(l.components ?? []).map(c => c.menuItemId)]));
  return [...new Set(cart.flatMap(l => items.find(i => i.id === l.menuItemId)?.suggestions ?? []))].filter(id => !inCart.has(id)).slice(0, 5);
}

/** `onShown`: ekrana gelen öneriler; panel önerinin sonucunu bununla sayar. */
export function Offers({ currency, ids, items, lang, busy, onPick, onShown }: { currency?: string; ids: string[]; items: Item[]; lang: string; busy: boolean; onPick(i: Item): void; onShown(ids: string[]): void }) {
  const w = guestWords(lang);
  const list = ids.flatMap(id => items.filter(i => i.id === id && open(i)));
  useEffect(() => onShown(list.map(i => i.id)));
  if (!list.length) return null;
  return <section aria-label={w.offers} className="stack offers">
    <strong>{w.offers}</strong>
    <div className="row">{list.map(i => <button type="button" key={i.id} disabled={busy} onClick={() => onPick(i)}>
      {i.imageUrl && <img src={API_BASE + i.imageUrl} alt="" loading="lazy" />}
      <span lang={lang}>{i.names?.[lang] || i.name}</span>
      {i.price !== null && <small>{fmtMoney(i.price, currency)}{i.saleUnit === 'KG' && ' / kg'}</small>}
    </button>)}</div>
  </section>;
}

export function PlaceChoice({ staff, lang, name, theme, onPick, onCancel, languagePicker }: { staff?: boolean; languagePicker?: React.ReactNode; lang: string; name: string; theme?: string; onPick(p: Place): void; onCancel(): void }) {
  const w = guestWords(lang);
  return <main lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'} className={'p7 full kiosk ' + (theme ?? '').toLowerCase()}><div className="card stack">
    <h1>{name}</h1>
    {languagePicker}
    <p>{w.where}</p>
    <button className="go" onClick={() => onPick('HERE')}>{w.eat}</button>
    <button className="go" onClick={() => onPick('TAKEAWAY')}>{w.take}</button>
    {staff && <button onClick={() => onPick('STAFF')}>{w.staff}</button>}
    <button onClick={onCancel}>{w.cancel}</button>
  </div></main>;
}

export function KioskHome({ currency, home, items, lang, onCategory, onItem, onAll }: { currency?: string; home: HomeEntry[]; items: Item[]; lang: string; onCategory(path: string[]): void; onItem(i: Item): void; onAll(): void }) {
  const w = guestWords(lang);
  return <section aria-label={w.home} className="kiosk-home">
    {home.map(h => {
      const item = h.kind === 'ITEM' ? items.find(i => i.id === h.id) : undefined;
      if (h.kind === 'ITEM' && !item) return null;
      const image = h.kind === 'ITEM' ? item!.imageUrl : h.imageUrl;
      const names = h.kind === 'ITEM' ? item!.names : h.names;
      return <button type="button" className="card" key={h.kind + h.id} onClick={() => (h.kind === 'ITEM' ? onItem(item!) : onCategory(h.path))}>
        {image && <img src={API_BASE + image} alt="" />}
        <strong lang={lang}>{names?.[lang] || (h.kind === 'ITEM' ? item!.name : h.name)}</strong>
        {item && item.price !== null && <span>{fmtMoney(item.price, currency)}</span>}
      </button>;
    })}
    <button type="button" className="card" onClick={onAll}><strong>{w.all}</strong></button>
  </section>;
}

/** Ürünün kategori yolu verilen yolla başlıyor mu. */
export const under = (path: string[]) => (i: Item) => path.every((name, n) => i.categoryPath?.[n] === name);
