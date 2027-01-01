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
      // Hareket listesi üye adıyla da aranır; üyenin kendi listesiyle aynı satırlar gelir.
      const moves = async (query: object) => (await api(a).get('/loyalty/transactions').query({ businessId: a.businessId, ...period, ...query }).expect(200)).body;
      const mine = await moves({ memberId: spender.id });
      const found = await moves({ q: 'COK HARC' });
      expect(found.total).toBeGreaterThan(0);
      expect(found.items.map((t: any) => t.id)).toEqual(mine.items.map((t: any) => t.id));
      expect((await moves({ q: 'yok böyle biri' })).total).toBe(0);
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

    it('gelmeyi bırakanlar: kendi sıklığına göre kesilen düzenli üye, aylık harcamasıyla listelenir', async () => {
      const [lost, regular, elsewhere] = [await customer('Kesilen Üye'), await customer('Süren Üye'), await customer('Öteki Şubede Üye')];
      const quiet = await customer('Puansız Dönen');
      // Haftada bir beş geliş; son gelişten bugüne geçen gün.
      for (const [m, away] of [[lost, 40], [regular, 5], [elsewhere, 40], [quiet, 40]] as const) {
        for (let i = 0; i < 5; i++) {
          const t = await sell(one, [[tea, 5]], m.code);
          await db.query("UPDATE sales SET business_date = $2::date, sold_at = $2::date + interval '12 hours' WHERE external_id LIKE '%' || $1::text || '%'", [t.id, day(-away - 7 * i)]);
        }
        await db.query('UPDATE loyalty_members SET last_visit_at = $2::date WHERE id = $1', [m.id, day(m === elsewhere ? -2 : -away)]);
      }
      // Öteki şubede dün puan yazılmadan alışveriş etti: kartın son ziyareti eski kalır.
      const late = await sell(two, [[tea, 1]], quiet.code);
      await db.query("UPDATE sales SET business_date = $2::date, sold_at = $2::date + interval '12 hours' WHERE external_id LIKE '%' || $1::text || '%'", [late.id, day(-1)]);
      await db.query('UPDATE loyalty_members SET last_visit_at = $2::date WHERE id = $1', [quiet.id, day(-40)]);
      const ask = (query: Record<string, string> = {}, who: { token: string } = a) => api(who).get('/loyalty/member-report').query({ businessId: a.businessId, list: 'lost', ...query });
      const body = (await ask().expect(200)).body;
      expect(body.items.map((r: any) => r.name)).toEqual(['Kesilen Üye']);
      expect(body.items[0]).toMatchObject({ visits: 5, spend: 50_000, usualGapDays: 7, awayDays: 40, monthlySpend: Math.round((50_000 * 30) / 35) });
      expect(body).toMatchObject({ list: 'lost', total: 1, from: day(-364), to: day(), counts: { lost: 1 }, totals: { monthlySpend: body.items[0].monthlySpend } });
      for (const sort of ['away', 'monthly']) expect((await ask({ sort }).expect(200)).body.items).toHaveLength(1);
      expect((await ask({}, boss).expect(200)).body.items.map((r: any) => r.id)).toEqual([lost.id]);
      expect((await ask({ branchId: a.branchId }).expect(200)).body.items.map((r: any) => r.id)).toEqual([lost.id]);
      expect((await ask({ branchId: second }).expect(200)).body.items).toEqual([]);
      // Bitmiş bir dönem o günün gözüyle bakılır, sonradan dönen yine listeye girmez.
      expect((await ask({ from: day(-100), to: day(-45) }).expect(200)).body.items).toEqual([]);
      // Öteki listelerde yeni alan yoktur.
      expect((await report().expect(200)).body.items[0].awayDays).toBeUndefined();
      const csv = await api(a).get('/loyalty/member-report/export').query({ businessId: a.businessId, list: 'lost' }).expect(200);
      expect(csv.text.split('\r\n')[0]).toMatch(/Kaç günde bir gelirdi.*Kaç gündür gelmiyor.*Aylık harcaması/);
      expect(csv.text).toContain('Kesilen Üye');
      expect((await api(a).get('/loyalty/scope').expect(200)).body.lostMembers).toBe(true);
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

  describe('hareketler, ürünler ve adisyonlar', () => {
    it('hareketin kaynağı ve satışın ürünleri görünür; hediye harcaması düzeltmeden ayrılır', async () => {
      const m = await customer('Kaynak üyesi', 4_000);
      const t = await open(one, [[kebab, 1], [tea, 2]], m.code);
      const paid = await pay(one, (await cmd(one, t, { type: 'PAY', paymentMethodId: points, amount: 1_000, mode: 'AMOUNT' })).ticket);
      // Uygulamanın yazdığı eski (kaynağı boş) satır da hediye sayılır; yeni satırın kaynağı mobile-extras testinde.
      await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, note, created_by_name)
        VALUES (gen_random_uuid(), $1, $2, $3, 'ADJUST', -500, 'Uygulama hediyesi: Kurabiye', 'Müşteri uygulaması')`, [a.accountId, a.businessId, m.id]);
      const before = await balances();

      for (const items of [
        (await records({ view: 'history', memberId: m.id }).expect(200)).body.items,
        (await api(a).get('/loyalty/transactions').query({ businessId: a.businessId, memberId: m.id, ...period }).expect(200)).body.items,
      ]) {
        const of = (source: string) => items.filter((r: any) => r.source === source);
        expect(of('GIFT')).toEqual([expect.objectContaining({ kind: 'ADJUST', points: -500, items: [{ name: 'Kurabiye', quantity: 1, total: 0 }] })]);
        expect(of('MANUAL')).toEqual([expect.objectContaining({ kind: 'ADJUST', points: 4_000, items: [] })]);
        expect(of('SALE').map((r: any) => r.kind).sort()).toEqual(['EARN', 'REDEEM']);
        for (const r of of('SALE')) {
          expect(r).toMatchObject({ ticketId: paid.id, ticketNumber: paid.number, branchName: expect.any(String) });
          expect(r.items.map((i: any) => [i.name, i.quantity])).toEqual([['Kebap', 1], ['Çay', 2]]);
        }
      }
      expect((await records({ view: 'history', memberId: m.id, source: 'GIFT' }).expect(200)).body.items).toHaveLength(1);
      expect((await records({ view: 'history', memberId: m.id, source: 'MANUAL' }).expect(200)).body.items.map((r: any) => r.points)).toEqual([4_000]);
      expect((await records({ view: 'history', memberId: m.id, source: 'SALE' }).expect(200)).body.items).toHaveLength(2);
      await records({ view: 'history', source: 'UYDURMA' }).expect(400);

      await refund(one, paid);
      const back = (await records({ view: 'history', memberId: m.id, source: 'REFUND' }).expect(200)).body.items;
      expect(back).toEqual([expect.objectContaining({ kind: 'ADJUST', ticketId: paid.id, ticketNumber: paid.number })]);
      expect(await balances()).not.toEqual(before);
    });

    it('tür, durum ve şube birlikte süzülür; reddedilen kullanım da şubesinde görünür', async () => {
      const m = await customer('Üç süzgeç', 3_000);
      const use = async (till: Till) => { const t = await open(till, [[tea, 1]], m.code); return (await cmd(till, t, { type: 'PAY', paymentMethodId: points, amount: 1_000, mode: 'AMOUNT' })).ticket; };
      const first = await use(one);
      await use(two);
      await pay(one, first);
      const list = async (query: Record<string, string>) => (await records({ view: 'history', memberId: m.id, ...query }).expect(200)).body.items.map((r: any) => [r.kind, r.status, r.branchId]);
      expect(await list({ kind: 'REDEEM', status: 'SUCCESS', branchId: a.branchId })).toEqual([['REDEEM', 'SUCCESS', a.branchId]]);
      expect(await list({ kind: 'REDEEM', status: 'PENDING', branchId: a.branchId })).toEqual([]);
      expect(await list({ kind: 'REDEEM', status: 'PENDING', branchId: second })).toEqual([['REDEEM', 'PENDING', second]]);
      expect(await list({ kind: 'EARN', branchId: second })).toEqual([]);
      const poor = await customer('Reddedilen');
      const t = await open(two, [[tea, 1]], poor.code);
      await cmd(two, t, { type: 'PAY', paymentMethodId: points, amount: 1_000, mode: 'AMOUNT' }, 422);
      const rejected = async (branchId: string) => (await records({ view: 'history', memberId: poor.id, status: 'REJECTED', branchId }).expect(200)).body.items.length;
      expect([await rejected(second), await rejected(a.branchId)]).toEqual([1, 0]);
      for (const view of ['history', 'tickets', 'products', 'cards']) {
        await records({ view, branchId: b.branchId }).expect(403);
        await api(a).get(root + '/records/export').query({ businessId: a.businessId, view, branchId: b.branchId }).expect(403);
      }
      const csv = (await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'history', memberId: m.id, branchId: second }).expect(200)).text;
      expect(csv.trim().split('\r\n')).toHaveLength(2);
      expect(csv).toContain('İkinci şube');
    });

    it('ürün indirimi ile adisyon indirimi ayrılır; toplamları sadakat indirimine kuruşu kuruşuna eşittir', async () => {
      const m = await customer('İndirim üyesi', 50_000);
      let t = await open(two, [[kebab, 1], [tea, 3]], m.code);
      const line = t.lines.find((l: any) => l.menuItemId === tea);
      t = (await cmd(two, t, { type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines: [{ lineId: line.id, quantity: 1 }] })).ticket;
      t = (await cmd(two, t, { type: 'PAY', paymentMethodId: points, amount: 3_333, mode: 'AMOUNT' })).ticket;
      t = await pay(two, t);
      const row = async () => (await records({ view: 'tickets', memberId: m.id, branchId: second }).expect(200)).body.items[0];
      expect(await row()).toMatchObject({ id: t.id, amount: 5_333, productDiscount: 2_000, ticketDiscount: 3_333, branchName: 'İkinci şube' });
      expect((await records({ view: 'tickets', memberId: m.id, branchId: a.branchId }).expect(200)).body.items).toEqual([]);

      const detail = async () => (await api(a).get(`${root}/records/tickets/${t.id}`).query({ businessId: a.businessId }).expect(200)).body;
      const d = await detail();
      expect(d).toMatchObject({ id: t.id, number: t.number, name: 'İndirim üyesi', amount: 5_333, productDiscount: 2_000, ticketDiscount: 3_333 });
      expect(d.discounts.map((x: any) => [x.type, x.net])).toEqual([['PRODUCT', 2_000], ['TICKET', 3_333]]);
      expect(d.discounts[0].products).toEqual([{ name: 'Çay', quantity: 1, amount: 2_000 }]);
      expect(d.items.map((i: any) => i.name)).toEqual(['Kebap', 'Çay']);
      expect(d.movements.map((x: any) => x.kind).sort()).toEqual(['EARN', 'REDEEM', 'REDEEM']);

      // Kısmi iadeden sonra da kuruş kaybolmaz.
      const kebabLine = t.lines.find((l: any) => l.menuItemId === kebab);
      await cmd(two, t, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: kebabLine.id, quantity: 1 }] });
      const after = await row();
      expect(after.productDiscount + after.ticketDiscount).toBe(after.amount);
      const more = await detail();
      expect(more.discounts.reduce((n: number, x: any) => n + x.net, 0)).toBe(after.amount);
      expect(more.movements.some((x: any) => x.source === 'REFUND')).toBe(true);
      await api(b, b).get(`${root}/records/tickets/${t.id}`).query({ businessId: b.businessId }).expect(404);
      await api(b, b).get(`${root}/records/tickets/${t.id}`).query({ businessId: a.businessId }).expect(404);

      const products = async (branchId: string) => (await records({ view: 'products', branchId }).expect(200)).body;
      const there = await products(second);
      const here = await products(a.branchId);
      const both = (await records({ view: 'products' }).expect(200)).body;
      expect(there.items.some((r: any) => r.name === 'Çay')).toBe(true);
      expect(there.total + here.total).toBe(both.total);
      const tickets = (await records({ view: 'tickets', branchId: second }).expect(200)).body.items;
      expect(there.total).toBe(tickets.reduce((n: number, r: any) => n + r.amount, 0));
      const file = await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'products', branchId: second }).expect(200);
      expect(file.headers['x-export-rows']).toBe(String(there.items.length));
      expect(file.text).toContain('Çay');
      await api(a).get(root + '/records/export').query({ businessId: a.businessId, view: 'products', format: 'xlsx' }).expect(200);
    });
  });

  describe('uyarılar', () => {
    const flags = async (memberId: string, query: Record<string, string> = {}) => (await api(a).get(root + '/control/flags').query({ businessId: a.businessId, ...query }).expect(200)).body.items.filter((f: any) => f.memberId === memberId);

    it('sık iptal ve iade edilen üye uyarı listesine düşer; aynı adisyon bir kez sayılır, incelenen uyarı kapanır', async () => {
      const m = await customer('İadeci üye', 3_000);
      const cancels = async () => (await flags(m.id)).filter((f: any) => f.rule === 'FREQUENT_CANCEL');
      for (let i = 0; i < 2; i += 1) await refund(one, await sell(one, [[tea, 1]], m.code));
      // Aynı adisyonda sadakat ödemesinin silinmesi, sonra adisyonun iptali tek iptaldir.
      let t = await open(two, [[kebab, 1]], m.code);
      expect(await cancels()).toEqual([]);
      const paid = await cmd(two, t, { type: 'PAY', paymentMethodId: points, amount: 1_000, mode: 'AMOUNT' });
      t = (await cmd(two, paid.ticket, { type: 'PAYMENT_VOID', paymentId: paid.ticket.payments[0].id, reason: 'Yanlış tutar' })).ticket;
      const found = await cancels();
      expect(found).toEqual([expect.objectContaining({ count: 3, memberName: 'İadeci üye', review: null, ruleLabel: expect.stringContaining('iptal') })]);
      await cmd(two, t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
      expect((await cancels())[0].count).toBe(3);
      await api(a).post(root + '/control/flags/review').send({ businessId: a.businessId, memberId: m.id, rule: 'FREQUENT_CANCEL', windowKey: found[0].windowKey, status: 'SUSPICIOUS' }).expect(201);
      expect(await cancels()).toEqual([]);
      expect(await flags(m.id, { state: 'reviewed' })).toEqual([expect.objectContaining({ rule: 'FREQUENT_CANCEL' })]);
    });

    it('gece kuralı hareketin şubesinin saatini kullanır', async () => {
      const m = await customer('Gece üyesi');
      await db.query("UPDATE branches SET timezone = 'America/New_York' WHERE id = $1", [second]);
      const add = (branchId: string) => db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, branch_id, kind, points, amount, created_by_name, created_at)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, 'EARN', 1, 100, 'Deneme', (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day') + interval '7 hours 30 minutes')`, [a.accountId, a.businessId, m.id, branchId]);
      try {
        // 07.30 UTC: İstanbul'da 10.30, New York'ta gece 02.30 ya da 03.30.
        await add(a.branchId);
        expect((await flags(m.id)).filter((f: any) => f.rule === 'NIGHT')).toEqual([]);
        await add(second);
        expect((await flags(m.id)).filter((f: any) => f.rule === 'NIGHT')).toEqual([expect.objectContaining({ count: 1 })]);
      } finally {
        await db.query('UPDATE branches SET timezone = NULL WHERE id = $1', [second]);
      }
    });
  });

  it('ekran yeni alanları yetenek bayrağından tanır', async () => {
    expect((await api(a).get('/loyalty/scope').expect(200)).body).toMatchObject({ memberReport: true });
    expect((await api(a).get(root).query({ businessId: a.businessId }).expect(200)).body).toMatchObject({ recordFilters: ['branchId', 'source'] });
  });

  it('gönderilen bildirimin getirdiği: ulaşan ve ulaşmayan üyelerden kaçı geldi, ne harcadı; önceki eşit süreyle yan yana', async () => {
    const [came, regular, silent, missed, waiting] = [await customer('Dönen'), await customer('Zaten gelen'), await customer('Gelmeyen'), await customer('Telefonsuz'), await customer('Sonucu yok')];
    const daysAgo = async (t: { id: string }, days: number) => { await db.query(`UPDATE pos_tickets SET opened_at = opened_at - $2 * interval '1 day' WHERE id = $1`, [t.id, days]); };
    const id = (await db.query(`INSERT INTO mobile_push_campaigns (id, account_id, business_id, title, body, audience, status, sent_at, targeted, created_by_name) VALUES (gen_random_uuid(), $1, $2, 'Seni özledik', 'Bekliyoruz', 'ALL', 'SENT', (now() AT TIME ZONE 'UTC') - interval '4 days', 5, 'Deneme') RETURNING id`, [a.accountId, a.businessId])).rows[0].id;
    for (const [m, status, pending, opened] of [[came, 'SENT', false, true], [regular, 'SENT', false, false], [silent, 'SENT', false, false], [missed, 'NO_DEVICE', false, false], [waiting, 'FAILED', true, false]] as const) {
      await db.query(`INSERT INTO mobile_push_deliveries (id, account_id, business_id, campaign_id, member_id, kind, status, pending, created_at, opened_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'CAMPAIGN', $5, $6, (now() AT TIME ZONE 'UTC') - interval '4 days', CASE WHEN $7 THEN now() AT TIME ZONE 'UTC' END)`, [a.accountId, a.businessId, id, m.id, status, pending, opened]);
    }
    await sell(one, [[kebab, 1]], came.code);
    await sell(two, [[tea, 1]], came.code);
    await refund(one, await sell(one, [[tea, 1]], came.code));
    await daysAgo(await sell(one, [[kebab, 1]], regular.code), 9);
    await sell(one, [[tea, 2]], regular.code);
    // Dört gün önce gönderildi: bir hafta öncenin aynı dört gününe bakılır; gönderimden bir gün önceki geliş sayılmaz.
    await daysAgo(await sell(one, [[kebab, 1]], silent.code), 5);
    await sell(one, [[tea, 1]], missed.code);
    await sell(one, [[tea, 1]], waiting.code);
    const path = `/mobile-admin/campaigns/${id}/result`;
    const get = (who: { token: string } = a, account: SignedUp = a, status = 200) => api(who, account).get(path).query({ businessId: account.businessId }).expect(status);
    const r = (await get()).body;
    expect(r).toMatchObject({
      days: 7, running: true, currency: 'TRY',
      reached: { members: 3, came: 2, cameBefore: 1, spend: 36_000, spendBefore: 30_000, opened: 1, openedCame: 1 },
      missed: { members: 1, came: 1, cameBefore: 0 }, unknown: 1,
    });
    // Süre dolunca sonraki satış sayılmaz.
    await db.query(`UPDATE mobile_push_deliveries SET created_at = created_at - interval '6 days' WHERE campaign_id = $1`, [id]);
    await db.query(`UPDATE mobile_push_campaigns SET sent_at = sent_at - interval '6 days' WHERE id = $1`, [id]);
    expect((await get()).body).toMatchObject({ running: false, reached: { members: 3, came: 2, cameBefore: 0, spend: 60_000 }, missed: { came: 0 } });
    // Taslağın sonucu yoktur; başka işletme ve şube müdürü göremez.
    await db.query(`UPDATE mobile_push_campaigns SET status = 'DRAFT', sent_at = NULL WHERE id = $1`, [id]);
    await get(a, a, 404);
    await get(b, b, 404);
    await get(boss, a, 403);
  });

  it('otomatik mesajın sonucu: kuralın bir haftası dolmuş gönderimleri sayılır, öteki kuralın ve dünkü mesajınki sayılmaz', async () => {
    const [came, silent, other, fresh] = [await customer('Kutlanan'), await customer('Kutlanıp gelmeyen'), await customer('Özlenen'), await customer('Dün kutlanan')];
    const send = (m: { id: string }, rule: string, days: number, status = 'SENT') => db.query(`INSERT INTO mobile_push_deliveries (id, account_id, business_id, member_id, kind, rule_kind, status, created_at) VALUES (gen_random_uuid(), $1, $2, $3, 'AUTO', $4, $5, (now() AT TIME ZONE 'UTC') - $6 * interval '1 day')`, [a.accountId, a.businessId, m.id, rule, status, days]);
    await send(came, 'BIRTHDAY', 20); await send(silent, 'BIRTHDAY', 20, 'NO_DEVICE'); await send(other, 'INACTIVE', 20); await send(fresh, 'BIRTHDAY', 1); await send(other, 'BIRTHDAY', 100);
    for (const m of [came, other, fresh]) await db.query(`UPDATE pos_tickets SET opened_at = opened_at - interval '18 days' WHERE id = $1`, [(await sell(one, [[kebab, 1]], m.code)).id]);
    const get = (kind: string, who: { token: string } = a, account: SignedUp = a, status = 200) => api(who, account).get(`/mobile-admin/auto-rules/${kind}/result`).query({ businessId: account.businessId }).expect(status);
    expect((await get('BIRTHDAY')).body).toMatchObject({ days: 7, sentDays: 90, comparable: true, running: false, currency: 'TRY', reached: { members: 1, came: 1, cameBefore: 0, spend: 30_000 }, missed: { members: 1, came: 0 }, unknown: 0 });
    expect((await get('INACTIVE')).body).toMatchObject({ comparable: false, reached: { members: 1, came: 1 } });
    // İlk mesajı ulaşmayan üyenin haftası, ulaşan mesajdan başlar.
    await send(silent, 'BIRTHDAY', 9);
    await db.query(`UPDATE pos_tickets SET opened_at = opened_at - interval '18 days' WHERE id = $1`, [(await sell(one, [[kebab, 1]], silent.code)).id]);
    expect((await get('BIRTHDAY')).body).toMatchObject({ reached: { members: 2, came: 1 }, missed: { members: 0 } });
    expect((await get('WELCOME')).body.reached.members).toBe(0);
    // Hoş geldin mesajı üye masadayken gider: o günkü hesap sayılmaz, ertesi günden başlanır.
    const first = await customer('Yeni üye');
    await send(first, 'WELCOME', 20); await send(silent, 'WELCOME', 20);
    const noon = (days: number) => `((date_trunc('day', now() AT TIME ZONE 'Europe/Istanbul') - interval '${days} days' + interval '12 hours') AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'UTC'`;
    await db.query(`UPDATE mobile_push_deliveries SET created_at = ${noon(20)} WHERE rule_kind = 'WELCOME' AND member_id = ANY($1::uuid[])`, [[first.id, silent.id]]);
    await db.query(`UPDATE pos_tickets SET opened_at = ${noon(20)} + interval '2 hours' WHERE id = $1`, [(await sell(one, [[tea, 1]], first.code)).id]);
    expect((await get('WELCOME')).body).toMatchObject({ nextDay: true, running: false, reached: { members: 2, came: 1 } });
    // Açma bilgisi, sayılan ilk mesajındır.
    await send(came, 'BIRTHDAY', 12);
    await db.query(`UPDATE mobile_push_deliveries SET opened_at = created_at WHERE member_id = $1 AND created_at > now() - interval '15 days'`, [came.id]);
    expect((await get('BIRTHDAY')).body.reached).toMatchObject({ members: 2, opened: 0 });
    await get('YOK', a, a, 400);
    await get('BIRTHDAY', boss, a, 403);
    expect((await get('BIRTHDAY', b, b)).body.reached.members).toBe(0);
  });
});
