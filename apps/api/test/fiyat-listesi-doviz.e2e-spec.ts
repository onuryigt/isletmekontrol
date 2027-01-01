/** Dövizle yazılan fiyat listesi: lira karşılığı kurla hesaplanır, kur değişince kendiliğinden yenilenir. */
import { randomUUID } from 'node:crypto';

import { CentralBankRates } from '../src/pos/central-bank-rates';
import { CurrencyRatesService } from '../src/pos/currency-rates.service';
import { PosEventsService } from '../src/pos/events.service';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('dövizli fiyat listesi', () => {
  let k: Pos5, list: any, terrace: { id: string; table: string };
  const api = () => k.kit.api(k.A);
  const item = (id: string) => `item:${id}`;
  const url = () => `/pos-admin/price-lists/${list.id}`;
  const rates = (rows: object[], status = 200) => api().put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: rows }).expect(status);
  const currency = (body: object, status = 200) => api().put(`${url()}/currency`).send(body).expect(status);
  const prices = (rows: object[], code: string | undefined, status = 200) => api().put(`${url()}/prices`).send({ prices: rows, ...(code ? { currency: code } : {}) }).expect(status);
  const row = async (id: string) => (await api().get(url()).expect(200)).body.prices.find((p: any) => p.target === item(id));
  const sold = async (id: string) => {
    const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: terrace.table }).expect(200)).body;
    return (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: id } as any)).ticket.lines[0].unitPrice;
  };
  const menu = async () => (await k.M().get('/pos/menu/terminal').query({ areaPrices: '1', typePrices: '1' }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Avrolu Kafe');
    await k.putSettings({ tableSales: true, multiTicket: true });
    const a = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name: 'Teras' }).expect(201)).body;
    terrace = { id: a.id, table: (await api().post(`/pos/areas/${a.id}/tables`).send({ count: 1 }).expect(201)).body.tables[0].id };
    list = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Teras' }).expect(201)).body;
    await menu();
    await api().put(`${url()}/links`).send({ branchIds: [], areaIds: [terrace.id] }).expect(200);
  });
  afterAll(async () => k?.close());

  it('kuru girilmemiş dövizle liste yazılmaz', async () => {
    expect((await currency({ currency: 'EUR' }, 409)).body.code).toBe('POS_PRICE_LIST_RATE_MISSING');
    await currency({ currency: 'XXX' }, 400);
  });

  it('liste avroya çevrilince yazılı lira fiyatı avro olur; fiyat avroyla yazılır, lirayla satılır', async () => {
    await rates([{ code: 'EUR', rate: 50 }, { code: 'USD', rate: 40 }]);
    await prices([{ target: item(k.items.cay), price: 3_000 }], undefined);
    expect((await currency({ currency: 'EUR' })).body).toMatchObject({ currency: 'EUR', roundTo: 1, rate: 50, prices: [{ price: 3_000, foreignPrice: 60 }] });
    await prices([{ target: item(k.items.cay), price: 150, was: 60 }], 'EUR');
    expect(await row(k.items.cay)).toMatchObject({ price: 7_500, foreignPrice: 150 });
    expect(await sold(k.items.cay)).toBe(7_500);
    expect((await prices([{ target: item(k.items.cay), price: 160, was: 60 }], 'EUR', 409)).body).toMatchObject({ code: 'POS_PRICE_LIST_STALE', prices: [{ price: 150 }] });
  });

  it('dövizi bilmeyen eski ekran avro listesine lira yazamaz', async () => {
    expect((await prices([{ target: item(k.items.cay), price: 9_000 }], undefined, 409)).body.code).toBe('POS_PRICE_LIST_CURRENCY');
    expect((await api().post(`${url()}/fill`).send({ from: 'CENTER', percentBp: 1_000 }).expect(409)).body.code).toBe('POS_PRICE_LIST_CURRENCY');
    expect((await row(k.items.cay)).foreignPrice).toBe(150);
  });

  it('kur değişince lira fiyatı yenilenir, seçilen kata yuvarlanır; kasa iki fiyatı da görür', async () => {
    await rates([{ code: 'EUR', rate: 51.37 }, { code: 'USD', rate: 40 }]);
    expect(await row(k.items.cay)).toMatchObject({ price: 7_706, foreignPrice: 150 });
    await currency({ currency: 'EUR', roundTo: 500 });
    expect(await row(k.items.cay)).toMatchObject({ price: 7_500, foreignPrice: 150 });
    await rates([{ code: 'EUR', rate: 54 }, { code: 'USD', rate: 40 }]);
    expect(await sold(k.items.cay)).toBe(8_000);
    expect((await menu()).areaPrices).toEqual([{ name: 'Teras', areaIds: [terrace.id], currency: 'EUR', prices: [{ target: item(k.items.cay), price: 8_000, foreign: 150 }] }]);
  });

  it('Merkez Bankası kuru kendiliğinden değişince liste de değişir', async () => {
    await rates([{ code: 'EUR', rate: 54, marginBp: 0 }, { code: 'USD', rate: 40 }]);
    const today = jest.spyOn(k.app.get(CentralBankRates), 'today').mockResolvedValue({ date: '2027-01-01', rates: [{ code: 'EUR', rate: 58 }] });
    expect(await k.app.get(CurrencyRatesService).refreshDue()).toBe(1);
    today.mockRestore();
    expect((await row(k.items.cay)).price).toBe(8_500);
  });

  it('listenin dövizi kapatılamaz; lira listesi olunca son fiyatlar kalır ve kapatılabilir', async () => {
    expect((await rates([{ code: 'USD', rate: 40 }], 409)).body).toMatchObject({ code: 'POS_CURRENCY_IN_PRICE_LIST', lists: ['Teras'] });
    const copy = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Kopya', copyFromId: list.id }).expect(201)).body;
    expect(copy).toMatchObject({ currency: 'EUR', roundTo: 500, prices: [{ price: 8_500, foreignPrice: 150 }] });
    await api().delete(`/pos-admin/price-lists/${copy.id}`).expect(200);
    expect((await currency({ currency: null })).body).toMatchObject({ currency: null, prices: [{ price: 8_500 }] });
    await rates([{ code: 'USD', rate: 40 }]);
    expect((await row(k.items.cay)).price).toBe(8_500);
  });

  it('toplu doldurma merkez fiyatını dövize çevirir; şube listesi kasadaki üründe döviz fiyatını gösterir', async () => {
    await currency({ currency: 'USD' });
    await api().post(`${url()}/fill`).send({ from: 'CENTER', percentBp: 1_000, roundTo: 50, currency: 'USD' }).expect(200);
    // 300,00 lira = 7,50 dolar; yüzde 10 zamla 8,25, yarım dolara yuvarlanınca 8,50.
    expect(await row(k.items.kebap)).toMatchObject({ foreignPrice: 850, price: 34_000 });
    await api().put(`${url()}/links`).send({ branchIds: [k.A.branchId], areaIds: [] }).expect(200);
    expect((await menu()).items.find((i: any) => i.id === k.items.kebap)).toMatchObject({ price: 34_000, foreign: { code: 'USD', amount: 850 } });
  });

  it('toplu doldurma ucuz ürünü bedava yapmaz: en az bir kat yazar, sıfıra düşüren indirimi geri çevirir', async () => {
    const fill = (body: object, status = 200) => api().post(`${url()}/fill`).send({ from: 'CENTER', currency: 'USD', ...body }).expect(status);
    // Çay yarım doların altındadır; bir dolara yuvarlanınca sıfır değil 1,00 dolar.
    await fill({ percentBp: 0, roundTo: 100 });
    expect(await row(k.items.cay)).toMatchObject({ foreignPrice: 100, price: 4_000 });
    expect((await fill({ percentBp: -10_000 }, 400)).body.message).toContain('sıfıra düşüyor');
    expect(await row(k.items.cay)).toMatchObject({ foreignPrice: 100 });
    await fill({ percentBp: 1_000, roundTo: 50 });
  });

  it('yalnız sipariş türüne bağlı listenin değişikliği de kasalara bildirilir', async () => {
    await api().put('/pos/settings').send({ businessId: k.A.businessId, settings: { tableSales: true, multiTicket: true, orderTypes: ['Gel-al'] } }).expect(200);
    await menu();
    await api().put(`${url()}/links`).send({ branchIds: [], areaIds: [], orderTypes: ['Gel-al'] }).expect(200);
    const publish = jest.spyOn(k.app.get(PosEventsService), 'publish');
    await currency({ currency: 'USD', roundTo: 50 });
    expect(publish.mock.calls.filter(([, e]) => e.type === 'menu').flatMap(([ids]) => ids)).toContain(k.A.branchId);
    publish.mockRestore();
    await api().put(`${url()}/links`).send({ branchIds: [k.A.branchId], areaIds: [], orderTypes: [] }).expect(200);
  });

  it('şube fiyat tablosu listenin dövizini söyler', async () => {
    const { lists } = (await api().get('/pos/menu/branch-matrix').query({ businessId: k.A.businessId, areas: '1' }).expect(200)).body;
    expect(lists).toEqual([{ id: list.id, name: 'Teras', currency: 'USD', branchIds: [k.A.branchId] }]);
  });

  it('ürünün kopyası döviz fiyatını da taşır', async () => {
    const copy = (await api().post(`/pos/menu/items/${k.items.kebap}/copy`).send({}).expect(201)).body;
    const { rows } = await k.db.query('SELECT price, foreign_price FROM pos_price_list_prices WHERE list_id = $1 AND target = $2', [list.id, item(copy.id)]);
    expect(rows).toEqual([{ price: 34_000, foreign_price: 850 }]);
  });

  it('kesintide eklenen ürün, kasanın gösterdiği fiyatla girer: kur arada değişse de, bir gün içindeyse', async () => {
    await api().put('/pos/settings').send({ businessId: k.A.businessId, offline: { enabled: true } }).expect(200);
    await currency({ currency: 'USD', roundTo: 1 });
    await prices([{ target: item(k.items.cay), price: 100 }], 'USD');
    const shown = await menu();
    expect(shown.items.find((i: any) => i.id === k.items.cay).price).toBe(4_000);
    // Kurların saklanmasından önce kurulmuş liste: geçmişi boştur, ilk değişiklik de korunur.
    await k.db.query(`UPDATE pos_price_lists SET recent_rates = '[]' WHERE id = $1`, [list.id]);
    await rates([{ code: 'USD', rate: 48 }]);
    const clientAt = new Date().toISOString();
    const add = async (extra: object) => {
      const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: terrace.table }).expect(200)).body;
      return (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: k.items.cay, ...extra } as any)).ticket.lines[0].unitPrice;
    };
    expect(await add({ offline: true, clientAt, pricedAt: shown.pricedAt })).toBe(4_000);
    // Gösterilen anı bildirmeyen ekranda sipariş anının kuru geçer.
    expect(await add({ offline: true, clientAt })).toBe(4_800);
    // İnternet varken beyan okunmaz.
    expect(await add({ pricedAt: shown.pricedAt })).toBe(4_800);
    // Bir günden önce bitmiş kur geri getirilemez.
    await k.db.query(`UPDATE pos_price_lists SET recent_rates = (SELECT jsonb_agg(jsonb_set(r, '{from}', to_jsonb((r->>'from')::timestamptz - interval '3 days'))) FROM jsonb_array_elements(recent_rates) r) WHERE id = $1`, [list.id]);
    const old = new Date(Date.parse(shown.pricedAt) - 3 * 86_400_000).toISOString();
    expect(await add({ offline: true, clientAt, pricedAt: old })).toBe(4_800);
  });

  it('satış paketinin anı değişince paket yeniden indirilmez', async () => {
    const read = (tag = '') => k.M().get('/pos/menu/terminal').query({ areaPrices: '1', typePrices: '1' }).set('If-None-Match', tag);
    await read(); // Kategori sırası ve çok satılanlar ilk okumada oturur.
    const first = await read().expect(200);
    await read(first.headers.etag).expect(304);
  });
});
