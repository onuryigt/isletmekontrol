import { shareReturned } from './returned-goods';

const line = (id: string, quantity: number, cost: number, entryId = 'e') => ({ id, entryId, productId: 'un', quantity, cost });

describe('geri giden mal', () => {
  it('fiyatı en yakın satırdan düşer, satırı aşan kısım öteki satıra geçer', () => {
    const lines = [line('a', 10, 1000), line('b', 5, 1500), line('c', 10, 1500, 'baska')];
    expect(shareReturned(lines, [{ entryIds: ['e'], productId: 'un', quantity: 4, cost: 1500 }])).toEqual(new Map([['b', 4]]));
    expect(shareReturned(lines, [{ entryIds: ['e'], productId: 'un', quantity: 7, cost: 1500 }])).toEqual(new Map([['b', 5], ['a', 2]]));
    expect(shareReturned(lines, [{ entryIds: ['e'], productId: 'un', quantity: 99, cost: null }])).toEqual(new Map([['a', 10], ['b', 5]]));
    expect(shareReturned(lines, [{ entryIds: ['e'], productId: 'tuz', quantity: 1, cost: 1 }]).size).toBe(0);
  });
});
