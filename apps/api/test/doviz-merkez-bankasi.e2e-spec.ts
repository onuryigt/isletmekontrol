/** Kasa döviz kurları Merkez Bankası'ndan (docs/sozlesme/dovizle-odeme.md): önizleme, pay ve kendiliğinden güncelleme. */
import { CentralBankRates } from '../src/pos/central-bank-rates';
import { CurrencyRatesService } from '../src/pos/currency-rates.service';
import { PosEventsService } from '../src/pos/events.service';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('Merkez Bankası kurları', () => {
  let k: Pos5;
  let usd = '40.0000';
  let down = false;
  const path = '/pos-admin/currency-rates';
  const q = () => ({ businessId: k.A.businessId });
  const get = async () => (await k.kit.api(k.A).get(path).query(q()).expect(200)).body;
  const put = (rates: object[], status = 200) => k.kit.api(k.A).put(path).send({ ...q(), rates }).expect(status);
  const tick = async () => { k.app.get(CentralBankRates).forget(); return k.app.get(CurrencyRatesService).refreshDue(); };

  beforeAll(async () => {
    k = await pos5Setup('Kur Kafe');
    k.app.get(CentralBankRates).fetch = async () => {
      if (down) throw new TypeError('ağ yok');
      return new Response(`<Tarih_Date Tarih="30.12.2026" Date="12/30/2026">${[['USD', usd], ['EUR', '50.0000']].map(([c, r]) => `<Currency Kod="${c}" CurrencyCode="${c}"><Unit>1</Unit><ForexBuying>${r}</ForexBuying><BanknoteBuying>${r}</BanknoteBuying></Currency>`).join('')}</Tarih_Date>`);
    };
  });
  afterAll(async () => k?.close());

  it('günün kuru gösterilir, kaydetmez; ulaşılamazsa 503', async () => {
    expect((await k.kit.api(k.A).get(path + '/central-bank').query(q()).expect(200)).body).toEqual({ date: '2026-12-30', rates: [{ code: 'USD', rate: 40 }, { code: 'EUR', rate: 50 }] });
    expect(await get()).toMatchObject({ acceptsAuto: true, rates: [] });
    down = true;
    k.app.get(CentralBankRates).forget();
    expect((await k.kit.api(k.A).get(path + '/central-bank').query(q()).expect(503)).body.code).toBe('CENTRAL_BANK_UNREACHABLE');
    expect(await tick()).toBe(0);
    down = false;
  });

  it('payı girilen döviz kendiliğinden güncellenir, elle girilen değişmez; kasalara haber gider', async () => {
    await put([{ code: 'USD', rate: 39.2, marginBp: -200 }, { code: 'EUR', rate: 48 }]);
    expect((await get()).rates).toMatchObject([{ code: 'EUR', rate: 48, marginBp: null }, { code: 'USD', rate: 39.2, marginBp: -200 }]);
    const told = jest.spyOn(k.app.get(PosEventsService), 'publish');
    expect(await tick()).toBe(0);
    expect(told).not.toHaveBeenCalled();
    usd = '41.1111';
    expect(await tick()).toBe(1);
    expect(told).toHaveBeenCalledWith(expect.arrayContaining([k.A.branchId]), { type: 'menu' });
    told.mockRestore();
    expect((await get()).rates).toMatchObject([{ code: 'EUR', rate: 48 }, { code: 'USD', rate: 40.2889, marginBp: -200, updatedByName: 'Merkez Bankası' }]);
    expect((await k.M().get('/pos/menu/terminal').expect(200)).body.currencyRates).toEqual([{ code: 'EUR', rate: 48 }, { code: 'USD', rate: 40.2889 }]);
  });

  it('%20’den büyük sıçrama kendiliğinden yazılmaz; kapatılan döviz geri açılmaz', async () => {
    const was = (await get()).rates[1].rate;
    usd = '411.1110';
    expect(await tick()).toBe(0);
    expect((await get()).rates[1]).toMatchObject({ rate: was, heldRate: 402.8888 });
    expect((await get()).rates[0]).toMatchObject({ code: 'EUR', heldRate: null });
    usd = '42.0000';
    await put([{ code: 'EUR', rate: 48 }]);
    expect(await tick()).toBe(0);
    expect((await get()).rates).toHaveLength(1);
  });

  it('payı bilmeyen eski ekran: kuru değiştirirse elle olur, değiştirmezse kendiliğinden kalır', async () => {
    await put([{ code: 'USD', rate: 42, marginBp: 0 }]);
    await put([{ code: 'USD', rate: 42 }, { code: 'EUR', rate: 48 }]);
    expect((await get()).rates[1]).toMatchObject({ code: 'USD', marginBp: 0 });
    const auto = (await get()).revision;
    await put([{ code: 'USD', rate: 42, marginBp: null }, { code: 'EUR', rate: 48 }]);
    expect((await get()).revision).not.toBe(auto);
    await put([{ code: 'USD', rate: 42, marginBp: 0 }]);
    await put([{ code: 'USD', rate: 43 }]);
    expect((await get()).rates[0]).toMatchObject({ rate: 43, marginBp: null });
    for (const marginBp of [-2001, 2001, 1.5]) await put([{ code: 'USD', rate: 42, marginBp }], 400);
  });
});
