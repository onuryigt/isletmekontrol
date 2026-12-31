import { useState } from 'react';
import { ALLERGENS } from '../../../lib/allergens';
import { knownPhrase, say } from './guestSay';
import type { Line } from './types';
import type { Item } from './MobileMenu';

type Coded = Pick<Item, 'id' | 'name' | 'names' | 'allergenCodes' | 'allergens' | 'groups' | 'slots'>;
export const guestAllergen = (code: string, lang: string) => { const name = ALLERGENS.find(a => a.code === code)?.name; return name && knownPhrase(name) ? say(lang, name) : code; };

/** HAS: içerir. UNKNOWN: bilgi kodla girilmemiş. CHOICE: kendisi içermiyor, seçenekleri ya da menü içeriği taşıyabilir. */
export function allergyOf(item: Coded, avoid: string[], items: Coded[]): 'HAS' | 'UNKNOWN' | 'CHOICE' | null {
  if (!avoid.length) return null;
  if (item.allergenCodes?.some(c => avoid.includes(c))) return 'HAS';
  // Şubenin serbest metni ("süt ürünü") okunup karşılaştırılamaz.
  if (!item.allergenCodes?.length || item.allergens) return 'UNKNOWN';
  if (item.groups.some(g => g.kind !== 'PORTION')) return 'CHOICE';
  const parts = item.slots.flatMap(s => s.components.map(c => items.find(i => i.id === c.menuItemId)));
  return parts.some(p => !p || allergyOf(p, avoid, items)) ? 'CHOICE' : null;
}

/** Misafirin kaçındığı alerjenler: yalnız bu ekranda durur, sunucuya gitmez ve saklanmaz. */
export function useAllergy(items: Item[]) {
  const [avoid, setAvoid] = useState<string[]>([]);
  // Hepsi sorulur: menüde kodu geçmeyen alerjen, bilgisi girilmemiş üründe olabilir.
  const codes: string[] = items.some(i => i.allergenCodes?.length) ? ALLERGENS.map(a => a.code) : [];
  const active = codes.length ? avoid : [];
  const state = new Map(items.map(i => [i.id, allergyOf(i, active, items)]));
  const has = (id: string) => state.get(id) === 'HAS';
  const inLine = (l: Line) => has(l.menuItemId) || !!l.components?.some(c => has(c.menuItemId));
  return {
    codes, avoid: active, setAvoid, state,
    /** Alerjeni içermeyenler; seçim yokken bütün menü. */
    items: active.length ? items.filter(i => !has(i.id)) : items,
    /** Kendiliğinden önerilebilenler: bilgisi eksik ürün önerilmez, misafir menüde uyarısıyla görür. */
    offered: active.length ? items.filter(i => !state.get(i.id)) : items,
    /** Satır ya da menünün seçilen parçası alerjeni içeriyor. */
    inLine,
    /** İçerdiği bilinmiyor: bilgisi girilmemiş ya da seçimi alerjen taşıyabilir. */
    unsure: (l: Line) => !inLine(l) && !!state.get(l.menuItemId),
  };
}

export function AllergyPicker({ allergy, lang }: { allergy: ReturnType<typeof useAllergy>; lang: string }) {
  const { codes, avoid, setAvoid, state } = allergy;
  if (!codes.length) return null;
  const hidden = [...state.values()].filter(s => s === 'HAS').length;
  return <>
    <details className="card"><summary>{say(lang, 'Alerjim var')}{!!avoid.length && ' · ' + avoid.map(c => guestAllergen(c, lang)).join(', ')}</summary>
      <div role="group" aria-label={say(lang, 'Alerjim var')}>
        {codes.map(c => <label key={c}><input type="checkbox" checked={avoid.includes(c)} onChange={() => setAvoid(avoid.includes(c) ? avoid.filter(v => v !== c) : [...avoid, c])} /> {guestAllergen(c, lang)}</label>)}
      </div></details>
    {!!avoid.length && <p role="status">{say(lang, 'Seçtiğiniz alerjeni içeren {n} ürün gizlendi. Mutfakta bulaşma olabilir; siparişten önce personele sorun.', { n: hidden })}</p>}
  </>;
}
