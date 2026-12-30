import { expect, it } from 'vitest';

import { POS_PHRASES, posPhrase } from './posPhrases';

const english = (_tr: string, en: string, vars?: Record<string, string | number>) => en.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));
const turkish = (tr: string, _en: string, vars?: Record<string, string | number>) => tr.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));

it('kasanın kaydettiği cümle terminalin dilinde, tutar ve adlar yerinde', () => {
  expect(posPhrase('Ödeme işlenemedi: sunucuda kalan 80,00 ₺, bu cihazda 120,00 ₺ görünüyordu.', english)).toBe('Payment not applied: 80,00 ₺ is due on the server, this device showed 120,00 ₺.');
  expect(posPhrase('nakit ödeme 120,00 ₺ (alınan 200,00 ₺)', english)).toBe('cash payment 120,00 ₺ (received 200,00 ₺)');
  expect(posPhrase('2 × Ayran ekleme', english)).toBe('add 2 × Ayran');
});

it('özel cümle genel kalıba düşmez', () => {
  expect(posPhrase('Adisyonu Başka bir personel (Kasa 2 cihazında) düzenliyor.', english)).toBe('Another staff member is editing the ticket on Kasa 2.');
  expect(posPhrase('Ödeme işlenemedi: sunucu kabul etmedi.', english)).toBe('Payment not applied: the server rejected it.');
  expect(posPhrase('Ödeme işlenemedi: Limit doldu.', english)).toBe('Payment not applied: Limit doldu.');
});

it('tanınmayan metin değişmez; Türkçe terminalde her cümle aynı kalır', () => {
  expect(posPhrase('Sunucunun kendi iletisi.', english)).toBe('Sunucunun kendi iletisi.');
  for (const tr of Object.keys(POS_PHRASES)) {
    const sample = tr.replace(/\{\w+\}/g, 'x1');
    expect(posPhrase(sample, turkish)).toBe(sample);
  }
});
