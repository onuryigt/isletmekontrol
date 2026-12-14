import { normalizeTaxId, taxIdError } from '../finance/ledger';
import { validateTaxId, type TaxIdReason } from './tax-id';

// 123456789 dizisinde tek haneyi bir azaltınca yalnız o hanenin katkısı 9 olur.
function syntheticVkn(position: number): string {
  const digits = '123456789'.split('');
  digits[position - 1] = String(position - 1);
  return digits.join('') + '1';
}

// İlk dokuz hanede yalnız ilk hane doluysa denetim haneleri 7 ve 8 katının birler basamağıdır.
function syntheticTckn(first: number): string {
  return String(first) + '00000000' + ((first * 7) % 10) + ((first * 8) % 10);
}

function changeDigit(value: string, position: number): string {
  const digits = value.split('');
  digits[position - 1] = String((Number(digits[position - 1]) + 1) % 10);
  return digits.join('');
}

describe('POS cari ve fatura müşterisi vergi numarası', () => {
  // Elle hesaplanan VKN katkı toplamları 81 ve 2, TCKN tek/çift toplamları 1/36 ve 40/0.
  it.each([
    ['0123456789', 'VKN', '0123456789'],
    ['1234567808', 'VKN', '1234567808'],
    ['19090909018', 'TCKN', '19090909018'],
    ['80808080800', 'TCKN', '80808080800'],
    [' \t012 345-\u00a06789\n', 'VKN', '0123456789'],
    ['\u00a0190-90 90\u00a090--18 ', 'TCKN', '19090909018'],
  ])('%s girdisini temizleyip %s olarak tanır', (input, kind, value) => {
    expect(validateTaxId(input)).toEqual({ ok: true, kind, value });
  });

  const errors: [unknown, TaxIdReason, string][] = [
    ['', 'EMPTY', 'Vergi veya T.C. kimlik numarasını girin.'],
    ['01234.56789', 'NON_DIGIT', 'Numarada yalnızca rakam, boşluk ve tire kullanın.'],
    ['012345678', 'INVALID_LENGTH', 'Vergi numarası 10, T.C. kimlik numarası 11 haneli olmalı.'],
    ['0-000 0000 000', 'TCKN_LEADING_ZERO', 'T.C. kimlik numarası 0 ile başlayamaz.'],
    ['0123456780', 'VKN_CHECKSUM', 'Vergi numarasının denetim hanesi tutmuyor. Rakamları kontrol edin.'],
    ['19090909019', 'TCKN_CHECKSUM', 'T.C. kimlik numarasının denetim haneleri tutmuyor. Rakamları kontrol edin.'],
  ];
  it.each(errors)('%s için %s nedenini ve açıklamasını döndürür', (input, reason, message) => {
    expect(validateTaxId(input)).toEqual({ ok: false, reason, message });
  });

  it('boş, yalnız ayraç içeren veya metin olmayan girdileri boş sayar', () => {
    for (const input of [null, undefined, ' \t-\u00a0- ', 1234567808, false, ['0123456789'], {}, Symbol()]) {
      expect(validateTaxId(input)).toMatchObject({ ok: false, reason: 'EMPTY' });
    }
  });

  it.each(['.', '/', 'a', '+', ',', '\u200b', '–'])('geçerli numaranın arasındaki "%s" karakterini sessizce atmaz', (char) => {
    expect(validateTaxId('01234' + char + '56789')).toMatchObject({ ok: false, reason: 'NON_DIGIT' });
  });

  it('uzunluktan önce rakam dışı karakteri denetler', () => {
    expect(validateTaxId('1X')).toMatchObject({ ok: false, reason: 'NON_DIGIT' });
  });

  it.each(['012 345-678', '19090909018-0'])('ayraçları çıkarınca 9 veya 12 hane kalan %s girdisini reddeder', (input) => {
    expect(validateTaxId(input)).toMatchObject({ ok: false, reason: 'INVALID_LENGTH' });
  });

  it('yalnız 10. hanesi hatalı TCKN’yi son hane yeniden hesaplansa da reddeder', () => {
    expect(validateTaxId('19090909029')).toMatchObject({ ok: false, reason: 'TCKN_CHECKSUM' });
  });

  it('sentetik numaraları kabul eder ve her denetim hanesini ayrı ayrı sınar', () => {
    for (let i = 1; i <= 9; i++) {
      const vkn = syntheticVkn(i);
      const tckn = syntheticTckn(i);
      expect(validateTaxId(vkn)).toEqual({ ok: true, kind: 'VKN', value: vkn });
      expect(validateTaxId(tckn)).toEqual({ ok: true, kind: 'TCKN', value: tckn });
      expect(validateTaxId(changeDigit(vkn, 10))).toMatchObject({ ok: false, reason: 'VKN_CHECKSUM' });
      for (const position of [10, 11]) {
        expect(validateTaxId(changeDigit(tckn, position))).toMatchObject({ ok: false, reason: 'TCKN_CHECKSUM' });
      }
    }
  });
});

it.each(['01234.56789', '01234/56789', '01234-56789', '01234 56789'])('mevcut finans akışı %s girdisindeki ayracı silip numarayı kabul eder', (input) => {
  expect(normalizeTaxId(input)).toBe('0123456789');
  expect(taxIdError(normalizeTaxId(input))).toBeNull();
});
