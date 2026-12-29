/**
 * Bildirimler sayfası: kategori ve okundu süzgeci sayfalamayla birlikte;
 * okunmadıya geri çevirme sayaçta görünür. Süzgeç vermeyen eski istek aynıdır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(60_000);

describe('bildirim süzgeci', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let me: { token: string; membershipId: string };
  let other: { token: string; membershipId: string };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const list = async (query: string, p: { token: string } = me) => (await api(p).get(`/notifications${query}`).expect(200)).body;
  const unread = async (p: { token: string } = me) => (await api(p).get('/notifications/unread-count').expect(200)).body.unread as number;

  async function invite() {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('suzgec'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Süzen Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }
  /** `count` bildirim; `sameMoment` ise hepsi aynı anda düşmüş. */
  const seed = (membershipId: string, kind: string, count: number, opts: { read?: boolean; sameMoment?: boolean } = {}) =>
    db.query(
      `INSERT INTO notifications (id, account_id, membership_id, kind, title, read_at, created_at)
       SELECT gen_random_uuid(), $1, $2, $3, $3 || ' ' || n, CASE WHEN $4 THEN now() END, timestamp '2027-03-01 09:00' + CASE WHEN $5 THEN interval '0' ELSE n * interval '1 minute' END
       FROM generate_series(1, $6::int) n`,
      [A.accountId, membershipId, kind, !!opts.read, !!opts.sameMoment, count],
    );
  /** Sunucunun verdiği imleçle bütün sayfalar. */
  async function pages(query: string, limit: number) {
    const out: any[] = [];
    let next: { before: string; beforeId: string } | null = null;
    for (let i = 0; i < 50; i++) {
      const body: any = await list(`?limit=${limit}${query}${next ? `&before=${encodeURIComponent(next.before)}&beforeId=${next.beforeId}` : ''}`);
      expect(body.items.length).toBeLessThanOrEqual(limit);
      out.push(...body.items);
      next = body.next;
      if (!next) return out;
    }
    throw new Error('Sayfalama bitmedi.');
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Süzgeç Kafe');
    B = await signup(app, 'Komşu Kafe');
    me = await invite();
    other = await invite();
    await seed(me.membershipId, 'SHIFT_ASSIGNED', 7);
    await seed(me.membershipId, 'SHIFT_CHANGED', 5, { read: true, sameMoment: true });
    await seed(me.membershipId, 'LEAVE_APPROVED', 4);
    // Kategori kuralı ön ekle değil türle: aynı ön ekli iki tür ayrı kategoridedir.
    await seed(me.membershipId, 'POS_ORDER_NOTIFY', 2);
    await seed(me.membershipId, 'POS_TILL_OPEN', 3, { read: true });
    await seed(other.membershipId, 'SHIFT_ASSIGNED', 9);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kategori süzgeci yalnız o kategoriyi verir; satırda kategorisi yazar', async () => {
    const shifts = await list('?limit=100&category=SHIFTS');
    expect(shifts.items).toHaveLength(12);
    expect(new Set(shifts.items.map((n: any) => n.category))).toEqual(new Set(['SHIFTS']));
    expect(shifts).toMatchObject({ matching: 12, total: 21, unread: 13, next: null });
    expect((await list('?category=SALES')).items.map((n: any) => n.kind)).toEqual(['POS_ORDER_NOTIFY', 'POS_ORDER_NOTIFY']);
    expect((await list('?category=FINANCE')).items.map((n: any) => n.kind)).toEqual(Array(3).fill('POS_TILL_OPEN'));
    expect((await list('?category=LEAVES,SALES')).matching).toBe(6);
    expect((await list('?category=LEAVES&category=SALES')).matching).toBe(6);
    expect(await list('?category=STOCK')).toMatchObject({ items: [], matching: 0, total: 21, next: null });
  });

  it('okundu ve kategori süzgeci sayfalamayla birlikte: hiçbir satır kaçmaz, yinelenmez', async () => {
    const all = await pages('', 4);
    expect(all).toHaveLength(21);
    expect(new Set(all.map((n) => n.id)).size).toBe(21);
    // Beş satır aynı anda düştü; sayfa sınırı tam ortalarından geçer.
    const read = await pages('&category=SHIFTS&state=READ', 2);
    expect(read.map((n) => n.kind)).toEqual(Array(5).fill('SHIFT_CHANGED'));
    expect(new Set(read.map((n) => n.id)).size).toBe(5);
    const waiting = await pages('&category=SHIFTS&state=UNREAD', 3);
    expect(waiting.map((n) => n.title)).toEqual([7, 6, 5, 4, 3, 2, 1].map((n) => `SHIFT_ASSIGNED ${n}`));
    expect((await list('?state=READ&limit=1')).matching).toBe(8);
  });

  it('eskiden yeniye sıralanır; imleç aynı yönde ilerler', async () => {
    const down = (await pages('&category=SHIFTS', 100)).map((n) => n.id);
    // Aynı anda düşen beş satır sayfa sınırına denk gelir.
    expect((await pages('&category=SHIFTS&order=asc', 2)).map((n) => n.id)).toEqual([...down].reverse());
    expect((await list('?order=asc&limit=1')).items[0].createdAt).toBe((await pages('', 100)).at(-1).createdAt);
  });

  it('bugünkü ekranın isteği aynı çalışır', async () => {
    const first = await list('?limit=10&unread=true');
    expect(first.items).toHaveLength(10);
    expect(first.items.every((n: any) => !n.read)).toBe(true);
    expect(first).toMatchObject({ unread: 13, total: 21 });
    const rest = await list(`?limit=10&unread=true&before=${encodeURIComponent(first.items[9].createdAt)}`);
    expect(rest.items.length).toBeGreaterThan(0);
  });

  it('geçersiz süzgeç reddedilir', async () => {
    for (const q of ['?category=YOK', '?category=SHIFTS,YOK', '?state=OLD', '?order=yeni', '?beforeId=x']) await api(me).get(`/notifications${q}`).expect(400);
  });

  it('okunmadıya çevrilen sayaçta görünür; başkasınınki ve başka işletmeninki çevrilmez', async () => {
    const [a, b, c] = (await list('?category=SHIFTS&state=READ')).items;
    const before = await unread();
    expect((await api(me).post(`/notifications/${a.id}/unread`).expect(200)).body).toEqual({ id: a.id, read: false });
    expect(await unread()).toBe(before + 1);
    // Aynı istek yinelenirse sayaç bir daha artmaz.
    await api(me).post(`/notifications/${a.id}/unread`).expect(200);
    expect(await unread()).toBe(before + 1);
    expect((await list('?category=SHIFTS&state=UNREAD')).items.map((n: any) => n.id)).toContain(a.id);

    await api(other).post(`/notifications/${b.id}/unread`).expect(404);
    await api(B, B).post(`/notifications/${b.id}/unread`).expect(404);
    await api(me).post(`/notifications/${randomUUID()}/unread`).expect(404);
    expect((await api(other).post('/notifications/unread-selected').send({ ids: [b.id, c.id] }).expect(200)).body).toEqual({ updated: 0 });
    expect((await api(B, B).post('/notifications/unread-selected').send({ ids: [b.id] }).expect(200)).body).toEqual({ updated: 0 });
    expect(await unread()).toBe(before + 1);

    expect((await api(me).post('/notifications/unread-selected').send({ ids: [a.id, b.id, c.id, b.id] }).expect(200)).body).toEqual({ updated: 2 });
    expect(await unread()).toBe(before + 3);
    await api(me).post('/notifications/unread-selected').send({ ids: [] }).expect(400);
    await api(me).post(`/notifications/${a.id}/read`).expect(200);
    expect(await unread()).toBe(before + 2);
    await request(app.getHttpServer()).post(`/notifications/${a.id}/unread`).expect(401);
  });
});
