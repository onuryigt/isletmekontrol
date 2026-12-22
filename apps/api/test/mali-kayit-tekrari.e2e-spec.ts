/**
 * Yanıtı kaybolan mali kayıt isteğinin yeniden gönderilmesi
 * (`Idempotency-Key`, docs/mali-kayit-tekrari.md).
 *
 * Aynı kişi aynı anahtarla aynı isteği yineleyince ikinci kayıt oluşmaz, ilk
 * kaydın güncel hali döner. Gider, fatura, diğer ödeme, personel ödemesi ve
 * sabit maliyet ödemesi ayrı ayrı; eşzamanlı kopyalar, geri alınan işlem,
 * silinen kayıt, yetkinin sonradan alınması ve hesaplar arası ayrım denenir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { codes, raceKit } from './yaris-kit';

const DAY = 86_400_000;
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));

interface Person {
  token: string;
  membershipId: string;
}

describe('mali kayıt isteğinin yinelenmesi', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client; // Yarış testlerinde satırı kilitleyen ikinci bağlantı
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let roleId: string;
  let clerk: Person; // Merkez: gider, fatura ve personel ödemesi girer
  let worker: Person;
  let cat: string;
  let catB: string;
  let supplierId: string;
  let docNo = 0;

  const D1 = istDay(1);
  const D2 = istDay(2);
  const PERMS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'PAYROLL_VIEW', 'PAYROLL_MANAGE'].map((permission) => ({ permission, scope: permission.startsWith('PAYROLL') ? 'BUSINESS' : 'BRANCH' }));

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const send = (url: string, body: object, key?: string, p: { token: string } = A, account = A) => {
    const r = api(p, account).post(url);
    if (key !== undefined) r.set('Idempotency-Key', key);
    return r.send(body);
  };
  const count = async (sql: string, params: unknown[] = []) => Number((await db.query(sql, params)).rows[0].n);
  const auditCount = (action: string, entityId: string) => count(`SELECT count(*) AS n FROM audit_logs WHERE action = $1 AND entity_id = $2`, [action, entityId]);
  const keyCount = (key: string) => count(`SELECT count(*) AS n FROM request_keys WHERE key = $1`, [key]);
  const byText = (table: string, column: string, text: string) => count(`SELECT count(*) AS n FROM ${table} WHERE ${column} = $1`, [text]);

  const expense = (description: string, over: object = {}) => ({ branchId: A.branchId, businessDate: D1, categoryId: cat, amount: 12_500, paymentMethod: 'BANK_TRANSFER', description, ...over });
  const other = (description: string) => ({ branchId: A.branchId, businessDate: D1, direction: 'PAYMENT', amount: 7_000, paymentMethod: 'BANK_TRANSFER', description, counterparty: 'Kiraya veren' });
  const staffPay = (description: string) => ({ membershipId: worker.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: 90_000, entryDate: D1, method: 'CASH', description });
  const invoice = (over: object = {}) => ({
    branchId: A.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `TK-${++docNo}`,
    documentDate: D2,
    lines: [{ productName: 'Un', quantity: 10, unit: 'kg', unitPrice: 5_000, vatRate: 20 }],
    ...over,
  });
  async function occurrences(name: string, n: number): Promise<string[]> {
    const now = new Date(`${istDay(0)}T00:00:00Z`);
    const cost = await api(A)
      .post('/finance/recurring-costs')
      .send({ branchId: A.branchId, categoryId: cat, name, amount: 30_000, amountType: 'FIXED', schedule: 'DAILY', paymentMethod: 'BANK_TRANSFER', startDate: now.toISOString().slice(0, 10) })
      .expect(201);
    const rows = await db.query(`SELECT id FROM recurring_cost_occurrences WHERE recurring_cost_id = $1 ORDER BY due_date LIMIT $2`, [cost.body.id, n]);
    expect(rows.rows).toHaveLength(n);
    return rows.rows.map((r) => r.id);
  }
  const payUrl = (id: string) => `/finance/recurring-costs/occurrences/${id}/pay`;

  async function invite(role: string, name: string): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('tekrar'), roleId: role, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    process.env.CORS_ORIGINS = 'https://panel.ornek.test';
    app = await createTestApp({ mail: new MemoryMailSender() });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    A = await signup(app, 'Tekrar Kafe');
    B = await signup(app, 'Yabancı Kafe');
    for (const acc of [A, B]) await api(acc, acc).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    roleId = (await api(A).post('/roles').send({ name: 'Ön muhasebe', permissions: PERMS }).expect(201)).body.id;
    clerk = await invite(roleId, 'Ayşe Muhasebe');
    const staffRole = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    worker = await invite(staffRole, 'Ali Personel');
    cat = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    catB = (await api(B, B).get('/finance/categories').query({ businessId: B.businessId }).expect(200)).body.items[0].id;
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, isSupplier: true, name: 'Un Toptan' }).expect(201)).body.id;
  });
  afterAll(async () => {
    delete process.env.CORS_ORIGINS;
    await holder.end();
    await db.end();
    await app.close();
  });

  describe('gider', () => {
    it('aynı istek yinelenince ikinci gider oluşmaz; ilk kayıt aynı durum koduyla döner', async () => {
      const key = randomUUID();
      const body = expense('Yanıtı kaybolan gider');
      const first = await send('/finance/expenses', body, key).expect(201);
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      // Alan sırası ve anahtarın harf büyüklüğü farklı olsa da istek aynıdır.
      const again = await send('/finance/expenses', Object.fromEntries(Object.entries(body).reverse()), key.toUpperCase()).expect(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first.body);
      expect(await byText('expenses', 'description', 'Yanıtı kaybolan gider')).toBe(1);
      expect(await auditCount('finance.expense_created', first.body.id)).toBe(1);
      expect(await keyCount(key)).toBe(1);
    });

    it('yinelemede kaydın güncel hali döner', async () => {
      const key = randomUUID();
      const body = expense('Sonradan düzeltilen');
      const first = await send('/finance/expenses', body, key).expect(201);
      await api(A).patch(`/finance/expenses/${first.body.id}`).send({ amount: 99_900 }).expect(200);
      const again = await send('/finance/expenses', body, key).expect(201);
      expect(again.body).toMatchObject({ id: first.body.id, amount: 99_900 });
    });

    it('başlık yoksa davranış eskisi gibidir: her istek ayrı kayıttır', async () => {
      const a = await send('/finance/expenses', expense('Başlıksız')).expect(201);
      const b = await send('/finance/expenses', expense('Başlıksız')).expect(201);
      expect(a.body.id).not.toBe(b.body.id);
      expect(b.headers['idempotent-replayed']).toBeUndefined();
      expect(await count(`SELECT count(*) AS n FROM request_keys WHERE record_id = ANY($1::uuid[])`, [[a.body.id, b.body.id]])).toBe(0);
    });

    it('geçersiz anahtar 400 döner, kayıt oluşmaz', async () => {
      for (const bad of ['', 'abc', '123e4567-e89b-12d3-a456-42661417400', `${randomUUID()}, ${randomUUID()}`]) {
        const res = await send('/finance/expenses', expense('Bozuk anahtar'), bad).expect(400);
        expect(res.body.code).toBe('REQUEST_KEY_INVALID');
      }
      expect(await byText('expenses', 'description', 'Bozuk anahtar')).toBe(0);
    });

    it('aynı anahtar başka gövde ya da başka uçla 409 REQUEST_KEY_USED', async () => {
      const key = randomUUID();
      await send('/finance/expenses', expense('Anahtar sahibi'), key).expect(201);
      const res = await send('/finance/expenses', expense('Anahtar sahibi', { amount: 12_501 }), key).expect(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'REQUEST_KEY_USED' });
      expect(res.body.message).toMatch(/daha önce/);
      expect(res.headers['idempotent-replayed']).toBeUndefined();
      expect((await send('/finance/other-payments', other('Başka uç'), key).expect(409)).body.code).toBe('REQUEST_KEY_USED');
      expect(await byText('expenses', 'description', 'Anahtar sahibi')).toBe(1);
      expect(await byText('other_payments', 'description', 'Başka uç')).toBe(0);
    });

    it('başka kişi ya da başka hesap aynı anahtarla hiçbir şey öğrenmez, kendi kaydını oluşturur', async () => {
      const key = randomUUID();
      const body = expense('Ortak anahtar');
      const mine = await send('/finance/expenses', body, key).expect(201);
      const colleague = await send('/finance/expenses', body, key, clerk).expect(201);
      const foreign = await send('/finance/expenses', { ...body, branchId: B.branchId, categoryId: catB }, key, B, B).expect(201);
      expect(new Set([mine.body.id, colleague.body.id, foreign.body.id]).size).toBe(3);
      for (const r of [colleague, foreign]) expect(r.headers['idempotent-replayed']).toBeUndefined();
      expect(await keyCount(key)).toBe(3);
    });

    it('aynı anda gelen kopyalardan tek kayıt çıkar', async () => {
      const key = randomUUID();
      const all = await Promise.all(Array.from({ length: 5 }, () => send('/finance/expenses', expense('Eşzamanlı'), key)));
      expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
      expect(all.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(4);
      expect(await byText('expenses', 'description', 'Eşzamanlı')).toBe(1);
      expect(await auditCount('finance.expense_created', all[0].body.id)).toBe(1);
    });

    it('geri alınan işlem anahtar bırakmaz; düzeltilen istek aynı anahtarla geçer', async () => {
      const key = randomUUID();
      await send('/finance/expenses', expense('Geri alınan', { businessDate: istDay(-2) }), key).expect(400);
      expect(await keyCount(key)).toBe(0);
      // Kayıt yazıldıktan sonra (etiket aşamasında) düşen istek.
      const late = await send('/finance/expenses', expense('Geri alınan', { tagIds: [randomUUID()] }), key);
      expect(late.status).toBeGreaterThanOrEqual(400);
      expect(late.status).toBeLessThan(500);
      expect(await keyCount(key)).toBe(0);
      expect(await byText('expenses', 'description', 'Geri alınan')).toBe(0);
      const ok = await send('/finance/expenses', expense('Geri alınan'), key).expect(201);
      expect(ok.headers['idempotent-replayed']).toBeUndefined();
    });

    it('ilk istek sürerken gelen kopya bekler; ilki geri alınırsa kaydı kendisi oluşturur', async () => {
      const key = randomUUID();
      await db.query('BEGIN');
      let open = true;
      try {
        await db.query(`INSERT INTO request_keys (account_id, user_id, key, route, body_hash, record_id) VALUES ($1, $2, $3, 'POST /finance/expenses', 'x', $4)`, [A.accountId, A.userId, key, randomUUID()]);
        let done = false;
        const waiting = send('/finance/expenses', expense('Bekleyen kopya'), key).then((r) => ((done = true), r));
        await new Promise((r) => setTimeout(r, 1000));
        expect(done).toBe(false);
        await db.query('ROLLBACK');
        open = false;
        const res = await waiting;
        expect(res.status).toBe(201);
        expect(res.headers['idempotent-replayed']).toBeUndefined();
        expect(await byText('expenses', 'description', 'Bekleyen kopya')).toBe(1);
      } finally {
        if (open) await db.query('ROLLBACK');
      }
    });

    it('işlem süresi (5 sn) aşılırsa ne kayıt ne anahtar kalır; aynı anahtarla yeniden gönderilir', async () => {
      const key = randomUUID();
      const body = expense('Süresi aşılan');
      const lock = new Client({ connectionString: testEnv().ownerUrl });
      await lock.connect();
      let sent!: Promise<request.Response[]>;
      try {
        // İşlem kaydı yazılamadığı için ilk istek ortada kalır, kopyası onu bekler.
        await lock.query('BEGIN');
        await lock.query('LOCK TABLE audit_logs IN SHARE MODE');
        sent = Promise.all([send('/finance/expenses', body, key), send('/finance/expenses', body, key)]);
        await new Promise((r) => setTimeout(r, 6500));
      } finally {
        await lock.end();
      }
      for (const r of await sent) {
        expect(r.status).toBe(500);
        expect(r.headers['idempotent-replayed']).toBeUndefined();
      }
      expect([await byText('expenses', 'description', 'Süresi aşılan'), await keyCount(key)]).toEqual([0, 0]);
      await send('/finance/expenses', body, key).expect(201);
      expect((await send('/finance/expenses', body, key).expect(201)).headers['idempotent-replayed']).toBe('true');
      expect(await byText('expenses', 'description', 'Süresi aşılan')).toBe(1);
    });

    it('kayıt sonradan silindiyse 409 REQUEST_RECORD_REMOVED; yenisi oluşmaz', async () => {
      const key = randomUUID();
      const first = await send('/finance/expenses', expense('Silinen gider'), key).expect(201);
      await api(A).delete(`/finance/expenses/${first.body.id}`).expect(204);
      const res = await send('/finance/expenses', expense('Silinen gider'), key).expect(409);
      expect(res.body.code).toBe('REQUEST_RECORD_REMOVED');
      expect(res.headers['idempotent-replayed']).toBeUndefined();
      expect(await byText('expenses', 'description', 'Silinen gider')).toBe(1);
    });

    it('şube sonradan arşivlense de yineleme ilk kaydı döndürür', async () => {
      const key = randomUUID();
      const body = expense('Arşivlenen şube', { branchId: kadikoyId });
      const first = await send('/finance/expenses', body, key).expect(201);
      await db.query(`UPDATE branches SET archived_at = now() WHERE id = $1`, [kadikoyId]);
      try {
        const again = await send('/finance/expenses', body, key).expect(201);
        expect(again.body.id).toBe(first.body.id);
        await send('/finance/expenses', body, randomUUID()).expect(400);
      } finally {
        await db.query(`UPDATE branches SET archived_at = NULL WHERE id = $1`, [kadikoyId]);
      }
    });
  });

  describe('fatura', () => {
    it('onaya gönderilen fatura bir kez girilir, onaylayana bir bildirim gider; onay ve iptal güncel durumla döner', async () => {
      const key = randomUUID();
      const body = invoice({ submit: true });
      const notes = () => count(`SELECT count(*) AS n FROM notifications WHERE account_id = $1 AND kind = 'FINANCE_INVOICE_SUBMITTED'`, [A.accountId]);
      const before = await notes();
      const first = await send('/finance/invoices', body, key, clerk).expect(201);
      const sent = (await notes()) - before;
      expect(sent).toBeGreaterThan(0);
      // Anahtarsız yineleme belge numarası engeline takılır; anahtarla ilk belge döner.
      await send('/finance/invoices', body, undefined, clerk).expect(409);
      const again = await send('/finance/invoices', body, key, clerk).expect(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toMatchObject({ id: first.body.id, status: 'PENDING', lines: first.body.lines });
      expect((await notes()) - before).toBe(sent);
      expect(await auditCount('ledger.invoice_created', first.body.id)).toBe(1);
      expect(await auditCount('ledger.invoice_submitted', first.body.id)).toBe(1);
      expect(await count(`SELECT count(*) AS n FROM ledger_invoice_lines WHERE invoice_id = $1`, [first.body.id])).toBe(1);

      await api(A).post(`/finance/invoices/${first.body.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
      expect((await send('/finance/invoices', body, key, clerk).expect(201)).body.status).toBe('APPROVED');
      await api(A).post(`/finance/invoices/${first.body.id}/cancel`).send({ reason: 'Yanlış belge' }).expect(200);
      expect((await send('/finance/invoices', body, key, clerk).expect(201)).body).toMatchObject({ id: first.body.id, status: 'CANCELLED' });
      expect(await byText('ledger_invoices', 'document_no', body.documentNo)).toBe(1);
    });

    it('eşzamanlı kopyalar tek belge; silinen belge 409', async () => {
      const key = randomUUID();
      const body = invoice();
      const all = await Promise.all([1, 2, 3].map(() => send('/finance/invoices', body, key)));
      expect(all.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
      await api(A).delete(`/finance/invoices/${all[0].body.id}`).expect(204);
      expect((await send('/finance/invoices', body, key).expect(409)).body.code).toBe('REQUEST_RECORD_REMOVED');
      expect(await byText('ledger_invoices', 'document_no', body.documentNo)).toBe(1);
    });
  });

  describe('diğer ödeme', () => {
    it('yineleme onaylanmış güncel kaydı döndürür; silinen kayıt 409', async () => {
      const key = randomUUID();
      const body = other('Depozito');
      const [x, y] = await Promise.all([send('/finance/other-payments', body, key), send('/finance/other-payments', body, key)]);
      expect([x.status, y.status, x.body.id]).toEqual([201, 201, y.body.id]);
      expect(await byText('other_payments', 'description', 'Depozito')).toBe(1);
      expect(await auditCount('finance.other_payment_created', x.body.id)).toBe(1);
      await api(A).post(`/finance/other-payments/${x.body.id}/approve`).expect(200);
      const again = await send('/finance/other-payments', body, key).expect(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toMatchObject({ id: x.body.id, status: 'APPROVED' });
      await api(A).post(`/finance/other-payments/${x.body.id}/reset`).expect(200);
      await api(A).delete(`/finance/other-payments/${x.body.id}`).expect(204);
      expect((await send('/finance/other-payments', body, key).expect(409)).body.code).toBe('REQUEST_RECORD_REMOVED');
    });
  });

  describe('personel ödemesi', () => {
    it('tek ödeme yazılır; silinince 409, geri alınınca yine ilk kayıt', async () => {
      const key = randomUUID();
      const body = staffPay('Aralık maaşı');
      const all = await Promise.all([1, 2, 3].map(() => send('/staff-payments', body, key, clerk)));
      expect(all.map((r) => r.status)).toEqual([201, 201, 201]);
      const id = all[0].body.id;
      expect(new Set(all.map((r) => r.body.id))).toEqual(new Set([id]));
      expect(all.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(2);
      expect(await byText('staff_ledger_entries', 'description', 'Aralık maaşı')).toBe(1);
      expect(await auditCount('staff_payment.created', id)).toBe(1);
      expect((await api(A).get(`/staff-payments/people/${worker.membershipId}`).expect(200)).body.paid).toBe(90_000);
      await api(A).delete(`/staff-payments/${id}`).expect(204);
      expect((await send('/staff-payments', body, key, clerk).expect(409)).body.code).toBe('REQUEST_RECORD_REMOVED');
      await api(A).post(`/staff-payments/${id}/restore`).expect(201);
      expect((await send('/staff-payments', body, key, clerk).expect(201)).body.id).toBe(id);
    });
  });

  describe('sabit maliyet ödemesi', () => {
    it('yineleme 200 ile aynı ödemeyi döndürür; ikinci gider doğmaz', async () => {
      const [a, b] = await occurrences('Kira', 2);
      const key = randomUUID();
      const first = await send(payUrl(a), { amount: 31_000 }, key).expect(200);
      expect(first.body.status).toBe('PAID');
      const again = await send(payUrl(a), { amount: 31_000 }, key).expect(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first.body);
      expect(await byText('expenses', 'description', 'Kira')).toBe(1);
      // Aynı anahtar başka ödemede: başka istektir.
      expect((await send(payUrl(b), { amount: 31_000 }, key).expect(409)).body.code).toBe('REQUEST_KEY_USED');
      // Anahtarsız yineleme eskisi gibi 409.
      const plain = await send(payUrl(a), { amount: 31_000 }).expect(409);
      expect(plain.body.code).toBeUndefined();
    });

    it('ödeme geri alındıysa geç gelen kopya yeniden ödemez', async () => {
      const [a] = await occurrences('Aidat', 1);
      const key = randomUUID();
      await send(payUrl(a), {}, key).expect(200);
      await api(A).post(`/finance/recurring-costs/occurrences/${a}/reset`).expect(200);
      expect((await send(payUrl(a), {}, key).expect(409)).body.code).toBe('REQUEST_RECORD_REMOVED');
      expect(await count(`SELECT count(*) AS n FROM expenses WHERE description = 'Aidat' AND deleted_at IS NULL`)).toBe(0);
      // Yeniden ödemek yeni anahtar ister; eski anahtar yeni ödemeyi göstermez.
      await send(payUrl(a), {}, randomUUID()).expect(200);
      expect((await send(payUrl(a), {}, key).expect(409)).body.code).toBe('REQUEST_RECORD_REMOVED');
    });

    it('eşzamanlı istekler tek gider yazar (aynı anahtar, ayrı anahtarlar)', async () => {
      const [a, b] = await occurrences('Elektrik', 2);
      const key = randomUUID();
      const same = await Promise.all([1, 2, 3, 4].map(() => send(payUrl(a), {}, key)));
      expect(same.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(await byText('expenses', 'description', 'Elektrik')).toBe(1);
      const apart = await Promise.all([1, 2, 3, 4].map(() => send(payUrl(b), {}, randomUUID())));
      expect(apart.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
      expect(await byText('expenses', 'description', 'Elektrik')).toBe(2);
    });

    it('anahtarsız ve karışık eşzamanlı istekler de tek gider yazar', async () => {
      const ids = await occurrences('Su', 2);
      const keyed = randomUUID();
      const plain = await Promise.all([1, 2, 3, 4].map(() => send(payUrl(ids[0]!), {})));
      expect(plain.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
      const mixed = await Promise.all([send(payUrl(ids[1]!), {}), send(payUrl(ids[1]!), {}, keyed), send(payUrl(ids[1]!), {})]);
      expect(mixed.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(await byText('expenses', 'description', 'Su')).toBe(2);
    });

    it('ödeme ile atlama ve iki geri alma aynı anda gelirse yalnız biri geçer', async () => {
      const ids = await occurrences('İnternet', 3);
      for (const id of ids) {
        const skipUrl = `/finance/recurring-costs/occurrences/${id}/skip`;
        const both = await Promise.all([send(payUrl(id), {}), send(skipUrl, {}), send(payUrl(id), {}), send(skipUrl, {})]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
        // Gider yalnız ödendi sayılan ödemede vardır.
        const row = (await db.query(`SELECT status, expense_id FROM recurring_cost_occurrences WHERE id = $1`, [id])).rows[0];
        expect(!!row.expense_id).toBe(row.status === 'PAID');
        const undo = await Promise.all([1, 2, 3].map(() => send(`/finance/recurring-costs/occurrences/${id}/reset`, {})));
        expect(undo.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      }
      expect(await count(`SELECT count(*) AS n FROM expenses WHERE description = 'İnternet' AND deleted_at IS NULL`)).toBe(0);
    });

    /** Beklenen ödemenin ve ondan doğan giderlerin, denetim kayıtlarının ham hali. */
    const rawOf = async (id: string, name: string) => ({
      row: (await db.query(`SELECT status, expense_id IS NOT NULL AS has_expense, note FROM recurring_cost_occurrences WHERE id = $1`, [id])).rows[0],
      expenses: await count(`SELECT count(*) AS n FROM expenses WHERE description = $1 AND deleted_at IS NULL`, [name]),
      audit: (await db.query(`SELECT action FROM audit_logs WHERE meta->>'occurrenceId' = $1 ORDER BY action`, [id])).rows.map((r) => r.action),
    });

    it('atlanmış ödeme geri alınmadan ödenemez; atlama kararı ve notu durur', async () => {
      const [id] = await occurrences('Doğalgaz', 1);
      await send(`/finance/recurring-costs/occurrences/${id}/skip`, { note: 'Fatura gelmedi' }).expect(200);
      const late = await send(payUrl(id), {});
      const skipped = { row: { status: 'SKIPPED', has_expense: false, note: 'Fatura gelmedi' }, expenses: 0, audit: ['finance.recurring_skipped'] };
      expect({ status: late.status, ...(await rawOf(id, 'Doğalgaz')) }).toEqual({ status: 409, ...skipped });
      expect(late.body.message).toBe('Bu ödeme atlandı olarak işaretli. Önce geri alın.');
      // Anahtarlı istek de geçmez ve anahtarı tüketmez: geri alınınca aynı istek öder.
      const key = randomUUID();
      await send(payUrl(id), {}, key).expect(409);
      expect(await keyCount(key)).toBe(0);
      await send(`/finance/recurring-costs/occurrences/${id}/reset`, {}).expect(200);
      await send(payUrl(id), {}, key).expect(200);
      expect((await rawOf(id, 'Doğalgaz')).row).toEqual({ status: 'PAID', has_expense: true, note: null });
    });

    it('sıraya giren isteklerde ilk karar geçerlidir: önce atlama da önce ödeme de olsa tek başarı', async () => {
      const [skipFirst, payFirst] = await occurrences('Telefon', 2);
      const { race, row } = raceKit(() => db, () => holder);
      const pay = (id: string) => () => send(payUrl(id), {});
      const skip = (id: string) => () => send(`/finance/recurring-costs/occurrences/${id}/skip`, {});
      const lock = (id: string) => row('recurring_cost_occurrences', id);

      const a = await race(lock(skipFirst!), skip(skipFirst!), pay(skipFirst!), skip(skipFirst!), pay(skipFirst!));
      expect({ codes: codes(a), ...(await rawOf(skipFirst!, 'Telefon')) }).toEqual({
        codes: [200, 409, 409, 409], row: { status: 'SKIPPED', has_expense: false, note: null }, expenses: 0, audit: ['finance.recurring_skipped'],
      });
      const b = await race(lock(payFirst!), pay(payFirst!), skip(payFirst!), pay(payFirst!), skip(payFirst!));
      expect({ codes: codes(b), ...(await rawOf(payFirst!, 'Telefon')) }).toEqual({
        codes: [200, 409, 409, 409], row: { status: 'PAID', has_expense: true, note: null }, expenses: 1, audit: ['finance.recurring_paid'],
      });
    });
  });

  describe('yetki, ayrım ve temizlik', () => {
    it('yinelemede yetki yeniden denetlenir', async () => {
      const keys = { e: randomUUID(), i: randomUUID(), o: randomUUID(), s: randomUUID() };
      const inv = invoice();
      const all = () => [
        send('/finance/expenses', expense('Yetki'), keys.e, clerk),
        send('/finance/invoices', inv, keys.i, clerk),
        send('/finance/other-payments', other('Yetki'), keys.o, clerk),
        send('/staff-payments', staffPay('Yetki'), keys.s, clerk),
      ];
      for (const r of all()) await r.expect(201);
      // Kişi başka işletmenin şubesine alındı: izni var, kapsamı yok.
      const unit = (await db.query(`SELECT id FROM membership_units WHERE membership_id = $1`, [clerk.membershipId])).rows[0];
      const business = (await api(A).post('/businesses').send({ name: 'Öteki İşletme' }).expect(201)).body.id;
      const elsewhere = (await api(A).post('/branches').send({ businessId: business, name: 'Ada' }).expect(201)).body.id;
      await db.query(`UPDATE membership_units SET branch_id = $2 WHERE id = $1`, [unit.id, elsewhere]);
      for (const r of all()) {
        const res = await r;
        expect(res.status).toBe(403);
        expect(res.body.id).toBeUndefined();
        expect(res.headers['idempotent-replayed']).toBeUndefined();
      }
      await db.query(`UPDATE membership_units SET branch_id = $2 WHERE id = $1`, [unit.id, A.branchId]);
      // İzin rolden kalktı.
      await api(A).patch(`/roles/${roleId}`).send({ permissions: [{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }] }).expect(200);
      for (const r of all()) expect((await r).status).toBe(403);
      await api(A).patch(`/roles/${roleId}`).send({ permissions: PERMS }).expect(200);
      for (const r of all()) expect((await r).headers['idempotent-replayed']).toBe('true');
    });

    it('modül kapalıyken ve salt okunur hesapta yineleme 403; açılınca yine ilk kayıt', async () => {
      const key = randomUUID();
      const body = expense('Kapalı modül');
      const first = await send('/finance/expenses', body, key).expect(201);
      const blocked = async (code: string) => {
        const res = await send('/finance/expenses', body, key).expect(403);
        expect(res.body.code).toBe(code);
        expect(res.headers['idempotent-replayed']).toBeUndefined();
      };
      try {
        await api(A).put('/modules/FINANCE').send({ enabled: false }).expect(200);
        await blocked('MODULE_DISABLED');
        await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
        await db.query(`UPDATE accounts SET status = 'READ_ONLY' WHERE id = $1`, [A.accountId]);
        await blocked('ACCOUNT_READ_ONLY');
      } finally {
        await db.query(`UPDATE accounts SET status = 'ACTIVE' WHERE id = $1`, [A.accountId]);
        await api(A).put('/modules/FINANCE').send({ enabled: true });
      }
      expect((await send('/finance/expenses', body, key).expect(201)).body.id).toBe(first.body.id);
    });

    it('hesap kalıcı silinince anahtarları da silinir', async () => {
      const { PrivacyService } = await import('../src/privacy/privacy.service');
      const C = await signup(app, 'Kapanan Kafe');
      await api(C, C).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const catC = (await api(C, C).get('/finance/categories').query({ businessId: C.businessId }).expect(200)).body.items[0].id;
      const key = randomUUID();
      await send('/finance/expenses', expense('Kapanan', { branchId: C.branchId, categoryId: catC }), key, C, C).expect(201);
      expect(await keyCount(key)).toBe(1);
      await db.query(`UPDATE accounts SET deletion_scheduled_for = now() - interval '1 day' WHERE id = $1`, [C.accountId]);
      expect(await app.get(PrivacyService).purgeDueAccounts()).toContain(C.accountId);
      expect(await keyCount(key)).toBe(0);
    });

    it('anahtar satırları satır düzeyi güvenlik altındadır ve istek içeriği tutmaz', async () => {
      const key = randomUUID();
      await send('/finance/expenses', expense('Gizli açıklama'), key).expect(201);
      const row = (await db.query(`SELECT * FROM request_keys WHERE key = $1`, [key])).rows[0];
      expect(JSON.stringify(row)).not.toContain('Gizli');
      expect(row).toMatchObject({ account_id: A.accountId, user_id: A.userId, route: 'POST /finance/expenses' });
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        const seen = async (account: string) => {
          await appDb.query(`SELECT set_config('app.account_id', $1, false)`, [account]);
          return Number((await appDb.query(`SELECT count(*) AS n FROM request_keys WHERE key = $1`, [key])).rows[0].n);
        };
        expect([await seen(''), await seen(B.accountId), await seen(A.accountId)]).toEqual([0, 0, 1]);
        await seen(B.accountId);
        await expect(
          appDb.query(`INSERT INTO request_keys (account_id, user_id, key, route, body_hash, record_id) VALUES ($1, $2, $3, 'x', repeat('0', 64), $3)`, [A.accountId, B.userId, randomUUID()]),
        ).rejects.toThrow(/row-level security/);
      } finally {
        await appDb.end();
      }
    });

    it('30 günü geçen anahtarlar finans zamanlayıcısıyla silinir, yeniler kalır', async () => {
      const { FinanceScheduler } = await import('../src/finance/finance.scheduler');
      const [old, fresh, foreign] = [randomUUID(), randomUUID(), randomUUID()];
      const first = await send('/finance/expenses', expense('Eski anahtar'), old).expect(201);
      await send('/finance/expenses', expense('Yeni anahtar'), fresh).expect(201);
      await send('/finance/expenses', expense('Öteki', { branchId: B.branchId, categoryId: catB }), foreign, B, B).expect(201);
      await db.query(`UPDATE request_keys SET created_at = now() - interval '31 days' WHERE key = ANY($1::uuid[])`, [[old, foreign]]);
      await db.query(`UPDATE request_keys SET created_at = now() - interval '29 days' WHERE key = $1`, [fresh]);
      await app.get(FinanceScheduler).tick();
      expect([await keyCount(old), await keyCount(foreign), await keyCount(fresh)]).toEqual([0, 0, 1]);
      expect(await count(`SELECT count(*) AS n FROM expenses WHERE id = $1`, [first.body.id])).toBe(1);
    });

    it('tarayıcı başlığı gönderebilir ve yanıt başlığını okuyabilir', async () => {
      const pre = await request(app.getHttpServer())
        .options('/finance/expenses')
        .set('Origin', 'https://panel.ornek.test')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'idempotency-key');
      expect(pre.headers['access-control-allow-headers']).toContain('Idempotency-Key');
      const res = await request(app.getHttpServer()).get('/health').set('Origin', 'https://panel.ornek.test');
      expect(res.headers['access-control-expose-headers']).toContain('Idempotent-Replayed');
    });
  });
});
