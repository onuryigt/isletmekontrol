/**
 * 55. aşama: e-Belge (gelen e-Fatura, entegratör ayarı, XML yükleme,
 * taslak alış faturasına aktarma), fatura satırı eşleşmeleri, belgeden
 * okuma ve Sadakat modülü.
 *
 * Entegratör ve belge okuyucu deneme sürücüleriyle (fake) çalışır; gerçek
 * servis çağrılmaz. Modül kapalıyken uçlar 403 MODULE_DISABLED döner;
 * aktarılan taslak stoğa dokunmaz; eşleşmeler onaylı faturadan öğrenilir;
 * sadakat puanı kasadan gelen müşteri alanıyla yazılır, iptalde geri alınır;
 * üye silinince anonimleşir. Hesaplar arası ayrım ayrıca denenir.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { EINVOICE_PROVIDERS, EInvoiceProvider, FakeEInvoiceProvider } from '../src/finance/e-belge/einvoice-provider';
import { EInvoiceService } from '../src/finance/e-belge/einvoice.service';
import { DisabledInvoiceReader, FakeInvoiceReader } from '../src/finance/e-belge/invoice-reader';
import { vknCheckDigit } from '../src/finance/ledger';
import { LoyaltyService } from '../src/loyalty/loyalty.service';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);

interface UblLine {
  name: string;
  qty: number;
  unitCode?: string;
  price: number; // TL
  vat?: number;
  barcode?: string;
  code?: string;
}

/** Deneme için en küçük UBL-TR e-Fatura. Tutarlar TL. */
function ubl(o: { uuid?: string; no: string; date: string; sender: string; senderName: string; receiver?: string | null; lines: UblLine[]; means?: string; type?: string }) {
  const uuid = o.uuid ?? randomUUID();
  const f = (n: number) => n.toFixed(2);
  let net = 0;
  let tax = 0;
  const lines = o.lines
    .map((l, i) => {
      const total = Math.round(l.qty * l.price * 100) / 100;
      const vat = l.vat ?? 20;
      const t = Math.round(total * vat) / 100;
      net += total;
      tax += t;
      return `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="${l.unitCode ?? 'C62'}">${l.qty}</cbc:InvoicedQuantity>
        <cbc:LineExtensionAmount currencyID="TRY">${f(total)}</cbc:LineExtensionAmount>
        <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${f(t)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">${f(t)}</cbc:TaxAmount><cbc:Percent>${vat}</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
        <cac:Item><cbc:Name>${l.name}</cbc:Name>${l.code ? `<cac:SellersItemIdentification><cbc:ID>${l.code}</cbc:ID></cac:SellersItemIdentification>` : ''}${
          l.barcode ? `<cac:StandardItemIdentification><cbc:ID>${l.barcode}</cbc:ID></cac:StandardItemIdentification>` : ''
        }</cac:Item>
        <cac:Price><cbc:PriceAmount currencyID="TRY">${f(l.price)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`;
    })
    .join('\n');
  const receiver = o.receiver === null ? '' : `<cac:PartyIdentification><cbc:ID schemeID="VKN">${o.receiver ?? ''}</cbc:ID></cac:PartyIdentification>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>${o.no}</cbc:ID>
  <cbc:UUID>${uuid}</cbc:UUID>
  <cbc:IssueDate>${o.date}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${o.type ?? 'SATIS'}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${o.sender}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>${o.senderName}</cbc:Name></cac:PartyName>
    <cac:PostalAddress><cbc:StreetName>Hal Yolu</cbc:StreetName><cbc:CityName>İzmir</cbc:CityName></cac:PostalAddress>
    <cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>Bornova</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>${receiver}<cac:PartyName><cbc:Name>Alıcı</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
  ${o.means ? `<cac:PaymentMeans><cbc:PaymentMeansCode>${o.means}</cbc:PaymentMeansCode></cac:PaymentMeans>` : ''}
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

interface Person {
  token: string;
  membershipId: string;
}

describe('e-Belge, fatura eşleşmeleri ve sadakat', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü
  let staff: Person; // Merkez personeli
  let fake: FakeEInvoiceProvider;
  let apiKey: string;
  const ownVkn = vkn();
  const halVkn = vkn();
  const otherVkn = vkn();
  const D0 = istDay(0);
  const D2 = istDay(2);
  const D5 = istDay(5);
  const D20 = istDay(20);
  const env = { einvoice: process.env.EINVOICE_DRIVER, reader: process.env.INVOICE_READER_DRIVER };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);
  const recently = () => new Date(Date.now() - 60_000).toISOString();
  const upload = (p: { token: string }, xml: string | Buffer, businessId = A.businessId, account = A, name = 'fatura.xml') =>
    api(p, account)
      .post('/finance/e-belge/upload')
      .query({ businessId })
      .attach('file', Buffer.isBuffer(xml) ? xml : Buffer.from(xml, 'utf8'), name);
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const notes = async (p: { token: string }, kind: string) => ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ebelge'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    process.env.EINVOICE_DRIVER = 'fake';
    process.env.INVOICE_READER_DRIVER = 'fake';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    fake = (app.get(EINVOICE_PROVIDERS) as EInvoiceProvider[]).find((p) => p.key === 'FAKE') as FakeEInvoiceProvider;
    A = await signup(app, 'Belge Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).patch(`/businesses/${A.businessId}`).send({ taxNumber: ownVkn }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    apiKey = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    if (env.einvoice === undefined) delete process.env.EINVOICE_DRIVER;
    else process.env.EINVOICE_DRIVER = env.einvoice;
    if (env.reader === undefined) delete process.env.INVOICE_READER_DRIVER;
    else process.env.INVOICE_READER_DRIVER = env.reader;
  });

  // -------------------------------------------------------------------------
  describe('modül kilidi', () => {
    it('Gider ve kasa kapalıyken e-Belge uçları, Sadakat kapalıyken sadakat uçları 403 döner', async () => {
      const id = A.businessId;
      for (const res of [
        await api(A).get('/finance/e-belge/settings').query({ businessId: id }),
        await api(A).put('/finance/e-belge/settings').send({ businessId: id, provider: 'NONE' }),
        await api(A).post('/finance/e-belge/sync').send({ businessId: id }),
        await api(A).get('/finance/e-belge/incoming').query({ businessId: id }),
        await upload(A, '<Invoice/>'),
        await api(A).get('/finance/invoice-reader'),
        await api(A).get('/finance/line-matches').query({ businessId: id }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'FINANCE' });
      }
      for (const res of [
        await api(A).get('/loyalty/scope'),
        await api(A).get('/loyalty/program').query({ businessId: id }),
        await api(A).get('/loyalty/members').query({ businessId: id }),
        await api(A).post('/loyalty/members').send({ businessId: id, name: 'Deneme', consent: true }),
        await api(staff).post(`/loyalty/members/${id}/earn`).send({ branchId: A.branchId, amount: 1000 }),
        await api(A).get('/loyalty/report').query({ businessId: id }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'LOYALTY' });
      }
      const mods = await api(A).get('/modules').expect(200);
      const loyalty = (mods.body.items ?? mods.body).find((m: any) => m.key === 'LOYALTY');
      expect(loyalty).toMatchObject({ enabled: false });
    });

    it('Gider ve kasa açılınca e-Belge çalışır; satır eşleşmeleri Stok ister', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(A).get('/finance/e-belge/settings').query({ businessId: A.businessId }).expect(200);
      const lm = await api(A).get('/finance/line-matches').query({ businessId: A.businessId }).expect(403);
      expect(lm.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
      // Personel e-Belgeyi göremez.
      await api(staff).get('/finance/e-belge/incoming').query({ businessId: A.businessId }).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('entegratör ayarı', () => {
    it('varsayılan bağlantı yok; şube müdürü ayarı değiştiremez', async () => {
      const s = await api(A).get('/finance/e-belge/settings').query({ businessId: A.businessId }).expect(200);
      expect(s.body).toMatchObject({ provider: 'NONE', hasSecret: false, canManage: true, readerEnabled: true });
      expect(s.body.providers.map((p: any) => p.key)).toEqual(expect.arrayContaining(['NONE', 'FAKE']));
      expect(s.body.paymentTypes.map((p: any) => p.key ?? p)).toEqual(expect.arrayContaining(['CASH', 'CARD', 'MEAL_CARD', 'BANK_TRANSFER', 'OPEN_ACCOUNT']));
      const viaBm = await api(bm).get('/finance/e-belge/settings').query({ businessId: A.businessId }).expect(200);
      expect(viaBm.body.canManage).toBe(false);
      await api(bm).put('/finance/e-belge/settings').send({ businessId: A.businessId, provider: 'FAKE', username: 'x', secret: 'y' }).expect(403);
      await api(A).post('/finance/e-belge/sync').send({ businessId: A.businessId }).expect(400);
    });

    it('parola şifreli saklanır, hiç geri dönmez; bağlantı denemesi nedeni yazar', async () => {
      const saved = await api(A)
        .put('/finance/e-belge/settings')
        .send({ businessId: A.businessId, provider: 'FAKE', username: 'kafe', secret: 'yanlis-parola', paymentMappings: [{ method: 'Kredi kartı (48)', type: 'CARD' }] })
        .expect(200);
      expect(saved.body).toMatchObject({ provider: 'FAKE', username: 'kafe', hasSecret: true });
      expect(JSON.stringify(saved.body)).not.toContain('yanlis-parola');
      const row = await db.query(`SELECT secret_sealed FROM einvoice_settings WHERE business_id = $1`, [A.businessId]);
      expect(row.rows[0].secret_sealed).toMatch(/^e1\./);
      expect(row.rows[0].secret_sealed).not.toContain('yanlis-parola');
      const bad = await api(A).post('/finance/e-belge/test').send({ businessId: A.businessId }).expect(201);
      expect(bad.body).toMatchObject({ ok: false });
      expect(bad.body.message).toContain('kabul etmedi');
      const after = await api(A).get('/finance/e-belge/settings').query({ businessId: A.businessId }).expect(200);
      expect(after.body).toMatchObject({ lastTestOk: false });
      expect(after.body.lastTestMessage).toContain('kabul etmedi');
      // Parola gönderilmezse eskisi kalır; yenisi yazılınca bağlantı kurulur.
      await api(A).put('/finance/e-belge/settings').send({ businessId: A.businessId, provider: 'FAKE', username: 'kafe' }).expect(200);
      expect((await db.query(`SELECT secret_sealed FROM einvoice_settings WHERE business_id = $1`, [A.businessId])).rows[0].secret_sealed).toBe(row.rows[0].secret_sealed);
      await api(A).put('/finance/e-belge/settings').send({ businessId: A.businessId, provider: 'FAKE', username: 'kafe', secret: 'dogru-parola' }).expect(200);
      const good = await api(A).post('/finance/e-belge/test').send({ businessId: A.businessId }).expect(201);
      expect(good.body).toMatchObject({ ok: true });
      const audits = await auditActions('einvoice.settings_saved');
      expect(audits.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(audits)).not.toContain('dogru-parola');
    });
  });

  // -------------------------------------------------------------------------
  let incomingId: string;
  let cardInvoiceId: string;
  describe('gelen e-Faturalar', () => {
    it('"Yenile" yeni belgeleri alır, başka VKN\'ye kesileni almaz, yeniden çekince çiftlemez ve bildirim gönderir', async () => {
      fake.inbox.push(
        { uuid: 'AAAA0000-0000-4000-8000-000000000001', xml: ubl({ uuid: 'AAAA0000-0000-4000-8000-000000000001', no: 'HAL2027000000001', date: D5, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, means: '48', lines: [{ name: 'Domates', qty: 5, unitCode: 'KGM', price: 40 }, { name: 'Biber', qty: 2, unitCode: 'KGM', price: 60, vat: 10 }] }) },
        { uuid: 'AAAA0000-0000-4000-8000-000000000002', xml: ubl({ uuid: 'AAAA0000-0000-4000-8000-000000000002', no: 'XXX2027000000001', date: D5, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: otherVkn, lines: [{ name: 'Elma', qty: 1, price: 10 }] }) },
        { uuid: 'AAAA0000-0000-4000-8000-000000000003', xml: '<bozuk' },
      );
      const r = await api(A).post('/finance/e-belge/sync').send({ businessId: A.businessId }).expect(201);
      expect(r.body).toMatchObject({ ok: true, added: 1, skipped: 0, failed: 2 });
      const again = await api(A).post('/finance/e-belge/sync').send({ businessId: A.businessId }).expect(201);
      expect(again.body).toMatchObject({ ok: true, added: 0, skipped: 1 });
      const n = await notes(bm, 'FINANCE_EINVOICE_INCOMING');
      expect(n.length).toBe(1);
      expect(n[0].link).toContain('/panel/finans/e-belge');
      expect(await notes(A, 'FINANCE_EINVOICE_INCOMING')).toHaveLength(0); // yenileyen kişiye gitmez
      fake.failWith = 'Entegratör bakımda.';
      const down = await api(A).post('/finance/e-belge/sync').send({ businessId: A.businessId }).expect(201);
      expect(down.body).toMatchObject({ ok: false, message: 'Entegratör bakımda.' });
      fake.failWith = null;
    });

    it('XML yükleme: okunur, aynı ETTN ikinci kez yazılmaz, bozuk ya da DOCTYPE içeren dosya reddedilir', async () => {
      const xml = ubl({ no: 'KRT2027000000009', date: D2, sender: otherVkn, senderName: 'Kart Toptan A.Ş.', receiver: ownVkn, means: '48', lines: [{ name: 'Süt 1 Lt', qty: 12, price: 30, barcode: '8690000000017', code: 'SUT1' }] });
      const first = await upload(bm, xml).expect(201);
      expect(first.body).toMatchObject({ duplicate: false, party: null });
      expect(first.body.incoming).toMatchObject({ status: 'NEW', source: 'UPLOAD', documentNo: 'KRT2027000000009', senderTaxId: otherVkn, payableAmount: 43_200, paymentType: 'CARD' });
      expect(first.body.draft.lines[0]).toMatchObject({ productName: 'Süt 1 Lt', quantity: 12, unitPrice: 3_000, vatRate: 20, barcode: '8690000000017' });
      cardInvoiceId = first.body.incoming.id;
      const dup = await upload(bm, xml).expect(201);
      expect(dup.body).toMatchObject({ duplicate: true });
      expect(dup.body.incoming.id).toBe(cardInvoiceId);
      await upload(A, '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Invoice/>').expect(400);
      await upload(A, 'düz metin').expect(400);
      const wrong = await upload(A, ubl({ no: 'YAN1', date: D2, sender: otherVkn, senderName: 'X', receiver: halVkn, lines: [{ name: 'A', qty: 1, price: 1 }] })).expect(400);
      expect(wrong.body.message).toContain('başka bir vergi numarasına');
      await upload(staff, xml).expect(403);
      expect(await auditActions('einvoice.uploaded')).toHaveLength(1);
    });

    it('liste durum, satıcı, VKN ve tarihe göre süzülür; sayaçlar döner; XML iner', async () => {
      const all = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId }).expect(200);
      expect(all.body.counts).toEqual({ NEW: 2, CONVERTED: 0, IGNORED: 0 });
      expect(all.body.items).toHaveLength(2);
      expect(all.body.items[0]).not.toHaveProperty('xml');
      const byName = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId, q: 'hal sebze' }).expect(200);
      expect(byName.body.items).toHaveLength(1);
      incomingId = byName.body.items[0].id;
      const byVkn = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId, senderTaxId: otherVkn }).expect(200);
      expect(byVkn.body.items.map((i: any) => i.id)).toEqual([cardInvoiceId]);
      const byDate = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId, from: istDay(3), to: D0 }).expect(200);
      expect(byDate.body.items.map((i: any) => i.id)).toEqual([cardInvoiceId]);
      const detail = await api(bm).get(`/finance/e-belge/incoming/${incomingId}`).expect(200);
      expect(detail.body).toMatchObject({ hasXml: true, stockEnabled: false, supplier: null, lineCount: 2 });
      expect(detail.body.lines[0]).toMatchObject({ name: 'Domates', quantity: 5, unit: 'Kg', unitPrice: 4_000, match: null });
      const xml = await api(A).get(`/finance/e-belge/incoming/${incomingId}/xml`).expect(200);
      expect(xml.text).toContain('HAL2027000000001');
    });

    it('yok say ve geri al: kayıt silinmez; yok sayılan aktarılamaz', async () => {
      const ign = await api(bm).post(`/finance/e-belge/incoming/${incomingId}/ignore`).expect(201);
      expect(ign.body).toMatchObject({ status: 'IGNORED', ignoredByName: 'Müdür Merkez' });
      await api(bm).post(`/finance/e-belge/incoming/${incomingId}/ignore`).expect(409);
      const listed = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId, status: 'IGNORED' }).expect(200);
      expect(listed.body.items.map((i: any) => i.id)).toEqual([incomingId]);
      await api(A).post(`/finance/e-belge/incoming/${incomingId}/convert`).send({ branchId: A.branchId, createParty: true }).expect(409);
      await api(bm).post(`/finance/e-belge/incoming/${incomingId}/restore`).expect(201);
      const back = await api(A).get('/finance/e-belge/incoming').query({ businessId: A.businessId }).expect(200);
      expect(back.body.counts).toMatchObject({ NEW: 2, IGNORED: 0 });
    });

    it('aktarma: tedarikçi yoksa sorar; açılınca VKN ile kart açılır; taslak bakiyeye ve stoğa dokunmaz; ödeme taslağı eşlemeyle yazılır', async () => {
      const missing = await api(bm).post(`/finance/e-belge/incoming/${incomingId}/convert`).send({ branchId: A.branchId }).expect(409);
      expect(missing.body).toMatchObject({ code: 'SUPPLIER_NOT_FOUND' });
      // Başka işletmenin şubesine aktarılamaz.
      await api(B, B).post(`/finance/e-belge/incoming/${incomingId}/convert`).send({ branchId: B.branchId, createParty: true }).expect(404);
      const conv = await api(bm).post(`/finance/e-belge/incoming/${incomingId}/convert`).send({ branchId: A.branchId, createParty: true, createPayment: true }).expect(201);
      // Hal faturasında ödeme şekli "Kredi kartı (48)": eşlemede KART.
      expect(conv.body.paymentId).toBeTruthy();
      expect(conv.body.difference).toBe(0);
      expect(conv.body.incoming).toMatchObject({ status: 'CONVERTED', convertedByName: 'Müdür Merkez', invoiceStatus: 'DRAFT' });
      const inv = await api(A).get(`/finance/invoices/${conv.body.invoiceId}`).expect(200);
      expect(inv.body).toMatchObject({ status: 'DRAFT', kind: 'PURCHASE', documentNo: 'HAL2027000000001', documentDate: D5, grandTotal: 37_200 });
      expect(inv.body.lines.map((l: any) => [l.productName, l.quantity, l.unitPrice, l.vatRate])).toEqual([
        ['Domates', 5, 4_000, 20],
        ['Biber', 2, 6_000, 10],
      ]);
      const party = await api(A).get(`/finance/parties/${conv.body.partyId}`).expect(200);
      expect(party.body).toMatchObject({ name: 'Hal Sebze Ltd.', taxId: halVkn, isSupplier: true, city: 'İzmir', taxOffice: 'Bornova' });
      expect(party.body.balance ?? 0).toBe(0);
      const pay = await api(A).get(`/finance/invoices/${conv.body.paymentId}`).expect(200);
      expect(pay.body).toMatchObject({ kind: 'PAYMENT', status: 'DRAFT', paymentMethod: 'CARD', grandTotal: 37_200 });
      const again = await api(bm).post(`/finance/e-belge/incoming/${incomingId}/convert`).send({ branchId: A.branchId }).expect(409);
      expect(again.body).toMatchObject({ code: 'ALREADY_CONVERTED', invoiceId: conv.body.invoiceId });
      const by = await api(A).get(`/finance/e-belge/by-invoice/${conv.body.invoiceId}`).expect(200);
      expect(by.body.incoming).toMatchObject({ id: incomingId, documentNo: 'HAL2027000000001' });
      await api(A).post(`/finance/e-belge/incoming/${incomingId}/ignore`).expect(409);
      expect((await auditActions('einvoice.converted'))[0].meta).toMatchObject({ createdParty: true, payment: true });
    });

    it('formdan kaydedilen fatura XML kaydına bağlanır', async () => {
      const otherParty = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kart Toptan A.Ş.', taxId: otherVkn }).expect(201)).body.id;
      const created = await api(bm)
        .post('/finance/invoices')
        .send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: otherParty, documentNo: 'KRT2027000000009', documentDate: D2, lines: [{ productName: 'Süt 1 Lt', quantity: 12, unit: 'Adet', unitPrice: 3_000, vatRate: 20 }] })
        .expect(201);
      await api(staff).post(`/finance/e-belge/incoming/${cardInvoiceId}/link`).send({ invoiceId: created.body.id }).expect(403);
      const linked = await api(bm).post(`/finance/e-belge/incoming/${cardInvoiceId}/link`).send({ invoiceId: created.body.id }).expect(201);
      expect(linked.body).toMatchObject({ status: 'CONVERTED', invoiceId: created.body.id, partyName: 'Kart Toptan A.Ş.' });
      await api(bm).post(`/finance/e-belge/incoming/${cardInvoiceId}/link`).send({ invoiceId: created.body.id }).expect(409);
    });
  });

  // -------------------------------------------------------------------------
  describe('belgeden okuma', () => {
    it('fotoğraf okuyucuyla, XML yerel okunur; hiçbir şey kaydedilmez; okuyucu kapalıysa 409', async () => {
      const status = await api(bm).get('/finance/invoice-reader').expect(200);
      expect(status.body).toEqual({ enabled: true, driver: 'fake', background: true });
      const before = (await db.query(`SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1`, [A.accountId])).rows[0].n;
      const read = await api(bm).post('/finance/invoice-reader/read').query({ businessId: A.businessId }).attach('file', PNG, 'fis.png').expect(201);
      expect(read.body).toMatchObject({ via: 'READER' });
      expect(read.body.draft.lines.map((l: any) => l.productName)).toEqual(['Domates', 'Salatalık']);
      const viaXml = await api(bm)
        .post('/finance/invoice-reader/read')
        .query({ businessId: A.businessId })
        .attach('file', Buffer.from(ubl({ no: 'OKU1', date: D2, sender: halVkn, senderName: 'Hal Sebze Ltd.', receiver: ownVkn, lines: [{ name: 'Patates', qty: 3, price: 20 }] })), 'f.xml')
        .expect(201);
      expect(viaXml.body).toMatchObject({ via: 'XML', party: { name: 'Hal Sebze Ltd.' } });
      await api(bm).post('/finance/invoice-reader/read').query({ businessId: A.businessId }).attach('file', Buffer.from('merhaba'), 'a.txt').expect(400);
      await api(staff).post('/finance/invoice-reader/read').query({ businessId: A.businessId }).attach('file', PNG, 'fis.png').expect(403);
      expect((await db.query(`SELECT count(*)::int AS n FROM ledger_invoices WHERE account_id = $1`, [A.accountId])).rows[0].n).toBe(before);
      expect(await db.query(`SELECT count(*)::int AS n FROM incoming_einvoices WHERE document_no = 'OKU1'`).then((r) => r.rows[0].n)).toBe(0);

      const svc = app.get(EInvoiceService) as unknown as { reader: unknown };
      const original = svc.reader;
      svc.reader = new DisabledInvoiceReader();
      try {
        expect((await api(bm).get('/finance/invoice-reader').expect(200)).body).toMatchObject({ enabled: false });
        const off = await api(bm).post('/finance/invoice-reader/read').query({ businessId: A.businessId }).attach('file', PNG, 'fis.png').expect(409);
        expect(off.body).toMatchObject({ code: 'READER_DISABLED' });
      } finally {
        svc.reader = original;
      }
      expect((original as FakeInvoiceReader).calls).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  describe('fatura satırı eşleşmeleri', () => {
    let unit: Record<string, string>;
    let depo: string;
    let domates: string;
    let sut: string;
    let ruleId: string;

    beforeAll(async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const units = await api(A).get('/stock/units').expect(200);
      unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
      depo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId).id;
      const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Sebze ve süt' }).expect(201)).body.id;
      domates = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Domates', unitId: unit.kg, type: 'RAW' }).expect(201)).body.id;
      sut = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Süt', unitId: unit.lt, type: 'RAW', barcodes: ['8690000000017'] }).expect(201)).body.id;
    });

    it('elle eşleşme: barkodla ve çarpanla; aynı kural ikinci kez yazılmaz; personel göremez', async () => {
      const r = await api(bm)
        .post('/finance/line-matches')
        .send({ businessId: A.businessId, supplierTaxId: otherVkn, lineText: 'Süt 1 Lt koli', barcode: '8690000000999', productId: sut, unitId: unit.lt, multiplier: 12 })
        .expect(201);
      ruleId = r.body.id;
      expect(r.body).toMatchObject({ source: 'MANUAL', productName: 'Süt', multiplier: 12 });
      await api(bm).post('/finance/line-matches').send({ businessId: A.businessId, supplierTaxId: '1234567891', lineText: 'Hatalı vergi no', productId: sut, unitId: unit.lt }).expect(400);
      const dup = await api(bm).post('/finance/line-matches').send({ businessId: A.businessId, supplierTaxId: otherVkn, lineText: 'süt 1 LT  koli', productId: sut, unitId: unit.lt }).expect(409);
      expect(dup.body).toMatchObject({ code: 'LINE_MATCH_EXISTS' });
      await api(bm).post('/finance/line-matches').send({ businessId: A.businessId, productId: sut, unitId: unit.lt }).expect(400);
      await api(staff).get('/finance/line-matches').query({ businessId: A.businessId }).expect(403);
      const list = await api(A).get('/finance/line-matches').query({ businessId: A.businessId, q: 'süt' }).expect(200);
      expect(list.body.items.map((i: any) => i.id)).toEqual([ruleId]);
    });

    it('çözümleme: eşleşen satır kurala, eşleşmeyen tek adaya önerilir; aktarmada stok kartı ve çarpan uygulanır', async () => {
      const res = await api(bm)
        .post('/finance/line-matches/resolve')
        .send({ businessId: A.businessId, supplierTaxId: otherVkn, lines: [{ name: 'Süt koli', barcode: '8690000000999' }, { name: 'domates' }, { name: 'Ananas' }] })
        .expect(201);
      expect(res.body.lines[0].match).toMatchObject({ basis: 'BARCODE', productId: sut, multiplier: 12 });
      expect(res.body.lines[1]).toMatchObject({ match: null, suggestion: { productId: domates } });
      expect(res.body.lines[2]).toMatchObject({ match: null, suggestion: null });

      const xml = ubl({ no: 'KRT2027000000010', date: D2, sender: otherVkn, senderName: 'Kart Toptan A.Ş.', receiver: ownVkn, lines: [{ name: 'Süt 1 Lt koli', qty: 2, price: 360, barcode: '8690000000999' }, { name: 'Domates', qty: 4, unitCode: 'KGM', price: 40 }] });
      const up = await upload(bm, xml).expect(201);
      const detail = await api(bm).get(`/finance/e-belge/incoming/${up.body.incoming.id}`).expect(200);
      expect(detail.body.stockEnabled).toBe(true);
      expect(detail.body.lines[0].match).toMatchObject({ productId: sut, multiplier: 12 });
      expect(detail.body.lines[1].suggestion).toMatchObject({ productId: domates });

      const unmatched = await api(bm).get('/finance/line-matches/unmatched').query({ businessId: A.businessId }).expect(200);
      expect(unmatched.body.items.some((i: any) => i.name === 'Domates' && i.suggestion?.productId === domates)).toBe(true);
      expect(unmatched.body.items.some((i: any) => i.name === 'Süt 1 Lt koli')).toBe(false);

      const before = (await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE account_id = $1`, [A.accountId])).rows[0].n;
      const conv = await api(bm)
        .post(`/finance/e-belge/incoming/${up.body.incoming.id}/convert`)
        .send({ branchId: A.branchId, stockWarehouseId: depo, lines: [{ index: 1, stockProductId: domates, stockUnitId: unit.kg }] })
        .expect(201);
      const inv = await api(A).get(`/finance/invoices/${conv.body.invoiceId}`).expect(200);
      expect(inv.body.lines.map((l: any) => [l.productName, l.quantity, l.unitPrice, l.stockProductId])).toEqual([
        ['Süt 1 Lt koli', 24, 3_000, sut],
        ['Domates', 4, 4_000, domates],
      ]);
      // Taslak stoğa dokunmaz.
      expect((await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE account_id = $1`, [A.accountId])).rows[0].n).toBe(before);

      // Onaylanınca stok girer ve elle seçilen satır öğrenilir.
      await api(A).post(`/finance/invoices/${conv.body.invoiceId}/approve`).expect(200);
      expect((await db.query(`SELECT count(*)::int AS n FROM stock_movements WHERE account_id = $1`, [A.accountId])).rows[0].n).toBeGreaterThan(before);
      const learned = await api(A).get('/finance/line-matches').query({ businessId: A.businessId }).expect(200);
      const domatesRule = learned.body.items.find((i: any) => i.productId === domates);
      expect(domatesRule).toMatchObject({ source: 'LEARNED', supplierTaxId: otherVkn, lineText: 'Domates', multiplier: 1 });
      // Çarpanlı karttan çarpansız kural öğrenilmez; elle kural kalır.
      expect(learned.body.items.filter((i: any) => i.productId === sut)).toHaveLength(1);
    });

    it('arşivlenen kural uygulanmaz, geri alınınca döner; başka hesap kuralı göremez ve değiştiremez', async () => {
      await api(bm).post(`/finance/line-matches/${ruleId}/archive`).expect(201);
      const r1 = await api(bm).post('/finance/line-matches/resolve').send({ businessId: A.businessId, supplierTaxId: otherVkn, lines: [{ name: 'X', barcode: '8690000000999' }] }).expect(201);
      expect(r1.body.lines[0].match).toBeNull();
      await api(bm).post(`/finance/line-matches/${ruleId}/restore`).expect(201);
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(B, B).put(`/finance/line-matches/${ruleId}`).send({ businessId: B.businessId, lineText: 'x', productId: sut, unitId: unit.lt }).expect(404);
      await api(B, B).post(`/finance/line-matches/${ruleId}/archive`).expect(404);
      const other = await api(B, B).get('/finance/line-matches').query({ businessId: B.businessId }).expect(200);
      expect(other.body.items).toHaveLength(0);
      await api(B, B).get('/finance/line-matches').query({ businessId: A.businessId }).expect(404);
      await api(B, B).get(`/finance/e-belge/incoming/${incomingId}`).expect(404);
      await api(B, B).get('/finance/e-belge/incoming').query({ businessId: A.businessId }).expect(404);
    });
  });

  // -------------------------------------------------------------------------
  describe('sadakat', () => {
    let memberId: string;
    let memberCode: string;
    const phone = '0532 111 22 33';

    it('açılınca izinler dağılır; programı yalnızca işletme yöneticisi kaydeder', async () => {
      await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      const me = await api(staff).get('/me/access').expect(200);
      expect(me.body.modules.LOYALTY).toBe(true);
      const def = await api(staff).get('/loyalty/program').query({ businessId: A.businessId }).expect(200);
      expect(def.body).toMatchObject({ saved: false, canEdit: false, smsEnabled: false });
      await api(staff).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Puan' }).expect(403);
      await api(bm).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Puan' }).expect(403);
      const p = await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Kafe Puan', earnRateBp: 500, minSpend: 5_000 }).expect(200);
      expect(p.body).toMatchObject({ saved: true, type: 'POINTS', earnRateBp: 500, minSpend: 5_000, canEdit: true });
      // Seçiciler için kapsam: personel kendi şubesini görür, yönetemez; yönetici programın durumunu da görür.
      const staffScope = await api(staff).get('/loyalty/scope').expect(200);
      expect(staffScope.body.items).toEqual([expect.objectContaining({ branchId: A.branchId, businessId: A.businessId, canManage: false })]);
      expect(staffScope.body.smsEnabled).toBe(false);
      const ownerScope = await api(A).get('/loyalty/scope').expect(200);
      expect(ownerScope.body.businesses.every((b: { currency: string }) => b.currency === 'TRY')).toBe(true);
      expect(ownerScope.body.businesses).toEqual(expect.arrayContaining([expect.objectContaining({ id: A.businessId, canManage: true, programActive: true, programType: 'POINTS', programName: 'Kafe Puan' })]));
    });

    it('üye kaydı rıza ister; telefon tekil; personel yalnızca arar ve gizli telefon görür', async () => {
      await api(staff).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Yılmaz', phone, consent: false }).expect(400);
      await api(staff).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Yılmaz', phone: '0212 111 22 33', consent: true }).expect(400);
      const m = await api(staff).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Yılmaz', phone, consent: true, note: 'yazılmaz' }).expect(201);
      memberId = m.body.id;
      memberCode = m.body.code;
      expect(memberCode).toMatch(/^\d{8}$/);
      expect(m.body.consentAt).toBeTruthy();
      expect(m.body.phone).not.toContain('111 22');
      expect(m.body.note).toBeNull();
      const dup = await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Başka', phone: '+90 532 111 2233', consent: true }).expect(409);
      expect(dup.body).toMatchObject({ code: 'MEMBER_PHONE_IN_USE' });
      const browse = await api(staff).get('/loyalty/members').query({ businessId: A.businessId }).expect(200);
      expect(browse.body).toMatchObject({ total: 0, items: [], searchOnly: true });
      const found = await api(staff).get('/loyalty/members').query({ businessId: A.businessId, q: '05321112233' }).expect(200);
      expect(found.body.items.map((i: any) => i.id)).toEqual([memberId]);
      const byCode = await api(staff).get('/loyalty/members').query({ businessId: A.businessId, q: memberCode }).expect(200);
      expect(byCode.body.items.map((i: any) => i.id)).toEqual([memberId]);
      const full = await api(A).get('/loyalty/members').query({ businessId: A.businessId }).expect(200);
      expect(full.body.items[0].phone).toContain('111 22 33');
      const rows = await db.query(`SELECT phone, phone_hash FROM loyalty_members WHERE id = $1`, [memberId]);
      expect(rows.rows[0].phone).toBe('905321112233');
      expect(rows.rows[0].phone_hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await api(staff).get('/loyalty/transactions').query({ businessId: A.businessId }).expect(403);
      await api(staff).patch(`/loyalty/members/${memberId}`).send({ name: 'Değişmez' }).expect(403);
    });

    it('puan verme ve ödül: kart koduyla doğrulanır; bakiye yetmezse kullanılmaz', async () => {
      await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 4_000 }).expect(400); // en az 50 TL
      const e = await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 20_000 }).expect(201);
      expect(e.body.member).toMatchObject({ balance: 1_000, visitCount: 1 });
      // Kadıköy şubesi personelin yetki alanında değil.
      await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: kadikoyId, amount: 20_000 }).expect(403);
      const wrong = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: '00000000' }, points: 500 }).expect(400);
      expect(wrong.body).toMatchObject({ code: 'WRONG_CODE' });
      const tooMuch = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode }, points: 5_000 }).expect(409);
      expect(tooMuch.body).toMatchObject({ code: 'NOT_ENOUGH' });
      const ok = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode }, points: 400 }).expect(201);
      expect(ok.body.member).toMatchObject({ balance: 600, redeemedTotal: 400 });
      expect(ok.body.transaction).toMatchObject({ kind: 'REDEEM', points: -400, verifiedBy: 'CARD' });
      const sms = await api(staff).post(`/loyalty/members/${memberId}/send-code`).send({ branchId: A.branchId }).expect(409);
      expect(sms.body).toMatchObject({ code: 'SMS_DISABLED' });
    });

    it('SMS açıkken tek kullanımlık kodla doğrulanır; yanlış kod sayılır', async () => {
      const svc = app.get(LoyaltyService) as unknown as { sms: unknown };
      const original = svc.sms;
      const memory = new MemorySmsSender();
      svc.sms = memory;
      try {
        await api(staff).post(`/loyalty/members/${memberId}/send-code`).send({ branchId: A.branchId }).expect(201);
        expect(memory.sent).toHaveLength(1);
        expect(memory.sent[0].to).toBe('905321112233');
        const code = memory.lastCode('905321112233') as string;
        expect(code).toMatch(/^\d{6}$/);
        // Hemen ikinci kod istenemez.
        await api(staff).post(`/loyalty/members/${memberId}/send-code`).send({ branchId: A.branchId }).expect(429);
        const bad = code === '111111' ? '222222' : '111111';
        await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'SMS', code: bad }, points: 100 }).expect(400);
        const ok = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'SMS', code }, points: 100 }).expect(201);
        expect(ok.body.transaction).toMatchObject({ verifiedBy: 'SMS', points: -100 });
        // Kod tek kullanımlık.
        const reuse = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'SMS', code }, points: 100 }).expect(400);
        expect(reuse.body).toMatchObject({ code: 'CODE_EXPIRED' });
        const stored = await db.query(`SELECT code_hash, attempts FROM loyalty_redeem_codes WHERE member_id = $1`, [memberId]);
        expect(stored.rows[0].code_hash).not.toContain(code);
        expect(stored.rows[0].attempts).toBe(1);
      } finally {
        svc.sms = original;
      }
    });

    it('kasadan gelen fişin müşteri alanı puan yazar; fiş iptal edilince puan geri alınır', async () => {
      const before = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body.balance;
      await push(apiKey)
        .send({ sales: [{ externalId: 'SAD-1', soldAt: recently(), total: 300, customer: '0532 111 22 33', items: [{ name: 'Latte', quantity: 2, unitPrice: 150 }] }] })
        .expect(200);
      await push(apiKey)
        .send({ sales: [{ externalId: 'SAD-2', soldAt: recently(), total: 100, customer: memberCode, items: [{ name: 'Çay', quantity: 1, unitPrice: 100 }] }] })
        .expect(200);
      await push(apiKey)
        .send({ sales: [{ externalId: 'SAD-3', soldAt: recently(), total: 20, customer: memberCode, items: [{ name: 'Su', quantity: 1, unitPrice: 20 }] }] })
        .expect(200);
      const ref = await db.query(`SELECT external_id, customer_ref FROM sales WHERE account_id = $1 AND external_id LIKE 'SAD-%' ORDER BY external_id`, [A.accountId]);
      expect(ref.rows[0].customer_ref).toMatch(/^p:[A-Za-z0-9_-]{43}$/);
      expect(ref.rows[1].customer_ref).toBe(`c:${memberCode}`);
      expect(JSON.stringify(ref.rows)).not.toContain('5321112233');
      const m = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body;
      // 300 TL ve 100 TL: %5 = 15 + 5 TL; 20 TL alt sınırın altında.
      expect(m.balance).toBe(before + 2_000);
      expect(m.transactions.filter((t: any) => t.fromSale && t.kind === 'EARN')).toHaveLength(2);
      await push(apiKey)
        .send({ sales: [{ externalId: 'SAD-1', soldAt: recently(), total: 300, status: 'CANCELLED', customer: '0532 111 22 33', items: [{ name: 'Latte', quantity: 2, unitPrice: 150 }] }] })
        .expect(200);
      const after = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body;
      expect(after.balance).toBe(before + 500);
      expect(after.transactions.find((t: any) => t.fromSale && t.amount === 30_000)).toMatchObject({ reversed: true });
    });

    it('indirim programında sıklık sınırı uygulanır; süresi dolan puan düşer; rapor hesaplanır', async () => {
      // Puanlar sıfırlanmadan tür değişmez.
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'DISCOUNT', active: true, name: 'Kafe İndirim' }).expect(409);
      const bal = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body.balance;
      await api(bm).post(`/loyalty/members/${memberId}/adjust`).send({ points: -bal, note: 'Programa geçiş' }).expect(403); // şube müdürü işletme geneli yetkili değil
      await api(A).post(`/loyalty/members/${memberId}/adjust`).send({ points: -bal, note: 'Programa geçiş' }).expect(201);
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'DISCOUNT', active: true, name: 'Kafe İndirim', discountRateBp: 1_000, discountCap: 2_000, discountFrequency: 'DAILY', minSpend: 0 }).expect(200);
      const d1 = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode }, amount: 50_000 }).expect(201);
      expect(d1.body.discount).toBe(2_000); // %10 = 50 TL, tavan 20 TL
      const d2 = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode }, amount: 5_000 }).expect(409);
      expect(d2.body).toMatchObject({ code: 'FREQUENCY_LIMIT' });

      // Puan programına dön, puan ver, hareketsizliği geriye al: açılınca düşer.
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Kafe Puan', minSpend: 0, expiryDays: 30 }).expect(200);
      await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 10_000 }).expect(201);
      await db.query(`UPDATE loyalty_members SET last_activity_at = now() - interval '40 days' WHERE id = $1`, [memberId]);
      const expired = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body;
      expect(expired.balance).toBe(0);
      expect(expired.transactions[0]).toMatchObject({ kind: 'EXPIRE', points: -500 });

      const rep = await api(A).get('/loyalty/report').query({ businessId: A.businessId, from: D20, to: D0 }).expect(200);
      // 4 + 1 TL puan kullanımı ve 20 TL indirim.
      expect(rep.body).toMatchObject({ newMembers: 1, discountGiven: 2_500, outstandingBalance: 0 });
      expect(rep.body.earned).toBeGreaterThan(0);
      expect(rep.body.redeemed).toBeGreaterThan(0);
      expect(rep.body.topMembers[0]).toMatchObject({ id: memberId });
      const txs = await api(A).get('/loyalty/transactions').query({ businessId: A.businessId, kind: 'REDEEM' }).expect(200);
      expect(txs.body.items.every((t: any) => t.kind === 'REDEEM')).toBe(true);

      // Damga kartı: eşik dolunca ödül kullanılır, damga düşer.
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'STAMP', active: true, name: 'Kahve Kartı', stampThreshold: 2, stampReward: 'Bir kahve', expiryDays: null }).expect(200);
      await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 9_000 }).expect(201);
      const early = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode } }).expect(409);
      expect(early.body).toMatchObject({ code: 'NOT_ENOUGH' });
      const st = await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 9_000 }).expect(201);
      expect(st.body.member).toMatchObject({ balance: 2, available: 1 });
      const reward = await api(staff).post(`/loyalty/members/${memberId}/redeem`).send({ branchId: A.branchId, verification: { method: 'CARD', code: memberCode } }).expect(201);
      expect(reward.body.transaction).toMatchObject({ points: -2, note: 'Bir kahve' });
      expect(reward.body.member.balance).toBe(0);
      // Program kapatılınca puan verilmez.
      await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'STAMP', active: false, name: 'Kahve Kartı' }).expect(200);
      const off = await api(staff).post(`/loyalty/members/${memberId}/earn`).send({ branchId: A.branchId, amount: 9_000 }).expect(409);
      expect(off.body).toMatchObject({ code: 'PROGRAM_INACTIVE' });
    });

    it('cari kartına bağlanır; başka hesap üyeyi göremez; silinince anonimleşir, hareketler kalır', async () => {
      const cust = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Deniz Yılmaz', isCustomer: true, isSupplier: false }).expect(201)).body.id;
      const sup = (await db.query(`SELECT id FROM ledger_parties WHERE account_id = $1 AND tax_id = $2`, [A.accountId, halVkn])).rows[0].id;
      await api(A).patch(`/loyalty/members/${memberId}`).send({ partyId: sup }).expect(400);
      const linked = await api(A).patch(`/loyalty/members/${memberId}`).send({ partyId: cust }).expect(200);
      expect(linked.body).toMatchObject({ partyId: cust, partyName: 'Deniz Yılmaz' });
      const byParty = await api(A).get(`/loyalty/parties/${cust}`).expect(200);
      expect(byParty.body.currency).toBe('TRY');
      expect(byParty.body.members.map((m: any) => m.id)).toEqual([memberId]);

      await api(B, B).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await api(B, B).get(`/loyalty/members/${memberId}`).expect(404);
      await api(B, B).post(`/loyalty/members/${memberId}/earn`).send({ branchId: B.branchId, amount: 10_000 }).expect(404);
      await api(B, B).delete(`/loyalty/members/${memberId}`).expect(404);
      expect((await api(B, B).get('/loyalty/members').query({ businessId: B.businessId }).expect(200)).body.items).toHaveLength(0);

      const txCount = (await db.query(`SELECT count(*)::int AS n FROM loyalty_transactions WHERE member_id = $1`, [memberId])).rows[0].n;
      await api(staff).delete(`/loyalty/members/${memberId}`).expect(403);
      await api(A).delete(`/loyalty/members/${memberId}`).expect(200);
      const row = (await db.query(`SELECT name, phone, phone_hash, party_id, deleted_at FROM loyalty_members WHERE id = $1`, [memberId])).rows[0];
      expect(row).toMatchObject({ name: 'Silinmiş üye', phone: null, phone_hash: null, party_id: null });
      expect(row.deleted_at).toBeTruthy();
      expect((await db.query(`SELECT count(*)::int AS n FROM loyalty_transactions WHERE member_id = $1`, [memberId])).rows[0].n).toBe(txCount);
      const sales = await db.query(`SELECT count(*)::int AS n FROM sales WHERE account_id = $1 AND customer_ref IS NOT NULL`, [A.accountId]);
      expect(sales.rows[0].n).toBe(0);
      await api(A).get(`/loyalty/members/${memberId}`).expect(404);
      // Aynı telefonla yeniden kayıt olunabilir.
      await api(staff).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Y.', phone, consent: true }).expect(201);
      expect((await auditActions('loyalty.member_deleted'))[0].meta).toEqual({ code: memberCode });
    });

    it('hesap dışa aktarımında sadakat ve e-Belge verisi var; sır ve özet alanı yok', async () => {
      const exp = await api(A).get('/account/export').expect(200);
      const body = JSON.stringify(exp.body);
      expect(exp.body.loyalty.members.length).toBeGreaterThanOrEqual(2);
      expect(exp.body.einvoice.settings[0]).toMatchObject({ provider: 'FAKE', hasSecret: true });
      expect(body).not.toContain('secretSealed');
      expect(body).not.toContain('phoneHash');
      expect(body).not.toContain('codeHash');
      expect(Array.isArray(exp.body.loyalty.redeemCodes)).toBe(true);
      expect(exp.body.einvoice.incoming.length).toBeGreaterThanOrEqual(3);
      expect(exp.body.einvoice.incoming[0]).not.toHaveProperty('xml');
      expect(exp.body.einvoice.lineMatches.length).toBeGreaterThanOrEqual(2);
    });
  });
});
