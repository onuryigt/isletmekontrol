import { defaultBlocks, sampleBill, sampleKitchen } from './printing/receipt-blocks';
import { renderReceipt } from './printing/receipt-render';

const text = (kind: 'BILL' | 'KITCHEN', data: object) => JSON.stringify(renderReceipt(kind, defaultBlocks(kind), data as never, 42));

it('işletmenin kendi türü hesap ve mutfak fişinde hazır tür adının yerine yazılır', () => {
  const quick = { tableName: null, areaName: null, orderType: 'TAKEAWAY' };
  expect(text('BILL', { ...sampleBill(), ...quick })).toContain('Tür: Gel-al');
  const own = text('BILL', { ...sampleBill(), ...quick, typeName: 'Araca servis' });
  expect(own).toContain('Tür: Araca servis');
  expect(own).not.toContain('Gel-al');
  expect(text('KITCHEN', { ...sampleKitchen(), ...quick, typeName: 'Araca servis' })).toContain('Araca servis');
});
