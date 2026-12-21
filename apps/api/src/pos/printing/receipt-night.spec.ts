/** M26: konaklama kalemi fişte "gece" birimiyle. */
import { defaultBlocks, sampleBill } from './receipt-blocks';
import { documentToText, renderReceipt } from './receipt-render';

describe('fişte miktar birimi', () => {
  it('konaklama satırı "gece" ile, diğer satırlar eskisi gibi', () => {
    const bill = sampleBill();
    bill.lines = [{ ...bill.lines[0], name: 'Oda', quantity: 3, unit: 'gece' }, { ...bill.lines[0], name: 'Çay', quantity: 2 }];
    const out = documentToText(renderReceipt('BILL', defaultBlocks('BILL'), bill, 42, {}));
    expect(out).toContain('3 gece x Oda');
    expect(out).toContain('2 x Çay');
  });
});
