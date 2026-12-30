/** Kioskta salon planı: müşteri oturduğu masaya dokunur (docs/sozlesme/oneri-ve-kiosk.md). Masanın dolu olup olmadığı gösterilmez. */
import { useState } from 'react';

import { type GuestPhrase, say } from './guestSay';

interface Box { x: number; y: number; w: number; h: number }
export interface PlanArea {
  name: string; cols: number; rows: number;
  /** Yön bulmaya yarayan kapı, kasa, bölücü. */
  places: (Box & { kind: string; label?: string })[];
  tables: (Box & { name: string; round?: boolean })[];
}

const PLACE: Record<string, GuestPhrase> = { CASHIER: 'Kasa', DOOR_OPEN: 'Kapı', DOOR_CLOSED: 'Kapı', WC: 'Tuvalet', BAR: 'Bar', KITCHEN: 'Mutfak', STAIRS: 'Merdiven' };
const at = (b: Box) => ({ gridColumn: `${b.x + 1} / span ${b.w}`, gridRow: `${b.y + 1} / span ${b.h}` });
/** Boşluksuz yazılan ad da o masadır; sunucu da böyle eşler. */
export const same = (a: string, b: string) => fold(a) === fold(b);
const fold = (s: string) => s.replace(/\s+/g, '').toLocaleLowerCase('tr');

export function KioskPlan({ areas, value, lang, onPick }: { areas: PlanArea[]; value: string; lang: string; onPick(name: string): void }) {
  const [shown, show] = useState(() => Math.max(0, areas.findIndex((a) => a.tables.some((x) => same(x.name, value)))));
  const area = areas[shown] ?? areas[0]!;
  // Boş satır ve sütunlar yer kaplamasın: plan dolu alana kırpılır.
  const all: Box[] = [...area.tables, ...area.places];
  const left = Math.min(...all.map((b) => b.x)), top = Math.min(...all.map((b) => b.y));
  const cols = Math.max(...all.map((b) => b.x + b.w)) - left, rows = Math.max(...all.map((b) => b.y + b.h)) - top;
  const move = <T extends Box>(b: T) => ({ ...b, x: b.x - left, y: b.y - top });
  return <div role="group" aria-label={say(lang, 'Masanıza dokunun')} className="stack kiosk-plan">
    <strong>{say(lang, 'Masanıza dokunun')}</strong>
    {areas.length > 1 && <div className="row">{areas.map((a, i) => <button type="button" key={a.name} aria-pressed={a === area} onClick={() => show(i)}>{a.name}</button>)}</div>}
    {/* Plan salonun gerçek yerleşimidir; sağdan sola dilde aynalanmaz. */}
    <div className="map" dir="ltr" style={{ gridTemplateColumns: `repeat(${cols}, minmax(52px, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(52px, auto))` }}>
      {area.places.map(move).map((p, i) => <span key={i} className="place" style={at(p)}>{p.label ?? (PLACE[p.kind] ? say(lang, PLACE[p.kind]!) : '')}</span>)}
      {area.tables.map(move).map((x) => <button type="button" key={x.name} data-round={x.round || undefined} aria-pressed={same(x.name, value)} style={at(x)} onClick={() => onPick(same(x.name, value) ? '' : x.name)}>{x.name}</button>)}
    </div>
  </div>;
}
