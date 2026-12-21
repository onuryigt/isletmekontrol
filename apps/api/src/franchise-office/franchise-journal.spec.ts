import { franchiseEntryLines } from './franchise-journal';
import { feeInvoiceCalc } from './franchise-office.service';

const maps = new Map();
const net = (lines: { account: { code: string }; debit: number; credit: number }[], code: string) => lines.filter((l) => l.account.code === code).reduce((a, l) => a + l.debit - l.credit, 0);

describe('merkez–şube cari yevmiyesi', () => {
  it('şube tarafı: borç merkeze borçlar hesabını alacaklandırır, ödeme borçlandırır', () => {
    const charge = franchiseEntryLines(maps, { kind: 'CHARGE', amount: 50_000, description: 'Eğitim' }, 'BRANCH')!;
    expect(net(charge, '336')).toBe(-50_000);
    expect(net(charge, '770')).toBe(50_000);
    const pay = franchiseEntryLines(maps, { kind: 'PAYMENT', amount: -20_000, description: 'Havale' }, 'BRANCH')!;
    expect(net(pay, '336')).toBe(20_000);
    expect(net(pay, '102')).toBe(-20_000);
    const given = franchiseEntryLines(maps, { kind: 'TRANSFER', amount: -30_000, description: 'Çekirdek' }, 'BRANCH')!;
    expect(net(given, '153')).toBe(-30_000);
  });

  it('merkez tarafı aynadır; mahsup merkeze yazılmaz', () => {
    const charge = franchiseEntryLines(maps, { kind: 'CHARGE', amount: 50_000, description: 'Eğitim' }, 'HQ')!;
    expect(net(charge, '136')).toBe(50_000);
    expect(net(charge, '600')).toBe(-50_000);
    expect(net(franchiseEntryLines(maps, { kind: 'PAYMENT', amount: -20_000, description: 'Havale' }, 'HQ')!, '136')).toBe(-20_000);
    expect(franchiseEntryLines(maps, { kind: 'TRANSFER', amount: 30_000, description: 'x' }, 'HQ')).toBeNull();
    expect(franchiseEntryLines(maps, { kind: 'FEE_BILL', amount: 30_000, description: 'x' }, 'BRANCH')).toBeNull();
  });

  it('eşlenen hesap kodu kullanılır', () => {
    const m = new Map([['SYSTEM:FRANCHISE_PAYABLE', { code: '331.01', name: null }]]);
    expect(net(franchiseEntryLines(m, { kind: 'CHARGE', amount: 100, description: 'x' }, 'BRANCH')!, '331.01')).toBe(-100);
  });

  it('ücret faturası KDV hesabı: sıfır satır düşer, satır başına KDV', () => {
    const c = feeInvoiceCalc(
      [
        { amount: 7_500 },
        { amount: 9_600 },
        { amount: 0 },
        { amount: 10_000 },
      ].map((l, i) => ({ itemId: String(i), kind: 'ROYALTY', name: 'R', basis: 'PERCENT_NET', from: '2027-01-01', to: '2027-01-31', days: 31, periodDays: 31, base: null, rateBp: null, note: null, ...l })) as never,
      20,
    );
    expect([c.lines.length, c.subtotal, c.vatTotal, c.grandTotal]).toEqual([3, 27_100, 5_420, 32_520]);
  });
});
