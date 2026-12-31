import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { SaleItem, TicketLine } from '../../lib/pos';
import { lastRound } from './repeatRound';
import { RepeatRound } from './TicketPanel';

const item = (id: string, over: Partial<SaleItem> = {}) => ({ id, name: id, price: 100, saleUnit: 'PIECE', kind: 'ITEM', ...over }) as SaleItem;
const line = (menuItemId: string | null, sentAt: string | null, over: Partial<TicketLine> = {}) =>
  ({ id: `${menuItemId}-${sentAt}`, menuItemId, name: menuItemId ?? 'Özel', quantity: 1, sent: !!sentAt, sentAt, children: [], note: null, kind: 'ITEM', unitPrice: 100, treat: null, discount: null, ...over }) as TicketLine;
const T1 = '2026-12-31T18:00:00.000Z', T2 = '2026-12-31T18:40:00.000Z';
const of = (lines: TicketLine[], items: SaleItem[]) => lastRound(lines, new Map(items.map(i => [i.id, i])), new Map(), null);

describe('son tur', () => {
  it('yalnız en son gönderilen ürünleri adetleri ve notlarıyla toplar', () => {
    const r = of([line('corba', T1), line('bira', T2, { quantity: 2 }), line('kola', T2, { note: 'buzsuz' })], ['corba', 'bira', 'kola'].map(id => item(id)));
    expect(r?.commands).toEqual([
      { type: 'ADD_ITEM', menuItemId: 'bira', quantity: 2 },
      { type: 'ADD_ITEM', menuItemId: 'kola', quantity: 1, note: 'buzsuz' },
    ]);
    expect(r?.text).toBe('2 bira, 1 kola');
    expect(r?.skipped).toEqual([]);
  });

  it('gönderilmemiş ürün varken ya da hiç gönderilmemişken çıkmaz', () => {
    expect(of([line('bira', T2), line('kola', null)], [item('bira'), item('kola')])).toBeNull();
    expect(of([], [])).toBeNull();
    // Eski sunucu gönderim anını bildirmez.
    expect(of([line('bira', T2, { sentAt: undefined })], [item('bira')])).toBeNull();
  });

  it('tükenen, tartılan, menüden kalkan ve seçimi bilinmeyen ürünü atlar, adını söyler', () => {
    const r = of([line('bira', T2), line('tuk', T2), line('kg', T2), line('yok', T2), line('set', T2, { kind: 'SET' }), line(null, T2)],
      [item('bira'), item('tuk', { soldOut: true }), item('kg', { saleUnit: 'KG' }), item('set', { kind: 'SET' })]);
    expect(r?.commands).toHaveLength(1);
    expect(r?.skipped).toEqual(['tuk', 'kg', 'yok', 'set', 'Özel']);
  });

  it('ikram edilen ürün yeni turda ikram sayılmaz; açık fiyat korunur, eklenecek ürün kalmazsa çıkmaz', () => {
    const r = of([line('bira', T2, { treat: { reason: 'x', note: null, byName: null } }), line('acik', T2, { unitPrice: 750 })], [item('bira'), item('acik', { openPrice: true })]);
    expect(r?.commands).toEqual([{ type: 'ADD_ITEM', menuItemId: 'bira', quantity: 1 }, { type: 'ADD_ITEM', menuItemId: 'acik', quantity: 1, unitPrice: 750 }]);
    expect(of([line('tuk', T2)], [item('tuk', { soldOut: true })])).toBeNull();
  });
});

it('düğme ne ekleyeceğini yazar', async () => {
  let n = 0;
  render(<RepeatRound text="2 Bira, 1 Kola" onRepeat={() => { n++; }} />);
  await userEvent.click(screen.getByRole('button', { name: 'Bir tur daha: 2 Bira, 1 Kola' }));
  expect(n).toBe(1);
});
