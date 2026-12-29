/** İşletmenin kendi sipariş türleri: tanım, seçim, zorunluluk, mutfak, fiş ve rapor. */
import { randomUUID } from 'node:crypto';

import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kendi sipariş türleri', () => {
  let k: Pos5;
  const api = () => as(k.app, k.A.token, k.A.accountId);
  const settings = (values: object, status = 200) => api().put('/pos/settings').send({ businessId: k.A.businessId, settings: values }).expect(status);
  const open = async (body: object, status = 200) => (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body }).expect(status)).body;
  const cmd = (t: any, body: object) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const add = async (t: any, item = k.items.cay) => (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
  const pay = { type: 'PAY' };
  const cash = () => ({ ...pay, paymentMethodId: k.methods.cash.id });

  beforeAll(async () => { k = await pos5Setup('Tür Kafe'); });
  afterAll(async () => k?.close());

  it('liste yalnız işletme genelinde tanımlanır; boş, uzun, yinelenen ve fazla ad reddedilir', async () => {
    for (const orderTypes of [[''], ['x'.repeat(31)], ['Personel', 'PERSONEL'], Array.from({ length: 13 }, (_, i) => `Tür ${i}`), 'Personel']) {
      expect((await settings({ orderTypes }, 400)).body.code).toBe('POS_SETTINGS_INVALID');
    }
    await settings({ orderTypes: [' Araca  servis ', 'Personel yemeği'] });
    expect((await k.M().get('/pos/terminal/settings').expect(200)).body.settings).toMatchObject({ orderTypes: ['Araca servis', 'Personel yemeği'], orderTypeRequired: false });
  });

  it('açılışta ya da sonradan seçilir, kaldırılır; listede olmayan tür kabul edilmez', async () => {
    expect((await open({ typeName: 'Uydurma' }, 400)).code).toBe('POS_ORDER_TYPE_INVALID');
    let t = (await open({ typeName: 'araca servis' })).ticket;
    expect(t).toMatchObject({ typeName: 'Araca servis', orderType: 'TAKEAWAY' });
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_INFO', customerName: 'Ali' })).ticket;
    expect(t.typeName).toBe('Araca servis');
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_INFO', typeName: null })).ticket;
    expect(t).toMatchObject({ typeName: null, customerName: 'Ali' });
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_INFO', typeName: 'Personel yemeği' })).ticket;
    expect((await k.M().get('/pos/floor').expect(200)).body.quickTickets.find((x: any) => x.id === t.id).typeName).toBe('Personel yemeği');
    await k.kit.cmd(k.M(), t, { type: 'DISCARD' });
  });

  it('zorunluysa tür seçilmeden ödeme alınmaz; kesintide alınmış ödeme geri çevrilmez', async () => {
    await settings({ orderTypes: ['Araca servis', 'Personel yemeği'], orderTypeRequired: true });
    let t = await add((await open({})).ticket);
    expect((await cmd(t, cash()).expect(400)).body.code).toBe('POS_ORDER_TYPE_REQUIRED');
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_INFO', typeName: 'Araca servis' })).ticket;
    t = (await cmd(t, cash()).expect(200)).body.ticket;
    expect(t).toMatchObject({ status: 'PAID', typeName: 'Araca servis' });

    const off = await add((await open({ typeName: 'Eski tür', offline: true })).ticket);
    expect(off.typeName).toBe('Eski tür');
    const bare = await add((await open({})).ticket);
    await cmd(bare, { ...cash(), mode: 'AMOUNT', amount: bare.total, expectedRemaining: bare.total, offline: true, clientAt: new Date().toISOString() }).expect(200);
    await k.kit.cmd(k.M(), off, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' });
  });

  it('misafir ve paket siparişi zorunlu türden muaftır; adisyon bunu söyler', async () => {
    await settings({ orderTypes: ['Araca servis', 'Personel yemeği'], orderTypeRequired: true });
    expect(await add((await open({})).ticket)).toMatchObject({ orderTypeExempt: false });
    for (const channel of ['QR_ORDER', 'DELIVERY']) {
      const t = await add((await open({})).ticket);
      await k.db.query('UPDATE pos_tickets SET channel = $2 WHERE id = $1', [t.id, channel]);
      const seen = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
      expect(seen).toMatchObject({ orderTypeExempt: true, typeName: null });
      expect(seen).not.toHaveProperty('channel');
      if (channel === 'QR_ORDER') expect((await cmd(seen, cash()).expect(200)).body.ticket).toMatchObject({ status: 'PAID', orderTypeExempt: true });
    }
  });

  it('raporda kendi adıyla görünür, iadesi de aynı türden düşer', async () => {
    let t = await add((await open({ typeName: 'Personel yemeği' })).ticket, k.items.kebap);
    t = (await cmd(t, cash()).expect(200)).body.ticket;
    const rows = async () => {
      const day = t.businessDate;
      return (await api().get('/sales-reports/register').query({ businessId: k.A.businessId, from: day, to: day, groupBy: 'orderType' }).expect(200)).body.rows as any[];
    };
    const own = async (label: string) => (await rows()).find((r) => r.label === label);
    expect(await own('Personel yemeği')).toMatchObject({ receipts: 1, amount: t.total });
    expect(await own('Araca servis')).toMatchObject({ receipts: 1 });
    await cmd(t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: t.lines[0].id, quantity: 1 }], paymentMethodId: k.methods.cash.id }).expect(200);
    expect(await own('Personel yemeği')).toMatchObject({ receipts: 1, amount: 0 });
  });
});
