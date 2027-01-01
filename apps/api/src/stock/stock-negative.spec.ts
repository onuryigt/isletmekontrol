import { type NegativeFacts, negativeReasons } from './stock-negative';

const facts = (x: Partial<NegativeFacts>): NegativeFacts => ({ short: 5, orders: [], transfers: [], warehouses: [], unproduced: false, recipe: null, neverIn: false, ...x });
const order = (quantity: number) => ({ id: 'o', no: 'S-1', supplierName: 'T', quantity, expectedDate: null });
const kinds = (x: Partial<NegativeFacts>) => negativeReasons(facts(x)).map((r) => r.kind);

describe('eksi stokun nedeni', () => {
  it('eksiği kapatan kayıt kapatmayandan önce gelir; siparişler birlikte sayılır', () => {
    const warehouses = [{ id: 'w', name: 'Ana', quantity: 9 }];
    expect(kinds({ orders: [order(2)], warehouses })).toEqual(['warehouse', 'order']);
    expect(negativeReasons(facts({ orders: [order(2), order(3)], warehouses }))[0]).toMatchObject({ kind: 'order', quantity: 2, covers: true, more: 1 });
  });
  it('reçete ancak bir porsiyon olağan alışın yarısını bitiriyorsa söylenir ve başa geçer', () => {
    const recipe = (perPortion: number) => ({ id: 'r', name: 'Poğaça', perPortion, usualEntry: 50 });
    expect(kinds({ recipe: recipe(25), orders: [order(9)] })).toEqual(['recipe', 'order']);
    expect(kinds({ recipe: recipe(24) })).toEqual([]);
  });
  it('hiç giriş olmaması yalnız başka neden yoksa yazılır', () => {
    expect(kinds({ neverIn: true })).toEqual(['neverIn']);
    expect(kinds({ neverIn: true, unproduced: true })).toEqual(['production']);
  });
});
