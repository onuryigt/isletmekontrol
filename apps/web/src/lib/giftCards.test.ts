import { expect, it } from 'vitest';

import { cardNo, importRows } from './giftCards';

const row = (n: number, number: string | number | null, over: Record<string, string | number | null> = {}) => ({ row: n, values: { number, ...over } });

it('dosya satırlarını kart isteğine çevirir', () => {
  expect(importRows([row(2, 'HD-0001', { holderName: ' Ayşe ', phone: '0555 111 22 33', amount: '1.250,50' }), row(3, 12345678, { amount: 100.1 }), row(4, 'HD0003', { amount: '' })]).map((r) => [r.card, r.problem])).toEqual([
    [{ number: 'HD-0001', holderName: 'Ayşe', phone: '0555 111 22 33', amount: 125050 }, null],
    [{ number: '12345678', amount: 10010 }, null],
    [{ number: 'HD0003' }, null],
  ]);
});

it('bozuk, yinelenen ve Excel’in yuvarladığı numarayı gönderilmeden bildirir', () => {
  const p = importRows([row(2, 1234567890123456), row(3, 'AB-12'), row(4, 'ab12'), row(5, null), row(6, 'x!'), row(7, 'KART1', { amount: 'elli' }), row(8, 'KART2', { amount: -5 })]).map((r) => r.problem);
  expect(p[0]).toMatch(/Metin/);
  expect(p[1]).toBeNull();
  expect(p[2]).toMatch(/satır 3/);
  expect(p[3]).toMatch(/boş/);
  expect(p[4]).toMatch(/4-32/);
  expect(p[5]).toMatch(/tutar/);
  expect(p[6]).toMatch(/tutar/);
});

it('kart numarası dörtlü gruplanır', () => {
  expect(cardNo('1234567890123456')).toBe('1234 5678 9012 3456');
  expect(cardNo('HD-1')).toBe('HD-1');
});
