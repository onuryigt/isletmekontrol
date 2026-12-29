import { describe, expect, it } from 'vitest';

import { parseKurus as channelKurus } from '../pages/panel/sales-reports/ChannelSettlementsDialog';
import { unitPriceOf as invoicePrice } from '../pages/panel/finance/InvoiceFormDialog';
import { parseNumber } from './counts';
import { parseQty as ledgerQty } from './ledger';
import { isAmbiguousQuantity, readKurus, readMoney, readQuantity } from './numberInput';
import { unitPriceOf as supplierPrice } from './purchasing';
import { parseQty as stockQty } from './stock';

describe('elle yazılan para', () => {
  it.each([
    ['1.500', 1500],
    ['1.500.000', 1_500_000],
    ['1500.5', 1500.5],
    ['1500.50', 1500.5],
    ['1500,50', 1500.5],
    ['1.500,50', 1500.5],
    ['₺ 1 500 TL', 1500],
    ['0,05', 0.05],
    ['-12,5', -12.5],
    ['', null],
    ['1,500.50', null],
    ['15.00,50', null],
    ['1500.555', null],
    ['1,2,3', null],
    ['--5', null],
    ['on lira', null],
    ['-₺ 5', -5],
    ['1 500,50', 1500.5],
    ['1\u00a0500 ₺', 1500],
    ['1500\n', 1500],
    ['12 TL 50 TL', null],
    ['1₺2', null],
    ['10\n20', null],
    ['10\t20', null],
    ['1 2', null],
    ['15 00', null],
    ['1 500 00', null],
    ['1 500.000,5', null],
    ['TL', null],
    ['9'.repeat(350), null],
    ['99999999999999999', null],
  ])('%s', (text, tl) => {
    expect(readMoney(text)).toBe(tl);
    expect(readKurus(text)).toBe(tl === null ? null : Math.round(tl * 100));
  });

  it('kanal ödemesi ve nakit sayımı aynı okur', () => {
    expect(channelKurus('1500.50')).toBe(150_050);
    expect(channelKurus('1.500')).toBe(150_000);
    expect(parseNumber('1.500', 'CASH')).toBe(1500);
    expect(parseNumber('1500.50', 'CASH')).toBe(1500.5);
  });
});

describe('elle yazılan miktar ve birim fiyat', () => {
  it.each([
    ['1500', 1500],
    ['1,500', 1.5],
    ['1.500,5', 1500.5],
    ['0.250', 0.25],
    ['0 250', null],
    ['0.250,5', null],
    ['12.5', 12.5],
    ['1234.567', 1234.567],
    ['1.500', null],
    ['12.750', null],
    ['1.234.567', null],
    ['1,500.5', null],
    ['-3', null],
    ['1 500', 1500],
    ['1 TL 2', null],
    ['1 2', null],
    ['1\n500', null],
    ['9'.repeat(350), null],
  ])('%s', (text, n) => {
    expect(readQuantity(text)).toBe(n);
    expect(stockQty(text)).toBe(n);
    expect(ledgerQty(text)).toBe(n);
    expect(invoicePrice(text)).toBe(n === null ? null : Math.round(n * 10_000) / 100);
    expect(supplierPrice(text)).toBe(n === null ? null : Math.round(n * 1e6) / 1e4);
  });

  it('belirsiz yazım sayımda da kaydedilmez', () => {
    expect(isAmbiguousQuantity('1.500')).toBe(true);
    expect(isAmbiguousQuantity('0.500')).toBe(false);
    expect(parseNumber('1.500', 'ITEM')).toBeNaN();
    expect(parseNumber('1,500', 'ITEM')).toBe(1.5);
  });
});

it('kutuya yazılan tutar her dilde aynıdır ve geri okunur', async () => {
  const { setLanguage } = await import('../i18n');
  const { writeMoney } = await import('./numberInput');
  for (const lang of ['tr', 'en', 'ar'] as const) {
    await setLanguage(lang, { remember: false });
    expect(writeMoney(5_000_050)).toBe('50.000,5');
    for (const kurus of [1, 150_000, 5_000_050, 123_456_789]) expect(Math.round(readMoney(writeMoney(kurus))! * 100)).toBe(kurus);
  }
  expect([writeMoney(0), writeMoney(null)]).toEqual(['', '']);
});
