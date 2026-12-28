/**
 * 48. aşama: cari hesaplar ve faturalar (FINANCE modülü).
 *
 * Modül kapalıyken uçlar çalışmaz. Cari kartlar (vergi numarası denetimi,
 * çift kart engeli, arşiv), etiketler, KDV grupları, belgeler (taslak hiçbir
 * şeyi değiştirmez; onay bakiyeyi ve gideri etkiler; onayı kaldırma ve iptal
 * geri alır), ödeme eşlemeleri ve açık tutar, vade görünümleri, kalem
 * listesi ve fiyat geçmişi, KDV raporları, cari ekstre, dışa aktarma.
 * Girme, onaylama ve silme izinleri ayrı ayrı; şube kapsamı ve hesaplar
 * arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { vknCheckDigit } from '../src/finance/ledger';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};

interface Person {
  token: string;
  membershipId: string;
}

describe('cari ve fatura', () => {
  let app: INestApplication;
  let db: Client;
  let uploadDir: string;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü: fatura girer, onaylayamaz, silemez
  let kmgr: Person; // Kadıköy şube müdürü
  let approver: Person; // Merkez: yalnızca görür ve onaylar
  let deleter: Person; // Merkez: yalnızca görür ve siler
  let staff: Person;
  let cat: Record<string, string>;
  let supplierId: string;
  let supplier2Id: string;
  let customerId: string;
  const supplierVkn = vkn();

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D10 = istDay(10);
  const D5 = istDay(5);
  const D3 = istDay(3);
  const D2 = istDay(2);
  const D1 = istDay(1);
  const D0 = istDay(0);

  async function role(name: string, permissions: { permission: string; scope: string }[]) {
    return (await api(A).post('/roles').send({ name, permissions }).expect(201)).body.id as string;
  }
  async function invite(roleRef: { name?: string; id?: string }, units: object[], fullName: string): Promise<Person> {
    const roleId = roleRef.id ?? (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleRef.name).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('cari'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const notes = async (p: { token: string }, kind: string) =>
    ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
  const party = async (id: string, p: { token: string } = A) => (await api(p).get(`/finance/parties/${id}`).expect(200)).body;
  const invoice = async (id: string, p: { token: string } = A) => (await api(p).get(`/finance/invoices/${id}`).expect(200)).body;
  const line = (productName: string, quantity: number, unitPrice: number, vatRate = 20, extra: object = {}) => ({ productName, quantity, unit: 'adet', unitPrice, vatRate, ...extra });
  let docNo = 0;
  /** Gider faturası taslağı (Merkez, birinci tedarikçi). */
  const purchase = (over: object = {}) => ({
    branchId: A.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `GF-${++docNo}`,
    documentDate: D2,
    lines: [line('Un', 10, 5_000)],
    ...over,
  });
  const create = async (body: object, p: { token: string } = A) => (await api(p).post('/finance/invoices').send(body).expect(201)).body;
  // u-muhasebe A8: fiyat geçmişi testleri bilerek sapmalı fiyat girer; onaylayan sapmayı görmüş sayılır.
  const approve = async (id: string, p: { token: string } = A) => (await api(p).post(`/finance/invoices/${id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200)).body;

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'cari-belge-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp({ mail: new MemoryMailSender() });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Cari Kafe');
    B = await signup(app, 'Öteki Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite({ name: 'Şube Müdürü' }, [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite({ name: 'Şube Müdürü' }, [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    staff = await invite({ name: 'Personel' }, [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('modül ve izinler', () => {
    it('modül kapalıyken uçlar 403 MODULE_DISABLED döner', async () => {
      for (const res of [
        await api(A).get('/finance/parties'),
        await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Deneme' }),
        await api(A).get('/finance/invoices'),
        await api(A).get('/finance/invoices/summary'),
        await api(bm).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', documentDate: D1, amount: 100 }),
        await api(A).get('/finance/tags'),
        await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Deneme' }),
        await api(A).get('/finance/vat-groups'),
        await api(A).get('/finance/invoice-lines'),
        await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER' }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'FINANCE' });
      }
      // İzni hiç olmayan personel: modülden bağımsız 403.
      const none = await api(staff).get('/finance/invoices').expect(403);
      expect(none.body.code).toBeUndefined();
      const rows = await db.query(`SELECT count(*)::int AS n FROM vat_groups WHERE account_id = $1`, [A.accountId]);
      expect(rows.rows[0].n).toBe(0);
    });

    it('modül açılınca çalışır; yeni izinler hazır rollere dağılmıştır', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const me = await api(A).get('/me/access').expect(200);
      expect(me.body.modules.FINANCE).toBe(true);
      const roles = (await api(A).get('/roles').expect(200)).body as any[];
      const perms = (name: string) => roles.find((r) => r.name === name).permissions.map((p: any) => p.permission);
      expect(perms('Şube Müdürü')).toContain('INVOICE_CREATE');
      expect(perms('Şube Müdürü')).not.toContain('INVOICE_APPROVE');
      expect(perms('Şube Müdürü')).not.toContain('INVOICE_DELETE');
      expect(perms('İşletme Yöneticisi')).toEqual(expect.arrayContaining(['INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE']));
      expect(perms('Personel')).not.toContain('INVOICE_CREATE');
      const approverRole = await role('Fatura Onaycısı', [
        { permission: 'FINANCE_VIEW', scope: 'BRANCH' },
        { permission: 'INVOICE_APPROVE', scope: 'BRANCH' },
      ]);
      const deleterRole = await role('Fatura Silici', [
        { permission: 'FINANCE_VIEW', scope: 'BRANCH' },
        { permission: 'INVOICE_DELETE', scope: 'BRANCH' },
      ]);
      approver = await invite({ id: approverRole }, [{ branchId: A.branchId }], 'Onay Merkez');
      deleter = await invite({ id: deleterRole }, [{ branchId: A.branchId }], 'Silen Merkez');
      await api(staff).get('/finance/parties').expect(403);
      await api(staff).get('/finance/invoices/summary').expect(403);
      const scope = await api(bm).get('/finance/ledger/scope').expect(200);
      expect(scope.body.items).toEqual([expect.objectContaining({ branchId: A.branchId, canCreate: true, canApprove: false, canDelete: false, canView: true })]);
      expect(scope.body.businesses).toEqual([expect.objectContaining({ id: A.businessId, canManageDefinitions: false })]);
      expect((await api(approver).get('/finance/ledger/scope').expect(200)).body.items[0]).toMatchObject({ canCreate: false, canApprove: true });
      await api(staff).get('/finance/ledger/scope').expect(403);
      const meta = await api(bm).get('/finance/ledger/meta').expect(200);
      expect(meta.body.kinds.map((k: any) => k.key).sort()).toEqual(['COLLECTION', 'DISPATCH', 'PAYMENT', 'PURCHASE', 'SALES']);
      const cats = await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      cat = Object.fromEntries(cats.body.items.map((c: any) => [c.name, c.id]));
    });
  });

  // -------------------------------------------------------------------------
  describe('cari kartlar', () => {
    it('tedarikçi kartı açılır; vergi numarası denetlenir, aynı firmaya ikinci kart açılamaz', async () => {
      // Kart açılmadan önce serbest metinle yazılmış bir gider: kart açılınca ona bağlanır.
      const loose = await api(A)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: Object.values(cat)[0], businessDate: D3, amount: 5_000, paymentMethod: 'CASH', supplierName: 'toptancı ahmet' })
        .expect(201);
      expect(loose.body.supplierId).toBeNull();

      const bad = await api(bm).post('/finance/parties').send({ businessId: A.businessId, name: 'Hatalı', taxId: '1234567891' }).expect(400);
      expect(bad.body.code).toBe('TAX_ID_INVALID');
      await api(bm).post('/finance/parties').send({ businessId: A.businessId, name: 'Hatalı', taxId: '12345' }).expect(400);
      await api(bm).post('/finance/parties').send({ businessId: A.businessId, name: 'Hatalı', iban: 'TR12' }).expect(400);
      await api(bm).post('/finance/parties').send({ businessId: A.businessId, name: 'Hatalı', iban: 'TR33 0006 1005 1978 6457 8413 62' }).expect(400);
      await api(bm).post('/finance/parties').send({ businessId: A.businessId, name: 'Hatalı', isSupplier: false, isCustomer: false }).expect(400);

      const created = await api(bm)
        .post('/finance/parties')
        .send({
          businessId: A.businessId,
          name: '  Toptancı   Ahmet ',
          taxId: `${supplierVkn.slice(0, 3)} ${supplierVkn.slice(3)}`,
          taxOffice: 'Kadıköy',
          city: 'İstanbul',
          phone: '0216 000 00 00',
          email: 'Ahmet@Toptanci.example',
          paymentTermDays: 30,
          iban: 'TR33 0006 1005 1978 6457 8413 26',
        })
        .expect(201);
      supplierId = created.body.id;
      expect(created.body).toMatchObject({ name: 'Toptancı Ahmet', taxId: supplierVkn, isSupplier: true, isCustomer: false, email: 'ahmet@toptanci.example', iban: 'TR330006100519786457841326', payable: 0 });
      expect(created.body.linked).toEqual({ expenses: 1, recurringCosts: 0 });
      const linked = await api(A).get('/finance/expenses').query({ supplierId, from: D5, to: D0 }).expect(200);
      expect(linked.body.items).toEqual([expect.objectContaining({ id: loose.body.id, supplierId })]);

      const dupTax = await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Başka Ad', taxId: supplierVkn }).expect(409);
      expect(dupTax.body).toMatchObject({ code: 'TAX_ID_IN_USE', partyId: supplierId });
      const dupName = await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'TOPTANCI AHMET' }).expect(409);
      expect(dupName.body.code).toBe('PARTY_NAME_IN_USE');

      supplier2Id = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Mehmet', city: 'Ankara' }).expect(201)).body.id;
      customerId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kurumsal Müşteri A.Ş.', isCustomer: true, taxId: vkn() }).expect(201)).body.id;
      expect((await party(customerId)).isSupplier).toBe(false);
      expect((await auditActions('ledger.party_created')).length).toBe(3);
    });

    it('liste rol, arama ve şehirle süzülür; Excel ve CSV olarak iner', async () => {
      const suppliers = await api(bm).get('/finance/parties').query({ role: 'SUPPLIER' }).expect(200);
      expect(suppliers.body.items.map((p: any) => p.name)).toEqual(['Hal Mehmet', 'Toptancı Ahmet']);
      expect(suppliers.body.canCreate).toBe(true);
      expect(suppliers.body.cities).toEqual(expect.arrayContaining(['Ankara', 'İstanbul']));
      const customers = await api(A).get('/finance/parties').query({ role: 'CUSTOMER' }).expect(200);
      expect(customers.body.items.map((p: any) => p.id)).toEqual([customerId]);
      expect((await api(A).get('/finance/parties').query({ q: supplierVkn.slice(2, 8) }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplierId]);
      expect((await api(A).get('/finance/parties').query({ q: 'mehmet' }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplier2Id]);
      expect((await api(A).get('/finance/parties').query({ city: 'ankara' }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplier2Id]);
      const xlsx = await api(A).get('/finance/parties/export').query({ role: 'SUPPLIER', format: 'xlsx' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-disposition']).toContain('tedarikciler.xlsx');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      const csv = await api(A).get('/finance/parties/export').query({ role: 'SUPPLIER', format: 'csv' }).expect(200);
      expect(csv.text).toContain('Toptancı Ahmet');
      expect(csv.text).toContain(supplierVkn);
    });

    it('düzeltilir, arşivlenir ve geri alınır; başka hesap ve yetkisiz kişi erişemez', async () => {
      const upd = await api(bm).patch(`/finance/parties/${supplier2Id}`).send({ contactName: 'Mehmet Bey', isCustomer: true }).expect(200);
      expect(upd.body).toMatchObject({ contactName: 'Mehmet Bey', isCustomer: true, isSupplier: true });
      await api(bm).patch(`/finance/parties/${supplier2Id}`).send({ taxId: supplierVkn }).expect(409);
      await api(bm).patch(`/finance/parties/${supplier2Id}`).send({ isSupplier: false, isCustomer: false }).expect(400);
      const arch = await api(bm).post(`/finance/parties/${supplier2Id}/archive`).expect(200);
      expect(arch.body.archived).toBe(true);
      expect((await api(A).get('/finance/parties').query({ role: 'SUPPLIER' }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplierId]);
      expect((await api(A).get('/finance/parties').query({ archived: true }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplier2Id]);
      // Arşivdeki karta belge girilemez.
      await api(A).post('/finance/invoices').send(purchase({ partyId: supplier2Id })).expect(400);
      await api(bm).post(`/finance/parties/${supplier2Id}/restore`).expect(200);
      expect((await auditActions('ledger.party_archived')).length).toBe(2);
      // Kadıköy müdürü aynı işletmenin kartlarını görür (kart işletme düzeyindedir).
      expect((await api(kmgr).get('/finance/parties').expect(200)).body.items).toHaveLength(3);
      // Başka hesap göremez, değiştiremez.
      await api(B, B).get(`/finance/parties/${supplierId}`).expect(404);
      await api(B, B).patch(`/finance/parties/${supplierId}`).send({ name: 'Ele geçirildi' }).expect(404);
      expect((await api(B, B).get('/finance/parties').expect(200)).body.items).toEqual([]);
      await api(B, B).post('/finance/parties').send({ businessId: A.businessId, name: 'Sızma' }).expect(404);
      // Onaycı kart açamaz (girme izni yok), ama görür.
      await api(approver).post('/finance/parties').send({ businessId: A.businessId, name: 'Yetkisiz' }).expect(403);
      await api(approver).get(`/finance/parties/${supplierId}`).expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('etiketler ve KDV grupları', () => {
    let giderTag: string;
    let gelirTag: string;

    it('etiket yönlü ve renklidir; işletmenin tamamını kapsayan yetkiyle yönetilir, arşivlenir', async () => {
      await api(bm).post('/finance/tags').send({ businessId: A.businessId, name: 'Hammadde' }).expect(403);
      giderTag = (await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Hammadde', direction: 'EXPENSE', color: 'amber' }).expect(201)).body.id;
      gelirTag = (await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Kurumsal satış', direction: 'INCOME', color: 'blue' }).expect(201)).body.id;
      await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'hammadde' }).expect(409);
      await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Renksiz', color: 'neon' }).expect(400);
      const list = await api(bm).get('/finance/tags').query({ businessId: A.businessId }).expect(200);
      expect(list.body.items.map((t: any) => t.name)).toEqual(['Hammadde', 'Kurumsal satış']);
      expect(list.body.canManage).toBe(false);
      // Gelir yönlü etiket gider faturasına takılamaz.
      await api(A).post('/finance/invoices').send(purchase({ tagIds: [gelirTag] })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ lines: [line('Un', 1, 100, 20, { tagIds: [gelirTag] })] })).expect(400);
      const tagged = await create(purchase({ tagIds: [giderTag], lines: [line('Şeker', 2, 4_000, 10, { tagIds: [giderTag] })] }));
      expect(tagged.tags.map((t: any) => t.name)).toEqual(['Hammadde']);
      expect(tagged.lines[0].tags.map((t: any) => t.name)).toEqual(['Hammadde']);
      expect((await api(A).get('/finance/invoices').query({ tagId: giderTag }).expect(200)).body.items.map((i: any) => i.id)).toEqual([tagged.id]);
      expect((await api(A).get('/finance/invoices').query({ tagId: gelirTag }).expect(200)).body.items).toEqual([]);
      // Kullanılan etiketin yönü daraltılamaz; arşivlenince yeni kayda takılamaz, eskisinde durur.
      await api(A).patch(`/finance/tags/${giderTag}`).send({ direction: 'INCOME' }).expect(409);
      expect((await api(A).patch(`/finance/tags/${giderTag}`).send({ color: 'red' }).expect(200)).body).toMatchObject({ color: 'red', usage: 2 });
      await api(A).post(`/finance/tags/${giderTag}/archive`).expect(200);
      await api(A).post('/finance/invoices').send(purchase({ tagIds: [giderTag] })).expect(400);
      expect((await invoice(tagged.id)).tags).toEqual([expect.objectContaining({ name: 'Hammadde', archived: true })]);
      await api(A).post(`/finance/tags/${giderTag}/restore`).expect(200);
      await api(A).delete(`/finance/invoices/${tagged.id}`).expect(204);
      expect((await auditActions('ledger.tag_saved')).length).toBe(3);
      expect((await auditActions('ledger.tag_archived')).length).toBe(2);
      await api(B, B).patch(`/finance/tags/${giderTag}`).send({ name: 'Sızma' }).expect(404);
    });

    it('etiket giderde ve sabit maliyette de kullanılır; listeler etikete göre süzülür', async () => {
      const exp = await api(A)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: Object.values(cat)[0], businessDate: D2, amount: 7_500, paymentMethod: 'CASH', supplierId, tagIds: [giderTag] })
        .expect(201);
      expect(exp.body).toMatchObject({ supplierId, supplierName: 'Toptancı Ahmet' });
      expect(exp.body.tags.map((t: any) => t.name)).toEqual(['Hammadde']);
      await api(A)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: Object.values(cat)[0], businessDate: D2, amount: 100, paymentMethod: 'CASH', tagIds: [gelirTag] })
        .expect(400);
      const byTag = await api(A).get('/finance/expenses').query({ tagId: giderTag, from: D5, to: D0 }).expect(200);
      expect(byTag.body.items.map((e: any) => e.id)).toEqual([exp.body.id]);
      expect(byTag.body.total.amount).toBe(7_500);

      const cost = await api(A)
        .post('/finance/recurring-costs')
        .send({ branchId: A.branchId, categoryId: Object.values(cat)[0], name: 'Haftalık un', amount: 9_000, schedule: 'DAILY', startDate: D1, supplierName: 'toptancı ahmet', tagIds: [giderTag] })
        .expect(201);
      // Serbest metinle yazılan ad, aynı adlı karta kendiliğinden bağlanır.
      expect(cost.body).toMatchObject({ supplierId, supplierName: 'Toptancı Ahmet' });
      expect(cost.body.tags.map((t: any) => t.name)).toEqual(['Hammadde']);
      expect((await api(A).get('/finance/recurring-costs').query({ tagId: giderTag }).expect(200)).body.items.map((c: any) => c.id)).toEqual([cost.body.id]);
      expect((await api(A).get('/finance/recurring-costs').query({ supplierId: supplier2Id }).expect(200)).body.items).toEqual([]);
      // Ödenince doğan gider tedarikçiyi ve etiketi taşır.
      const occ = await api(A).get('/finance/recurring-costs/occurrences').query({ from: D1, to: D0 }).expect(200);
      const first = occ.body.items.find((o: any) => o.costId === cost.body.id);
      await api(A).post(`/finance/recurring-costs/occurrences/${first.id}/pay`).send({}).expect(200);
      const paid = await api(A).get('/finance/expenses').query({ tagId: giderTag, source: 'RECURRING', from: D5, to: D0 }).expect(200);
      expect(paid.body.items).toEqual([expect.objectContaining({ supplierId, amount: 9_000 })]);
      await api(A).post(`/finance/recurring-costs/${cost.body.id}/archive`).expect(200);
      // Kart ayrıntısı: faturasız giderler ve bağlı sabit maliyetler bilgi olarak görünür, bakiyeye girmez.
      const p = await party(supplierId);
      expect(p.directExpenses).toEqual({ count: 3, amount: 5_000 + 7_500 + 9_000 });
      expect(p.payable).toBe(0);
    });

    it('KDV grupları hazır gelir; eklenir, oranı değişir, arşivlenir', async () => {
      const list = await api(bm).get('/finance/vat-groups').query({ businessId: A.businessId }).expect(200);
      expect(list.body.items.map((g: any) => g.rate)).toEqual([20, 10, 1, 0]);
      expect(list.body.items.every((g: any) => g.system)).toBe(true);
      await api(bm).post('/finance/vat-groups').send({ businessId: A.businessId, name: 'Alkollü içecek', rate: 20 }).expect(403);
      const g = await api(A).post('/finance/vat-groups').send({ businessId: A.businessId, name: 'Alkollü içecek', rate: 20, sortOrder: 9 }).expect(201);
      await api(A).post('/finance/vat-groups').send({ businessId: A.businessId, name: 'alkollü içecek', rate: 10 }).expect(409);
      await api(A).post('/finance/vat-groups').send({ businessId: A.businessId, name: 'Geçersiz', rate: 120 }).expect(400);
      // Grupla girilen kalem oranını kendi satırında saklar: grup oranı değişse de kalem değişmez.
      const inv = await create(purchase({ lines: [line('Bira', 1, 10_000, 20, { vatGroupId: g.body.id })] }));
      expect(inv.lines[0]).toMatchObject({ vatGroupId: g.body.id, vatGroupName: 'Alkollü içecek', vatRate: 20, vat: 2_000 });
      const upd = await api(A).patch(`/finance/vat-groups/${g.body.id}`).send({ rate: 18 }).expect(200);
      expect(upd.body).toMatchObject({ rate: 18, usage: 1 });
      expect((await invoice(inv.id)).lines[0]).toMatchObject({ vatRate: 20, vat: 2_000 });
      const logs = await auditActions('ledger.vat_group_saved');
      expect(logs.find((l) => l.meta.previousRate === 20 && l.meta.rate === 18)).toBeTruthy();
      await api(A).post(`/finance/vat-groups/${g.body.id}/archive`).expect(200);
      expect((await api(A).get('/finance/vat-groups').query({ businessId: A.businessId }).expect(200)).body.items).toHaveLength(4);
      expect((await api(A).get('/finance/vat-groups').query({ businessId: A.businessId, includeArchived: true }).expect(200)).body.items).toHaveLength(5);
      await api(A).post(`/finance/vat-groups/${g.body.id}/restore`).expect(200);
      await api(A).delete(`/finance/invoices/${inv.id}`).expect(204);
      await api(B, B).patch(`/finance/vat-groups/${g.body.id}`).send({ rate: 1 }).expect(404);
    });
  });

  // -------------------------------------------------------------------------
  describe('fatura tutarları', () => {
    it('kuruş yuvarlaması satır satır yapılır; KDV dahil satır yazılan toplamı korur', async () => {
      const inv = await create(
        purchase({
          lines: [
            line('Çay', 3, 3_333), // 99,99 TL + %20 KDV 19,998 → 20,00
            line('Tuz', 0.333, 1_000, 10), // 3,33 TL + %10 KDV 0,333 → 0,33
            line('Kahve', 1, 10_000, 20, { vatIncluded: true }), // 100 TL KDV dahil: matrah 83,33, KDV 16,67
          ],
        }),
      );
      expect(inv.lines.map((l: any) => [l.gross, l.base, l.vat, l.total])).toEqual([
        [9_999, 9_999, 2_000, 11_999],
        [333, 333, 33, 366],
        [10_000, 8_333, 1_667, 10_000],
      ]);
      expect(inv).toMatchObject({ subtotal: 18_665, vatTotal: 3_700, grandTotal: 22_365, status: 'DRAFT' });
      expect(inv.vatBreakdown).toEqual([
        { rate: 20, base: 18_332, vat: 3_667 },
        { rate: 10, base: 333, vat: 33 },
      ]);
      await api(A).delete(`/finance/invoices/${inv.id}`).expect(204);
    });

    it('iskonto, ÖTV, kargo ve yuvarlama farkı toplamlara doğru girer', async () => {
      const inv = await create(
        purchase({
          lines: [line('Rakı', 2, 50_000, 20, { discount: 10_000, otv: 30_000 }), line('Peçete', 3, 1_000, 10)],
          discount: 9_300, // kalemlere tutarı oranında dağıtılır: 9.000 + 300
          shipping: 5_000,
          shippingVatRate: 20,
          rounding: -3,
        }),
      );
      // Rakı: brüt 100.000, iskonto 10.000 → net 90.000; pay 9.000; ÖTV 30.000 → matrah 111.000, KDV 22.200
      // Peçete: net 3.000; pay 300 → matrah 2.700, KDV 270
      expect(inv.lines.map((l: any) => [l.net, l.discountShare, l.otv, l.base, l.vat])).toEqual([
        [90_000, 9_000, 30_000, 111_000, 22_200],
        [3_000, 300, 0, 2_700, 270],
      ]);
      expect(inv).toMatchObject({ subtotal: 93_000, lineDiscountTotal: 10_000, discount: 9_300, otvTotal: 30_000, shipping: 5_000, shippingVat: 1_000, vatTotal: 23_470, rounding: -3 });
      expect(inv.grandTotal).toBe(113_700 + 5_000 + 23_470 - 3);
      expect(inv.vatBreakdown).toEqual([
        { rate: 20, base: 116_000, vat: 23_200 },
        { rate: 10, base: 2_700, vat: 270 },
      ]);
      // Yalnızca fatura iskontosu değişince satır payları ve KDV yeniden yazılır.
      const upd = await api(A).patch(`/finance/invoices/${inv.id}`).send({ discount: 0 }).expect(200);
      expect(upd.body.lines.map((l: any) => [l.discountShare, l.base, l.vat])).toEqual([
        [0, 120_000, 24_000],
        [0, 3_000, 300],
      ]);
      expect(upd.body.grandTotal).toBe(123_000 + 5_000 + 25_300 - 3);
      await api(A).patch(`/finance/invoices/${inv.id}`).send({ discount: 999_999 }).expect(400);
      await api(A).delete(`/finance/invoices/${inv.id}`).expect(204);
    });

    it('geçersiz belgeler reddedilir', async () => {
      await api(A).post('/finance/invoices').send(purchase({ documentDate: istDay(-1) })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ dueDate: D5 })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ lines: [] })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ documentNo: ' ' })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ partyType: 'CUSTOMER', partyId: customerId })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ partyId: customerId })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ lines: [line('Un', 1.2345, 100)] })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ lines: [line('Un', 1, 100, 20, { bilinmeyen: 1 })] })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ lines: [line('Bedava', 1, 0)] })).expect(400);
      await api(A).post('/finance/invoices').send(purchase({ partyType: 'BRANCH', partyId: undefined, counterBranchId: A.branchId })).expect(400);
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1, amount: 100, lines: [line('Un', 1, 100)] }).expect(400);
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1 }).expect(400);
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1, amount: 100, paymentMethod: 'CASH_REGISTER' }).expect(400);
      // Başka hesabın cari kartı ve şubesi kullanılamaz.
      await api(B, B).post('/finance/invoices').send(purchase({ branchId: B.branchId })).expect(400);
      await api(B, B).post('/finance/invoices').send(purchase()).expect(404);
    });
  });

  // -------------------------------------------------------------------------
  describe('onay akışı ve bakiye', () => {
    let invId: string;
    let payId: string;
    const TOTAL = 60_000; // 10 × 50,00 TL + %20 KDV

    it('taslak hiçbir şeyi değiştirmez: bakiye, rapor, kalem listesi ve gider aynı kalır', async () => {
      const inv = await create(purchase({ documentNo: 'A-100', dueDate: D0, expenseCategoryId: Object.values(cat)[0], description: 'Haftalık un' }), bm);
      invId = inv.id;
      expect(inv).toMatchObject({ status: 'DRAFT', grandTotal: TOTAL, open: null, dueState: 'NONE', effectsApplied: false, expense: null });
      expect(inv.effects).toEqual(['Toptancı Ahmet hesabına borcumuz 600,00 TL artar.', 'Gider listesine 600,00 TL tutarında gider kaydı açılır.']);
      expect(inv.can).toMatchObject({ edit: true, submit: true, approve: false, delete: false });
      expect((await party(supplierId)).payable).toBe(0);
      expect((await party(supplierId)).unapproved).toEqual({ count: 1, amount: TOTAL });
      const st = await api(A).get(`/finance/parties/${supplierId}/statement`).expect(200);
      expect(st.body).toMatchObject({ closing: 0, debit: 0, unapproved: { count: 1, amount: TOTAL } });
      expect(st.body.rows).toEqual([expect.objectContaining({ id: invId, counted: false, debit: TOTAL, balance: 0 })]);
      expect((await api(A).get('/finance/invoice-lines').expect(200)).body.items).toEqual([]);
      expect((await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER', from: D10, to: D0 }).expect(200)).body.rows).toEqual([]);
      expect((await api(A).get('/finance/expenses').query({ source: 'INVOICE', from: D10, to: D0 }).expect(200)).body.items).toEqual([]);
      expect((await api(A).get('/finance/invoices/summary').expect(200)).body).toMatchObject({ payable: 0, receivable: 0, counts: expect.objectContaining({ draft: 1, approved: 0 }) });
      // Aynı cariye aynı numarayla ikinci belge girilemez.
      const dup = await api(bm).post('/finance/invoices').send(purchase({ documentNo: 'a-100' })).expect(409);
      expect(dup.body).toMatchObject({ code: 'DOCUMENT_NO_IN_USE', invoiceId: invId });
    });

    it('girme, onaylama ve silme izinleri ayrıdır', async () => {
      // Giren onaylayamaz ve silemez.
      await api(bm).post(`/finance/invoices/${invId}/approve`).expect(403);
      await api(bm).delete(`/finance/invoices/${invId}`).expect(403);
      // Onaycı giremez, düzeltemez, silemez.
      await api(approver).post('/finance/invoices').send(purchase()).expect(403);
      await api(approver).patch(`/finance/invoices/${invId}`).send({ description: 'x' }).expect(403);
      await api(approver).delete(`/finance/invoices/${invId}`).expect(403);
      // Silici giremez, onaylayamaz; ama görür.
      await api(deleter).post('/finance/invoices').send(purchase()).expect(403);
      await api(deleter).post(`/finance/invoices/${invId}/approve`).expect(403);
      expect((await invoice(invId, deleter)).can).toMatchObject({ edit: false, approve: false, delete: true });
      expect((await invoice(invId, approver)).can).toMatchObject({ edit: false, approve: true, delete: false });
      // Silici taslağı siler: satır kalır, listede görünmez.
      const extra = await create(purchase(), bm);
      await api(deleter).delete(`/finance/invoices/${extra.id}`).expect(204);
      await api(A).get(`/finance/invoices/${extra.id}`).expect(404);
      const row = await db.query(`SELECT deleted_by_name FROM ledger_invoices WHERE id = $1`, [extra.id]);
      expect(row.rows[0].deleted_by_name).toBe('Silen Merkez');
      expect((await auditActions('ledger.invoice_deleted')).some((l) => l.entityId === extra.id)).toBe(true);
    });

    it('onaya gönderilir, reddedilir, düzeltilip yeniden gönderilir', async () => {
      const sent = await api(bm).post(`/finance/invoices/${invId}/submit`).expect(200);
      expect(sent.body).toMatchObject({ status: 'PENDING', submittedByName: 'Müdür Merkez' });
      await api(bm).post(`/finance/invoices/${invId}/submit`).expect(409);
      expect((await notes(approver, 'FINANCE_INVOICE_SUBMITTED')).some((n) => n.entityId === invId)).toBe(true);
      expect((await api(approver).get('/finance/invoices/summary').expect(200)).body.awaitingApproval).toBe(1);
      expect((await api(bm).get('/finance/invoices/summary').expect(200)).body.awaitingApproval).toBe(0);
      expect((await api(approver).get('/finance/invoices').query({ status: 'PENDING' }).expect(200)).body.items.map((i: any) => i.id)).toEqual([invId]);
      await api(approver).post(`/finance/invoices/${invId}/reject`).send({ reason: 'x' }).expect(400);
      const rej = await api(approver).post(`/finance/invoices/${invId}/reject`).send({ reason: 'Miktar irsaliyeyle tutmuyor' }).expect(200);
      expect(rej.body).toMatchObject({ status: 'REJECTED', decisionReason: 'Miktar irsaliyeyle tutmuyor' });
      expect((await notes(bm, 'FINANCE_INVOICE_REJECTED')).some((n) => n.entityId === invId)).toBe(true);
      await api(approver).post(`/finance/invoices/${invId}/approve`).expect(409);
      // Düzeltilince taslağa döner; kaydedip yeniden gönderilir.
      const fixed = await api(bm).patch(`/finance/invoices/${invId}`).send({ description: 'Haftalık un (düzeltildi)', submit: true }).expect(200);
      expect(fixed.body).toMatchObject({ status: 'PENDING', decisionReason: null, grandTotal: TOTAL });
      expect((await party(supplierId)).payable).toBe(0);
    });

    it('onay bakiyeyi artırır, gider kaydı açar, kalem listesine ve KDV raporuna girer', async () => {
      const ok = await approve(invId, approver);
      expect(ok).toMatchObject({ status: 'APPROVED', decidedByName: 'Onay Merkez', open: TOTAL, paid: 0, effectsApplied: true });
      expect(ok.applied.map((e: any) => e.key)).toEqual(['BALANCE', 'EXPENSE']);
      expect(ok.expense).toMatchObject({ amount: TOTAL });
      expect(ok.dueState).toBe('DUE_SOON');
      expect((await notes(bm, 'FINANCE_INVOICE_APPROVED')).some((n) => n.entityId === invId)).toBe(true);
      await api(approver).post(`/finance/invoices/${invId}/approve`).expect(409);
      expect(await party(supplierId)).toMatchObject({ payable: TOTAL, receivable: 0, lastDocumentDate: D2 });
      const st = await api(A).get(`/finance/parties/${supplierId}/statement`).expect(200);
      expect(st.body).toMatchObject({ closing: TOTAL, debit: TOTAL, credit: 0 });
      expect(st.body.rows[0]).toMatchObject({ counted: true, balance: TOTAL });
      const lines = await api(A).get('/finance/invoice-lines').expect(200);
      expect(lines.body.items).toEqual([expect.objectContaining({ productName: 'Un', quantity: 10, unitNet: 5_000, base: 50_000, vat: 10_000, total: TOTAL })]);
      const vat = await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER', from: D10, to: D0 }).expect(200);
      expect(vat.body.rows).toEqual([expect.objectContaining({ partyId: supplierId, invoiceCount: 1, base: 50_000, vat: 10_000, total: TOTAL })]);
      // Gider listesine tek satır düşer; elle değiştirilemez, silinemez.
      const exp = await api(A).get('/finance/expenses').query({ source: 'INVOICE', from: D10, to: D0 }).expect(200);
      expect(exp.body.items).toEqual([expect.objectContaining({ amount: TOTAL, supplierId, invoiceId: invId, sourceLabel: 'Fatura', canManage: false })]);
      await api(A).patch(`/finance/expenses/${exp.body.items[0].id}`).send({ amount: 1 }).expect(409);
      await api(A).delete(`/finance/expenses/${exp.body.items[0].id}`).expect(409);
      const chart = await api(A).get('/finance/reports/expenses').query({ from: D10, to: D0 }).expect(200);
      expect(chart.body.total.invoice).toBe(TOTAL);
      expect(chart.body.total.amount).toBe(chart.body.total.manual + chart.body.total.recurring + chart.body.total.closing + chart.body.total.invoice);
      // Onaylı belge düzeltilemez ve silinemez.
      await api(bm).patch(`/finance/invoices/${invId}`).send({ description: 'x' }).expect(409);
      await api(deleter).delete(`/finance/invoices/${invId}`).expect(409);
      const logs = await auditActions('ledger.invoice_approved');
      expect(logs.find((l) => l.entityId === invId).meta).toMatchObject({ grandTotal: TOTAL, from: 'PENDING' });
    });

    it('ödeme faturayla eşlenir: yalnızca onaylı ödeme açık tutarı ve bakiyeyi düşürür', async () => {
      const open = await api(bm).get('/finance/invoices/open').query({ partyId: supplierId, kind: 'PAYMENT' }).expect(200);
      expect(open.body).toMatchObject({ total: TOTAL, items: [expect.objectContaining({ id: invId, open: TOTAL })] });
      await api(bm)
        .post('/finance/invoices')
        .send({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1, amount: 25_000, allocations: [{ invoiceId: invId, amount: 30_000 }] })
        .expect(400);
      const pay = await create(
        { branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1, amount: 25_000, paymentMethod: 'BANK_TRANSFER', allocations: [{ invoiceId: invId, amount: 25_000 }] },
        bm,
      );
      payId = pay.id;
      expect(pay.documentNo).toMatch(/^ODM-\d{8}-[0-9A-F]{6}$/);
      expect(pay).toMatchObject({ status: 'DRAFT', grandTotal: 25_000, allocated: 25_000, unallocated: 0 });
      expect(pay.allocations).toEqual([expect.objectContaining({ invoiceId: invId, amount: 25_000 })]);
      // Taslak ödeme: fatura hâlâ tamamen açık.
      expect(await invoice(invId)).toMatchObject({ open: TOTAL, paid: 0, pendingPayments: 25_000 });
      expect((await party(supplierId)).payable).toBe(TOTAL);
      await approve(payId, approver);
      expect(await invoice(invId)).toMatchObject({ open: 35_000, paid: 25_000, pendingPayments: 0 });
      expect((await invoice(invId)).payments).toEqual([expect.objectContaining({ paymentId: payId, amount: 25_000, counted: true })]);
      expect((await party(supplierId)).payable).toBe(35_000);
      const st = await api(A).get(`/finance/parties/${supplierId}/statement`).expect(200);
      expect(st.body).toMatchObject({ debit: TOTAL, credit: 25_000, closing: 35_000 });
      expect(st.body.rows.map((r: any) => r.balance)).toEqual([TOTAL, 35_000]);
      // Açık tutarı aşan eşleme yapılamaz; kendiliğinden eşleme açık tutar kadar dağıtır.
      const second = await create({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D1, amount: 40_000, autoAllocate: true }, bm);
      expect(second).toMatchObject({ allocated: 35_000, unallocated: 5_000 });
      await api(bm).put(`/finance/invoices/${second.id}/allocations`).send({ allocations: [{ invoiceId: invId, amount: 35_001 }] }).expect(400);
      await api(bm).put(`/finance/invoices/${second.id}/allocations`).send({ allocations: [] }).expect(200);
      await api(deleter).delete(`/finance/invoices/${second.id}`).expect(204);
      // Onaylı ödemenin eşlemesini giren kişi değiştiremez (onay yetkisi ister).
      await api(bm).put(`/finance/invoices/${payId}/allocations`).send({ allocations: [] }).expect(403);
      expect((await auditActions('ledger.allocations_saved')).length).toBe(1);
    });

    it('vadesi geçen ve yaklaşan faturalar ayrı görünür', async () => {
      const late = await create(purchase({ documentNo: 'A-090', documentDate: D10, dueDate: D3, lines: [line('Yağ', 1, 10_000)] }));
      await approve(late.id);
      const overdue = await api(A).get('/finance/invoices').query({ due: 'OVERDUE' }).expect(200);
      expect(overdue.body.items).toEqual([expect.objectContaining({ id: late.id, dueState: 'OVERDUE', daysLeft: -3, open: 12_000 })]);
      const soon = await api(A).get('/finance/invoices').query({ due: 'SOON' }).expect(200);
      expect(soon.body.items.map((i: any) => i.id)).toEqual([invId]);
      const sum = await api(A).get('/finance/invoices/summary').expect(200);
      expect(sum.body).toMatchObject({ payable: 47_000, overduePayable: { count: 1, amount: 12_000 }, soonPayable: { count: 1, amount: 35_000 } });
      expect(await party(supplierId)).toMatchObject({ overduePayable: 12_000, overdueCount: 1 });
      expect((await api(A).get('/finance/parties').query({ role: 'SUPPLIER', balance: 'OVERDUE' }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplierId]);
      expect((await api(A).get('/finance/parties').query({ role: 'SUPPLIER', balance: 'CLEAR' }).expect(200)).body.items.map((p: any) => p.id)).toEqual([supplier2Id]);
      // Tamamı ödenince kapanır.
      const pay = await create({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D0, amount: 12_000, allocations: [{ invoiceId: late.id, amount: 12_000 }] });
      await approve(pay.id);
      expect(await invoice(late.id)).toMatchObject({ open: 0, dueState: 'PAID' });
      expect((await api(A).get('/finance/invoices').query({ due: 'OVERDUE' }).expect(200)).body.items).toEqual([]);
      expect((await api(A).get('/finance/invoices').query({ due: 'PAID' }).expect(200)).body.items.map((i: any) => i.id)).toEqual([late.id]);
      expect((await party(supplierId)).payable).toBe(35_000);
    });

    it('onayı kaldırmak etkiyi geri alır ve belgeyi taslağa döndürür', async () => {
      await api(bm).post(`/finance/invoices/${invId}/unapprove`).send({ reason: 'Yanlış tutar' }).expect(403);
      await api(approver).post(`/finance/invoices/${invId}/unapprove`).send({}).expect(400);
      const back = await api(approver).post(`/finance/invoices/${invId}/unapprove`).send({ reason: 'Yanlış tutar girilmiş' }).expect(200);
      expect(back.body).toMatchObject({ status: 'DRAFT', decisionReason: 'Yanlış tutar girilmiş', allocationsRemoved: 1, expense: null, effectsApplied: false });
      expect(back.body.applied.map((e: any) => e.key)).toEqual(['BALANCE', 'EXPENSE']);
      // Fatura 60.000 düştü; ödeme 25.000 duruyor ama eşlemesi kalktı: borç -25.000 (fazla ödeme) + diğer hareketler 0.
      expect((await party(supplierId)).payable).toBe(-25_000);
      expect(await invoice(payId)).toMatchObject({ status: 'APPROVED', allocated: 0, unallocated: 25_000 });
      expect((await api(A).get('/finance/expenses').query({ source: 'INVOICE', from: D10, to: D0 }).expect(200)).body.items).toEqual([]);
      expect((await api(A).get('/finance/invoice-lines').query({ q: 'A-100' }).expect(200)).body.items).toEqual([]);
      expect((await notes(bm, 'FINANCE_INVOICE_REVERTED')).some((n) => n.entityId === invId)).toBe(true);
      const logs = await auditActions('ledger.invoice_unapproved');
      expect(logs[0].meta).toMatchObject({ reason: 'Yanlış tutar girilmiş', allocationsRemoved: 1, grandTotal: TOTAL });
      // Düzeltilip yeniden onaylanır: aynı gider satırı geri açılır, ödeme yeniden eşlenir.
      await api(bm).patch(`/finance/invoices/${invId}`).send({ lines: [line('Un', 10, 4_000)] }).expect(200);
      const again = await approve(invId, approver);
      expect(again).toMatchObject({ status: 'APPROVED', grandTotal: 48_000, open: 48_000 });
      const exp = await db.query(`SELECT count(*)::int AS n, max(amount)::int AS amount, count(*) FILTER (WHERE deleted_at IS NULL)::int AS live FROM expenses WHERE invoice_id = $1`, [invId]);
      expect(exp.rows[0]).toEqual({ n: 1, amount: 48_000, live: 1 });
      await api(approver).put(`/finance/invoices/${payId}/allocations`).send({ allocations: [{ invoiceId: invId, amount: 25_000 }] }).expect(200);
      expect(await invoice(invId)).toMatchObject({ open: 23_000, paid: 25_000 });
      expect((await party(supplierId)).payable).toBe(23_000);
    });

    it('iptal etkiyi geri alır; belge kayıt olarak durur, silinemez ve düzeltilemez', async () => {
      await api(approver).post(`/finance/invoices/${invId}/cancel`).send({ reason: 'x' }).expect(400);
      const gone = await api(approver).post(`/finance/invoices/${invId}/cancel`).send({ reason: 'Tedarikçi faturayı iptal etti' }).expect(200);
      expect(gone.body).toMatchObject({ status: 'CANCELLED', allocationsRemoved: 1, expense: null, open: null });
      expect((await party(supplierId)).payable).toBe(-25_000);
      expect((await api(A).get('/finance/expenses').query({ source: 'INVOICE', from: D10, to: D0 }).expect(200)).body.items).toEqual([]);
      await api(bm).patch(`/finance/invoices/${invId}`).send({ description: 'x' }).expect(409);
      await api(deleter).delete(`/finance/invoices/${invId}`).expect(409);
      await api(approver).post(`/finance/invoices/${invId}/approve`).expect(409);
      await api(approver).post(`/finance/invoices/${invId}/cancel`).send({ reason: 'Bir daha' }).expect(409);
      expect((await api(A).get('/finance/invoices').query({ status: 'CANCELLED' }).expect(200)).body.items.map((i: any) => i.id)).toEqual([invId]);
      // İptal edilen belge ekstrede görünmez; numarası yeniden kullanılabilir.
      const st = await api(A).get(`/finance/parties/${supplierId}/statement`).expect(200);
      expect(st.body.rows.some((r: any) => r.id === invId)).toBe(false);
      const reuse = await create(purchase({ documentNo: 'A-100' }));
      await api(A).delete(`/finance/invoices/${reuse.id}`).expect(204);
      expect((await auditActions('ledger.invoice_cancelled'))[0].meta).toMatchObject({ reason: 'Tedarikçi faturayı iptal etti', grandTotal: 48_000 });
      // Ödemenin onayı kaldırılınca bakiye sıfırlanır.
      await api(approver).post(`/finance/invoices/${payId}/cancel`).send({ reason: 'Ödeme iade alındı' }).expect(200);
      expect((await party(supplierId)).payable).toBe(0);
    });

    it('iade faturası bakiyeyi düşürür; irsaliye ve kendi şubesi karşı taraf olan belge bakiyeyi değiştirmez', async () => {
      const inv = await create(purchase({ lines: [line('Süt', 10, 2_000, 1)] }));
      await approve(inv.id);
      expect((await party(supplierId)).payable).toBe(20_200);
      const ret = await create(purchase({ isReturn: true, lines: [line('Süt', 2, 2_000, 1)] }));
      expect(ret.kindLabel).toBe('Gider faturası (iade)');
      await approve(ret.id);
      expect((await party(supplierId)).payable).toBe(20_200 - 4_040);
      const dispatch = await create({ branchId: A.branchId, kind: 'DISPATCH', partyType: 'SUPPLIER', partyId: supplierId, documentNo: 'IRS-1', documentDate: D1, lines: [line('Süt', 5, 0, 1)] });
      const okDispatch = await approve(dispatch.id);
      expect(okDispatch.effects).toEqual(['İrsaliye cari bakiyeyi değiştirmez.']);
      const internal = await create(purchase({ partyType: 'BRANCH', partyId: undefined, counterBranchId: kadikoyId, documentNo: 'SUBE-1' }));
      expect(internal).toMatchObject({ partyName: 'Kadıköy', partyId: null });
      await approve(internal.id);
      expect((await party(supplierId)).payable).toBe(16_160);
      expect((await api(A).get('/finance/invoices/summary').expect(200)).body.payable).toBe(16_160);
      // KDV raporunda iade düşülür, şube içi belge yer almaz.
      const vat = await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER', from: D10, to: D0 }).expect(200);
      const row = vat.body.rows.find((r: any) => r.partyId === supplierId);
      expect(row.byRate.find((b: any) => b.rate === 1)).toEqual({ rate: 1, base: 16_000, vat: 160 });
      expect(row).toMatchObject({ returnCount: 1 });
    });

    it('gelir faturası ve tahsilat müşteri alacağını yürütür', async () => {
      const sale = await create(
        { branchId: A.branchId, kind: 'SALES', partyType: 'CUSTOMER', partyId: customerId, documentNo: 'SF-1', documentDate: D3, dueDate: D1, lines: [line('Toplu yemek', 20, 15_000, 10)] },
        bm,
      );
      expect(sale.effects).toEqual(['Kurumsal Müşteri A.Ş. hesabından alacağımız 3.300,00 TL artar.']);
      expect((await party(customerId)).receivable).toBe(0);
      await approve(sale.id, approver);
      expect(await party(customerId)).toMatchObject({ receivable: 330_000, payable: 0, overdueReceivable: 330_000 });
      const col = await create({ branchId: A.branchId, kind: 'COLLECTION', partyType: 'CUSTOMER', partyId: customerId, documentDate: D0, amount: 130_000, paymentMethod: 'BANK_TRANSFER', autoAllocate: true }, bm);
      expect(col.documentNo).toMatch(/^THS-/);
      await approve(col.id, approver);
      expect(await party(customerId)).toMatchObject({ receivable: 200_000, overdueReceivable: 200_000 });
      expect(await invoice(sale.id)).toMatchObject({ open: 200_000, paid: 130_000, dueState: 'OVERDUE' });
      const sum = await api(A).get('/finance/invoices/summary').expect(200);
      expect(sum.body).toMatchObject({ receivable: 200_000, overdueReceivable: { count: 1, amount: 200_000 } });
      // Tahsilat tedarikçiye, ödeme müşteriye yazılamaz.
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'COLLECTION', partyType: 'SUPPLIER', partyId: supplierId, documentDate: D0, amount: 100 }).expect(400);
      const st = await api(A).get(`/finance/parties/${customerId}/statement`).query({ from: D2, to: D0 }).expect(200);
      expect(st.body).toMatchObject({ side: 'RECEIVABLE', opening: 330_000, credit: 130_000, closing: 200_000 });
      const vat = await api(A).get('/finance/vat-report').query({ side: 'CUSTOMER', from: D10, to: D0 }).expect(200);
      expect(vat.body.totals).toMatchObject({ invoiceCount: 1, base: 300_000, vat: 30_000, total: 330_000 });
      expect(vat.body.rates).toEqual([10]);
    });
  });

  // -------------------------------------------------------------------------
  describe('kapsam ve ayrım', () => {
    it('şube kapsamı: başka şubenin belgesi görülmez, girilemez, onaylanamaz', async () => {
      const mine = await api(kmgr).get('/finance/invoices').expect(200);
      expect(mine.body.items).toEqual([]);
      const any = (await api(A).get('/finance/invoices').expect(200)).body.items[0];
      await api(kmgr).get(`/finance/invoices/${any.id}`).expect(403);
      await api(kmgr).post('/finance/invoices').send(purchase()).expect(403);
      await api(kmgr).get('/finance/invoices').query({ branchId: A.branchId }).expect(403);
      // Kendi şubesinde girer; Merkez onaycısı onu onaylayamaz, sahibi onaylar.
      const own = await create(purchase({ branchId: kadikoyId, documentNo: 'KDK-1' }), kmgr);
      await api(approver).post(`/finance/invoices/${own.id}/approve`).expect(403);
      await api(approver).get(`/finance/invoices/${own.id}`).expect(403);
      expect((await api(approver).get('/finance/invoices').expect(200)).body.items.some((i: any) => i.id === own.id)).toBe(false);
      await approve(own.id);
      // Bakiye, kişinin gördüğü şubelerin belgelerinden hesaplanır.
      const k = await api(kmgr).get('/finance/parties').query({ role: 'SUPPLIER' }).expect(200);
      expect(k.body.partialScope).toBe(true);
      expect(k.body.items.find((p: any) => p.id === supplierId).payable).toBe(60_000);
      expect((await party(supplierId)).payable).toBe(16_160 + 60_000);
      await api(kmgr).get('/finance/vat-report').query({ side: 'SUPPLIER', branchId: A.branchId }).expect(403);
    });

    it('hesaplar arası ayrım: başka hesap hiçbir belgeyi, kalemi ya da raporu göremez', async () => {
      const any = (await api(A).get('/finance/invoices').expect(200)).body.items[0];
      await api(B, B).get(`/finance/invoices/${any.id}`).expect(404);
      await api(B, B).patch(`/finance/invoices/${any.id}`).send({ description: 'x' }).expect(404);
      await api(B, B).post(`/finance/invoices/${any.id}/approve`).expect(404);
      await api(B, B).delete(`/finance/invoices/${any.id}`).expect(404);
      expect((await api(B, B).get('/finance/invoices').expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get('/finance/invoice-lines').expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get('/finance/vat-report').query({ side: 'SUPPLIER', from: D10, to: D0 }).expect(200)).body.rows).toEqual([]);
      expect((await api(B, B).get('/finance/invoices/summary').expect(200)).body).toMatchObject({ payable: 0, receivable: 0 });
      await api(B, B).get('/finance/invoices/open').query({ partyId: supplierId, kind: 'PAYMENT' }).expect(404);
      // Veritabanı düzeyinde de satırlar hesaba bağlıdır.
      const rows = await db.query(`SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1`, [B.accountId]);
      expect(rows.rows[0].n).toBe(0);
    });

    it('faturaya dosya eklenir; gören indirir, yetkisiz ekleyemez', async () => {
      const inv = await create(purchase(), bm);
      const doc = await api(bm).post(`/finance/documents/INVOICE/${inv.id}`).attach('file', PNG, { filename: 'fatura.png', contentType: 'image/png' }).expect(201);
      expect((await invoice(inv.id)).documents).toEqual([expect.objectContaining({ id: doc.body.id, mimeType: 'image/png' })]);
      expect((await api(A).get('/finance/invoices').query({ status: 'DRAFT' }).expect(200)).body.items.find((i: any) => i.id === inv.id).documentCount).toBe(1);
      await api(approver).get(`/finance/documents/${doc.body.id}`).expect(200);
      await api(deleter).post(`/finance/documents/INVOICE/${inv.id}`).attach('file', PNG, { filename: 'f.png', contentType: 'image/png' }).expect(403);
      await api(kmgr).get(`/finance/documents/${doc.body.id}`).expect(403);
      await api(B, B).get(`/finance/documents/${doc.body.id}`).expect(404);
      await api(bm).delete(`/finance/documents/${doc.body.id}`).expect(204);
      await api(deleter).delete(`/finance/invoices/${inv.id}`).expect(204);
    });
  });

  // -------------------------------------------------------------------------
  describe('kalemler, fiyat geçmişi ve dışa aktarma', () => {
    it('kalem listesi önceki alıma göre fiyat değişimini gösterir; tedarikçiler karşılaştırılır', async () => {
      const first = await create(purchase({ documentDate: D5, lines: [line('Domates', 10, 3_000, 1)] }));
      await approve(first.id);
      const second = await create(purchase({ documentDate: D1, lines: [line('domates', 5, 3_600, 1)] }));
      await approve(second.id);
      const other = await create(purchase({ partyId: supplier2Id, documentDate: D2, lines: [line('Domates', 8, 2_500, 1)] }));
      await approve(other.id);
      const draft = await create(purchase({ documentDate: D0, lines: [line('Domates', 1, 9_999, 1)] }));

      const list = await api(bm).get('/finance/invoice-lines').query({ q: 'domates' }).expect(200);
      expect(list.body.items.map((l: any) => [l.documentDate, l.partyId, l.unitNet, l.previousUnitNet, l.changePct])).toEqual([
        [D1, supplierId, 3_600, 3_000, 20],
        [D2, supplier2Id, 2_500, null, null],
        [D5, supplierId, 3_000, null, null],
      ]);
      expect(list.body.totals).toEqual({ count: 3, base: 30_000 + 18_000 + 20_000, vat: 300 + 180 + 200, total: 68_680 });
      expect((await api(A).get('/finance/invoice-lines').query({ partyId: supplier2Id }).expect(200)).body.items).toHaveLength(1);
      expect((await api(A).get('/finance/invoice-lines').query({ vatRate: 1, from: D2, to: D0 }).expect(200)).body.items.map((l: any) => l.productName).sort()).toEqual(['Domates', 'Süt', 'Süt', 'Süt', 'domates']); // irsaliye kalemi de listede görünür

      const hist = await api(A).get('/finance/invoice-lines/price-history').query({ productName: 'DOMATES' }).expect(200);
      expect(hist.body.cheapest).toBe('Hal Mehmet');
      expect(hist.body.suppliers.map((s: any) => [s.partyName, s.lastPrice, s.previousPrice, s.changePct, s.minPrice, s.maxPrice, s.count])).toEqual([
        ['Hal Mehmet', 2_500, null, null, 2_500, 2_500, 1],
        ['Toptancı Ahmet', 3_600, 3_000, 20, 3_000, 3_600, 2],
      ]);
      const hints = await api(bm).get('/finance/invoice-lines/price-hints').query({ partyId: supplierId }).expect(200);
      expect(hints.body.items.find((h: any) => h.productName === 'domates')).toMatchObject({ unitNet: 3_600, previousUnitNet: 3_000, vatRate: 1, date: D1 });
      expect((await api(bm).get('/finance/invoice-lines/product-names').query({ businessId: A.businessId }).expect(200)).body.items).toEqual(expect.arrayContaining(['Domates', 'Süt']));
      await api(A).delete(`/finance/invoices/${draft.id}`).expect(204);
    });

    it('fatura listesi, kalemler, KDV raporu ve ekstre dışa aktarılır; her biri denetim kaydına düşer', async () => {
      const inv = await api(A).get('/finance/invoices/export').query({ format: 'csv', kind: 'PURCHASE', status: 'APPROVED' }).expect(200);
      expect(inv.headers['content-disposition']).toContain('faturalar.csv');
      expect(inv.text).toContain('Toptancı Ahmet');
      expect(inv.text).not.toContain('SF-1');
      const lines = await api(A).get('/finance/invoice-lines/export').query({ format: 'csv', q: 'domates' }).expect(200);
      expect(lines.text.split('\r\n').filter(Boolean)).toHaveLength(4);
      const vat = await api(A).get('/finance/vat-report/export').query({ side: 'SUPPLIER', format: 'csv', from: D10, to: D0 }).expect(200);
      expect(vat.text).toContain('Matrah %1 (TL)');
      expect(vat.text).toContain('Toplam');
      const st = await api(A).get(`/finance/parties/${supplierId}/statement/export`).query({ format: 'csv', from: D2, to: D0 }).expect(200);
      expect(st.text).toContain('Devreden bakiye');
      expect(st.headers['content-disposition']).toContain('cari-ekstre-toptanci-ahmet');
      await api(kmgr).get('/finance/vat-report/export').query({ side: 'SUPPLIER', format: 'csv', businessId: A.businessId }).expect(200);
      await api(bm).get('/finance/vat-report').query({ side: 'SUPPLIER' }).expect(200);
      await api(sl()).get('/finance/vat-report').query({ side: 'SUPPLIER' }).expect(403);
      const logs = await auditActions('report.exported');
      expect(logs.map((l) => l.entityId)).toEqual(expect.arrayContaining(['ledger-parties', 'ledger-invoices', 'ledger-invoice-lines', 'ledger-vat', 'ledger-statement']));
    });

    it('kalem dışa aktarma: Excel gerçek dosyadır; ekran 1.000, dosya en çok 20.000 satır verir', async () => {
      const inv = await create(purchase({ lines: [line('Sınır Kalemi', 1, 100)] }));
      await approve(inv.id);
      const file = async (format: string, q: string) => {
        const r = await api(A).get('/finance/invoice-lines/export').query({ format, q }).buffer(true).parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }).expect(200);
        return { headers: r.headers, body: r.body as Buffer };
      };
      const xlsx = await file('xlsx', 'Sınır Kalemi');
      expect(xlsx.headers['content-disposition']).toContain('fatura-kalemleri.xlsx');
      // Dosya sıkıştırılmadan yazılır; hücreler doğrudan okunur (tutar sayı olarak).
      const sheet = xlsx.body.toString('utf8');
      expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');
      for (const cell of ['Toplam (TL)', 'Sınır Kalemi', '<v>1.2</v>']) expect(sheet).toContain(cell);

      // Aynı faturaya 20.004 satır daha: toplam 20.005.
      await db.query(
        `INSERT INTO ledger_invoice_lines (id, account_id, invoice_id, sort_order, product_name, quantity, unit, unit_price, vat_rate, gross, net, base, vat, total)
         SELECT gen_random_uuid(), account_id, invoice_id, n, product_name, quantity, unit, unit_price, vat_rate, gross, net, base, vat, total
           FROM ledger_invoice_lines, generate_series(1, 20004) n WHERE invoice_id = $1`,
        [inv.id],
      );
      try {
        const list = (await api(A).get('/finance/invoice-lines').query({ q: 'Sınır Kalemi' }).expect(200)).body;
        expect([list.items.length, list.truncated, list.totals.count, list.totals.total]).toEqual([1_000, true, 20_005, 20_005 * 120]);
        // Kesilen dosya bunu hem başlıkta hem son satırında söyler; tam dosya söylemez.
        const warning = 'Süzgece uyan 20000 kalemden fazlası var; yalnız en yeni 20000 kalem alındı. Tarih aralığını daraltın.';
        const cut = await file('csv', 'Sınır Kalemi');
        const csv = cut.body.toString().split('\r\n').filter(Boolean);
        expect(csv).toHaveLength(1 + 20_000 + 1);
        expect(csv[20_001]).toBe(`"${warning}"`);
        expect(cut.headers['x-truncated']).toBe('true');
        // Aynı sorgu art arda da hızlı kalır (hazır plan 5. çalıştırmadan sonra değişebilir).
        for (let i = 0; i < 7; i++) await api(A).get('/finance/invoice-lines').query({ q: 'Sınır Kalemi' }).expect(200);
        const cutXlsx = await file('xlsx', 'Sınır Kalemi');
        expect(cutXlsx.body.toString('utf8')).toContain(warning);
        expect(cutXlsx.headers['x-truncated']).toBe('true');
        expect(xlsx.headers['x-truncated']).toBeUndefined();
        expect(sheet).not.toContain('Süzgece uyan');
      } finally {
        await db.query('DELETE FROM ledger_invoice_lines WHERE invoice_id = $1 AND sort_order > 0', [inv.id]);
      }
    });

    it('kalemler binlerce ayrı faturadan gelince de liste ve dosya açılır; önceki fiyat bulunur', async () => {
      const inv = await create(purchase({ lines: [line('Çok Faturalı Işık', 1, 100)] }));
      await approve(inv.id);
      const clones = "document_no LIKE 'COK-%' AND account_id = $1";
      await db.query(
        `INSERT INTO ledger_invoices SELECT (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid(), 'document_no', 'COK-' || n, 'document_date', i.document_date - n))).*
           FROM ledger_invoices i, generate_series(1, 8000) n WHERE i.id = $1`,
        [inv.id],
      );
      await db.query(
        `INSERT INTO ledger_invoice_lines SELECT (jsonb_populate_record(l, jsonb_build_object('id', gen_random_uuid(), 'invoice_id', i.id, 'product_name', 'ÇOK FATURALI IŞIK', 'net', 80))).*
           FROM ledger_invoice_lines l, ledger_invoices i WHERE l.invoice_id = $2 AND i.${clones.replace('AND account_id', 'AND i.account_id')}`,
        [A.accountId, inv.id],
      );
      // Gerçekte bu belgeler yıllar içinde birikir; istatistik o arada kendiliğinden güncellenir.
      await db.query('ANALYZE ledger_invoices, ledger_invoice_lines');
      try {
        const list = (await api(A).get('/finance/invoice-lines').query({ q: 'Faturalı' }).expect(200)).body;
        expect(list.totals.count).toBe(8_001);
        // Küçük harfle yazınca da hem "Işık" hem "IŞIK" bulunur; sonuç veritabanının dil kuralına bağlı değildir.
        expect((await api(A).get('/finance/invoice-lines').query({ q: 'faturalı ışık' }).expect(200)).body.totals.count).toBe(8_001);
        expect(list.items[0]).toMatchObject({ unitNet: 100, previousUnitNet: 80, changePct: 25 });
        expect(list.items[0].previousDate < list.items[0].documentDate).toBe(true);
        const csv = await api(A).get('/finance/invoice-lines/export').query({ format: 'csv', q: 'Faturalı' }).expect(200);
        expect(csv.text.trim().split('\r\n')).toHaveLength(8_002);
        expect(csv.headers['x-truncated']).toBeUndefined();
      } finally {
        await db.query(`DELETE FROM ledger_invoices WHERE ${clones}`, [A.accountId]);
      }
    });

    it('KDV raporu aya ve orana göre toplar; süzgeç verilmezse içinde bulunulan ayı getirir', async () => {
      const vat = await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER', from: istDay(400), to: D0 }).expect(200);
      expect(vat.body.totals.base).toBe(vat.body.rows.reduce((a: number, r: any) => a + r.base, 0));
      expect(vat.body.totals.vat).toBe(vat.body.byMonth.reduce((a: number, m: any) => a + m.vat, 0));
      expect(vat.body.totals.byRate.reduce((a: number, b: any) => a + b.vat, 0)).toBe(vat.body.totals.vat);
      const def = await api(A).get('/finance/vat-report').query({ side: 'SUPPLIER' }).expect(200);
      expect(def.body).toMatchObject({ from: `${D0.slice(0, 7)}-01`, to: D0 });
    });

    it('hesap verisi dışa aktarımında cari ve fatura kayıtları yer alır', async () => {
      const exp = await api(A).get('/account/export').expect(200);
      const ledger = exp.body.finance.ledger;
      expect(ledger.parties.map((p: any) => p.name)).toEqual(expect.arrayContaining(['Toptancı Ahmet', 'Hal Mehmet', 'Kurumsal Müşteri A.Ş.']));
      expect(ledger.invoices.length).toBeGreaterThan(5);
      expect(ledger.invoices.find((i: any) => i.documentNo === 'SF-1').lines).toHaveLength(1);
      expect(ledger.tags.map((t: any) => t.name)).toEqual(expect.arrayContaining(['Hammadde', 'Kurumsal satış']));
      expect(ledger.vatGroups.length).toBe(5);
      expect(ledger.allocations.length).toBeGreaterThan(0);
      expect(ledger.tagLinks.length).toBeGreaterThan(0);
    });
  });

  // Yalnızca kasa kapanışı giren vardiya sorumlusu: cari ve fatura uçlarına giremez.
  let slPerson: Person | null = null;
  const sl = () => slPerson as Person;
  beforeAll(async () => {
    slPerson = await invite({ name: 'Vardiya Sorumlusu' }, [{ branchId: A.branchId }], 'Sorumlu Merkez');
  });
});
