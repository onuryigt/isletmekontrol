/**
 * Dövizle ödeme: kur sunucudan doğrulanır, para üstü işletme birimindedir, kasada döviz ayrı
 * sayılır ve gün içinde kur değişse de tam sayım fark vermez.
 */
import { randomUUID } from 'node:crypto';

import { PosEventsService } from '../src/pos/events.service';
import { Till, tillKit } from './pos-kasa-gun-kit';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('dövizle ödeme', () => {
  let k: Pos5;
  const rates = (list: object[], status = 200, who = k.A) => k.kit.api(who).put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: list }).expect(status);
  const pay = (t: any, body: object, status = 200) => k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...body } as any, status);
  const kebap = () => k.ticketWith(k.M(), [[k.items.kebap, 1]]);
  const drawer = async () => (await k.M().get('/pos/day-end').expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Döviz Kafe');
  });
  afterAll(async () => k?.close());

  it('iki yönetici aynı listeyi kaydederse ikincisi 409 alır; öbürünün kuru silinmez', async () => {
    const at = () => k.kit.api(k.A).get('/pos-admin/currency-rates').query({ businessId: k.A.businessId }).expect(200);
    const save = (list: object[], expectedRevision: string, status: number) => k.kit.api(k.A).put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: list, expectedRevision }).expect(status);
    const { revision } = (await at()).body;
    const replies = await Promise.all([[{ code: 'EUR', rate: 44 }], [{ code: 'USD', rate: 40 }]].map((list) => k.kit.api(k.A).put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: list, expectedRevision: revision })));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const won = replies.find((r) => r.status === 200)!.body, lost = replies.find((r) => r.status === 409)!.body;
    expect(lost).toMatchObject({ code: 'POS_CURRENCY_RATES_STALE', current: { revision: won.revision, rates: won.rates } });
    expect((await at()).body).toMatchObject({ revision: won.revision, rates: won.rates });
    await save([], won.revision, 200);
    expect((await at()).body.rates).toEqual([]);
    // Sürüm göndermeyen eski ekran eskisi gibi kaydeder.
    await rates([]);
  });

  it('işletmenin para birimi değişince eski kurlar kapanır; eski ekranın kaydı geri çevrilir', async () => {
    // Birim yalnız para kaydı olmayan işletmede değişir.
    const businessId = (await k.kit.api(k.A).post('/businesses').send({ name: 'Kaydı olmayan' }).expect(201)).body.id;
    const branchId = (await k.kit.api(k.A).post('/branches').send({ businessId, name: 'Yeni şube' }).expect(201)).body.id;
    const at = async () => (await k.kit.api(k.A).get('/pos-admin/currency-rates').query({ businessId }).expect(200)).body;
    const currency = (code: string) => k.kit.api(k.A).patch(`/businesses/${businessId}`).send({ currency: code }).expect(200);
    await k.kit.api(k.A).put('/pos-admin/currency-rates').send({ businessId, rates: [{ code: 'EUR', rate: 44 }] }).expect(200);
    // Ad gibi başka bir alan ya da aynı birim kurlara dokunmaz.
    await currency('TRY');
    const old = await at();
    expect(old.rates).toHaveLength(1);
    // Açık kasalar yeni birimi hemen öğrensin; aynı birim haber vermez.
    const told = jest.spyOn(k.app.get(PosEventsService), 'publish');
    await currency('TRY');
    expect(told).not.toHaveBeenCalled();
    await currency('USD');
    expect(told).toHaveBeenCalledWith(expect.arrayContaining([branchId]), { type: 'menu' });
    told.mockRestore();
    expect(await at()).toMatchObject({ currency: 'USD', rates: [] });
    const stale = (body: object) => k.kit.api(k.A).put('/pos-admin/currency-rates').send({ businessId, rates: [{ code: 'EUR', rate: 44 }], ...body });
    expect((await stale({ expectedRevision: old.revision }).expect(409)).body.current).toMatchObject({ currency: 'USD', rates: [] });
    // Eski listede yeni ana birim varsa da neden "liste değişti"dir.
    expect((await stale({ expectedRevision: old.revision, rates: [{ code: 'USD', rate: 40 }] }).expect(409)).body.code).toBe('POS_CURRENCY_RATES_STALE');
    // Boş liste de birime bağlıdır.
    const empty = (await at()).revision;
    await currency('TRY');
    expect((await stale({ expectedRevision: empty }).expect(409)).body.code).toBe('POS_CURRENCY_RATES_STALE');
    expect((await at()).rates).toEqual([]);
  });

  it('kurlar panelden yazılır, satış ekranına gider; başka hesap ve kendi birimi geri çevrilir', async () => {
    const t = await kebap();
    expect((await pay(t, { mode: 'FULL', foreign: { code: 'EUR', amount: 1_000, rate: 44 } }, 409)).code).toBe('POS_CURRENCY_CLOSED');
    await pay(t, { mode: 'FULL', paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı' });
    await rates([{ code: 'TRY', rate: 1 }], 400);
    await rates([{ code: 'EUR', rate: 0 }], 400);
    await rates([{ code: 'EUR', rate: 40 }], 403, k.manager as never);
    const saved = (await rates([{ code: 'EUR', rate: 44 }, { code: 'USD', rate: 40.5 }])).body;
    expect(saved).toMatchObject({ currency: 'TRY', rates: [{ code: 'EUR', rate: 44 }, { code: 'USD', rate: 40.5 }] });
    expect((await k.M().get('/pos/menu/terminal').expect(200)).body.currencyRates).toEqual([{ code: 'EUR', rate: 44 }, { code: 'USD', rate: 40.5 }]);
  });

  it('döviz tutarı aşınca para üstü TL, azsa kısmi ödemedir; eski kur ve kart geri çevrilir', async () => {
    const full = await pay(await kebap(), { mode: 'FULL', foreign: { code: 'EUR', amount: 1_000, rate: 44 } });
    expect(full.ticket).toMatchObject({ status: 'PAID', payments: [{ amount: 30_000, tendered: 44_000, change: 14_000, foreign: { code: 'EUR', amount: 1_000, rate: 44 } }] });
    const part = await pay(await kebap(), { mode: 'FULL', foreign: { code: 'EUR', amount: 500, rate: 44 } });
    expect(part.ticket).toMatchObject({ status: 'OPEN', paidTotal: 22_000, remaining: 8_000 });
    expect(await pay(part.ticket, { mode: 'FULL', foreign: { code: 'EUR', amount: 500, rate: 43 } }, 409)).toMatchObject({ code: 'POS_CURRENCY_RATE_CHANGED', rate: 44 });
    expect((await pay(part.ticket, { mode: 'FULL', paymentMethodId: k.methods.card.id, foreign: { code: 'EUR', amount: 500, rate: 44 } }, 400)).code).toBe('POS_FOREIGN_INVALID');
    // Kur gün içinde değişir; ikinci ödeme yeni kurla alınır.
    await rates([{ code: 'EUR', rate: 46 }]);
    expect((await pay(part.ticket, { mode: 'FULL', foreign: { code: 'USD', amount: 500, rate: 40.5 } }, 409)).code).toBe('POS_CURRENCY_CLOSED');
    expect((await pay(part.ticket, { mode: 'FULL', foreign: { code: 'EUR', amount: 500, rate: 46 } })).ticket).toMatchObject({ status: 'PAID' });
  });

  it('kasa: döviz ayrı sayılır, tam sayım farksızdır, eksik döviz farka düşer', async () => {
    const s = await drawer();
    expect(s.foreignCurrencies).toEqual(['EUR', 'USD']);
    // 20,00 EUR = 440 + 220 + 230 TL; para üstü 140 ve 150 TL. Nakit 300 TL alınınca kasada 10 TL kalır.
    await pay(await kebap(), { mode: 'FULL' });
    const local = 1_000;
    const spot = (foreign: object[] | undefined, cash = local) => k.M().post(`/pos/drawers/${s.id}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: s.session.id, cash, foreign });
    const short = (await spot([{ code: 'EUR', amount: 1_900 }]).expect(200)).body;
    expect(short.foreign).toEqual([{ code: 'EUR', expected: 2_000, value: 89_000, counted: 1_900, countedValue: 84_550, diff: -100 }]);
    await spot([{ code: 'USD', amount: 100 }]).expect(400);
    expect((await spot([{ code: 'EUR', amount: 2_000 }]).expect(200)).body.diff).toBe(0);
    const end = (await k.M().post(`/pos/drawers/${s.id}/close`).send({ sessionId: s.session.id, carryOver: 0, cash: local, foreign: [{ code: 'EUR', amount: 2_000 }], banks: [], mobile: 0 }).expect(200)).body;
    expect(end).toMatchObject({ diff: { cash: 0 }, foreign: [{ code: 'EUR', counted: 2_000, diff: 0 }] });
    const closing = (await k.db.query('SELECT counted_cash, denominations FROM cash_closings WHERE branch_id = $1', [k.A.branchId])).rows[0];
    expect(closing).toMatchObject({ counted_cash: local + 89_000, denominations: [] });
  });
});

describe('dövizle iki sayımlı gün', () => {
  let k: Till;
  const rate = (value: number) => k.kit.api(k.A).put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: [{ code: 'EUR', rate: value }] }).expect(200);
  /** 300 TL'lik kebap döviz ile; ardından nakit bir kebap daha, kasada yerel para eksiye düşmesin. */
  const sellForeign = async (amount: number, value: number) => {
    await k.sell(k.items.kebap, k.methods.cash, { mode: 'FULL', foreign: { code: 'EUR', amount, rate: value } });
    await k.sell(k.items.kebap);
  };
  const paper = async (jobId: string) => JSON.stringify((await k.rows('SELECT * FROM pos_print_jobs WHERE branch_id = $1 AND id = $2', [jobId]))[0]);

  beforeAll(async () => {
    k = await tillKit('Döviz İki Kasa');
    await k.kit.api(k.A).post('/pos/printers').send({ branchId: k.A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
  });
  afterAll(async () => k?.close());

  it('kasalar farklı kurla alıp eksik sayınca fişte Nakit yalnız yerel paradır', async () => {
    const first = await k.open();
    await rate(40);
    await sellForeign(1_000, 40);
    await k.count(first.id, { cash: 20_000, foreign: [{ code: 'EUR', amount: 1_000 }], endDay: false });
    const second = await k.open();
    await rate(50);
    await sellForeign(3_000, 50);
    const local = 30_000 - 120_000 + 200_000;
    // İkinci kasada yerel para sayımı beklenenden farklıdır; döviz de 10,00 eksik.
    const end = await k.count(second.id, { cash: local, foreign: [{ code: 'EUR', amount: 2_000 }], reason: 'Sayım farkı', print: true });
    expect(end.foreign).toEqual([{ code: 'EUR', expected: 4_000, value: 190_000, counted: 3_000, countedValue: 140_000, diff: -1_000 }]);
    expect(end.cash).toBe(20_000 + 40_000 + local + 100_000);
    const text = await paper(end.job.id);
    // Yerel para 200 + 1.100 TL.
    expect(text).toContain('1.300,00 TL');
    expect(text).toContain('30,00 = 1.400,00 TL');
  });
});
