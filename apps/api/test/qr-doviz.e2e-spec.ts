/** QR menüde döviz karşılığı: ayar açıkken misafire kasanın kurları gider; tutarlar ve sipariş değişmez. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { ContentKit, contentKit } from './qr-icerik-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('QR menüde döviz karşılığı', () => {
  let app: INestApplication, db: Client, k: ContentKit;
  const draft = (path = '') => `/pos/delivery/${k.branchId}/qr-menu/draft${path}`;
  const rates = (list: { code: string; rate: number }[]) => k.api.put('/pos-admin/currency-rates').send({ businessId: k.businessId, rates: list }).expect(200);
  const currencies = async (s: 'QR' | 'KIOSK' | 'APP' = 'QR') => (await k.page(s)).currencies;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Dövizli menü');
    await rates([{ code: 'USD', rate: 40.5 }, { code: 'EUR', rate: 44.25 }]);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('kapalı gelir; açılınca yalnız QR menüye kurlar gider, fiyat değişmez', async () => {
    expect((await k.api.get(k.panel).expect(200)).body.acceptsForeignPrices).toBe(true);
    expect(await currencies()).toBeUndefined();
    const before = (await k.find('QR'))!.price;
    await k.save('/menu', { ...k.menu, foreignPrices: true });
    expect(await currencies()).toEqual([{ code: 'EUR', rate: 44.25 }, { code: 'USD', rate: 40.5 }]);
    expect((await k.find('QR'))!.price).toBe(before);
    expect((await k.page('QR')).style.foreignPrices).toBeUndefined();
    expect(await currencies('KIOSK')).toBeUndefined();
    expect(await currencies('APP')).toBeUndefined();
  });

  it('eski ekran alanı göndermezse ayar kalır', async () => {
    await k.save('/menu', k.menu);
    expect(await currencies()).toHaveLength(2);
  });

  it('fiyat gizliyken ya da kur kapanınca gitmez', async () => {
    await k.save('/menu', { ...k.menu, showRequestPrice: false });
    expect(await currencies()).toBeUndefined();
    await k.save('/menu', k.menu);
    await rates([{ code: 'EUR', rate: 45 }]);
    expect(await currencies()).toEqual([{ code: 'EUR', rate: 45 }]);
    await rates([]);
    expect(await currencies()).toBeUndefined();
  });

  it('taslakta değişir, yayımlanınca misafire geçer', async () => {
    await rates([{ code: 'EUR', rate: 45 }]);
    const { live } = (await k.api.get(draft()).expect(200)).body;
    expect(live.foreignPrices).toBe(true);
    const saved = (await k.api.put(draft()).send({ revision: null, content: { ...live, foreignPrices: false } }).expect(200)).body;
    expect(saved.changes.fields).toEqual(['foreignPrices']);
    expect(await currencies()).toHaveLength(1);
    await k.api.post(draft('/publish')).send({ revision: saved.revision }).expect(200);
    expect(await currencies()).toBeUndefined();
  });
});
