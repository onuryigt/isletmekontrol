/** Misafir menüsünün öneri şeridi ile kioskun ana sayfası ve "burada mı, paket mi" sorusu (docs/sozlesme/oneri-ve-kiosk.md). */
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import type { MemberLogin } from './KioskMember';
import type { Item } from './MobileMenu';
import type { Line } from './types';

type Names = Record<string, string>;
export type Place = 'HERE' | 'TAKEAWAY';
export type HomeEntry = { kind: 'ITEM'; id: string } | { kind: 'CATEGORY'; id: string; name: string; names?: Names; path: string[]; imageUrl?: string | null };
/** Kiosk menüsünde yalnız doldurulan ayarlar gelir. */
export type KioskSettings = {
  memberLogin?: MemberLogin; outOfService?: boolean; idleSeconds?: number; askPlace?: boolean; home?: HomeEntry[];
  callNumber?: { required: boolean; kind: 'MARKER' | 'TABLE'; maxLength: number };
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

export function Offers({ ids, items, lang, busy, onPick }: { ids: string[]; items: Item[]; lang: string; busy: boolean; onPick(i: Item): void }) {
  const list = ids.flatMap(id => items.filter(i => i.id === id && open(i)));
  if (!list.length) return null;
  return <section aria-label="Yanına ister misiniz?" className="stack offers">
    <strong>Yanına ister misiniz?</strong>
    <div className="row">{list.map(i => <button type="button" key={i.id} disabled={busy} onClick={() => onPick(i)}>
      {i.imageUrl && <img src={API_BASE + i.imageUrl} alt="" loading="lazy" />}
      <span lang={lang}>{i.names?.[lang] || i.name}</span>
      {i.price !== null && <small>{fmtMoney(i.price)}{i.saleUnit === 'KG' && ' / kg'}</small>}
    </button>)}</div>
  </section>;
}

export function PlaceChoice({ name, theme, onPick, onCancel }: { name: string; theme?: string; onPick(p: Place): void; onCancel(): void }) {
  return <main className={'p7 full kiosk ' + (theme ?? '').toLowerCase()}><div className="card stack">
    <h1>{name}</h1>
    <p>Siparişinizi nerede yiyeceksiniz?</p>
    <button className="go" onClick={() => onPick('HERE')}>Burada yiyeceğim</button>
    <button className="go" onClick={() => onPick('TAKEAWAY')}>Paket alacağım</button>
    <button onClick={onCancel}>Vazgeç ve başa dön</button>
  </div></main>;
}

export function KioskHome({ home, items, lang, onCategory, onItem, onAll }: { home: HomeEntry[]; items: Item[]; lang: string; onCategory(path: string[]): void; onItem(i: Item): void; onAll(): void }) {
  return <section aria-label="Ana sayfa" className="kiosk-home">
    {home.map(h => {
      const item = h.kind === 'ITEM' ? items.find(i => i.id === h.id) : undefined;
      if (h.kind === 'ITEM' && !item) return null;
      const image = h.kind === 'ITEM' ? item!.imageUrl : h.imageUrl;
      const names = h.kind === 'ITEM' ? item!.names : h.names;
      return <button type="button" className="card" key={h.kind + h.id} onClick={() => (h.kind === 'ITEM' ? onItem(item!) : onCategory(h.path))}>
        {image && <img src={API_BASE + image} alt="" />}
        <strong lang={lang}>{names?.[lang] || (h.kind === 'ITEM' ? item!.name : h.name)}</strong>
        {item && item.price !== null && <span>{fmtMoney(item.price)}</span>}
      </button>;
    })}
    <button type="button" className="card" onClick={onAll}><strong>Bütün menü</strong></button>
  </section>;
}

/** Ürünün kategori yolu verilen yolla başlıyor mu. */
export const under = (path: string[]) => (i: Item) => path.every((name, n) => i.categoryPath?.[n] === name);
