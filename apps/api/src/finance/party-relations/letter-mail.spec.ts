import { ForbiddenException } from '@nestjs/common';

import { balanceText, EMAIL_RE, letterLinkScope, letterLinkToken, letterMail } from './letter-mail';

describe('mutabakat e-postası', () => {
  const prev = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
  });
  afterAll(() => {
    if (prev === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prev;
  });

  const input = { businessName: 'Fatura <Kafe>', partyName: 'Hal & Sebze', cutoff: '2026-12-31', net: 1_234_500, reference: 'MUT-20261231-ABCD', link: 'https://ornek.test/mutabakat/tok' };

  it('ek varken metin eki anar, bağlantı her durumda gövdede', () => {
    const withPdf = letterMail(input, true);
    const plain = letterMail(input);
    expect(withPdf.text).toContain('ekindedir');
    expect(plain.text).not.toContain('ekindedir');
    for (const m of [withPdf, plain]) {
      expect(m.text).toContain(input.link);
      expect(m.html).toContain(`href="${input.link}"`);
      expect(m.subject).toContain('mutabakat');
      // HTML kaçışı: işletme ve cari adı etiket olarak yorumlanmaz.
      expect(m.html).toContain('Fatura &lt;Kafe&gt;');
      expect(m.html).toContain('Hal &amp; Sebze');
    }
  });

  it('bakiye cümlesi yöne göre', () => {
    expect(balanceText(0)).toContain('bakiye bulunmamaktadır');
    expect(balanceText(100)).not.toBe(balanceText(-100));
  });

  it('imzalı bağlantı yalnız kendi hesabını ve mektubunu açar', () => {
    const acc = '11111111-1111-4111-8111-111111111111';
    const letter = '22222222-2222-4222-8222-222222222222';
    const t = letterLinkToken(acc, letter);
    expect(letterLinkScope(t)).toEqual({ accountId: acc, letterId: letter });
    expect(() => letterLinkScope(t.slice(0, -2) + (t.endsWith('aa') ? 'bb' : 'aa'))).toThrow(ForbiddenException);
    expect(() => letterLinkScope('')).toThrow(ForbiddenException);
  });

  it('e-posta biçimi', () => {
    expect(EMAIL_RE.test('muhasebe@ornek.com')).toBe(true);
    expect(EMAIL_RE.test('gecersiz')).toBe(false);
  });
});
