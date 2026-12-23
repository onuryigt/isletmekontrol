import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

/** Kasada sadakat kayıtları: tarih aralığı, tür, sıralama, ürün raporu ve izne bağlı dışa aktarma. */
describe('Kasada sadakat kayıt süzgeçleri ve ürün raporu', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  let device: string;
  let session: string;
  let item: string;
  let gift: string;
  let cash: string;
  let points: string;
  let category: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  const pos = () => terminal(device, session);
  const root = '/pos-admin/loyalty';
  const records = (query: Record<string, string>) => api(a).get(root + '/records').query({ businessId: a.businessId, ...query });
  async function customer(name: string, balance = 0) {
    const m = (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true }).expect(201)).body;
    if (balance) await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: balance, note: 'Başlangıç' }).expect(201);
    return m as { id: string; code: string };
  }
  async function ticket(id: string, code: string) {
    let t = (await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(pos(), t, { type: 'ADD_ITEM', menuItemId: id, quantity: 1 })).ticket;
    t = (await cmd(pos(), t, { type: 'SET_CUSTOMER', customer: code })).ticket;
    return (await pos().post('/pos/tickets/' + t.id + '/unlock').expect(200)).body.ticket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Kayıt bir');
    b = await signup(app, 'Kayıt iki');
    for (const account of [a, b]) {
      for (const key of ['POS', 'LOYALTY']) await api(account, account).put('/modules/' + key).send({ enabled: true }).expect(200);
    }
    const { businessId } = a;
    const actor = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Deneme yetkilisi');
    await api(a).put('/pos/staff/' + actor.membershipId + '/pin').send({ pin: '8642' }).expect(200);
    const pair = await pairedTerminal(a, a.branchId);
    device = pair.deviceToken;
    session = await login(device, actor.membershipId, '8642');
    category = (await api(a).post('/pos/menu/categories').send({ businessId, name: 'Tatlılar' }).expect(201)).body.id;
    item = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Çay', price: 2000, taxRateBp: 1000 }).expect(201)).body.id;
    gift = (await api(a).post('/pos/menu/items').send({ businessId, name: 'Ödül tatlı', price: 3000, taxRateBp: 1000, menuCategoryId: category }).expect(201)).body.id;
    await api(a).put(root).send({
      businessId, name: 'Deneme kartı', active: true, type: 'POINTS', productMode: true, earnRateBp: 500,
      earn: [{ itemId: item, points: 100 }], rewards: [{ itemId: gift, points: 300 }], excluded: [],
      theme: 'Kahve', icon: 'Kahve', location: '', appleLogo: '', samsungLogo: '', samsungColor: '#abcdef', verifyEmail: false, qrTopUp: false,
    }).expect(200);
    const methods = (await api(a).get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    points = methods.find((m: { kind: string }) => m.kind === 'LOYALTY').id;
  });
  afterAll(async () => { await app?.close(); });

  it('ürün raporu ödül indirimini ürün ve kategoriyle verir, süzgeçlere uyar', async () => {
    const m = await customer('Rapor üyesi', 300);
    const g = await ticket(gift, m.code);
    await cmd(pos(), g, { type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines: [{ lineId: g.lines[0].id, quantity: 1 }] });
    const all = (await records({ view: 'products' }).expect(200)).body;
    expect(all.items).toEqual([expect.objectContaining({ itemId: gift, name: 'Ödül tatlı', category: 'Tatlılar', uses: 1, discount: 3000 })]);
    expect(all.total).toBe(3000);
    expect(all.categories).toEqual([expect.objectContaining({ id: category, name: 'Tatlılar' })]);
    expect((await records({ view: 'products', categoryId: category }).expect(200)).body.total).toBe(3000);
    await records({ view: 'products', categoryId: randomUUID() }).expect(404);
    const future = new Date(Date.now() + 86_400_000);
    const later = { from: future.toISOString(), to: new Date(future.getTime() + 86_400_000).toISOString() };
    expect((await records({ view: 'products', ...later }).expect(200)).body.items).toEqual([]);
    expect((await records({ view: 'tickets', ...later }).expect(200)).body.items).toEqual([]);
    expect((await records({ view: 'tickets', q: 'Rapor' }).expect(200)).body.items).toHaveLength(1);
  });

  it('hareketler türe göre, kartlar sıralama ve kayıt tarihine göre süzülür; aralık denetlenir', async () => {
    const m = await customer('Tür üyesi');
    const t = await ticket(item, m.code);
    await cmd(pos(), t, { type: 'PAY', paymentMethodId: cash });
    const earn = (await records({ view: 'history', q: 'Tür üyesi', kind: 'EARN' }).expect(200)).body.items;
    expect(earn.length).toBeGreaterThan(0);
    expect(earn.every((r: { kind: string }) => r.kind === 'EARN')).toBe(true);
    expect((await records({ view: 'history', q: 'Tür üyesi', kind: 'REDEEM' }).expect(200)).body.items).toEqual([]);
    expect((await records({ view: 'history', q: 'Tür üyesi', kind: 'REDEEM', status: 'REJECTED' }).expect(200)).body.items).toEqual([]);

    await customer('Zengin üye', 5000);
    const byBalance = (await records({ view: 'cards', sort: 'balance', dir: 'desc' }).expect(200)).body.items;
    expect(byBalance[0]).toMatchObject({ name: 'Zengin üye', balance: 5000 });
    expect(byBalance[0]).toHaveProperty('visitCount');
    expect(byBalance[0]).toHaveProperty('createdAt');
    const visits = (await records({ view: 'cards', sort: 'visits', dir: 'desc' }).expect(200)).body.items;
    expect(visits[0].visitCount).toBeGreaterThanOrEqual(visits[visits.length - 1].visitCount);
    const past = { from: '2020-01-01T00:00:00.000Z', to: '2020-01-02T00:00:00.000Z' };
    expect((await records({ view: 'cards', ...past }).expect(200)).body.items).toEqual([]);
    await records({ view: 'cards', from: past.to, to: past.from }).expect(400);
    await records({ view: 'cards', from: '2020-01-01T00:00:00.000Z', to: '2021-06-01T00:00:00.000Z' }).expect(400);
    await records({ view: 'cards', sort: 'phone' }).expect(400);
    await records({ view: 'history', kind: 'GIFT' }).expect(400);
  });

  it('hareketler şubeye, düzeltme ve süre dolumu türlerine göre de süzülür', async () => {
    const { businessId } = a;
    const second = (await api(a).post('/branches').send({ businessId, name: 'İkinci şube' }).expect(201)).body.id as string;
    const m = await customer('Şube üyesi', 700);
    for (const [branchId, amount] of [[a.branchId, 10_000], [second, 20_000]] as const) {
      await api(a).post('/loyalty/members/' + m.id + '/earn').send({ branchId, amount }).expect(201);
    }
    // Program 30 gün hareketsizlikte puanı düşürür; üyenin son hareketi 40 gün önceye alınır.
    await api(a).put('/loyalty/program').send({ businessId, type: 'POINTS', active: true, name: 'Deneme kartı', expiryDays: 30 }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try { await db.query("UPDATE loyalty_members SET last_activity_at = now() - interval '40 days' WHERE id = $1", [m.id]); } finally { await db.end(); }
    expect((await api(a).get('/loyalty/members/' + m.id).expect(200)).body.balance).toBe(0);

    type Tx = { kind: string; points: number; branchId: string | null; branchName: string | null };
    const list = async (query: Record<string, string>) => (await api(a).get('/loyalty/transactions').query({ businessId, memberId: m.id, ...query }).expect(200)).body as { total: number; items: Tx[] };
    const all = await list({});
    expect(all.items.map((t) => t.kind).sort()).toEqual(['ADJUST', 'EARN', 'EARN', 'EXPIRE']);
    const here = await list({ branchId: second });
    expect(here.total).toBe(1);
    expect(here.items).toEqual([expect.objectContaining({ kind: 'EARN', points: 1_000, branchName: 'İkinci şube' })]);
    expect((await list({ branchId: a.branchId })).items.map((t) => t.points)).toEqual([500]);
    expect((await list({ kind: 'ADJUST' })).items).toEqual([expect.objectContaining({ kind: 'ADJUST', points: 700 })]);
    expect((await list({ kind: 'EXPIRE' })).items).toEqual([expect.objectContaining({ kind: 'EXPIRE', points: -2_200 })]);
    // Kasadaki "Hareketler" listesi de aynı türleri ayırır.
    for (const [kind, points] of [['ADJUST', 700], ['EXPIRE', -2_200]] as const) {
      const rows = (await records({ view: 'history', memberId: m.id, kind }).expect(200)).body.items;
      expect(rows).toEqual([expect.objectContaining({ kind, points, status: 'SUCCESS' })]);
    }
  });

  it('hareketler duruma göre süzülür: beklemede, tamamlandı, geri alındı ve reddedildi; art arda ret uyarı listesine düşer', async () => {
    const m = await customer('Durum üyesi', 300);
    const redeem = async (status: string) => (await records({ view: 'history', memberId: m.id, kind: 'REDEEM', status }).expect(200)).body.items.map((r: { points: number; status: string }) => [r.points, r.status]);
    const g = await ticket(gift, m.code);
    const line = { mode: 'ITEMS', lines: [{ lineId: g.lines[0].id, quantity: 1 }] };
    const part = (await cmd(pos(), g, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
    const used = (await cmd(pos(), part, { type: 'PAY', paymentMethodId: points, ...line })).ticket;
    expect(await redeem('PENDING')).toEqual([[-300, 'PENDING']]);
    for (const status of ['SUCCESS', 'REVERSED', 'REJECTED']) expect(await redeem(status)).toEqual([]);
    const paid = (await cmd(pos(), used, { type: 'PAY', paymentMethodId: cash })).ticket;
    expect(paid.status).toBe('PAID');
    expect(await redeem('SUCCESS')).toEqual([[-300, 'SUCCESS']]);
    expect(await redeem('PENDING')).toEqual([]);
    await cmd(pos(), paid, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect(await redeem('REVERSED')).toEqual([[-300, 'REVERSED']]);
    expect(await redeem('SUCCESS')).toEqual([]);

    // Bakiyesi olmayan üyenin üç denemesi reddedilir.
    const poor = await customer('Reddedilen üye');
    const t = await ticket(gift, poor.code);
    const flagged = async () => (await api(a).get(root + '/control/flags').query({ businessId: a.businessId }).expect(200)).body.items.filter((f: { memberId: string }) => f.memberId === poor.id);
    const attempt = () => cmd(pos(), t, { type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id, quantity: 1 }] }, 422);
    for (let i = 0; i < 2; i++) await attempt();
    expect(await flagged()).toEqual([]);
    await attempt();
    const rejected = (await records({ view: 'history', memberId: poor.id, status: 'REJECTED' }).expect(200)).body.items;
    expect(rejected.map((r: { name: string; status: string }) => [r.name, r.status])).toEqual(Array(3).fill(['Reddedilen üye', 'REJECTED']));
    expect(await flagged()).toEqual([expect.objectContaining({ rule: 'REJECTED', count: 3, memberName: 'Reddedilen üye', review: null })]);
  });

  it('kart dışa aktarımı izinsiz üyenin e-postasını yazmaz ve hesap dışına kapalıdır', async () => {
    const quiet = await customer('İzinsiz üye');
    const open = await customer('İzinli üye');
    await api(a).put(root + '/wallet').send({ businessId: a.businessId, memberId: quiet.id, email: 'sessiz@ornek.test', consent: false }).expect(200);
    await api(a).put(root + '/wallet').send({ businessId: a.businessId, memberId: open.id, email: 'acik@ornek.test', consent: true }).expect(200);
    const res = await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'cards' }).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const text = res.text;
    expect(text.split('\r\n')[0]).toContain('E-posta (izinli)');
    expect(text).toContain('acik@ornek.test');
    expect(text).not.toContain('sessiz@ornek.test');
    expect(text).toContain('İzinsiz üye');
    const consented = (await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'cards', consent: 'yes' }).expect(200)).text;
    expect(consented).toContain('İzinli üye');
    expect(consented).not.toContain('İzinsiz üye');
    await api(b, b).get(root + '/records/export').query({ businessId: a.businessId, view: 'cards' }).expect([403, 404]);
    await api(b, b).get(root + '/records').query({ businessId: a.businessId, view: 'products' }).expect([403, 404]);
  });
});
