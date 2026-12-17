import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CheckoutDto } from './dto';

function errors(input: Record<string, unknown>) {
  return validateSync(plainToInstance(CheckoutDto, {
    branches: 3, period: 'YEARLY', modules: ['SALES', 'POS'], ...input,
  }), { whitelist: true, forbidNonWhitelisted: true });
}

describe('Ödeme isteği', () => {
  it('kupon ve tutar olmadan da önceki istek biçimini kabul eder', () => {
    expect(errors({})).toEqual([]);
  });

  it('kuponu yalnızca beklenen biçimde kabul eder', () => {
    for (const couponCode of ['abcd', 'Pide-1_A', 'A'.repeat(40)]) expect(errors({ couponCode })).toEqual([]);
    for (const couponCode of [null, '', 'AAA', 'A'.repeat(41), 'A BCD', 'AĞAÇ', 1234]) {
      expect(errors({ couponCode }).length).toBeGreaterThan(0);
    }
  });

  it('beklenen toplam yalnızca negatif olmayan güvenli tam sayı olabilir', () => {
    for (const expectedTotalKurus of [null, -1, 1.1, '120', Number.MAX_SAFE_INTEGER + 1]) {
      expect(errors({ expectedTotalKurus }).length).toBeGreaterThan(0);
    }
    expect(errors({ expectedTotalKurus: 0 })).toEqual([]);
    expect(errors({ expectedTotalKurus: 125_500, couponCode: 'Pide-1_A' })).toEqual([]);
  });
});
