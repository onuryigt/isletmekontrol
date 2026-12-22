import { ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { CreateBusinessDto, UpdateBusinessDto } from '../businesses/dto';
import { translateErrorBody } from '../i18n/response-language';
import { OnboardingBusinessDto } from '../onboarding/dto';
import { MixedCurrencyException, moneyHead, moneyUnit, one, resolve, storedCurrencies } from './currency';

describe('para birimi kuralı', () => {
  it('bulunan birimleri büyük harfle, tekrarsız ve alfabetik verir', () => {
    expect(resolve(['TRY'], ['EUR'])).toEqual({ currency: 'TRY', currencies: ['TRY'] });
    expect(resolve([' try', 'EUR', 'TRY', 'eur '], ['TRY'])).toEqual({ currency: null, currencies: ['EUR', 'TRY'] });
  });

  it('satış yoksa ortak ayar geçerlidir; ayarlar farklıysa ya da şube yoksa boştur, karışık sayılmaz', () => {
    expect(resolve([], ['EUR', 'eur'])).toEqual({ currency: 'EUR', currencies: ['EUR'] });
    expect(resolve([], ['EUR', 'TRY'])).toEqual({ currency: null, currencies: [] });
    expect(resolve([], [])).toEqual({ currency: null, currencies: [] });
    expect(resolve(['', '  '], ['TRY'])).toEqual({ currency: 'TRY', currencies: ['TRY'] });
    expect(one([], ['EUR', 'TRY'])).toEqual({ currency: null, currencies: [] });
  });

  it('karışıksa 409 gövdesi sözleşmedeki gibidir ve yalnız iletisi çevrilir', () => {
    let err: unknown;
    try {
      one(['TRY', 'EUR'], ['TRY']);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MixedCurrencyException);
    expect(err).toBeInstanceOf(ConflictException);
    const body = (err as ConflictException).getResponse();
    expect(body).toEqual({
      statusCode: 409,
      code: 'MIXED_CURRENCY',
      message: 'Seçilen kapsamda birden çok para birimi var (EUR, TRY). Tek para birimli bir işletme, şube ya da tarih aralığı seçin.',
      currencies: ['EUR', 'TRY'],
    });
    for (const lang of ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const) {
      const out = translateErrorBody(body as Record<string, unknown>, lang);
      expect(out).toMatchObject({ statusCode: 409, code: 'MIXED_CURRENCY', currencies: ['EUR', 'TRY'] });
      expect(out.message).toContain('EUR, TRY');
      expect(out.message).not.toContain('Seçilen');
    }
  });

  it('yazı birimi: lira TL, diğerleri kod; başlıkta yalnız (TL) değişir', () => {
    expect([moneyUnit('TRY'), moneyUnit(null), moneyUnit(undefined), moneyUnit('EUR')]).toEqual(['TL', 'TL', 'TL', 'EUR']);
    expect(moneyHead('Net ciro (TL)', 'TRY')).toBe('Net ciro (TL)');
    expect(moneyHead('Net ciro (TL)', null)).toBe('Net ciro (TL)');
    expect(moneyHead('Net revenue (TL)', 'EUR')).toBe('Net revenue (EUR)');
    expect(moneyHead('TL adlı ürün', 'EUR')).toBe('TL adlı ürün');
  });

  it('bütün pencereleri tek sorguda okur; şube yoksa sorgu yapmaz', async () => {
    const query = jest.fn().mockResolvedValue([{ w: 1, currency: 'EUR' }, { w: 0, currency: 'TRY' }, { w: 1, currency: 'TRY' }]);
    const tx = { $queryRaw: query } as never;
    const a = { fromDay: '2024-03-01', toDay: '2024-03-02' };
    const b = { fromDay: '2024-02-01', toDay: '2024-02-02' };
    expect(await storedCurrencies(tx, ['s1'], [a, b])).toEqual([['TRY'], ['EUR', 'TRY']]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(await storedCurrencies(tx, [], [a, b])).toEqual([[], []]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('işletme ve kurulum formunda kod kırpılır, büyütülür ve üç harf olmalıdır', () => {
    for (const Dto of [CreateBusinessDto, UpdateBusinessDto, OnboardingBusinessDto] as (new () => { currency?: string })[]) {
      const check = (currency: unknown) => {
        const dto = plainToInstance(Dto, { currency });
        return { currency: dto.currency, bad: validateSync(dto).some((e) => e.property === 'currency') };
      };
      expect(check('eur ')).toEqual({ currency: 'EUR', bad: false });
      expect(check(undefined).bad).toBe(false);
      for (const x of ['12$', 'EU', 'EURO', '', 5, 'ŞKL']) expect(check(x).bad).toBe(true);
    }
  });
});
