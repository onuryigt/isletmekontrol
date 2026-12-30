import { describe, expect, it } from 'vitest';

import { whatsappLink, whatsappNumber } from './whatsapp';

describe('WhatsApp bağlantısı', () => {
  it.each([
    ['0532 123 45 67', '905321234567'],
    ['532-123-45-67', '905321234567'],
    ['+90 (532) 123 45 67', '905321234567'],
    ['00905321234567', '905321234567'],
    ['905321234567', '905321234567'],
    ['0212 555 44 33', '902125554433'],
    ['+49 151 23456789', '4915123456789'],
  ])('%s numarası ülke koduyla yazılır', (input, out) => expect(whatsappNumber(input)).toBe(out));

  it.each(['', null, undefined, '444 12 34', 'yok', '+0532 123 45 67'])('%s çözülemez', (input) => expect(whatsappNumber(input)).toBeNull());

  it('metin bozulmadan taşınır; numara yoksa kişi seçtirir', () => {
    const text = 'Merhaba,\n1. Süt & krema: 10 adet';
    const link = whatsappLink('0532 123 45 67', text);
    expect(new URL(link.href).pathname).toBe('/905321234567');
    expect(new URL(link.href).searchParams.get('text')).toBe(text);
    expect(whatsappLink(null, text)).toMatchObject({ number: null, textIncluded: true });
  });

  it('çok uzun metin bağlantıya konmaz', () => {
    expect(whatsappLink('0532 123 45 67', 'ş'.repeat(2000))).toEqual({ href: 'https://wa.me/905321234567', number: '905321234567', textIncluded: false });
  });
});
