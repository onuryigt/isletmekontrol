/** QR menünün üstündeki afişler: yana kaydırılan görseller ve ürün kartları (docs/sozlesme/qr-menu-afisi.md). */
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import { guestWords } from './guestWords';
import type { Item } from './MobileMenu';

export type Banner = { id: string; title: string | null; url?: string; itemId?: string };

export function GuestBanners({ banners, items, lang, currency, onPick }: { banners: Banner[]; items: Item[]; lang: string; currency?: string; onPick(i: Item): void }) {
  const list = banners.flatMap(b => {
    const item = b.itemId ? items.find(i => i.id === b.itemId) : undefined;
    return b.itemId && !item ? [] : [{ ...b, item }];
  });
  if (!list.length) return null;
  return <section className="banners" aria-label={guestWords(lang).banners}>{list.map(({ id, title, url, item }) => {
    if (!item) return <img key={id} className="card" src={API_BASE + url} alt={title ?? ''} />;
    const image = item.wideImageUrl ?? item.imageUrl;
    return <button type="button" className="card" key={id} onClick={() => onPick(item)}>
      {image && <img src={API_BASE + image} alt="" />}
      {title && <small>{title}</small>}
      <strong lang={lang}>{item.names?.[lang] || item.name}</strong>
      {item.price !== null && <span>{fmtMoney(item.price, currency)}{item.saleUnit === 'KG' && ' / kg'}</span>}
    </button>;
  })}</section>;
}
