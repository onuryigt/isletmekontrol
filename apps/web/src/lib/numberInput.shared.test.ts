/**
 * Panelin bütün tutar kutuları aynı okur: yan yana yazılan iki sayı birleşmez,
 * yarım binlik grubu düzeltilmez, sayı değilse geçersiz sayılır.
 */
import { describe, expect, it } from 'vitest';

import { kurusOf as stockKurus } from '../pages/panel/stock/common';
import { parseLimit } from '../pages/panel/pos/PosStaffWalletsPage';
import { parseTl as wageTl } from '../pages/panel/WageDialog';
import { parseMoney } from './accounting';
import { parseAmount } from './bonus';
import { parseTl as corporateTl } from './corporate';
import { kurusOf as financeKurus, signedKurusOf } from './finance';
import { readDecimal } from './numberInput';
import { parseKurus } from './partyRelations';
import { parseTl } from './posHub';
import { kurusOf as opsKurus } from './posOps';
import { parseRate } from './treasury';

/** Her okuyucu TL'ye çevrilir; geçersizse null. */
const kurus = (read: (s: string) => number | null | undefined) => (s: string) => {
  const v = read(s);
  return v === null || v === undefined || Number.isNaN(v) ? null : v / 100;
};
const lira = (read: (s: string) => number | null | undefined) => (s: string) => {
  const v = read(s);
  return v === null || v === undefined || Number.isNaN(v) ? null : v;
};

const READERS: [string, (s: string) => number | null][] = [
  ['stok ve satın alma', kurus(stockKurus)],
  ['finans', kurus(financeKurus)],
  ['kasa kuralları', kurus(opsKurus)],
  ['ortak TL', lira(parseTl)],
  ['muhasebe', kurus(parseMoney)],
  ['cari bağları', kurus(parseKurus)],
  ['anlaşmalı firma', kurus(corporateTl)],
  ['ücret', lira(wageTl)],
  ['personel cüzdanı', lira(parseLimit)],
  ['prim', lira(parseAmount)],
];

describe.each(READERS)('%s', (_name, read) => {
  it.each(['12 50', '12\n50', '12\t50', '12 TL 50 TL', '1₺2', '12.5,0', '15.00,50', '1,5,0', '1e3', 'abc', '', '9'.repeat(350)])('%j geçersiz', (text) => {
    expect(read(text)).toBeNull();
  });
  it.each([
    ['12,50', 12.5],
    ['12.5', 12.5],
    ['1250', 1250],
    ['1.250', 1250],
    ['1 250', 1250],
    ['1.250,50', 1250.5],
    ['0,12', 0.12],
    ['₺1.250,50', 1250.5],
    ['1250 TL', 1250],
  ])('%j okunur', (text, tl) => {
    expect(read(text)).toBe(tl);
  });
});

it.each(READERS)('%s: binlik grup sıfırla başlamaz, 0.125 yüz yirmi beş olmaz', (name, read) => {
  // Prim kutusu yüzde de alır ve altı ondalığa izin verir: 0.125 orada kendi değeridir.
  expect(read('0.125')).toBe(name === 'prim' ? 0.125 : null);
  expect(read('0 125')).toBeNull();
  expect(read('0.125,50')).toBeNull();
});

it('eksi yalnız izinli yerde okunur', () => {
  expect(signedKurusOf('-12,50')).toBe(-1250);
  expect(parseKurus('-12,50')).toBe(-1250);
  for (const read of [stockKurus, financeKurus, opsKurus, parseMoney, wageTl]) expect(read('-12,50')).toBeNull();
  expect(corporateTl('-12,50')).toBeNaN();
  expect(parseAmount('-12,50')).toBeNaN();
  expect(parseLimit('-12,50')).toBeUndefined();
});

it('boş kutunun anlamı değişmez', () => {
  expect(corporateTl(' ')).toBeNull();
  expect(parseAmount('')).toBeNull();
  expect(parseLimit('')).toBeNull();
});

it('prim yüzdesi okunur', () => {
  expect(parseAmount('%12,5')).toBe(12.5);
  expect(parseAmount('12,5 %')).toBe(12.5);
});

it('kurda ve ölçümde nokta ondalıktır', () => {
  expect(parseRate('32.500')).toBe(32.5);
  expect(parseRate('32,512345')).toBe(32.512345);
  expect(parseRate('32 50')).toBeNull();
  expect(parseRate('3.2,5')).toBeNull();
  expect(parseRate('0')).toBeNull();
  expect(readDecimal('-18,5', 4)).toBe(-18.5);
  expect(readDecimal('3 5', 4)).toBeNull();
  expect(readDecimal('1e3', 4)).toBeNull();
});
