import { BadGatewayException } from '@nestjs/common';
import { validatedAreas } from './table-intake';

describe('Yazıdan masa taslağı', () => {
  const text = 'Bahçede 8, İç salonda on iki masa var';

  it('yazıda geçen bölümü alır; rakamla yazılmayan sayıyı kontrol için işaretler', () => {
    expect(validatedAreas(text, { areas: [{ name: 'bahçe', count: 8 }, { name: 'iç salon', count: 12 }] }))
      .toEqual([{ name: 'bahçe', count: 8, check: false }, { name: 'iç salon', count: 12, check: true }]);
  });

  it.each([null, {}, { areas: [] }, { areas: [null] }, { areas: [{ name: 'Teras', count: 4 }] }, { areas: [{ name: 'bahçe', count: 0 }] },
    { areas: [{ name: 'bahçe', count: 201 }] }, { areas: [{ name: 'bahçe', count: '8' }] }, { areas: [{ name: 'bahçe', count: 8 }, { name: 'Bahçe', count: 2 }] }])(
    'uydurulmuş ya da sınır dışı yanıtı reddeder (%#)', (value) => expect(() => validatedAreas(text, value)).toThrow(BadGatewayException));
});
