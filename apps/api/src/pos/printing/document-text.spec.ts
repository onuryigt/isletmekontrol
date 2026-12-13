import { clampColumns, documentToText, twoColumns, wrap } from './document-text';

describe('fiş belgesinin metin çıktısı', () => {
  it('hizalama, ayraç, büyük yazı, yer tutucular ve kesim', () => {
    const text = documentToText({
      columns: 32,
      cut: true,
      lines: [
        { text: 'Deneme Kafe', align: 'center', bold: true },
        { kind: 'divider', char: '=' },
        { text: 'MASA 4', size: 2, align: 'center' },
        { text: 'sağ', align: 'right' },
        { kind: 'feed' },
        { kind: 'qr', value: 'https://ornek.com/q' },
        { kind: 'barcode', value: '869000' },
        { kind: 'image', value: 'logo.png' },
        { text: 'İPTAL', invert: true },
      ],
    });
    expect(text.split('\n')).toEqual([
      '          DENEME KAFE',
      '='.repeat(32),
      '     MASA 4',
      `${' '.repeat(29)}sağ`,
      '',
      '   [QR: https://ornek.com/q]',
      '        [BARKOD: 869000]',
      '             [LOGO]',
      '█ İPTAL █',
      '- - - - (kes) - - - -',
    ]);
  });

  it('uzun metni sözcükten kırar, çok uzun sözcüğü böler', () => {
    expect(wrap('bir iki üç dört beş', 9)).toEqual(['bir iki', 'üç dört', 'beş']);
    expect(wrap('aaaaaaaaaaaa', 5)).toEqual(['aaaaa', 'aaaaa', 'aa']);
    expect(wrap('a\n\nb', 5)).toEqual(['a', '', 'b']);
  });

  it('geçersiz genişlik 48 olur; iki sütun', () => {
    expect(clampColumns(40)).toBe(48);
    expect(clampColumns(42)).toBe(42);
    expect(twoColumns('Çay x2', '40,00', 16)).toBe('Çay x2     40,00');
    expect(twoColumns('Çok uzun bir ürün adı', '40,00', 16)).toBe('Çok uzun b 40,00');
    expect(documentToText({ columns: 42, lines: [{ kind: 'divider' }] })).toBe('-'.repeat(42));
  });
});
