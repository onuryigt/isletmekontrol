import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

/**
 * Üye raporları ve sadakat kayıtları: çok harcayan, çok gelen ve bir kez gelen üyeler,
 * üye başına toplamlar ve dönem serisi, hareketin kaynağı ve ürünleri, şube süzgeci,
 * ürün ve adisyon indirimi ayrımı, sık iptal uyarısı. Okuma uçları bakiyeyi değiştirmez.
 */
describe('Üye raporları ve sadakat kayıtları', () => {
  let app: INestApplication;
  let db: Client;
  let a: SignedUp;
  let b: SignedUp;
  let second: string;
  let boss: Person;
  let tea: string;
  let kebab: string;
  let cash: string;
  let points: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  type Till = ReturnType<typeof terminal>;
  let one: Till;
  let two: Till;
  const root = '/pos-admin/loyalty';
  const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const period = { from: day(-2), to: day(1) };
  const records = (query: Record<string, string>) => api(a).get(root + '/records').query({ businessId: a.businessId, ...query });
  const report = (query: Record<string, string> = {}, who: { token: string } = a) => api(who).get('/loyalty/member-report').query({ businessId: a.businessId, ...period, ...query });
  const balances = async () => (await db.query('SELECT id, balance, earned_total, redeemed_total FROM loyalty_members WHERE account_id = $1 ORDER BY id', [a.accountId])).rows;

  async function customer(name: string, balance = 0, phone?: string) {
    const m = (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true, ...(phone ? { phone } : {}) }).expect(201)).body as { id: string; code: string };
    if (balance) await api(a).post(`/loyalty/members/${m.id}/adjust`).send({ points: balance, note: 'Başlangıç' }).expect(201);
    return m;
  }
  async function open(till: Till, items: [string, number][], code?: string) {
    let t = (await till.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [menuItemId, quantity] of items) t = (await cmd(till, t, { type: 'ADD_ITEM', menuItemId, quantity })).ticket;
    if (code) t = (await cmd(till, t, { type: 'SET_CUSTOMER', customer: code })).ticket;
    return (await till.post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
  }
  const pay = async (till: Till, t: any, extra: object = {}) => (await cmd(till, t, { type: 'PAY', paymentMethodId: cash, ...extra })).ticket;
  const sell = async (till: Till, items: [string, number][], code?: string) => pay(till, await open(till, items, code));
  const refund = async (till: Till, t: any) => (await cmd(till, t, { type: 'REFUND', reason: 'Müşteri iade etti' })).ticket;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await signup(app, 'Üye raporu bir');
    b = await signup(app, 'Üye raporu iki');
    for (const account of [a, b]) for (const key of ['POS', 'LOYALTY']) await api(account, account).put('/modules/' + key).send({ enabled: true }).expect(200);
    const { businessId } = a;
    second = (await api(a).post('/branches').send({ businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const tills: Till[] = [];
    for (const [branchId, name, pin] of [[a.branchId, 'Bir Müdür', '8642'], [second, 'İki Müdür', '9753']]) {
      const p = await invite('Şube Müdürü', [{ branchId }], name);
      boss ??= p;
      await api(a).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
      const { deviceToken } = await pairedTerminal(a, branchId, 'Kasa');
      tills.push(terminal(deviceToken, await login(deviceToken, p.membershipId, pin)));
    }
    [one, two] = tills;
    const item = async (name: string, price: number) => (await api(a).post('/pos/menu/items').send({ businessId, name, price, taxRateBp: 1000 }).expect(201)).body.id as string;
    tea = await item('Çay', 2_000);
    kebab = await item('Kebap', 30_000);
    await api(a).put('/loyalty/program').send({ businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 1_000 }).expect(200);
    await api(a).put(root).send({
      businessId, name: 'Kart', active: true, type: 'POINTS', productMode: false, earnRateBp: 1_000, earn: [], rewards: [], excluded: [],
      theme: 'Kahve', icon: 'Kahve', location: '', appleLogo: '', samsungLogo: '', samsungColor: '#abcdef', verifyEmail: false, qrTopUp: false,
    }).expect(200);
    const { methods } = (await api(a).get('/pos/payment-methods').query({ businessId }).expect(200)).body;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    points = methods.find((m: { kind: string }) => m.kind === 'LOYALTY').id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  describe('üye listeleri', () => {
    let spender: { id: string; code: string };
    let frequent: { id: string; code: string };
    let single: { id: string; code: string };
    let manual: { id: string; code: string };

    beforeAll(async () => {
      [spender, frequent, single, manual] = [await customer('Çok harcayan', 5_000), await customer('Çok gelen'), await customer('Bir kez gelen', 0, '0532 111 22 33'), await customer('Elle işlenen')];
      await sell(one, [[kebab, 3]], spender.code);
      // Puanla ödenen kısım satıştan düşer; net tutar satış raporundakiyle aynı olmalı.
      const mixed = await open(one, [[kebab, 1]], spender.code);
      await pay(one, (await cmd(one, mixed, { type: 'PAY', paymentMethodId: points, amount: 5_000, mode: 'AMOUNT' })).ticket);
      for (let i = 0; i < 3; i += 1) await sell(one, [[tea, 1]], frequent.code);
      await sell(two, [[tea, 1]], frequent.code);
      await sell(two, [[tea, 2]], '05321112233');
      await sell(one, [[tea, 5]]);
      const back = await sell(two, [[kebab, 1]], frequent.code);
      await refund(two, back);
      await api(a).post(`/loyalty/members/${manual.id}/earn`).send({ branchId: a.branchId, amount: 40_000 }).expect(201);
    });

    it('çok harcayan, çok gelen ve bir kez gelen listeleri net tutarla döner; toplam satış raporuna eşittir', async () => {
      const before = await balances();
      const spend = (await report({ sort: 'spend' }).expect(200)).body;
      expect(spend.items.map((r: any) => [r.id, r.spend, r.visits])).toEqual([
        [spender.id, 115_000, 2], [frequent.id, 8_000, 5], [single.id, 4_000, 1], [manual.id, 0, 1],
      ]);
      expect(spend.items[1]).toMatchObject({ receipts: 5, refunds: 30_000, average: 1_600 });
      expect(spend.items[3]).toMatchObject({ receipts: 0, manualVisits: 1, manualSpend: 40_000 });
      expect((await report({ sort: 'visits' }).expect(200)).body.items[0].id).toBe(frequent.id);
      const once = (await report({ list: 'once' }).expect(200)).body;
      expect(once.items.map((r: any) => r.id)).toEqual([single.id, manual.id]);
      expect(once.total).toBe(2);
      expect(once.counts).toEqual({ all: 4, once: 2 });

      for (const scope of [{}, { branchId: a.branchId }, { branchId: second }] as Record<string, string>[]) {
        const mine = (await report(scope).expect(200)).body;
        const sales = (await api(a).get('/sales/summary').query({ businessId: a.businessId, ...period, ...scope }).expect(200)).body;
        expect(mine.sales.net).toBe(sales.totals.net);
        expect(mine.sales.receipts).toBe(sales.totals.receipts);
        expect(mine.sales.members.net).toBe(mine.items.reduce((n: number, r: any) => n + r.spend, 0));
        expect(mine.sales.members.net + mine.sales.others.net).toBe(mine.sales.net);
      }
      expect(await balances()).toEqual(before);
    });

    it('kazanılan ve kullanılan sıralanır; satır toplamları hareketlerle tutar', async () => {
      const all = (await report({ sort: 'earned' }).expect(200)).body;
      const earned = all.items.map((r: any) => r.earned);
      expect(earned).toEqual([...earned].sort((x: number, y: number) => y - x));
      expect((await report({ sort: 'redeemed' }).expect(200)).body.items[0]).toMatchObject({ id: spender.id, redeemed: 5_000 });
      expect((await report({ sort: 'name', dir: 'asc', limit: '1', offset: '1' }).expect(200)).body).toMatchObject({ total: 4, items: [{ id: frequent.id }] });
      for (const r of all.items) {
        const { items } = (await api(a).get('/loyalty/transactions').query({ businessId: a.businessId, memberId: r.id, ...period }).expect(200)).body;
        const live = items.filter((t: any) => !t.reversed);
        const sum = (kind: string) => live.filter((t: any) => t.kind === kind).reduce((n: number, t: any) => n + t.points, 0);
        expect([r.earned, r.redeemed, r.adjusted, r.expired]).toEqual([sum('EARN'), sum('REDEEM') ? -sum('REDEEM') : 0, sum('ADJUST'), sum('EXPIRE') ? -sum('EXPIRE') : 0]);
        expect(r.earned - r.redeemed + r.adjusted - r.expired).toBe(live.reduce((n: number, t: any) => n + t.points, 0));
      }
      expect(all.totals).toMatchObject({ earned: earned.reduce((n: number, v: number) => n + v, 0), redeemed: 5_000 });
    });

    it('Excel ve CSV iner; şube müdürü yalnız kendi şubesini, komşu hesap hiçbirini görür', async () => {
      const file = (query: Record<string, string>) => api(a).get('/loyalty/member-report/export').query({ businessId: a.businessId, ...period, ...query });
      const csv = await file({ list: 'once' }).expect(200);
      expect(csv.headers['x-export-rows']).toBe('2');
      expect(csv.text).toContain('Bir kez gelen');
      expect(csv.text).not.toContain('Çok harcayan');
      const xlsx = await file({ format: 'xlsx' }).buffer(true).parse((res, done) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => done(null, Buffer.concat(c))); }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect((await file({}).set('Accept-Language', 'de').expect(200)).text.split('\r\n')[0]).not.toContain('Müşteri');

      await report({ branchId: second }, boss).expect(403);
      const own = (await report({}, boss).expect(200)).body;
      expect(own.items.find((r: any) => r.id === frequent.id)).toMatchObject({ visits: 3, spend: 6_000 });
      expect(own.items.some((r: any) => r.id === single.id)).toBe(false);
      await report({ branchId: b.branchId }).expect(403);
      await api(b, b).get('/loyalty/member-report').query({ businessId: a.businessId }).expect(404);
      await api(b, b).get('/loyalty/member-report').query({ businessId: b.businessId, branchId: second }).expect(403);
      await api(a).get('/loyalty/transactions').query({ businessId: a.businessId, branchId: b.branchId }).expect(403);
      await report({ from: '2024-01-01', to: '2026-01-01' }).expect(400);
      const staff = await invite('Personel', [{ branchId: a.branchId }], 'Raporsuz Personel');
      await report({}, staff).expect(403);
    });

    it('telefonu değişen üyenin eski alışverişi üyede kalır, sonradan kaydolan başkasının geçmişini almaz', async () => {
      await sell(one, [[tea, 7]], '05339998877');
      const late = await customer('Sonradan gelen', 0, '0533 999 88 77');
      expect((await report().expect(200)).body.items.some((r: any) => r.id === late.id)).toBe(false);
      await api(a).patch(`/loyalty/members/${single.id}`).send({ phone: '0532 444 55 66' }).expect(200);
      expect((await report({ q: 'bir kez' }).expect(200)).body.items).toEqual([expect.objectContaining({ id: single.id, spend: 4_000, visits: 1 })]);
    });

    it('üye ayrıntısı gün, hafta ve ay serisi döner; toplamı listeyle aynıdır', async () => {
      const row = (await report({ q: 'Çok gelen' }).expect(200)).body.items[0];
      for (const size of ['day', 'week', 'month']) {
        const s = (await api(a).get(`/loyalty/members/${frequent.id}/series`).query({ size, ...period }).expect(200)).body;
        expect(s).toMatchObject({ size, totals: { visits: row.visits, spend: row.spend, earned: row.earned, redeemed: row.redeemed } });
        for (const k of ['visits', 'spend', 'earned', 'redeemed']) expect(s.points.reduce((n: number, p: any) => n + p[k], 0)).toBe(row[k]);
        if (size === 'day') expect(s.points.map((p: any) => p.key)).toEqual([day(-2), day(-1), day(), day(1)]);
      }
      const own = (await api(boss).get(`/loyalty/members/${frequent.id}/series`).query({ size: 'day', ...period }).expect(200)).body;
      expect(own.totals).toMatchObject({ visits: 3, spend: 6_000 });
      await api(boss).get(`/loyalty/members/${frequent.id}/series`).query({ branchId: second }).expect(403);
      await api(b, b).get(`/loyalty/members/${frequent.id}/series`).expect(404);
      expect((await api(a).get(`/loyalty/members/${manual.id}/series`).expect(200)).body.size).toBe('day');
    });

    it('doğum yılı ve cinsiyet isteğe bağlıdır; gönderilmeyen alan silinmez, üye silinince kalmaz', async () => {
      const m = await customer('Kişisel alan');
      const url = `/loyalty/members/${m.id}/birthday`;
      expect((await api(a).get(url).expect(200)).body).toMatchObject({ birthYear: null, gender: null });
      await api(a).put(url).send({ birthYear: 1990, gender: 'FEMALE' }).expect(200);
      await api(a).put(url).send({ birthMonth: 5, birthDay: 3 }).expect(200);
      expect((await api(a).get(url).expect(200)).body).toMatchObject({ birthMonth: 5, birthDay: 3, birthYear: 1990, gender: 'FEMALE' });
      await api(a).put(url).send({ gender: null }).expect(200);
      expect((await api(a).get(url).expect(200)).body).toMatchObject({ birthMonth: 5, birthYear: 1990, gender: null });
      await api(a).put(url).send({ birthYear: 1800 }).expect(400);
      await api(a).put(url).send({ birthYear: new Date().getUTCFullYear() + 1 }).expect(400);
      await api(a).put(url).send({ gender: 'X' }).expect(400);
      await api(a).delete(`/loyalty/members/${m.id}`).expect(200);
      expect((await db.query('SELECT 1 FROM mobile_member_profiles WHERE member_id = $1', [m.id])).rowCount).toBe(0);
    });
  });

  it('ekran yeni alanları yetenek bayrağından tanır', async () => {
    expect((await api(a).get('/loyalty/scope').expect(200)).body).toMatchObject({ memberReport: true });
  });
});
