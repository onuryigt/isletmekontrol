/** Havalimanında satış: adisyona uçuş bilgisi, ödemeden önce zorunluluk (docs/sozlesme/binis-karti.md). */
import { randomUUID } from 'node:crypto';

import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('biniş kartı', () => {
  let k: Pos5;
  const settings = (values: object, status = 200) => as(k.app, k.A.token, k.A.accountId).put('/pos/settings').send({ businessId: k.A.businessId, settings: values }).expect(status);
  const sale = async () => {
    const t = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    return (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
  };
  const cmd = (t: any, body: object, status = 200) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body }).expect(status);
  const pass = { flight: 'TK2134', from: 'IST', to: 'AYT', date: '2027-01-02', seat: '12A' };

  beforeAll(async () => { k = await pos5Setup('Kapı Kafe'); });
  afterAll(async () => k?.close());

  it('zorunluysa uçuş yazılmadan ödeme alınmaz; yazılan uçuş kapanmış adisyonda kalır', async () => {
    await settings({ boardingPass: 'REQUIRED' });
    let t = await sale();
    expect(t.boardingPass).toBeNull();
    const pay = { type: 'PAY', paymentMethodId: k.methods.cash.id };
    expect((await cmd(t, pay, 400)).body.code).toBe('POS_BOARDING_PASS_REQUIRED');
    t = (await cmd(t, { type: 'SET_INFO', boardingPass: pass })).body.ticket;
    expect(t.boardingPass).toEqual(pass);
    t = (await cmd(t, pay)).body.ticket;
    expect(t).toMatchObject({ status: 'PAID', boardingPass: pass });
  });

  it('kesintide alınmış nakit bu yüzden geri çevrilmez', async () => {
    const t = await sale();
    await cmd(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: t.total, expectedRemaining: t.total, offline: true, clientAt: new Date().toISOString() });
  });

  it('elle yalnız uçuş numarası yazılır, silinebilir; adı ya da bozuk bilgiyi kabul etmez', async () => {
    await settings({ boardingPass: 'OPTIONAL' });
    let t = await sale();
    t = (await cmd(t, { type: 'SET_INFO', boardingPass: { flight: 'PC12' } })).body.ticket;
    expect(t.boardingPass).toEqual({ flight: 'PC12' });
    for (const bad of [{}, { flight: '12' }, { flight: 'PC12', from: 'ISTANBUL' }, { flight: 'PC12', date: 'yarın' }, { flight: 'PC12', name: 'DESMARAIS/LUC' }]) await cmd(t, { type: 'SET_INFO', boardingPass: bad }, 400);
    t = (await cmd(t, { type: 'SET_INFO', boardingPass: null })).body.ticket;
    expect(t.boardingPass).toBeNull();
    await cmd(t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
  });
});
