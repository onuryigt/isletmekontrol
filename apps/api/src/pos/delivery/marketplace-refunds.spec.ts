import { refundTotals } from './marketplace-refunds';

describe('Sipariş iade karşılaştırması', () => {
  it('yalnız başarılı tutarı karşılaştırır, kalan kuruşu korur', () => {
    expect(refundTotals(100, 51, [
      { reference: '1', amount: 49, state: 'SUCCEEDED' },
      { reference: '2', amount: 1, state: 'SUCCEEDED' },
      { reference: '3', amount: 50, state: 'PENDING' },
      { reference: '4', amount: 100, state: 'FAILED' },
    ])).toMatchObject({ succeeded: 50, pending: 50, difference: -1, bankVerified: false, fiscalVerified: false });
  });
  it('boş liste ve sıfır fark da banka veya mali onay vermez', () => {
    expect(refundTotals(100, 0, [])).toMatchObject({ difference: 0, bankVerified: false, fiscalVerified: false });
  });
  it('bir kuruş fazla bekleyen iadede raporu durdurur', () => {
    expect(() => refundTotals(100, 0, [
      { reference: '1', amount: 100, state: 'SUCCEEDED' },
      { reference: '2', amount: 1, state: 'PENDING' },
    ])).toThrow(/aşıyor/);
  });
});
