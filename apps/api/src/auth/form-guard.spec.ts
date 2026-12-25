import { looksAutomated, newFormToken } from './form-guard';

describe('kayıt formu koruması', () => {
  const at = 1_800_000_000_000;
  let formToken: string;
  beforeAll(() => {
    process.env.JWT_SECRET ??= 'birim-testi-icin-uzun-bir-deger-123456';
    formToken = newFormToken(at);
  });

  it('eski form ve insan hızındaki kayıt geçer', () => {
    expect(looksAutomated({}, at)).toBe(false);
    expect(looksAutomated({ formToken: null, referralNote: null }, at)).toBe(false);
    expect(looksAutomated({ formToken, referralNote: ' ' }, at + 3_000)).toBe(false);
    expect(looksAutomated({ formToken }, at + 5 * 86_400_000)).toBe(false);
  });

  it('hızlı, uydurma imzalı ve gizli alanı dolu kayıt geçmez', () => {
    expect(looksAutomated({ formToken }, at + 2_999)).toBe(true);
    expect(looksAutomated({ referralNote: 'http://ornek.test' }, at)).toBe(true);
    expect(looksAutomated({ referralNote: ['x'] }, at)).toBe(true);
    const older = (at - 60_000).toString(36) + '.' + formToken.split('.')[1];
    for (const forged of [older, '', '.', 'x', formToken + 'a', 5, {}, 'x'.repeat(5_000)]) expect(looksAutomated({ formToken: forged }, at + 60_000)).toBe(true);
  });
});
