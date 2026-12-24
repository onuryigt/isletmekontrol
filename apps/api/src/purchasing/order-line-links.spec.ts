import { dec, ZERO } from '../stock/stock';
import { notStockedByLine, skippedShare, stockedShare } from './order-line-links';

const line = (receivedToStock: boolean, skipped = 0, stockedByOthers = 0) => ({ receivedToStock, skipped: dec(skipped), stockedByOthers: dec(stockedByOthers) });

describe('fatura ve sipariş bağlarının stok payı', () => {
  it('teslim yoksa bağlı miktarın tamamı faturayla girer', () => {
    expect(Number(stockedShare(dec(5), line(false)))).toBe(5);
  });
  it('mal teslimle girdiyse yalnız teslimin atlayıp karşılıksız kalan miktarı girer', () => {
    expect(Number(stockedShare(dec(5), line(true)))).toBe(0);
    expect(Number(stockedShare(dec(5), line(true, 3)))).toBe(3);
    expect(Number(stockedShare(dec(5), line(true, 9, 7)))).toBe(2);
    expect(Number(stockedShare(dec(5), line(true, 9)))).toBe(5);
  });
  it('teslim, faturayla girmiş ve henüz düşülmemiş miktarı atlar', () => {
    expect(Number(skippedShare(dec(4), dec(6), ZERO))).toBe(4);
    expect(Number(skippedShare(dec(4), dec(6), dec(4)))).toBe(2);
    expect(Number(skippedShare(dec(4), dec(6), dec(8)))).toBe(0);
  });
  it('stoğa girmeyen miktar faturanın birimiyle toplanır', () => {
    const link = (id: string, quantity: number, baseQuantity: number) => ({ id, invoiceLineId: 'k', orderId: 's', orderLineId: id, quantity: dec(quantity), baseQuantity: dec(baseQuantity) });
    const out = notStockedByLine([link('a', 2000, 2), link('b', 1000, 1)], new Map([['a', dec(0.5)], ['b', dec(1)]]));
    expect(Number(out.get('k'))).toBe(1500);
  });
});
