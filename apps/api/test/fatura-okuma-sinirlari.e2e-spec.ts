/** Fatura eşleme ve okuma: taşan tutar, metindeki döviz, eski siparişe bağ, dosya alınırken değişen belge. */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('fatura eşleme ve okuma sınırları', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let depo: string;
  let un: string;
  let kg: string;
  let supplier: string;
  let no = 0;
  const { api } = posKit(() => app, () => A);
  const { race } = raceKit(() => db, () => holder);
  const invoice = async (extra: object = {}, line: object = {}) => {
    no += 1;
    return (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `SNR2027${String(no).padStart(9, '0')}`, documentDate: today(), stockWarehouseId: depo, lines: [{ productName: 'Un çuval', quantity: 5, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId: un, stockUnitId: kg, ...line }], ...extra }).expect(201)).body;
  };
  const approve = (id: string) => api(A).post(`/finance/invoices/${id}/approve`).send({ acknowledgePriceDeviation: true });
  const order = async () => {
    const o = (await api(A).post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 5, unitPrice: 1_000 }] }).expect(201)).body;
    return (await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201)).body;
  };
  const readText = async (text: string | Buffer) => {
    const id = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', Buffer.from(text), 'f.csv').expect(201)).body.id;
    for (let i = 0; i < 50; i++) {
      const b = (await api(A).get(`/finance/invoice-reader/batches/${id}`).expect(200)).body;
      if (!b.busy) return b.items[0];
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Parti okunmadı.');
  };
  const confirm = (id: string, extra: object = {}) => api(A).post(`/finance/invoice-reader/batches/items/${id}/confirm`).send({ branchId: A.branchId, partyId: supplier, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    A = await signup(app, 'Sınır');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items[0].id;
    const categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId: kg }).expect(201)).body.id;
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen', isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  it('kurla ya da belgeden gelen taşan tutar 500 vermez, belge yeniden denenebilir', async () => {
    const usd = await readText(`Fatura No;TAS-1\nTarih;${today()}\nPara birimi;USD\nÜrün;Miktar;Birim;Birim Fiyat;KDV\nMakine;2;Adet;9000,00;20\n`);
    expect(usd).toMatchObject({ status: 'READ', currencyMismatch: true });
    expect((await confirm(usd.id, { exchangeRate: 100_000 })).status).toBe(400);
    expect((await confirm(usd.id, { exchangeRate: 40 })).status).toBe(200);
    const big = await readText(`Fatura No;TAS-2\nTarih;${today()}\nÜrün;Miktar;Birim;Birim Fiyat;KDV\nMakine;99999999999;Adet;40000000,00;20\n`);
    if (big.status === 'READ') expect((await confirm(big.id)).status).toBe(400);
    else expect(big).toMatchObject({ status: 'FAILED', error: expect.any(String) });
  });

  it('UTF-16 metindeki boş karakter partiyi düşürmez', async () => {
    const text = `Fatura No;NUL-1\u0000\nTarih;${today()}\nÜrün;Miktar;Birim;Birim Fiyat;KDV\nUn\u0000;2;Kg;12,50;1\n`;
    const item = await readText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
    expect(item).toMatchObject({ status: 'READ', documentNo: 'NUL-1' });
  });

  it('metindeki döviz işareti TL sayılmaz: karar istenir', async () => {
    const item = await readText(`Fatura No;DVZ-1\nTarih;${today()}\nÜrün;Miktar;Birim;Birim Fiyat;KDV\nFiltre;2;Adet;12,50 USD;20\n`);
    expect(item).toMatchObject({ currency: 'USD', currencyMismatch: true });
    expect((await confirm(item.id).expect(409)).body.code).toBe('CURRENCY_MISMATCH');
  });

  it('işletme TL dışı para kullanıyorsa: para birimi yazmayan metin aktarılır', async () => {
    await db.query(`UPDATE businesses SET currency = 'EUR' WHERE id = $1`, [A.businessId]);
    try {
      const plain = await readText(`Fatura No;EUR-1\nTarih;${today()}\nÜrün;Miktar;Birim;Birim Fiyat;KDV\nFiltre;2;Adet;12,50;20\n`);
      expect(plain).toMatchObject({ currency: null, currencyMismatch: false });
      await confirm(plain.id).expect(200);
    } finally {
      await db.query(`UPDATE businesses SET currency = 'TRY' WHERE id = $1`, [A.businessId]);
    }
  });

  it('aynı satır kuralını aynı anda başka bir onay öğrenirse onay düşmez', async () => {
    const inv = await invoice({}, { productName: 'Yarış unu' });
    const other = await invoice({}, { productName: 'Yarış unu 2' });
    await approve(other.id).expect(200);
    const r = await race(
      {
        sql: `INSERT INTO invoice_line_matches SELECT r.* FROM invoice_line_matches m, jsonb_populate_record(NULL::invoice_line_matches, to_jsonb(m) || jsonb_build_object('id', gen_random_uuid(), 'line_text', 'Yarış unu', 'text_key', left(m.text_key, -2))) r WHERE m.business_id = $1 AND m.line_text = 'Yarış unu 2'`,
        params: [A.businessId],
      },
      () => approve(inv.id),
    );
    expect(codes(r)).toEqual([200]);
    const n = await db.query(`SELECT count(*)::int AS n FROM invoice_line_matches WHERE business_id = $1 AND line_text = 'Yarış unu'`, [A.businessId]);
    expect(n.rows[0].n).toBe(1);
  });

  it('bağlı sipariş son 100 siparişten eskiyse de bağ görünür ve düzenlenir', async () => {
    const o = await order();
    const inv = await invoice();
    await api(A).put(`/purchasing/invoices/${inv.id}/links`).send({ links: [{ invoiceLineId: inv.lines[0].id, orderLineId: o.lines[0].id, quantity: 5 }] }).expect(200);
    await db.query(`UPDATE purchase_orders SET order_date = order_date - 400 WHERE id = $1`, [o.id]);
    // Araya giren 100 yeni sipariş, aynı satırlarla.
    await db.query(
      `WITH n AS (SELECT gen_random_uuid() AS id, g FROM generate_series(1, 100) g),
        o AS (INSERT INTO purchase_orders SELECT r.* FROM purchase_orders s, n, jsonb_populate_record(NULL::purchase_orders, to_jsonb(s) || jsonb_build_object('id', n.id, 'number', 90000 + n.g, 'order_date', s.order_date + 300)) r WHERE s.id = $1)
       INSERT INTO purchase_order_lines SELECT r.* FROM purchase_order_lines s, n, jsonb_populate_record(NULL::purchase_order_lines, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'order_id', n.id)) r WHERE s.order_id = $1`,
      [o.id],
    );
    const v = (await api(A).get(`/purchasing/invoices/${inv.id}/links`).expect(200)).body;
    expect(v.hasHiddenLinks).toBe(false);
    expect(v.links[0].orderNo).toBe(o.no);
    expect(v.orders.map((x: any) => x.id)).toContain(o.id);
  });

  it('dosya hazırlanırken onayı kalkıp değişen belge geçti görünmez', async () => {
    const inv = await invoice();
    await approve(inv.id).expect(200);
    // Dosya içeriği okunduktan sonra, işaret yazılmadan önce belge değişir.
    const { buildJournal } = jest.requireActual('../src/accounting/journal');
    const journal = require('../src/accounting/journal');
    const spy = jest.spyOn(journal, 'buildJournal').mockImplementationOnce(async (...a: unknown[]) => {
      const j = await buildJournal(...a);
      await db.query(`UPDATE ledger_invoices SET document_no = 'DEGISTI', decided_at = now() + interval '1 second' WHERE id = $1`, [inv.id]);
      return j;
    });
    const text = (await api(A).get('/accounting/journal/export').query({ businessId: A.businessId, from: today(), to: today() }).buffer(true).expect(200)).text;
    spy.mockRestore();
    expect(text).toContain(inv.documentNo);
    expect((await api(A).get(`/finance/invoices/${inv.id}`).expect(200)).body.accounting.state).toBe('CHANGED');
  });

  it('aralıkta on binlerce işaretli belge varken önizleme ve sayılar gelir', async () => {
    const inv = await invoice({ documentDate: '2025-03-10' });
    await approve(inv.id).expect(200);
    await db.query(
      `INSERT INTO ledger_invoices SELECT r.* FROM ledger_invoices s, generate_series(1, 33000) g, jsonb_populate_record(NULL::ledger_invoices, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'document_no', 'COK' || g)) r WHERE s.id = $1`,
      [inv.id],
    );
    // Önceki test dosyası tabloyu boşalttıysa eski istatistikle işaretlerin bağ denetimi ve sayım birer dakika sürüyor: her yazımdan sonra tazelenir.
    await db.query('ANALYZE ledger_invoices');
    await db.query(
      `INSERT INTO ledger_invoice_exports SELECT gen_random_uuid(), account_id, business_id, id, $2, 'GENEL', 'x', decided_at, now(), NULL, 'Deneme' FROM ledger_invoices WHERE account_id = $1 AND document_no LIKE 'COK%'`,
      [A.accountId, A.businessId],
    );
    await db.query('ANALYZE ledger_invoice_exports');
    const j = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: '2025-03-10', to: '2025-03-10' }).expect(200)).body;
    expect(j).toMatchObject({ truncated: true, exportCounts: { none: 1, exported: 33_000, changed: 0, removed: 0 }, removedDocuments: [] });
  });
});
