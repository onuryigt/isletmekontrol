import { useState } from 'react';
import { fmtMoney } from '../../../lib/format';
import { say } from './guestSay';
import { guestWords } from './guestWords';
import { oneTouch } from './KioskParts';
import type { Item } from './MobileMenu';

/** Bu kadar üründen azında öneri istemeye gerek yoktur; misafir hepsini zaten görür. */
const MIN_ITEMS = 5;
const SHOWN = 3;
const FAST_MINUTES = 15;

const sellable = (i: Item) => !i.soldOut && !i.availableAt && i.saleUnit !== 'KG' && least(i) < Infinity;
const cheapest = (prices: number[], n: number) => [...prices].sort((a, b) => a - b).slice(0, n).reduce((sum, v) => sum + v, 0);
const chosenLeast = (groups: Item['groups']) => groups.filter(g => !g.showWhen?.length).reduce((sum, g) =>
  sum + cheapest(g.options.filter(o => o.active).map(o => o.priceDelta), g.kind === 'PORTION' ? 1 : g.minSelect), 0);
/** Menü paketinde bölümün zorunlu kısmının en ucuzu; kalan parçalar yetmiyorsa Infinity (tükenen parça menüde gelmez). */
function slotLeast(s: Item['slots'][number]): number {
  const need = s.minSelect ?? 0;
  if (s.components.length < (s.allowRepeat ? Math.min(1, need) : need)) return Infinity;
  const prices = s.components.map(c => c.priceDelta + chosenLeast(c.groups));
  return s.allowRepeat && prices.length ? Math.min(...prices) * need : cheapest(prices, need);
}
/** Ürünün en az tutacağı para: zorunlu seçimlerin ve menü bölümlerinin en ucuzu eklenir. */
function least(i: Item): number {
  // Birbirinin yerine geçen bölümlerden yalnız biri doldurulur.
  const either = new Map<string, number>();
  let slots = 0;
  for (const s of i.slots) {
    if (!s.alternativeGroup) slots += slotLeast(s);
    else either.set(s.alternativeGroup, Math.min(either.get(s.alternativeGroup) ?? Infinity, slotLeast(s)));
  }
  return (i.price ?? 0) + chosenLeast(i.groups) + slots + [...either.values()].reduce((sum, v) => sum + v, 0);
}

export interface Suggestion {
  item: Item;
  /** Ürünün panelde bağlı yan ürünlerinden sınıra sığan ilki. */
  side?: Item;
  /** Fiyat gösterilmeyen menüde null. */
  total: number | null;
  /** Seçime göre artabilir. */
  from: boolean;
}

/**
 * Kararsız misafire öneriler. Yan ürünü olan (yemek) önce, yalnız başka ürünün yanında önerilen (içecek) sonra gelir;
 * sonra bugün çok satan. Her kategoriden bir ürün verilmeden aynı kategoriden ikincisi çıkmaz.
 */
export function suggestFor(items: Item[], { max, fast }: { max?: number; fast?: boolean } = {}): Suggestion[] {
  const open = items.filter(sellable);
  const sides = new Set(items.flatMap(i => i.suggestions ?? []));
  const rank = (i: Item) => (i.suggestions?.length ? 2 : sides.has(i.id) ? 0 : 1);
  const fits = (total: number) => max === undefined || total <= max;
  const list = open
    .filter(i => (i.price === null ? max === undefined : fits(least(i))) && (!fast || (i.prepMinutes != null && i.prepMinutes <= FAST_MINUTES)))
    .sort((a, b) => rank(b) - rank(a) || (b.soldToday ?? 0) - (a.soldToday ?? 0));
  const seen = new Map<string, number>();
  const turn = new Map(list.map(i => {
    const key = i.categoryPath?.[0] ?? i.category ?? '';
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return [i.id, n];
  }));
  return list
    .sort((a, b) => Number(rank(a) === 0) - Number(rank(b) === 0) || turn.get(a.id)! - turn.get(b.id)!)
    .map(item => {
      const own = least(item);
      const side = (item.suggestions ?? []).flatMap(id => open.filter(s => s.id === id)).find(s => fits(own + least(s)) && (!fast || (s.prepMinutes ?? 0) <= FAST_MINUTES));
      return { item, side, total: item.price === null ? null : own + (side ? least(side) : 0), from: !oneTouch(item) || (!!side && !oneTouch(side)) };
    });
}

