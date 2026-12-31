import { useState } from 'react';
import { kgText } from '../../../lib/posCatalog';
import { say } from './guestSay';

export interface BillLine { name: string; quantity: number; unit: string | null; total: number; /** Satırın ödenecek tutarı (eski sunucuda yok). */ due?: number }

/** Tartılı ve gecelik kalem bütün olarak seçilir. */
const units = (l: BillLine) => (l.unit || !Number.isInteger(l.quantity) ? 1 : l.quantity);

/** Seçilen kalemlerin payı: kendi adedi kadar, ortak kalemde kişi sayısına bölünmüş. Yukarı yuvarlanır; kalan tutarı geçmez. */
export function shareOf(lines: BillLine[], own: Record<string, number>, shared: Record<string, boolean>, people: number, remaining: number): number {
  const sum = keyed(lines).reduce((a, [key, l]) => a + (l.due ?? 0) * (shared[key] ? 1 / people : Math.min(own[key] ?? 0, units(l)) / units(l)), 0);
  return Math.min(remaining, Math.ceil(sum - 1e-6));
}
/** Hesap yenilenince seçim aynı üründe kalsın: anahtar ürünün adı ve kaçıncı satırı olduğudur. */
function keyed(lines: BillLine[]): [string, BillLine][] {
  const seen: Record<string, number> = {};
  return lines.map((l) => { seen[l.name] = (seen[l.name] ?? 0) + 1; return [`${l.name}#${seen[l.name]}`, l]; });
}

/** Misafir yediklerini seçer, payına düşeni görür. Yalnız ekranda hesaplanır: adisyonu bölmez, ödeme almaz. */
export function GuestShare({ own, setOwn, shared, setShared, lines, people, setPeople, remaining, lang, money, nameOf }: {
  own: Record<string, number>; setOwn(v: Record<string, number>): void; shared: Record<string, boolean>; setShared(v: Record<string, boolean>): void;
  lines: BillLine[]; people: number; setPeople(n: number): void; remaining: number; lang: string; money(amount: number): string; nameOf(name: string): string;
}) {
  const [opened, setOpened] = useState(false);
  const rows = keyed(lines).filter(([, l]) => (l.due ?? 0) > 0);
  if (!rows.length || lines.some((l) => l.due === undefined)) return null;
  const share = (key: string) => {
    if (!shared[key] && people < 2) setPeople(2);
    setShared({ ...shared, [key]: !shared[key] }); setOwn({ ...own, [key]: 0 });
  };
  return <>
    <button type="button" aria-expanded={opened} onClick={() => setOpened(!opened)}>{say(lang, 'Payımı hesapla')}</button>
    {opened && <div className="stack">
      <small>{say(lang, 'Yediklerinizi seçin. Paylaştığınız ürün için "Ortak" düğmesine basın; tutarı kişi sayısına bölünür.')}</small>
      <div>{rows.map(([key, l]) => {
        const max = units(l), name = nameOf(l.name), n = shared[key] ? 0 : Math.min(own[key] ?? 0, max);
        const turn = (by: number) => { setOwn({ ...own, [key]: n + by }); setShared({ ...shared, [key]: false }); };
        return <div className="row spread rule" key={key}>
          <span>{l.unit ? `${kgText(l.quantity)} ${l.unit} ` : ''}{name}</span>
          <div className="row">
            <button type="button" aria-label={say(lang, 'Azalt: {ad}', { ad: name })} disabled={!n} onClick={() => turn(-1)}>−</button>
            <span aria-live="polite">{max > 1 ? `${n} / ${max}` : n}</span>
            <button type="button" aria-label={say(lang, 'Artır: {ad}', { ad: name })} disabled={n >= max} onClick={() => turn(1)}>+</button>
            <button type="button" aria-pressed={!!shared[key]} aria-label={say(lang, 'Ortak: {ad}', { ad: name })} onClick={() => share(key)}>{say(lang, 'Ortak')}</button>
          </div></div>;
      })}</div>
      <div className="row spread" role="status"><strong>{say(lang, 'Payınız')}</strong><strong>{money(shareOf(lines, own, shared, Math.max(1, people), remaining))}</strong></div>
    </div>}
  </>;
}
