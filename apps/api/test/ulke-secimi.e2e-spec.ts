/** İşletmenin ülkesi: kurulumda ve işletmede seçim, saat dilimi, KDV oranları, yeni ürünün oranı. */
import { merkezKit, MerkezKit } from './merkez-kit';

describe('ülke seçimi', () => {
  let k: MerkezKit;
  beforeAll(async () => {
    k = await merkezKit('Ülke');
    await k.api(k.A).put('/modules/POS').send({ enabled: true }).expect(200);
  }, 120_000);
  afterAll(() => k.kapat());

  const business = async () => (await k.api(k.A).get(`/businesses/${k.A.businessId}`).expect(200)).body;
  const menu = async () => (await k.api(k.A).get(`/pos/menu?businessId=${k.A.businessId}`).expect(200)).body;
  const item = (name: string, taxRateBp?: number) => k.api(k.A).post('/pos/menu/items').send({ businessId: k.A.businessId, name, price: 10_000, taxRateBp });

  it('bugünkü işletme Türkiye’dir; liste ve oranlar değişmez', async () => {
    expect(await business()).toMatchObject({ country: 'TR', timezone: 'Europe/Istanbul' });
    expect((await k.api(k.A).get('/countries').expect(200)).body[0]).toMatchObject({ code: 'TR', rates: [0, 100, 1000, 2000], local: true });
    expect(await menu()).toMatchObject({ taxRates: [0, 100, 1000, 2000], defaultTaxBp: 1000 });
    expect((await item('Çay').expect(201)).body.taxRateBp).toBe(1000);
  });

  it('ülke değişince saat dilimi ve oranlar değişir, eski ürün değişmez; elle seçilen dilim korunur', async () => {
    await k.api(k.A).patch(`/businesses/${k.A.businessId}`).send({ country: 'XX' }).expect(400);
    await k.api(k.A).put('/onboarding/business').send({ name: 'Ülke', country: 'DE', taxNumber: 'DE123456789' }).expect(200);
    expect(await business()).toMatchObject({ country: 'DE', timezone: 'Europe/Berlin', currency: 'TRY', taxNumber: 'DE123456789' });
    const m = await menu();
    expect(m).toMatchObject({ taxRates: [0, 700, 1900], defaultTaxBp: 1900 });
    expect(m.items.find((i: { name: string }) => i.name === 'Çay').taxRateBp).toBe(1000);
    expect((await item('Kahve').expect(201)).body.taxRateBp).toBe(1900);
    await k.api(k.A).patch(`/businesses/${k.A.businessId}`).send({ timezone: 'Europe/Paris' }).expect(200);
    await k.api(k.A).patch(`/businesses/${k.A.businessId}`).send({ country: 'NL' }).expect(200);
    expect(await business()).toMatchObject({ country: 'NL', timezone: 'Europe/Paris' });
  });

  it('yeni işletme ülkesinin saat dilimiyle açılır; para birimi sınırı aynı kalır', async () => {
    expect((await k.api(k.A).post('/businesses').send({ name: 'Londra', country: 'GB' }).expect(201)).body).toMatchObject({ country: 'GB', timezone: 'Europe/London', currency: 'TRY' });
    const before = process.env.FOREIGN_BASE_CURRENCY;
    delete process.env.FOREIGN_BASE_CURRENCY; // test ortamında açıktır, yayında kapalı
    try {
      await k.api(k.A).post('/businesses').send({ name: 'Londra 2', country: 'GB', currency: 'GBP' }).expect(400);
    } finally {
      if (before !== undefined) process.env.FOREIGN_BASE_CURRENCY = before;
    }
  });
});
