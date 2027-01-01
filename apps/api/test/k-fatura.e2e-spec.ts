/**
 * Kapanış turu (k-fatura): toplu fatura okuma (parti, sıra, yeniden okuma,
 * eşleşme onayı, mükerrer uyarısı), gelen e-Fatura kutusunun Excel/CSV
 * dökümü, yevmiyenin SAP düzeni ve mutabakat mektubunun e-postayla
 * gönderilip karşı tarafça bağlantıdan cevaplanması.
 *
 * Belge okuyucu deneme sürücüsüyle (fake), posta bellekteki sahte sürücüyle
 * çalışır; dış servis çağrılmaz.
 */
import { EInvoiceService } from '../src/finance/e-belge/einvoice.service';
import { InvoiceBatchService } from '../src/finance/e-belge/invoice-batch.service';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { vknCheckDigit } from '../src/finance/ledger';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 1]);
const PNG2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 2]);

function ubl(o: { no: string; date: string; sender: string; senderName: string; receiver: string; lines: { name: string; qty: number; price: number }[] }) {
  const f = (n: number) => n.toFixed(2);
  let net = 0;
  let tax = 0;
  const lines = o.lines
    .map((l, i) => {
      const total = Math.round(l.qty * l.price * 100) / 100;
      const t = Math.round(total * 20) / 100;
      net += total;
      tax += t;
      return `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="C62">${l.qty}</cbc:InvoicedQuantity>
        <cbc:LineExtensionAmount currencyID="TRY">${f(total)}</cbc:LineExtensionAmount>
        <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${f(t)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">${f(t)}</cbc:TaxAmount><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
        <cac:Item><cbc:Name>${l.name}</cbc:Name></cac:Item>
        <cac:Price><cbc:PriceAmount currencyID="TRY">${f(l.price)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>${o.no}</cbc:ID>
  <cbc:UUID>${crypto.randomUUID()}</cbc:UUID>
  <cbc:IssueDate>${o.date}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${o.sender}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>${o.senderName}</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${o.receiver}</cbc:ID></cac:PartyIdentification>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${f(tax)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">${f(net)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">${f(net)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">${f(net + tax)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">${f(net + tax)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  ${lines}
</Invoice>`;
}

describe('k-fatura: toplu okuma, gelen kutusu dökümü, SAP düzeni, mutabakat e-postası', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string };
  const mail = new MemoryMailSender();
  const env = { reader: process.env.INVOICE_READER_DRIVER };
  const ownVkn = vkn();
  const halVkn = vkn();
  const D2 = istDay(2);
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const pub = () => request(app.getHttpServer());

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kfatura'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }

  /** Parti okunana dek bekler (deneme okuyucusu anında döner). */
  async function settled(batchId: string) {
    for (let i = 0; i < 50; i++) {
      const b = (await api(A).get(`/finance/invoice-reader/batches/${batchId}`).expect(200)).body;
      if (!b.busy) return b;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Parti okunmadı.');
  }

  beforeAll(async () => {
    process.env.INVOICE_READER_DRIVER = 'fake';
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Fatura Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).patch(`/businesses/${A.businessId}`).send({ taxNumber: ownVkn }).expect(200);
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    if (env.reader === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = env.reader;
  });

  // -------------------------------------------------------------------------
  describe('toplu fatura okuma', () => {
    let batchId: string;
    let items: any[];

    it('çok dosya yükler, sırayla okur; okunamayan dosya kayıtta kalır', async () => {
      const xml = Buffer.from(ubl({ no: 'HAL2027000000001', date: D2, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, lines: [{ name: 'Patates', qty: 3, price: 20 }] }));
      const res = await api(A)
        .post('/finance/invoice-reader/batches')
        .query({ businessId: A.businessId, name: 'Pazartesi faturaları' })
        .attach('files', PNG, 'fis-1.png')
        .attach('files', xml, 'hal.xml')
        .attach('files', Buffer.from('merhaba'), 'not.txt')
        .expect(201);
      batchId = res.body.id;
      expect(res.body.name).toBe('Pazartesi faturaları');
      const b = await settled(batchId);
      items = b.items;
      expect(items.map((i: any) => [i.fileName, i.status])).toEqual([
        ['fis-1.png', 'READ'],
        ['hal.xml', 'READ'],
        ['not.txt', 'FAILED'],
      ]);
      expect(items[0]).toMatchObject({ via: 'READER', lineCount: 2, documentNo: 'OKU2027000000001' });
      expect(items[1]).toMatchObject({ via: 'XML', supplierTaxId: halVkn, documentNo: 'HAL2027000000001', draftTotal: 7_200, expectedTotal: 7_200, totalGap: 0 });
      expect(items[2].error).toMatch(/fotoğraf/);
      const list = (await api(A).get('/finance/invoice-reader/batches').query({ businessId: A.businessId }).expect(200)).body;
      expect(list.items[0]).toMatchObject({ id: batchId, total: 3, counts: { READ: 2, FAILED: 1 } });
      const file = await api(A).get(`/finance/invoice-reader/batches/items/${items[0].id}/file`).expect(200);
      expect(file.headers['content-type']).toBe('image/png');
    });

    it('sıra değişir; okunamayan türdeki dosya yeniden okunmaz, okunan belge yeniden okunur', async () => {
      const order = [items[1].id, items[0].id, items[2].id];
      const b = (await api(A).post(`/finance/invoice-reader/batches/${batchId}/order`).send({ itemIds: order }).expect(200)).body;
      expect(b.items.map((i: any) => i.id)).toEqual(order);
      await api(A).post(`/finance/invoice-reader/batches/${batchId}/order`).send({ itemIds: order.slice(0, 2) }).expect(400);
      await api(A).post(`/finance/invoice-reader/batches/items/${items[2].id}/reread`).expect(409);
      await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/reread`).expect(200);
      const after = await settled(batchId);
      expect(after.items.find((i: any) => i.id === items[0].id)).toMatchObject({ status: 'READ', attempts: 2 });
    });

    it('eşleşme ekranı tedarikçiyi ve kalemleri verir; onay taslak alış faturası açar', async () => {
      const png = (await api(A).get(`/finance/invoice-reader/batches/items/${items[0].id}`).expect(200)).body;
      expect(png.lines.map((l: any) => l.productName)).toEqual(['Domates', 'Salatalık']);
      expect(png.supplier).toBeNull();
      // Fotoğrafta VKN yok: tedarikçi seçilmeli; tarih yoksa yazılmalı.
      const noParty = await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/confirm`).send({ branchId: A.branchId, documentDate: D2 }).expect(409);
      expect(noParty.body.code).toBe('SUPPLIER_REQUIRED');
      const party = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Manav Ali', isSupplier: true, isCustomer: false }).expect(201)).body.id;
      const noDate = await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/confirm`).send({ branchId: A.branchId, partyId: party }).expect(400);
      expect(noDate.body.code).toBe('DATE_REQUIRED');
      const ok = (await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/confirm`).send({ branchId: A.branchId, partyId: party, documentDate: D2 }).expect(200)).body;
      const inv = await db.query(`SELECT status, kind, document_no, grand_total FROM ledger_invoices WHERE id = $1`, [ok.invoiceId]);
      expect(inv.rows[0]).toMatchObject({ status: 'DRAFT', kind: 'PURCHASE', document_no: 'OKU2027000000001' });
      expect(ok.batch.items.find((i: any) => i.id === items[0].id)).toMatchObject({ status: 'CONFIRMED', invoiceId: ok.invoiceId });
      await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/confirm`).send({ branchId: A.branchId, partyId: party, documentDate: D2 }).expect(409);
      await api(A).post(`/finance/invoice-reader/batches/items/${items[0].id}/reread`).expect(409);
    });

    it('toplu onay: tedarikçi kartı açılarak aktarır; mükerrer dosya ve atlanan belge nedeniyle döner', async () => {
      // Aynı fotoğraf ikinci partide: olası mükerrer.
      const second = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', PNG, 'yine.png').attach('files', PNG2, 'baska.png').expect(201)).body;
      const b2 = await settled(second.id);
      expect(b2.items[0].duplicate).toMatch(/Aynı dosya/);
      const skipNoParty = (await api(A).post(`/finance/invoice-reader/batches/${second.id}/confirm-all`).send({ branchId: A.branchId }).expect(200)).body;
      expect(skipNoParty.confirmed).toHaveLength(0);
      expect(skipNoParty.skipped.map((s: any) => s.reason)).toEqual([expect.stringMatching(/mükerrer/), expect.stringMatching(/tarih/)]);
      // Atla ve geri al.
      await api(A).post(`/finance/invoice-reader/batches/items/${b2.items[1].id}/dismiss`).send({ dismissed: true }).expect(200);
      const restored = (await api(A).post(`/finance/invoice-reader/batches/items/${b2.items[1].id}/dismiss`).send({ dismissed: false }).expect(200)).body;
      expect(restored.items[1].status).toBe('READ');

      const all = (await api(A).post(`/finance/invoice-reader/batches/${batchId}/confirm-all`).send({ branchId: A.branchId, createParties: true }).expect(200)).body;
      expect(all.confirmed.map((c: any) => c.fileName)).toEqual(['hal.xml']);
      const party = await db.query(`SELECT name FROM ledger_parties WHERE account_id = $1 AND tax_id = $2`, [A.accountId, halVkn]);
      expect(party.rows[0].name).toBe('Hal Sebze Ltd.');
      // Aynı tedarikçi + belge numarası tekrar gelirse uyarı.
      const third = (await api(A)
        .post('/finance/invoice-reader/batches')
        .query({ businessId: A.businessId })
        .attach('files', Buffer.from(ubl({ no: 'HAL2027000000001', date: D2, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, lines: [{ name: 'Soğan', qty: 1, price: 10 }] })), 'tekrar.xml')
        .expect(201)).body;
      const b3 = await settled(third.id);
      expect(b3.items[0].duplicate).toMatch(/zaten kayıtlı/);
    });

    it('okuma durdurulunca sıradakiler okunmaz, kalanlar sonra okunur; partiye 50 belgeye kadar eklenir', async () => {
      const root = '/finance/invoice-reader/batches';
      const reader = app.get(EInvoiceService);
      const real = reader.readDocument.bind(reader);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const spy = jest.spyOn(reader, 'readDocument').mockImplementation(async (...args) => { await gate; return real(...args); });
      const doc = (n: number) => Buffer.from(ubl({ no: `DUR20270000${String(n).padStart(5, '0')}`, date: D2, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, lines: [{ name: 'Biber', qty: 1, price: 10 + n }] }));
      const send = (path: string, from: number, count: number) => {
        const r = api(A).post(path);
        for (let i = from; i < from + count; i++) r.attach('files', doc(i), `d${i}.xml`);
        return r;
      };
      const states = (b: any) => b.items.map((i: any) => i.status).join(' ');
      try {
        const id = (await send(`${root}?businessId=${A.businessId}`, 0, 3).expect(201)).body.id;
        for (let i = 0; i < 50 && !spy.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 50));
        const stopped = (await api(A).post(`${root}/${id}/stop`).expect(200)).body;
        expect(states(stopped)).toBe('READING DISMISSED DISMISSED');
        expect(stopped.stopped).toBe(2);
        await api(staff).post(`${root}/${id}/stop`).expect(403);
        await api(B, B).post(`${root}/${id}/resume`).expect(404);
        release();
        expect(states(await settled(id))).toBe('READ DISMISSED DISMISSED');
        expect(spy).toHaveBeenCalledTimes(1);

        // Tek tek geri alınan da, topluca sürdürülen de yeniden sıraya girer; okunan belge ikinci kez okunmaz.
        await api(A).post(`${root}/items/${stopped.items[1].id}/dismiss`).send({ dismissed: false }).expect(200);
        expect(states(await settled(id))).toBe('READ READ DISMISSED');
        expect((await api(A).post(`${root}/${id}/resume`).send({ model: 'model-c' }).expect(200)).body.stopped).toBe(0);
        expect(states(await settled(id))).toBe('READ READ READ');
        expect(spy.mock.calls.map((c) => c[3])).toEqual([undefined, undefined, 'model-c']);

        const list = (await api(A).get(root).query({ businessId: A.businessId }).expect(200)).body;
        expect([list.maxFiles, list.filesPerRequest]).toEqual([50, 20]);
        await send(`${root}/${id}/files?model=model-d`, 3, 20).expect(200);
        await send(`${root}/${id}/files`, 23, 20).expect(200);
        expect((await send(`${root}/${id}/files`, 43, 8).expect(400)).body.message).toContain('50');
        const full = (await send(`${root}/${id}/files`, 43, 7).expect(200)).body;
        expect(full.items.map((i: any) => i.fileName)).toEqual(Array.from({ length: 50 }, (_, i) => `d${i}.xml`));
        expect(full.name).toMatch(/^50 belge · /);
        expect((await settled(id)).counts).toMatchObject({ READ: 50, FAILED: 0 });
        // Belgeler sırayla okunur: ilk ekleme seçilen modelle, sonrakiler otomatik.
        expect(spy.mock.calls.slice(3).map((c) => c[3])).toEqual([...Array(20).fill('model-d'), ...Array(27).fill(undefined)]);
      } finally {
        release();
        spy.mockRestore();
      }
    });

    it('formdan başlatılan okuma arkada sürer: form almazsa bildirim gider, kaydedilen faturaya bağlanır', async () => {
      const root = '/finance/invoice-reader/batches';
      app.get(InvoiceBatchService).formNoticeDelayMs = 300;
      const reader = app.get(EInvoiceService);
      const real = reader.readDocument.bind(reader);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const spy = jest.spyOn(reader, 'readDocument').mockImplementation(async (...args) => { await gate; return real(...args); });
      const start = (name: string, n: number) => api(A).post(root).query({ businessId: A.businessId, form: '1', model: 'model-a' }).attach('files', Buffer.concat([PNG, Buffer.from([n])]), name);
      const read = async (id: string) => {
        for (let i = 0; i < 100; i++) {
          const r = (await api(A).get(`${root}/items/${id}/form`).expect(200)).body;
          if (r.status !== 'QUEUED' && r.status !== 'READING') return r;
          await new Promise((x) => setTimeout(x, 50));
        }
        throw new Error('Belge okunmadı.');
      };
      const notices = async () => (await db.query(`SELECT title, link FROM notifications WHERE account_id = $1 AND kind = 'FINANCE_INVOICE_BATCH_READ' AND link LIKE '%okunan=%' ORDER BY created_at`, [A.accountId])).rows;
      try {
        expect((await api(A).get('/finance/invoice-reader').expect(200)).body.background).toBe(true);
        const first = (await start('telefon.png', 71).expect(201)).body.items[0];
        // Sayfadan çıkan kişi forma dönünce belgesini görür; başkası görmez.
        const pending = (await api(A).get(`${root}/form-items`).query({ businessId: A.businessId }).expect(200)).body.items;
        expect(pending.map((x: any) => x.id)).toEqual([first.id]);
        await api(staff).get(`${root}/form-items`).query({ businessId: A.businessId }).expect(403);
        await api(B, B).get(`${root}/items/${first.id}/form`).expect(404);
        release();
        const done = await read(first.id);
        expect(done).toMatchObject({ status: 'READ', fileName: 'telefon.png', hasFile: true, model: 'model-a', result: { via: 'READER', businessCurrency: 'TRY', currencyMismatch: false, draft: { documentNo: 'OKU2027000000001' } } });
        expect(done.result.draft.lines).toHaveLength(2);
        expect(spy.mock.calls.at(-1)![3]).toBe('model-a');
        for (let i = 0; i < 40 && !(await notices()).length; i++) await new Promise((r) => setTimeout(r, 100));
        expect(await notices()).toEqual([{ title: 'Fatura okundu: telefon.png', link: `/panel/finans/faturalar/yeni?tur=alis&okunan=${first.id}` }]);

        // Formda bekleyen kişiye ayrıca bildirim gitmez; seçilen modelle yeniden okunur.
        // Süre, yavaş makinede de formun sonucu aldığını bildirmesine yetmeli.
        app.get(InvoiceBatchService).formNoticeDelayMs = 4_000;
        const second = (await start('acik.png', 72).expect(201)).body.items[0];
        await read(second.id);
        await api(A).post(`${root}/items/${second.id}/seen`).expect(200);
        await api(A).post(`${root}/items/${second.id}/reread`).send({ model: 'model-b' }).expect(200);
        expect((await read(second.id)).model).toBe('model-b');
        await api(A).post(`${root}/items/${second.id}/seen`).expect(200);
        expect(spy.mock.calls.at(-1)![3]).toBe('model-b');
        await new Promise((r) => setTimeout(r, 4_500));
        expect(await notices()).toHaveLength(1);

        // Kaydedilen fatura belgeye bağlanır; ikinci fatura bağlanmaz, hatırlatma kalkar.
        const party = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Form Tedarikçi', isSupplier: true }).expect(201)).body.id;
        const save = async (no: string) => (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party, documentNo: no, documentDate: D2, lines: [{ productName: 'Domates', quantity: 1, unit: 'Kg', unitPrice: 4_000, vatRate: 1 }] }).expect(201)).body.id;
        const [i1, i2] = [await save('FRM-1'), await save('FRM-2')];
        await api(A).post(`${root}/items/${second.id}/link`).send({ invoiceId: i1 }).expect(200);
        await api(A).post(`${root}/items/${second.id}/link`).send({ invoiceId: i1 }).expect(200);
        await api(A).post(`${root}/items/${second.id}/link`).send({ invoiceId: i2 }).expect(409);
        await api(B, B).post(`${root}/items/${first.id}/link`).send({ invoiceId: i2 }).expect(404);
        expect((await api(A).get(`${root}/form-items`).query({ businessId: A.businessId }).expect(200)).body.items.map((x: any) => x.id)).toEqual([first.id]);
        await api(A).post(root).query({ businessId: A.businessId, form: '1' }).attach('files', PNG, 'a.png').attach('files', PNG2, 'b.png').expect(400);
      } finally {
        release();
        spy.mockRestore();
      }
    });

    it('yetki ve hesap ayrımı', async () => {
      await api(staff).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', PNG, 'x.png').expect(403);
      await api(staff).get(`/finance/invoice-reader/batches/${batchId}`).expect(403);
      await api(B, B).get(`/finance/invoice-reader/batches/${batchId}`).expect(404);
      await api(B, B).get(`/finance/invoice-reader/batches/items/${items[1].id}`).expect(404);
      const many = api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId });
      for (let i = 0; i < 21; i++) many.attach('files', PNG, `f${i}.png`);
      expect((await many).status).toBeGreaterThanOrEqual(400);
      const rows = await db.query(`SELECT count(*)::int AS n FROM invoice_read_items WHERE account_id = $1`, [B.accountId]);
      expect(rows.rows[0].n).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  describe('gelen e-Fatura kutusu dökümü', () => {
    it('süzgeçle Excel ve CSV verir; CSV belge numarasını ve yanıt son gününü içerir', async () => {
      const xml = ubl({ no: 'GLN2027000000009', date: D2, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, lines: [{ name: 'Elma', qty: 2, price: 15 }] });
      await api(A).post('/finance/e-belge/upload').query({ businessId: A.businessId }).attach('file', Buffer.from(xml), 'g.xml').expect(201);
      const x = await api(A).get('/finance/e-belge/incoming/export').query({ businessId: A.businessId, status: 'ALL' }).buffer(true).expect(200);
      expect(x.headers['content-type']).toContain('spreadsheetml');
      const csv = await api(A).get('/finance/e-belge/incoming/export').query({ businessId: A.businessId, status: 'ALL', format: 'csv' }).expect(200);
      expect(csv.text).toContain('GLN2027000000009');
      expect(csv.text).toContain('Yanıt son günü');
      const none = await api(A).get('/finance/e-belge/incoming/export').query({ businessId: A.businessId, q: 'yok-boyle-bir-sey', format: 'csv' }).expect(200);
      expect(none.text).not.toContain('GLN2027000000009');
      await api(staff).get('/finance/e-belge/incoming/export').query({ businessId: A.businessId }).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('yevmiye SAP düzeni', () => {
    it('SAP düzeninde 40/50 kayıt anahtarı, şirket kodu ve Excel denetim sayfası', async () => {
      const party = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'SAP Toptan', isSupplier: true, isCustomer: false }).expect(201)).body.id;
      const inv = (
        await api(A)
          .post('/finance/invoices')
          .send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: party, documentNo: 'SAP-1', documentDate: D2, lines: [{ productName: 'Un', quantity: 2, unit: 'adet', unitPrice: 5_000, vatRate: 0 }] })
          .expect(201)
      ).body;
      await api(A).post(`/finance/invoices/${inv.id}/approve`).expect(200);
      const q = { businessId: A.businessId, from: istDay(10), to: istDay(0), layout: 'SAP', format: 'csv', companyCode: 'TR01' };
      const csv = await api(A).get('/accounting/journal/export').query(q).expect(200);
      expect(csv.text).toContain('Kayıt anahtarı (BSCHL)');
      expect(csv.text).toContain('TR01');
      expect(csv.text).toMatch(/SAP-1/);
      await api(A).get('/accounting/journal/export').query({ ...q, companyCode: 'ÇOK-UZUN' }).expect(400);
      const x = await api(A).get('/accounting/journal/export').query({ ...q, format: 'xlsx' }).buffer(true).expect(200);
      expect(x.headers['content-type']).toContain('spreadsheetml');
      const journal = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: istDay(10), to: istDay(0) }).expect(200)).body;
      expect(journal.layouts.map((l: any) => l.key)).toContain('SAP');
    });
  });

  // -------------------------------------------------------------------------
  describe('mutabakat mektubunu e-postayla gönderme', () => {
    let roundId: string;
    let letterId: string;
    let token: string;

    it('mektubu gönderir, gönderildi işaretler; toplu gönderimde atlanan cariler nedeniyle döner', async () => {
      const withMail = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Postalı Toptancı', isSupplier: true, isCustomer: false, email: 'muhasebe@postali.example' }).expect(201)).body.id;
      const noMail = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Postasız Toptancı', isSupplier: true, isCustomer: false }).expect(201)).body.id;
      for (const [p, no] of [[withMail, 'M-1'], [noMail, 'M-2']] as const) {
        const inv = (
          await api(A)
            .post('/finance/invoices')
            .send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: p, documentNo: no, documentDate: D2, lines: [{ productName: 'Yağ', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 0 }] })
            .expect(201)
        ).body;
        await api(A).post(`/finance/invoices/${inv.id}/approve`).expect(200);
      }
      const round = (await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: istDay(0), partyIds: [withMail, noMail] }).expect(201)).body;
      roundId = round.id;
      const letter = (round.letters as any[]).find((l) => l.partyId === withMail);
      letterId = letter.id;
      const before = mail.sent.length;
      const res = (await api(A).post(`/finance/statement-letters/${letterId}/email`).send({}).expect(200)).body;
      const after = (res.letters as any[]).find((l) => l.id === letterId);
      expect(after).toMatchObject({ emailedTo: 'muhasebe@postali.example', emailCount: 1 });
      expect(after.sentAt).toBeTruthy();
      const m = mail.sent[before];
      expect(m.to).toBe('muhasebe@postali.example');
      expect(m.subject).toContain('mutabakat');
      // Tur ayarı varsayılan açık: mektubun PDF'i ekte, bağlantı da gövdede.
      expect(round.emailAttachPdf).toBe(true);
      expect(m.attachments).toHaveLength(1);
      expect(m.attachments![0].contentType).toBe('application/pdf');
      expect(m.attachments![0].content.subarray(0, 4).toString()).toBe('%PDF');
      expect(m.text).toContain('ekindedir');
      const link = /\/mutabakat\/([^\s]+)/.exec(m.text)![1];
      token = link;
      await api(staff).post(`/finance/statement-letters/${letterId}/email`).send({}).expect(403);
      const other = (round.letters as any[]).find((l) => l.partyId === noMail).id;
      await api(A).post(`/finance/statement-letters/${other}/email`).send({}).expect(400);
      await api(A).post(`/finance/statement-letters/${other}/email`).send({ to: 'gecersiz' }).expect(400);

      const bulk = (await api(A).post(`/finance/statement-rounds/${roundId}/email`).send({}).expect(200)).body;
      expect(bulk.sent).toHaveLength(0);
      expect(bulk.skipped.map((s: any) => s.reason).sort()).toEqual(['Cari kartında e-posta yok', 'Daha önce gönderildi']);
      const again = (await api(A).post(`/finance/statement-rounds/${roundId}/email`).send({ resend: true }).expect(200)).body;
      expect(again.sent.map((s: any) => s.partyName)).toEqual(['Postalı Toptancı']);
    });

    it('PDF eki tur ayarıyla kapanır; bağlantı yine gider', async () => {
      await api(staff).post(`/finance/statement-rounds/${roundId}/email-settings`).send({ attachPdf: false }).expect(403);
      await api(A).post(`/finance/statement-rounds/${roundId}/email-settings`).send({}).expect(400);
      const off = (await api(A).post(`/finance/statement-rounds/${roundId}/email-settings`).send({ attachPdf: false }).expect(200)).body;
      expect(off.emailAttachPdf).toBe(false);
      const before = mail.sent.length;
      await api(A).post(`/finance/statement-letters/${letterId}/email`).send({}).expect(200);
      const m = mail.sent[before];
      expect(m.attachments ?? []).toHaveLength(0);
      expect(m.text).toContain('/mutabakat/');
      expect(m.text).not.toContain('ekindedir');
      const on = (await api(A).post(`/finance/statement-rounds/${roundId}/email-settings`).send({ attachPdf: true }).expect(200)).body;
      expect(on.emailAttachPdf).toBe(true);
      const log = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'ledger.statement_round_mail_settings'`, [A.accountId]);
      expect(log.rows[0].n).toBe(2);
    });

    it('karşı taraf bağlantıdan mektubu görür, PDF indirir ve cevap verir', async () => {
      const view = (await pub().get(`/public/mutabakat/${token}`).expect(200)).body;
      expect(view).toMatchObject({ partyName: 'Postalı Toptancı', businessName: 'Fatura Kafe', response: 'PENDING', answerable: true });
      const pdf = await pub().get(`/public/mutabakat/${token}/pdf`).buffer(true).expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      await pub().get(`/public/mutabakat/${token.slice(0, -2)}xx`).expect(403);
      await pub().post(`/public/mutabakat/${token}/answer`).send({ response: 'DISAGREED', name: 'Ayşe Muhasebe' }).expect(400);
      const ans = (await pub().post(`/public/mutabakat/${token}/answer`).send({ response: 'DISAGREED', reportedBalance: -5_000, note: 'Bir fatura eksik', name: 'Ayşe Muhasebe' }).expect(200)).body;
      expect(ans).toMatchObject({ response: 'DISAGREED', reportedBalance: -5_000, answerable: true });
      const detail = (await api(A).get(`/finance/statement-rounds/${roundId}`).expect(200)).body;
      const l = (detail.letters as any[]).find((x) => x.id === letterId);
      expect(l).toMatchObject({ response: 'DISAGREED', answeredVia: 'LINK', reportedBalance: -5_000, responseNote: 'Bir fatura eksik' });
      expect(l.responseByName).toContain('Ayşe Muhasebe');
      expect(l.linkOpenedAt).toBeTruthy();
      // Panelden yazılan cevaptan sonra bağlantı cevap almaz.
      await api(A).post(`/finance/statement-letters/${letterId}/response`).send({ response: 'AGREED' }).expect(200);
      await pub().post(`/public/mutabakat/${token}/answer`).send({ response: 'AGREED', name: 'Ayşe' }).expect(409);
      expect((await pub().get(`/public/mutabakat/${token}`).expect(200)).body.answerable).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe('toplu onayda stoğa giriş deposu', () => {
    it('partinin varsayılan deposu, belgeye özel depo ve varsayılana dönüş', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const depo1 = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Giriş deposu' }).expect(201)).body.id;
      const depo2 = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk oda' }).expect(201)).body.id;
      const yabanci = (await api(B, B).post('/stock/warehouses').send({ branchId: B.branchId, name: 'Komşu depo' }).expect(201)).body.id;
      const sup = vkn();
      const xml = (no: string) => Buffer.from(ubl({ no, date: D2, sender: sup, senderName: 'Depo Toptan', receiver: ownVkn, lines: [{ name: 'Un', qty: 1, price: 100 }] }));
      const batch = (
        await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', xml('DPO2027000000001'), 'd1.xml').attach('files', xml('DPO2027000000002'), 'd2.xml').attach('files', xml('DPO2027000000003'), 'd3.xml').expect(201)
      ).body;
      const b = await settled(batch.id);
      const [i1, i2, i3] = b.items;
      expect(b.defaultWarehouseId).toBeNull();

      await api(A).post(`/finance/invoice-reader/batches/${batch.id}/warehouse`).send({ warehouseId: yabanci }).expect(400);
      await api(staff).post(`/finance/invoice-reader/batches/${batch.id}/warehouse`).send({ warehouseId: depo1 }).expect(403);
      const withDefault = (await api(A).post(`/finance/invoice-reader/batches/${batch.id}/warehouse`).send({ warehouseId: depo1 }).expect(200)).body;
      expect(withDefault.defaultWarehouseId).toBe(depo1);

      // Belge 2 soğuk odaya, belge 3 stoğa işlenmesin; belge 3 sonra varsayılana dönsün ve yine "stoğa işleme" seçilsin.
      expect((await api(A).post(`/finance/invoice-reader/batches/items/${i2.id}/warehouse`).send({ warehouseId: depo2 }).expect(200)).body.items[1]).toMatchObject({ warehouseSet: true, warehouseId: depo2 });
      await api(A).post(`/finance/invoice-reader/batches/items/${i3.id}/warehouse`).send({ warehouseId: yabanci }).expect(400);
      await api(A).post(`/finance/invoice-reader/batches/items/${i3.id}/warehouse`).send({ warehouseId: depo2 }).expect(200);
      expect((await api(A).post(`/finance/invoice-reader/batches/items/${i3.id}/warehouse`).send({ inherit: true }).expect(200)).body.items[2]).toMatchObject({ warehouseSet: false, warehouseId: null });
      expect((await api(A).post(`/finance/invoice-reader/batches/items/${i3.id}/warehouse`).send({ warehouseId: null }).expect(200)).body.items[2]).toMatchObject({ warehouseSet: true, warehouseId: null });

      const all = (await api(A).post(`/finance/invoice-reader/batches/${batch.id}/confirm-all`).send({ branchId: A.branchId, createParties: true }).expect(200)).body;
      expect(all.confirmed).toHaveLength(3);
      const wh = async (itemId: string) => {
        const invoiceId = all.confirmed.find((c: any) => c.id === itemId).invoiceId;
        return (await db.query(`SELECT stock_warehouse_id FROM ledger_invoices WHERE id = $1`, [invoiceId])).rows[0].stock_warehouse_id;
      };
      expect(await wh(i1.id)).toBe(depo1);
      expect(await wh(i2.id)).toBe(depo2);
      expect(await wh(i3.id)).toBeNull();
      await api(A).post(`/finance/invoice-reader/batches/items/${i1.id}/warehouse`).send({ warehouseId: depo2 }).expect(409);
    });

    it('toplu onayda verilen depo partinin varsayılanı olur', async () => {
      const depo = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Arka depo' }).expect(201)).body.id;
      const sup = vkn();
      const batch = (
        await api(A)
          .post('/finance/invoice-reader/batches')
          .query({ businessId: A.businessId })
          .attach('files', Buffer.from(ubl({ no: 'ARK2027000000001', date: D2, sender: sup, senderName: 'Arka Toptan', receiver: ownVkn, lines: [{ name: 'Şeker', qty: 2, price: 50 }] })), 'a.xml')
          .expect(201)
      ).body;
      await settled(batch.id);
      const all = (await api(A).post(`/finance/invoice-reader/batches/${batch.id}/confirm-all`).send({ branchId: A.branchId, createParties: true, stockWarehouseId: depo }).expect(200)).body;
      expect(all.batch.defaultWarehouseId).toBe(depo);
      const row = await db.query(`SELECT stock_warehouse_id FROM ledger_invoices WHERE id = $1`, [all.confirmed[0].invoiceId]);
      expect(row.rows[0].stock_warehouse_id).toBe(depo);
    });

    it('önizleme için dosya özgün türüyle döner (PDF)', async () => {
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
      const batch = (await api(A).post('/finance/invoice-reader/batches').query({ businessId: A.businessId }).attach('files', pdf, 'fatura.pdf').expect(201)).body;
      const b = await settled(batch.id);
      expect(b.items[0]).toMatchObject({ mimeType: 'application/pdf', hasFile: true, via: 'READER' });
      const f = await api(A).get(`/finance/invoice-reader/batches/items/${b.items[0].id}/file`).buffer(true).expect(200);
      expect(f.headers['content-type']).toBe('application/pdf');
      expect(Buffer.from(f.body).subarray(0, 4).toString()).toBe('%PDF');
      await api(B, B).get(`/finance/invoice-reader/batches/items/${b.items[0].id}/file`).expect(404);
    });
  });
});
