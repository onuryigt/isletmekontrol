/**
 * Muhasebe dosyasına giren belge işaretlenir; geçmeyenler süzülür, sonradan
 * değişen yeniden aktarılmalı görünür. Aynı fatura iki yeni dosyaya girmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('muhasebeye geçen belge', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let supplier: string;
  let no = 0;
  const { api, invite } = posKit(() => app, () => A);
  const invoice = async (unitPrice = 10_000, approve = true) => {
    no += 1;
    const inv = (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `MUH2027${String(no).padStart(9, '0')}`, documentDate: today(), lines: [{ productName: 'Peçete', quantity: 1, unit: 'Koli', unitPrice, vatRate: 20 }] }).expect(201)).body;
    if (approve) await api(A).post(`/finance/invoices/${inv.id}/approve`).expect(200);
    return { id: inv.id as string, documentNo: inv.documentNo as string };
  };
  const range = (extra: object = {}) => ({ businessId: A.businessId, from: today(), to: today(), ...extra });
  const file = async (extra: object = {}) => (await api(A).get('/accounting/journal/export').query(range(extra)).buffer(true).expect(200)).text;
  const list = async (accounting: string) => (await api(A).get('/finance/invoices').query({ accounting }).expect(200)).body.items.map((i: any) => i.id);
  const state = async (id: string) => (await api(A).get(`/finance/invoices/${id}`).expect(200)).body.accounting;
  const unapprove = (id: string) => api(A).post(`/finance/invoices/${id}/unapprove`).send({ reason: 'Düzeltme' }).expect(200);
  const approve = (id: string) => api(A).post(`/finance/invoices/${id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Muhasebe İşareti');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Ambalajcı', isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('dosyaya giren işaretlenir; yeni dosyaya bir daha girmez; değişen yeniden girer', async () => {
    const [a, b] = [await invoice(), await invoice()];
    const draft = await invoice(10_000, false);
    expect((await state(a.id)).state).toBe('NONE');
    expect(await list('NONE')).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(await list('NONE')).not.toContain(draft.id);
    // Önizleme ve `mark=false` işaretlemez.
    await api(A).get('/accounting/journal').query(range()).expect(200);
    expect(await file({ mark: 'false' })).toContain(a.documentNo);
    expect((await state(a.id)).state).toBe('NONE');
    // Bugünkü ekranın isteği de işaretler.
    expect(await file()).toContain(a.documentNo);
    expect(await state(a.id)).toMatchObject({ state: 'EXPORTED', layout: 'GENEL', exportedAt: expect.any(String) });
    expect(await list('EXPORTED')).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(await list('NONE')).toEqual([]);
    const c = await invoice();
    const fresh = await file({ documents: 'NEW' });
    expect(fresh).toContain(c.documentNo);
    expect(fresh).not.toContain(a.documentNo);
    expect(await file({ documents: 'NEW' })).not.toContain(c.documentNo);

    // Onay kalkıp aynı içerikle geri verilince geçmiş sayılmaya devam eder.
    await unapprove(a.id);
    expect((await state(a.id)).state).toBe('REMOVED');
    const preview = (await api(A).get('/accounting/journal').query(range()).expect(200)).body;
    expect(preview.exportCounts).toEqual({ none: 0, exported: 2, changed: 0, removed: 1 });
    expect(preview.removedDocuments).toEqual([expect.objectContaining({ id: a.id, documentNo: a.documentNo, deleted: false })]);
    await approve(a.id);
    expect((await state(a.id)).state).toBe('EXPORTED');
    // Tutar değişince yeniden aktarılmalı.
    await unapprove(a.id);
    await api(A).patch(`/finance/invoices/${a.id}`).send({ lines: [{ productName: 'Peçete', quantity: 2, unit: 'Koli', unitPrice: 10_000, vatRate: 20 }] }).expect(200);
    await approve(a.id);
    expect((await state(a.id)).state).toBe('CHANGED');
    expect(await list('CHANGED')).toEqual([a.id]);
    expect(await list('EXPORTED')).not.toContain(a.id);
    const again = await file({ documents: 'NEW' });
    expect(again).toContain(a.documentNo);
    expect(again).not.toContain(b.documentNo);
    expect((await state(a.id)).state).toBe('EXPORTED');
  });

  it('aynı anda istenen iki yeni dosya aynı faturayı paylaşmaz; eski dosya yeniden alınır; işaret gerekçeyle kalkar', async () => {
    const x = await invoice();
    const texts = await Promise.all([file({ documents: 'NEW' }), file({ documents: 'NEW' })]);
    expect(texts.filter((t) => t.includes(x.documentNo))).toHaveLength(1);
    const batches = (await api(A).get('/accounting/journal/batches').query({ businessId: A.businessId }).expect(200)).body;
    const mine = (await state(x.id)).batchId;
    expect(batches).toMatchObject({ canUnmark: true });
    expect(batches.items.find((i: any) => i.batchId === mine)).toMatchObject({ documentCount: 1, layout: 'GENEL', from: today(), to: today() });
    expect(await file({ batchId: mine })).toContain(x.documentNo);
    expect((await state(x.id)).batchId).toBe(mine);
    await api(A).post('/accounting/journal/unmark').send({ businessId: A.businessId, invoiceIds: [x.id] }).expect(400);
    await api(A).post('/accounting/journal/unmark').send({ businessId: A.businessId, invoiceIds: [x.id], reason: 'Yanlış dosya' }).expect(200);
    expect(await list('NONE')).toEqual([x.id]);
  });

  it('yetki: izinsiz kişi, görüntüleyen ve başka işletme', async () => {
    const x = await invoice();
    await file();
    const role = (name: string, permissions: string[]) => api(A).post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'BUSINESS' })) }).expect(201);
    await role('Boş', []);
    await role('Görür', ['FINANCE_VIEW']);
    const none = await invite('Boş', [{ businessId: A.businessId }], 'Boş');
    const viewer = await invite('Görür', [{ businessId: A.businessId }], 'Görür');
    const B = await signup(app, 'Muhasebe Yabancı');
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const body = { businessId: A.businessId, invoiceIds: [x.id], reason: 'Deneme' };
    const q = { businessId: A.businessId };
    await api(none).get('/accounting/journal/batches').query(q).expect(403);
    await api(viewer).get('/accounting/journal/batches').query(q).expect(200).expect((r) => expect(r.body.canUnmark).toBe(false));
    await api(viewer).post('/accounting/journal/unmark').send(body).expect(403);
    await api(B, B).get('/accounting/journal/batches').query(q).expect(404);
    expect([403, 404]).toContain((await api(B, B).post('/accounting/journal/unmark').send(body)).status);
    expect([403, 404]).toContain((await api(B, B).post('/accounting/journal/unmark').send({ ...body, businessId: B.businessId })).status);
    expect((await state(x.id)).state).toBe('EXPORTED');
    const rls = await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'ledger_invoice_exports'`);
    expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it('geçtikten sonra değişen 33 bin belge varken de süzgeç, vade süzgeci ve dosya açılır', async () => {
    const N = 33_000;
    const big = await signup(app, 'Çok Belgeli');
    await api(big, big).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const cari = (await api(big, big).post('/finance/parties').send({ businessId: big.businessId, name: 'Toptancı', isSupplier: true }).expect(201)).body.id;
    // Son üç belge aktarıldığı gibi durur; kalanı sonradan yeniden onaylanmıştır. Bir belge hiç aktarılmadı.
    await db.query(`INSERT INTO ledger_invoices (id, account_id, business_id, branch_id, kind, party_type, party_id, document_no, document_date, due_date, status, grand_total, vat_total, decided_at, created_by_name, created_at, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 'PURCHASE', 'SUPPLIER', $4, 'B' || n, '2026-05-01'::date + n / 1000, '2026-06-01', 'APPROVED', 120, 20, '2026-05-02', 'Test', '2026-05-01'::timestamp + n * interval '1 second', now() FROM generate_series(0, $5::int + 3) n`, [big.accountId, big.businessId, big.branchId, cari, N]);
    await db.query(`INSERT INTO ledger_invoice_exports (id, account_id, business_id, invoice_id, batch_id, layout, fingerprint, approved_at, exported_at, exported_by_name)
      SELECT gen_random_uuid(), account_id, business_id, id, gen_random_uuid(), 'GENEL', 'x', CASE WHEN substring(document_no from 2)::int > $2 THEN decided_at ELSE '2026-05-01' END, now(), 'Test'
      FROM ledger_invoices WHERE account_id = $1 AND document_no <> 'B0'`, [big.accountId, N]);
    // Topluca yazılan tablonun istatistiği tazelenir: otomatik tazeleme yüklü makinede sorgudan sonraya kalabilir.
    await db.query('ANALYZE ledger_invoices, ledger_invoice_exports');
    const read = async (q: object) => (await api(big, big).get('/finance/invoices').query(q).expect(200)).body;
    const nos = (body: any) => body.items.map((i: any) => i.documentNo);

    const same = await read({ accounting: 'EXPORTED' });
    expect(nos(same)).toEqual([N + 3, N + 2, N + 1].map((n) => `B${n}`));
    expect(same.totals).toMatchObject({ count: 3, byKind: [{ kind: 'PURCHASE', count: 3, amount: 360, vat: 60 }] });
    expect(same.truncated).toBe(false);
    const changed = await read({ accounting: 'CHANGED', sort: 'date', dir: 'asc' });
    expect(changed.items).toHaveLength(1_000);
    expect(nos(changed).slice(0, 2)).toEqual(['B1', 'B2']);
    expect(changed).toMatchObject({ truncated: true, totals: { count: N, byKind: [{ count: N, amount: N * 120, vat: N * 20 }] } });
    expect(nos(await read({ accounting: 'CHANGED', q: `B${N}` }))).toEqual([`B${N}`]);
    expect(nos(await read({ accounting: 'EXPORTED', due: 'OPEN' })).sort()).toEqual([N + 1, N + 2, N + 3].map((n) => `B${n}`));
    // Etiket süzgeci de aynı sınıra takılırdı: etiket çoğu belgenin kaleminde, ilk ikisinin kendisinde.
    const tag = (await api(big, big).post('/finance/tags').send({ businessId: big.businessId, name: 'Hammadde' }).expect(201)).body.id;
    await db.query(`INSERT INTO ledger_invoice_lines (id, account_id, invoice_id, product_name, quantity, unit, unit_price, vat_rate, gross, net, base, vat, total)
      SELECT gen_random_uuid(), account_id, id, 'Un', 1, 'Adet', 100, 20, 100, 100, 100, 20, 120 FROM ledger_invoices WHERE account_id = $1 AND substring(document_no from 2)::int BETWEEN 2 AND $2`, [big.accountId, N]);
    await db.query(`INSERT INTO ledger_tag_links (id, account_id, tag_id, owner_type, owner_id)
      SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'INVOICE_LINE'::"LedgerTagOwner", id FROM ledger_invoice_lines WHERE account_id = $1
      UNION ALL SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'INVOICE'::"LedgerTagOwner", id FROM ledger_invoices WHERE account_id = $1 AND document_no IN ('B0', 'B1')`, [big.accountId, tag]);
    await db.query('ANALYZE ledger_invoice_lines, ledger_tag_links');
    const tagged = await read({ tagId: tag, dir: 'asc' });
    expect(nos(tagged).slice(0, 2)).toEqual(['B0', 'B1']);
    expect(tagged.totals).toMatchObject({ count: N + 1, byKind: [{ amount: (N + 1) * 120 }] });
    expect((await read({ tagId: tag, accounting: 'CHANGED' })).totals.count).toBe(N);
    expect(nos(await read({ tagId: tag, accounting: 'NONE' }))).toEqual(['B0']);

    // Dosya en çok 20.000 satırdır; süzgeçsiz dosya da 16 bin belgeden sonra 500 veriyordu.
    const csv = (await api(big, big).get('/finance/invoices/export').query({ format: 'csv', dir: 'asc' }).expect(200)).text.trim().split(/\r?\n/);
    expect([csv.length, csv.findIndex((l) => l.includes('B19999;'))]).toEqual([20_001, 20_000]);
    await db.query('DELETE FROM ledger_invoices WHERE account_id = $1', [big.accountId]);
  });
});
