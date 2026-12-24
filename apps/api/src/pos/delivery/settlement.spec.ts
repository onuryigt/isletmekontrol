import type { FinancialSnapshot } from './reconcile';
import { checkSettlement } from './settlement';

const sale: FinancialSnapshot = {
  externalId: '007', status: 'DELIVERED', ticketState: 'PAID', paid: true,
  stopped: false, waiting: false, conflict: false, paymentChannel: 'ONLINE',
  localTotal: 10000, localRefund: 0, commissionBp: 500,
};
const row = { externalId: sale.externalId, gross: 10000, refund: 0, commission: 500, deductions: 100, net: 9400 };

describe('Kuruş bazında hakediş karşılaştırması', () => {
  it.each([[0,500], [1,500], [10,500], [11,499], [5000,250], [9990,1], [9991,0], [10000,0]])(
    '%i kuruş iade için tahmini komisyonu yalnız bir kez yuvarlar', (refund, commission) => {
      const net = row.gross - refund - commission - row.deductions;
      expect(checkSettlement({ ...row, refund, commission, net }, { ...sale, localRefund: refund }))
        .toMatchObject({ issues: [], calculatedNet: net, estimatedCommission: commission });
    });
  it('en yüksek tutar ve oran çarpımı tam kuruş kalır', () => {
    const max = 2147483647;
    expect(checkSettlement({ ...row, gross: max, commission: max, net: -100 },
      { ...sale, localTotal: max, commissionBp: 10000 })).toMatchObject({ issues: [], estimatedCommission: max });
  });
  it('bildirilen iade farkı komisyon tahmininin tabanını değiştirmez', () => {
    expect(checkSettlement({ ...row, refund: 5000, commission: 250, net: 4649 }, sale))
      .toMatchObject({ calculatedNet: 4650, estimatedCommission: 500, issues: ['REFUND', 'COMMISSION', 'NET'] });
  });
  it.each([{ paid: false }, { conflict: true }, { ticketState: 'OPEN' }, { commissionBp: 10001 },
    { localRefund: 10001 }, { localRefund: -1 }])('tutarsız yerel kaydı eşleşmiş göstermez %o', change => {
    expect(checkSettlement(row, { ...sale, ...change }).issues).toContain('CONFLICT');
  });
  it('oranı girilmemiş sipariş çelişkili kayıt diye gösterilmez; asıl çelişki yine bildirilir', () => {
    const noRate = { ...sale, commissionBp: null };
    // Bugünkü ekran CONFLICT için "Aynı sipariş numarasında çelişen kayıt var" yazar; oran eksikken bu doğru değildir.
    for (const commission of [0, row.commission]) {
      expect(checkSettlement({ ...row, commission, net: row.net + row.commission - commission }, noRate)).toMatchObject({ issues: ['COMMISSION'], estimatedCommission: null, commissionMissing: true });
    }
    for (const change of [{ paid: false }, { ticketState: 'OPEN' }, { localRefund: 10001 }, { localRefund: null }]) {
      const result = checkSettlement(row, { ...noRate, ...change });
      expect(result).toMatchObject({ issues: expect.arrayContaining(['CONFLICT']), commissionMissing: true });
      expect(result.issues).not.toContain('COMMISSION');
    }
    expect(checkSettlement(row, { ...noRate, conflict: true }).issues).toEqual(['CONFLICT', 'COMMISSION']);
    expect(checkSettlement(row, sale)).not.toHaveProperty('commissionMissing');
    // Yalnız sipariş kaydı çelişkiliyse tahmin yine hesaplanır.
    expect(checkSettlement(row, { ...sale, conflict: true })).toMatchObject({ issues: ['CONFLICT'], estimatedCommission: 500 });
  });
  it('uzaktan iptal gelince tutarlar eşleşse de uyarır', () => {
    expect(checkSettlement(row, { ...sale, stopped: true }).issues).toEqual(['CANCELLED']);
  });
});
