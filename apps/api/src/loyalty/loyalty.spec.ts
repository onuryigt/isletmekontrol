import { applyMultiplier, codeKeyOf, pickMatch, suggestProduct, textKeyOf } from '../finance/line-matches';
import { customerRefOf, normalizeMemberCode, normalizeMobile, phoneRefHash } from '../sales/customer-ref';
import { available, discountFor, earnFor, formatMobile, maskMobile, newMemberCode, ProgramRules, qualifies, sameWindow } from './loyalty';

const env = { JWT_SECRET: 'birim-testi-anahtari-birim-testi-anahtari' } as NodeJS.ProcessEnv;
const rules = (over: Partial<ProgramRules> = {}): ProgramRules => ({
  type: 'POINTS',
  stampThreshold: 10,
  earnRateBp: 500,
  minSpend: 0,
  discountRateBp: 1_000,
  discountCap: null,
  discountFrequency: 'UNLIMITED',
  ...over,
});

describe('sadakat kuralları', () => {
  it('puan, damga ve en az harcama', () => {
    expect(earnFor(rules(), 12_345)).toBe(617);
    expect(earnFor(rules({ minSpend: 20_000 }), 12_345)).toBe(0);
    expect(earnFor(rules({ type: 'STAMP' }), 50)).toBe(1);
    expect(earnFor(rules({ type: 'DISCOUNT' }), 50_000)).toBe(0);
    expect(earnFor(rules(), -5)).toBe(0);
    expect(qualifies(rules({ minSpend: 100 }), 100)).toBe(true);
    expect(qualifies(rules({ minSpend: 100 }), 99)).toBe(false);
  });

  it('kullanılabilir ödül ve indirim tavanı', () => {
    expect(available(rules({ type: 'STAMP', stampThreshold: 5 }), 12)).toBe(2);
    expect(available(rules(), 750)).toBe(750);
    expect(available(rules({ type: 'DISCOUNT' }), 750)).toBe(0);
    expect(discountFor(rules({ type: 'DISCOUNT' }), 33_333)).toBe(3_333);
    expect(discountFor(rules({ type: 'DISCOUNT', discountCap: 2_000 }), 33_333)).toBe(2_000);
  });

  it('sıklık penceresi şubenin saat diliminde', () => {
    const tz = 'Europe/Istanbul';
    // UTC 22:30 İstanbul'da ertesi gün.
    expect(sameWindow('DAILY', new Date('2027-01-04T20:00:00Z'), new Date('2027-01-04T22:30:00Z'), tz)).toBe(false);
    expect(sameWindow('DAILY', new Date('2027-01-04T08:00:00Z'), new Date('2027-01-04T20:00:00Z'), tz)).toBe(true);
    // 2027-01-04 pazartesi, 2027-01-10 pazar: aynı hafta; 2027-01-11 ertesi hafta.
    expect(sameWindow('WEEKLY', new Date('2027-01-04T08:00:00Z'), new Date('2027-01-10T08:00:00Z'), tz)).toBe(true);
    expect(sameWindow('WEEKLY', new Date('2027-01-10T08:00:00Z'), new Date('2027-01-11T08:00:00Z'), tz)).toBe(false);
    expect(sameWindow('MONTHLY', new Date('2027-01-01T08:00:00Z'), new Date('2027-01-31T08:00:00Z'), tz)).toBe(true);
    expect(sameWindow('UNLIMITED', new Date(), new Date(), tz)).toBe(false);
  });

  it('kart kodu ve telefon gösterimi', () => {
    for (let i = 0; i < 20; i++) expect(newMemberCode()).toMatch(/^[1-9]\d{7}$/);
    expect(maskMobile('905321234567')).toBe('0532 *** ** 67');
    expect(formatMobile('905321234567')).toBe('0532 123 45 67');
    expect(maskMobile(null)).toBeNull();
  });
});