/** Menünün yarısının ve dörtte üçünün altında kaldığı fiyat, okunur bir tutara yuvarlanmış; bütün menüyü kapsayan basamak çıkmaz. */
export function priceLevels(items: Item[]): number[] {
  const prices = items.filter(i => sellable(i) && i.price !== null).map(least).filter(p => p > 0).sort((a, b) => a - b);
  if (!prices.length) return [];
  const round = (v: number) => {
    const step = 10 ** Math.floor(Math.log10(v)) / 2;
    return Math.ceil(v / step) * step;
  };
  const at = (part: number) => round(prices[Math.ceil(prices.length * part) - 1]!);
  return [...new Set([at(1 / 2), at(3 / 4)])].filter(v => v < prices.at(-1)!);
}

/** "Bana öner": yalnız telefondaki menüyle çalışır; seçimler sunucuya gitmez ve saklanmaz. */
export function GuestSuggest({ menu, items, lang, currency, canAdd, busy, onAdd, onOpen }: { /** Bütün menü; küçük menüde öneri sorulmaz. */ menu: Item[]; /** Önerilebilecekler: alerji ve etiket seçimine uyanlar. */ items: Item[]; lang: string; currency?: string; canAdd: boolean; busy: boolean; onAdd(items: Item[]): void; onOpen(i: Item): void }) {
  const w = guestWords(lang);
  const [max, setMax] = useState<number>();
  const [fast, setFast] = useState(false);
  const [from, setFrom] = useState(0);
  if (menu.filter(sellable).length < MIN_ITEMS) return null;
  const levels = priceLevels(items);
  const limit = max !== undefined && levels.includes(max) ? max : undefined;
  const quick = items.some(i => sellable(i) && i.prepMinutes != null && i.prepMinutes <= FAST_MINUTES);
  const all = suggestFor(items, { max: limit, fast: fast && quick });
  const start = from < all.length ? from : 0;
  const name = (i: Item) => i.names?.[lang] || i.name;
  const pickMax = (v?: number) => { setMax(v); setFrom(0); };
  return <details className="card"><summary>{say(lang, 'Karar veremedim, bana öner')}</summary>
    <div className="stack">
      {!!levels.length && <div className="stack" role="group" aria-label={say(lang, 'Bir kişi için ne kadar ayırıyorsunuz?')}>
        <span>{say(lang, 'Bir kişi için ne kadar ayırıyorsunuz?')}</span>
        <div className="row">{[...levels, undefined].map(v => <button type="button" key={v ?? 'all'} aria-pressed={limit === v} className={limit === v ? 'go' : undefined} onClick={() => pickMax(v)}>
          {v === undefined ? say(lang, 'Fark etmez') : say(lang, 'En çok {x}', { x: fmtMoney(v, currency) })}</button>)}</div>
      </div>}
      {quick && <label><input type="checkbox" checked={fast} onChange={e => { setFast(e.target.checked); setFrom(0); }} /> {say(lang, 'Acelem var ({n} dakikaya kadar)', { n: FAST_MINUTES })}</label>}
      {all.length ? <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {all.slice(start, start + SHOWN).map(({ item, side, total, from: least }) => {
          const both = [item, ...(side ? [side] : [])];
          const add = canAdd && both.every(oneTouch);
          return <li key={item.id} className="row spread rule">
            <div className="stack">
              <span lang={lang}><strong>{name(item)}</strong>{side && <> · {say(lang, 'Yanında {ad}', { ad: name(side) })}</>}</span>
              {total !== null && <span className="amount">{least ? say(lang, '{x} tutarından başlar', { x: fmtMoney(total, currency) }) : fmtMoney(total, currency)}</span>}
              {!!item.soldToday && <small>{say(lang, 'Bugün {n} adet satıldı', { n: item.soldToday })}</small>}
              {item.prepMinutes != null && <small>{say(lang, 'Yaklaşık {n} dakikada hazır', { n: item.prepMinutes })}</small>}
            </div>
            {add ? <button type="button" className="go" disabled={busy} onClick={() => onAdd(both)}>{both.map(name).join(' + ')} · {w.add}</button>
              : <button type="button" disabled={busy} onClick={() => onOpen(item)}>{name(item)} · {w.details}</button>}
          </li>;
        })}
      </ul> : <p role="status">{say(lang, 'Bu seçime uyan ürün yok.')}</p>}
      {all.length > SHOWN && <button type="button" onClick={() => setFrom(start + SHOWN < all.length ? start + SHOWN : 0)}>{say(lang, 'Başka öner')}</button>}
    </div>
  </details>;
}
