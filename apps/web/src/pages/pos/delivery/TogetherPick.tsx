import { useLanguage } from '../terminalLanguage';
import type { Together } from './types';

const list = (numbers: number[]) => numbers.map(n => '#' + n).join(', ');

/** Kuryeye verilen ya da yola çıkan paketin yanına eklenebilecekler; hiçbiri kendiliğinden seçilmez. */
export function TogetherPick({ value, picked, disabled, onPick }: { value: Together; picked: string[]; disabled: boolean; onPick: (ids: string[]) => void }) {
  const { t: tr } = useLanguage();
  const { by, orders, soon } = value;
  const name = value.name ?? '';
  const all = orders.length > 1 && picked.length < orders.length;
  if (!orders.length && !soon.length) return null;
  return <fieldset className="row"><legend>{by === 'COURIER' ? tr('Bu kuryedeki öteki paketler', 'Other orders with this courier')
    : by === 'PLACE' ? tr('Aynı mahalleye giden: {name}', 'Going to the same neighbourhood: {name}', { name })
    : tr('Aynı bölgeye giden: {name}', 'Going to the same zone: {name}', { name })}</legend>
    {orders.map(o => <button key={o.id} type="button" disabled={disabled} aria-pressed={picked.includes(o.id)}
      onClick={() => onPick(picked.includes(o.id) ? picked.filter(id => id !== o.id) : [...picked, o.id])}>{'#' + o.number}
      {o.address && <small style={{ display: 'block', maxWidth: 240, color: 'inherit', fontWeight: 400, whiteSpace: 'normal', overflowWrap: 'anywhere' }}><bdi>{o.address}</bdi></small>}</button>)}
    {all && <button type="button" disabled={disabled} onClick={() => onPick(orders.map(o => o.id))}>{tr('Hepsini ekle', 'Add all')}</button>}
    {soon.length > 0 && <small>{soon.map(s => s.minutes ? tr('#{n} yaklaşık {m} dk sonra hazır', '#{n} ready in about {m} min', { n: s.number, m: s.minutes }) : tr('#{n} hazır olmak üzere', '#{n} about to be ready', { n: s.number })).join(' · ')}</small>}
  </fieldset>;
}

export function courierHint(value: Together | null | undefined, shiftId: string) {
  const numbers = value?.couriers.find(c => c.shiftId === shiftId)?.numbers;
  return numbers ? list(numbers) : '';
}