describe('fişin müşteri alanı', () => {
  it('cep telefonunu normalleştirir, sabit hattı ve bozuk değeri almaz', () => {
    expect(normalizeMobile('0532 123 45 67')).toBe('905321234567');
    expect(normalizeMobile('+90 (532) 123-4567')).toBe('905321234567');
    expect(normalizeMobile('5321234567')).toBe('905321234567');
    expect(normalizeMobile('00905321234567')).toBe('905321234567');
    expect(normalizeMobile('0212 123 45 67')).toBeNull();
    expect(normalizeMobile('0532abc')).toBeNull();
  });

  it('telefon özetlenir, kart kodu olduğu gibi kalır', () => {
    const ref = customerRefOf('0532 123 45 67', env) as string;
    expect(ref).toBe(`p:${phoneRefHash('905321234567', env)}`);
    expect(ref).not.toContain('5321234567');
    expect(customerRefOf('+905321234567', env)).toBe(ref);
    expect(customerRefOf(' 1234 5678 ', env)).toBe('c:12345678');
    expect(customerRefOf('', env)).toBeNull();
    expect(customerRefOf('!!', env)).toBeNull();
    expect(normalizeMemberCode('ab-12')).toBe('AB12');
    // Anahtar değişince özet değişir.
    expect(phoneRefHash('905321234567', { LOYALTY_HASH_KEY: 'baska-anahtar-baska-anahtar-baska-anahtar' } as NodeJS.ProcessEnv)).not.toBe(ref.slice(2));
  });
});

describe('fatura satırı eşleşmeleri', () => {
  const rule = (id: string, over: Record<string, string | null>) => ({ id, supplierTaxId: null, textKey: null, barcode: null, supplierCode: null, ...over });

  it('satır adı anahtarı', () => {
    expect(textKeyOf('  DOMATES  (Salkım) ')).toBe('domates salkım');
    expect(textKeyOf('Süt 1,5 Lt.')).toBe('süt 1,5 lt');
    expect(textKeyOf('İÇECEK')).toBe('içecek');
    expect(textKeyOf('')).toBeNull();
    expect(codeKeyOf(' ab 12 ')).toBe('AB12');
  });

  it('barkod, kod, ad sırası; tedarikçiye özel kural önce', () => {
    const rules = [
      rule('genel-ad', { textKey: 'domates' }),
      rule('ozel-ad', { textKey: 'domates', supplierTaxId: '1111111111' }),
      rule('kod', { supplierCode: 'DMT', supplierTaxId: '1111111111' }),
      rule('barkod', { barcode: '869' }),
    ];
    expect(pickMatch(rules, '1111111111', { name: 'Domates', code: 'dmt', barcode: '869' })).toMatchObject({ basis: 'BARCODE', rule: { id: 'barkod' } });
    expect(pickMatch(rules, '1111111111', { name: 'Domates', code: 'dmt' })).toMatchObject({ basis: 'CODE', rule: { id: 'kod' } });
    expect(pickMatch(rules, '1111111111', { name: 'DOMATES' })).toMatchObject({ basis: 'TEXT', rule: { id: 'ozel-ad' } });
    expect(pickMatch(rules, '2222222222', { name: 'domates', code: 'DMT' })).toMatchObject({ basis: 'TEXT', rule: { id: 'genel-ad' } });
    expect(pickMatch(rules, null, { name: 'biber' })).toBeNull();
  });

  it('çarpan miktarı çarpar, fiyatı böler', () => {
    expect(applyMultiplier(2, 36_000, 12)).toEqual({ quantity: 24, unitPrice: 3_000 });
    expect(applyMultiplier(1, 1_000, 3)).toEqual({ quantity: 3, unitPrice: 333.33 });
    expect(applyMultiplier(5, 100, 1)).toEqual({ quantity: 5, unitPrice: 100 });
  });

  it('tek aday önerisi', () => {
    const products = [
      { id: 'a', name: 'Domates', code: 'D1', barcodes: ['869'] },
      { id: 'b', name: 'Süt', code: 'S1' },
      { id: 'c', name: 'Süt Tozu', code: 'S2' },
    ];
    expect(suggestProduct({ name: 'x', barcode: '869' }, products)?.id).toBe('a');
    expect(suggestProduct({ name: 'x', code: 's2' }, products)?.id).toBe('c');
    expect(suggestProduct({ name: 'DOMATES' }, products)?.id).toBe('a');
    expect(suggestProduct({ name: 'Domates salkım 1. sınıf' }, products)?.id).toBe('a');
    // "Süt tozu 1 kg" iki kartı içerir: öneri yok.
    expect(suggestProduct({ name: 'Süt tozu 1 kg' }, products)).toBeNull();
    expect(suggestProduct({ name: 'Ananas' }, products)).toBeNull();
  });
});
