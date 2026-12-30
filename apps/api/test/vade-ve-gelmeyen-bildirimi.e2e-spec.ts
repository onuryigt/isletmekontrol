/**
 * Alış faturası vadesi, toplu fatura okumanın özeti ve gün bitince mesaiye hiç
 * gelmeyen kişi: her olay kişiye bir kez gider, yetkisi olmayana gitmez, iki
 * sunucu aynı anda çalışsa da tekrar etmez.
 */
import { HttpException, INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FinanceControlsService } from '../src/finance/controls/controls.service';
import { MONTHLY_CREDITS_OUT } from '../src/ai/ai-ledger';
import { EInvoiceService } from '../src/finance/e-belge/einvoice.service';
import { InvoiceBatchService } from '../src/finance/e-belge/invoice-batch.service';
import { RemindersService } from '../src/notices/reminders.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(180_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));
const tr = (day: string) => day.split('-').reverse().join('.');
const PNG = (n: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, n, 7, 7, 7]);
interface Person { token: string; membershipId: string }
interface Note { kind: string; title: string; body: string; link: string | null; entityType: string | null; entityId: string | null }

describe('vade, toplu okuma ve gelmeyen kişi bildirimi', () => {
  let app: INestApplication, second: INestApplication, db: Client;
  let A: SignedUp, B: SignedUp, otherBranch: string;
  let manager: Person, otherManager: Person, staff: Person, late: Person;
  const reader = process.env.INVOICE_READER_DRIVER;
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const notes = async (p: { token: string }, kind: string, account: SignedUp = A): Promise<Note[]> =>
    (await api(p, account).get('/notifications?limit=100').expect(200)).body.items.filter((n: Note) => n.kind === kind);

  async function invite(roleName: string, units: object[], fullName: string): Promise<Person> {
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('vade'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  /** Şube müdüründen kişiye özel izin kaldırma. */
  const revoke = async (...permissions: string[]) => {
    for (const p of permissions) await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'REVOKE', now())`, [A.accountId, manager.membershipId, p]);
  };

  beforeAll(async () => {
    process.env.INVOICE_READER_DRIVER = 'fake';
    app = await createTestApp();
    second = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Vade Kafe');
    B = await signup(app, 'Vadesiz Kafe');
    for (const x of [A, B]) await api(x, x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    otherBranch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Müdürü');
    otherManager = await invite('Şube Müdürü', [{ branchId: otherBranch }], 'Kadıköy Müdürü');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Gelmez');
    late = await invite('Personel', [{ branchId: A.branchId }], 'Geç Gelir');
  });
  afterAll(async () => {
    await db?.end();
    await second?.close();
    await app?.close();
    if (reader === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = reader;
  });

  describe('alış faturasının vadesi', () => {
    let supplierId: string, no = 0;
    const KIND = 'FINANCE_INVOICE_DUE';
    const run = async (...apps: INestApplication[]) => {
      const all = await Promise.all((apps.length ? apps : [app]).map((a) => a.get(FinanceControlsService).runDueReminders()));
      return all.flat().filter((r) => r.accountId === A.accountId && r.kind === 'INVOICE');
    };
    const invoice = async (dueDate: string, over: object = {}, approve = true) => {
      const created = (await api(A).post('/finance/invoices').send({
        branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplierId, documentNo: `VD-${++no}`, documentDate: istDay(0), dueDate,
        lines: [{ productName: 'Peçete', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }], ...over,
      }).expect(201)).body as { id: string };
      if (approve) await api(A).post(`/finance/invoices/${created.id}/approve`).send({ acknowledgePriceDeviation: true }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
      return { id: created.id, no: `VD-${no}` };
    };
    /** Onaylı ödeme belgesi: faturanın bir kısmını ya da tamamını kapatır. */
    const pay = async (invoiceId: string, amount: number) => {
      const p = (await api(A).post('/finance/invoices').send({
        branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentNo: `OD-${++no}`, documentDate: istDay(0), amount, paymentMethod: 'BANK_TRANSFER',
        allocations: [{ invoiceId, amount }],
      }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); })).body;
      await api(A).post(`/finance/invoices/${p.id}/approve`).send({}).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    };

    beforeAll(async () => {
      supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Sebze', isSupplier: true }).expect(201)).body.id;
      await api(A).put('/finance/control-settings').send({ businessId: A.businessId, dueReminderDays: 3 }).expect(200);
    });

    it('vadeden ayarlanan gün önce, faturanın şubesini gören yetkiliye bir kez gider; iki sunucu tekrarlamaz', async () => {
      const inv = await invoice(istDay(3));
      const far = await invoice(istDay(4));
      expect((await run(app, second)).map((r) => r.refId)).toEqual([inv.id]);
      expect(await run(app, second)).toEqual([]);
      const mine = await notes(A, KIND);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ title: 'Ödeme vadesi: Hal Sebze', entityType: 'INVOICE', entityId: inv.id, link: `/panel/finans/faturalar?belge=${inv.id}` });
      expect(mine[0].body).toBe(`${inv.no} numaralı alış faturası: ₺120,00 ${tr(istDay(3))} tarihinde ödenecek.`);
      expect(await notes(manager, KIND)).toHaveLength(1);
      expect(await notes(otherManager, KIND)).toEqual([]);
      expect(await notes(staff, KIND)).toEqual([]);
      expect(await notes(B, KIND, B)).toEqual([]);
      await db.query(`UPDATE ledger_invoices SET status = 'CANCELLED' WHERE id = $1`, [far.id]);
    });

    it('kısmi ödenende kalan yazılır; ödenen, taslak, iade ve silinen fatura için gitmez', async () => {
      const partial = await invoice(istDay(2)), paid = await invoice(istDay(2));
      const draft = await invoice(istDay(2), {}, false), ret = await invoice(istDay(2), { isReturn: true }), gone = await invoice(istDay(2));
      await pay(partial.id, 5_000);
      await pay(paid.id, 12_000);
      await db.query(`UPDATE ledger_invoices SET deleted_at = now() WHERE id = $1`, [gone.id]);
      expect((await run()).map((r) => r.refId)).toEqual([partial.id]);
      const n = (await notes(A, KIND)).find((x) => x.entityId === partial.id)!;
      expect(n.body).toBe(`${partial.no} numaralı alış faturası: kalan ₺70,00 ${tr(istDay(2))} tarihinde ödenecek (fatura toplamı ₺120,00).`);
      expect(draft.id && ret.id).toBeTruthy();
    });

    it('hatırlatma gününden sonra onaylanan fatura da vadesinden önce bildirilir; vadesi geçmiş olan bildirilmez', async () => {
      const today = await invoice(istDay(0));
      await invoice(istDay(-1), { documentDate: istDay(-5) });
      expect((await run()).map((r) => r.refId)).toEqual([today.id]);
      expect((await notes(A, KIND)).find((x) => x.entityId === today.id)!.body).toBe(`${today.no} numaralı alış faturası: ₺120,00 bugün ödenecek.`);
    });

    it('süren ödeme planına bağlı fatura taksitinden, ayrıca vadesinden bildirilmez', async () => {
      const planned = await invoice(istDay(1));
      await api(A).post(`/finance/parties/${supplierId}/payment-plans`).send({ side: 'PAYABLE', title: 'Hal borcu', invoiceIds: [planned.id], installments: [{ dueDate: istDay(20), amount: 12_000 }] }).expect(201);
      expect(await run()).toEqual([]);
    });

    it('gideri göremeyen kişiye bildirim gitmez', async () => {
      const before = (await notes(manager, KIND)).length;
      // Yalnız "gider yönetme" izni kalan kişi faturayı açamaz; tutarı bildirimden de okumaz.
      await revoke('FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE');
      const inv = await invoice(istDay(1), { documentNo: 'VD-YETKI' });
      await api(manager).get(`/finance/invoices/${inv.id}`).expect(403);
      expect((await run()).map((r) => r.refId)).toEqual([inv.id]);
      expect(await notes(manager, KIND)).toHaveLength(before);
      await db.query(`DELETE FROM member_permission_overrides WHERE membership_id = $1`, [manager.membershipId]);
    });
  });

  describe('toplu fatura okuma', () => {
    const KIND = 'FINANCE_INVOICE_BATCH_READ';
    const upload = async (who: { token: string }, ...files: [Buffer, string][]) => {
      let req = api(who).post('/finance/invoice-reader/batches').query({ businessId: A.businessId, name: 'Pazartesi' });
      for (const [f, name] of files) req = req.attach('files', f, name);
      return (await req.expect(201)).body.id as string;
    };
    const until = async (id: string) => {
      for (let i = 0; i < 100; i++) {
        const row = (await db.query(`SELECT read_notified_at FROM invoice_read_batches WHERE id = $1`, [id])).rows[0];
        if (row.read_notified_at) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('Parti bitmedi.');
    };
    const aged = (id: string) => db.query(`UPDATE invoice_read_items SET updated_at = now() - interval '10 minutes' WHERE batch_id = $1`, [id])
      .then(() => db.query(`UPDATE invoice_read_batches SET created_at = now() - interval '10 minutes' WHERE id = $1`, [id]));
    let batchId: string;

    it('parti bitince yalnız başlatan kişi, okunan ve okunamayan sayısıyla bir bildirim alır', async () => {
      batchId = await upload(manager, [PNG(1), 'a.png'], [PNG(2), 'b.png'], [Buffer.from('merhaba'), 'c.txt']);
      await until(batchId);
      const mine = await notes(manager, KIND);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ title: 'Toplu fatura okuma bitti: Pazartesi', body: '2 belge okundu, 1 belge okunamadı. 2 belge onayınızı bekliyor.', link: `/panel/finans/toplu-fatura-okuma?parti=${batchId}` });
      expect(await notes(A, KIND)).toEqual([]);
    });

    it('yeniden okuma ve zamanlayıcının tekrarı ikinci bildirim göndermez', async () => {
      const item = (await api(manager).get(`/finance/invoice-reader/batches/${batchId}`).expect(200)).body.items[0].id;
      await api(manager).post(`/finance/invoice-reader/batches/items/${item}/reread`).expect(200);
      for (let i = 0; i < 100 && (await api(manager).get(`/finance/invoice-reader/batches/${batchId}`)).body.busy; i++) await new Promise((r) => setTimeout(r, 50));
      await aged(batchId);
      await Promise.all([app, second].map((a) => a.get(InvoiceBatchService).resumeUnfinished()));
      expect(await notes(manager, KIND)).toHaveLength(1);
    });

    it('sunucu okurken kapandıysa zamanlayıcı partiyi tamamlar; iki sunucuda da tek bildirim gider', async () => {
      const id = await upload(manager, [PNG(3), 'd.png'], [PNG(4), 'e.png']);
      await until(id);
      await db.query(`UPDATE invoice_read_batches SET read_notified_at = NULL WHERE id = $1`, [id]);
      await db.query(`UPDATE invoice_read_items SET status = CASE position WHEN 0 THEN 'READING' ELSE 'QUEUED' END, draft = NULL, read_at = NULL WHERE batch_id = $1`, [id]);
      await db.query(`DELETE FROM notifications WHERE account_id = $1 AND kind = $2`, [A.accountId, KIND]);
      // Beş dakikadan yeni parti hâlâ okunuyor sayılır, dokunulmaz.
      await app.get(InvoiceBatchService).resumeUnfinished();
      expect(await notes(manager, KIND)).toEqual([]);
      await aged(id);
      await Promise.all([app, second].map((a) => a.get(InvoiceBatchService).resumeUnfinished()));
      await until(id);
      const mine = await notes(manager, KIND);
      expect(mine.map((n) => n.body)).toEqual(['2 belge okundu. 2 belge onayınızı bekliyor.']);
      expect((await db.query(`SELECT status FROM invoice_read_items WHERE batch_id = $1`, [id])).rows.map((r) => r.status)).toEqual(['READ', 'READ']);
    });

    it('atlanan belge sayısı ve kredinin bittiği bildirimde yazar', async () => {
      const id = await upload(manager, [PNG(6), 'g.png'], [PNG(7), 'h.png'], [PNG(8), 'i.png']);
      await until(id);
      await db.query(`UPDATE invoice_read_batches SET read_notified_at = NULL WHERE id = $1`, [id]);
      await db.query(`UPDATE invoice_read_items SET status = CASE position WHEN 0 THEN 'READ' WHEN 1 THEN 'DISMISSED' ELSE 'QUEUED' END WHERE batch_id = $1`, [id]);
      await db.query(`UPDATE invoice_read_items SET draft = NULL, read_at = NULL WHERE batch_id = $1 AND position = 2`, [id]);
      await db.query(`DELETE FROM notifications WHERE account_id = $1 AND kind = $2`, [A.accountId, KIND]);
      await aged(id);
      const reader = jest.spyOn(app.get(EInvoiceService), 'readDocument').mockRejectedValueOnce(new HttpException({ statusCode: 402, code: 'AI_CREDITS_EXHAUSTED', message: MONTHLY_CREDITS_OUT }, 402));
      await app.get(InvoiceBatchService).resumeUnfinished();
      reader.mockRestore();
      expect((await notes(manager, KIND)).map((n) => n.body)).toEqual(['1 belge okundu, 1 belge okunamadı. 1 belge onayınızı bekliyor. 1 belge atlandı. Yapay zekâ krediniz bittiği için okuma tamamlanamadı.']);
    });

    it('üç kez yarıda kalan belge okunamadı sayılır; yetkisi kalkan başlatana bildirim gitmez', async () => {
      const id = await upload(manager, [PNG(5), 'f.png']);
      await until(id);
      await db.query(`UPDATE invoice_read_batches SET read_notified_at = NULL WHERE id = $1`, [id]);
      await db.query(`UPDATE invoice_read_items SET status = 'READING', attempts = 3, draft = NULL WHERE batch_id = $1`, [id]);
      await db.query(`DELETE FROM notifications WHERE account_id = $1 AND kind = $2`, [A.accountId, KIND]);
      await aged(id);
      await revoke('INVOICE_CREATE', 'INVOICE_APPROVE', 'FINANCE_VIEW', 'FINANCE_MANAGE');
      await app.get(InvoiceBatchService).resumeUnfinished();
      expect((await db.query(`SELECT status FROM invoice_read_items WHERE batch_id = $1`, [id])).rows).toEqual([{ status: 'FAILED' }]);
      expect(await notes(manager, KIND)).toEqual([]);
      await db.query(`DELETE FROM member_permission_overrides WHERE membership_id = $1`, [manager.membershipId]);
    });
  });

  describe('mesaiye gelmeyen kişi', () => {
    const KIND = 'ATTENDANCE_NO_SHOW_TEAM';
    const D = '2032-05-10', NEXT = '2032-05-11';
    const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
    const utc = (d: Date) => d.toISOString().replace('Z', '');
    const run = async (now: Date, ...apps: INestApplication[]) => (await Promise.all((apps.length ? apps : [app]).map((a) => a.get(RemindersService).runAccount(A.accountId, now)))).reduce((s, r) => s + r.NO_SHOW, 0);
    const shift = (p: Person, branchId: string, from: Date, to: Date) => db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, '2032-05-01', '2032-05-01')`,
      [A.accountId, branchId, p.membershipId, utc(from), utc(to), A.userId]);
    const clock = (p: Person, from: Date, to: Date | null) => db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now(), now())`, [A.accountId, A.branchId, p.membershipId, utc(from), to && utc(to)]);

    it('gün bitince hiç gelmeyen, şubenin yöneticisine bir kez bildirilir; geç gelen bildirilmez', async () => {
      await shift(staff, A.branchId, at(D, '08:00'), at(D, '12:00'));
      await shift(late, A.branchId, at(D, '08:00'), at(D, '12:00'));
      await clock(late, at(D, '10:00'), at(D, '12:00'));
      expect(await run(at(D, '23:30'))).toBe(0);
      expect(await run(at(NEXT, '00:30'))).toBe(0);
      expect(await run(at(NEXT, '01:00'), app, second)).toBe(1);
      expect(await run(at(NEXT, '01:05'), app, second)).toBe(0);
      const branchName = (await db.query('SELECT name FROM branches WHERE id = $1', [A.branchId])).rows[0].name;
      for (const p of [A, manager]) {
        const mine = await notes(p, KIND);
        expect(mine.map((n) => [n.title, n.body])).toEqual([['Mesaiye gelmeyen: 1 kişi', `${branchName} · 10.05.2032: Ali Gelmez (08:00–12:00).`]]);
      }
      expect(await notes(otherManager, KIND)).toEqual([]);
      expect(await notes(staff, KIND)).toEqual([]);
    });

    it('geceyi aşan vardiya bitmeden bildirilmez; izinli, kaydı süren ve kapalı ayardaki kişi bildirilmez', async () => {
      const E = '2032-06-10', F = '2032-06-11';
      await shift(staff, A.branchId, at(E, '22:00'), at(F, '06:00'));
      await shift(late, A.branchId, at(E, '18:00'), at(E, '22:00'));
      await clock(late, at(E, '09:00'), at(E, '21:00'));
      expect(await run(at(F, '02:00'))).toBe(0);
      expect(await run(at(F, '06:00'))).toBe(1);
      const G = '2032-07-10', H = '2032-07-11';
      await shift(staff, A.branchId, at(G, '09:00'), at(G, '17:00'));
      const policy = async (body: object) => (await api(A).put(`/reminder-settings/${A.businessId}`).send(body).expect(200)).body.policy;
      // Bugünkü ekran yalnız "giriş yapılmadı" anahtarını bilir; onu kapatan gün sonu bildirimini de almaz.
      expect(await policy({ notStartedEnabled: false })).toMatchObject({ notStartedEnabled: false, noShowEnabled: false });
      expect(await run(at(H, '02:00'))).toBe(0);
      expect(await policy({ notStartedEnabled: true })).toMatchObject({ noShowEnabled: true });
      expect(await policy({ noShowEnabled: false })).toMatchObject({ notStartedEnabled: true, noShowEnabled: false });
      expect(await policy({ notStartedMinutes: 20 })).toMatchObject({ noShowEnabled: false });
      expect(await run(at(H, '02:00'))).toBe(0);
      expect(await policy({ noShowEnabled: true })).toMatchObject({ noShowEnabled: true });
      const leave = (await db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, status, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, 'APPROVED', now(), now()) RETURNING id`, [A.accountId, staff.membershipId, G])).rows[0].id;
      expect(await run(at(H, '02:00'))).toBe(0);
      await db.query(`DELETE FROM leave_requests WHERE id = $1`, [leave]);
      expect(await run(at(H, '02:00'))).toBe(1);
    });

    it('saatlik izin yalnız vardiyayı bütünüyle kapsıyorsa gelmeyeni saklar', async () => {
      const J = '2032-08-10', K = '2032-08-11';
      await shift(staff, A.branchId, at(J, '09:00'), at(J, '17:00'));
      const leave = (from: number, to: number) => db.query(`INSERT INTO leave_requests (id, account_id, membership_id, type, start_date, end_date, start_minute, end_minute, status, created_at, updated_at) VALUES (gen_random_uuid(), $1, $2, 'ANNUAL', $3, $3, $4, $5, 'APPROVED', now(), now())`, [A.accountId, staff.membershipId, J, from, to]);
      await leave(9 * 60, 17 * 60);
      expect(await run(at(K, '02:00'))).toBe(0);
      await db.query(`DELETE FROM leave_requests WHERE membership_id = $1`, [staff.membershipId]);
      await leave(9 * 60, 11 * 60);
      expect(await run(at(K, '02:00'))).toBe(1);
      await db.query(`DELETE FROM leave_requests WHERE membership_id = $1`, [staff.membershipId]);
    });

    it('mesai girişini hiç kullanmayan şubede gitmez; ilk girişten sonra başlar, elle açılınca hep gider', async () => {
      const day = (n: number) => `2033-03-${String(n).padStart(2, '0')}`;
      const work = (n: number, branchId = A.branchId) => shift(staff, branchId, at(day(n), '09:00'), at(day(n), '17:00'));
      await db.query(`UPDATE reminder_policies SET no_show_enabled = NULL WHERE business_id = $1`, [A.businessId]);
      await work(1);
      expect(await run(at(day(2), '02:00'))).toBe(0);
      // Vardiya sürerken giden "giriş yapılmadı" bildirimi bu kurala bağlı değildir.
      await work(2);
      expect((await app.get(RemindersService).runAccount(A.accountId, at(day(2), '09:30'))).NOT_STARTED).toBe(1);
      // İlk giriş önceki günü geriye dönük bildirtmez, kendi gününden başlatır.
      await clock(late, at(day(2), '10:00'), at(day(2), '17:00'));
      expect(await run(at(day(2), '18:00'))).toBe(0);
      expect(await run(at(day(3), '01:00'), app, second)).toBe(1);
      // Başka şubenin girişi sayılmaz.
      await work(3, otherBranch);
      expect(await run(at(day(4), '02:00'))).toBe(0);
      // Son 14 iş günü: 2-15 Mart'ta giriş var, 3-16 Mart'ta yok.
      await work(15);
      expect(await run(at(day(16), '02:00'))).toBe(1);
      await work(16);
      expect(await run(at(day(17), '02:00'))).toBe(0);
      await api(A).put(`/reminder-settings/${A.businessId}`).send({ noShowEnabled: true }).expect(200);
      expect(await run(at(day(17), '02:00'))).toBe(1);
    });
  });
});
