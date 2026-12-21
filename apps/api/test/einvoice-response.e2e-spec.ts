/**
 * İkinci tur (cari2, madde 14): gelen ticari e-faturaya kabul / ret yanıtı
 * ve geri alma, uçtan uca.
 *
 * Entegratör yokken yanıt yalnız yerelde kaydedilir ve "iletilmedi" diye
 * işaretlenir. Deneme entegratörü (fake) bağlıyken yanıt ona iletilir;
 * kuyruktaki yanıt geri çekilir, GİB'e ulaşan geri alınamaz. Temel faturada
 * yanıt yoktur; 8 günlük süre geçince yanıt engellenir. Reddedilen fatura
 * alış faturasına aktarılamaz; aktarılmış faturayı reddetmek için önce taslak
 * iptal edilir. Yetkisiz kişi yanıt veremez; her adım denetim kaydına düşer.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { EINVOICE_PROVIDERS, EInvoiceProvider, FakeEInvoiceProvider } from '../src/finance/e-belge/einvoice-provider';
import { vknCheckDigit } from '../src/finance/ledger';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};

/** En küçük UBL-TR e-Fatura (tek kalem, %20 KDV). */
function ubl(o: { uuid: string; no: string; sender: string; receiver: string; profile?: string | null }) {
  const profile = o.profile === null ? '' : `<cbc:ProfileID>${o.profile ?? 'TICARIFATURA'}</cbc:ProfileID>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  ${profile}
  <cbc:ID>${o.no}</cbc:ID>
  <cbc:UUID>${o.uuid}</cbc:UUID>
  <cbc:IssueDate>${today()}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${o.sender}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Toptan Gıda Ltd.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${o.receiver}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">20.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">100.00</cbc:LineExtensionAmount>
    <cbc:PayableAmount currencyID="TRY">120.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">100.00</cbc:LineExtensionAmount>
    <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">20.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">20.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>Un</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">100.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;
}

describe('gelen e-faturaya kabul / ret yanıtı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let staff: { token: string };
  let fake: FakeEInvoiceProvider;
  const ownVkn = vkn();
  const supplierVkn = vkn();
  let seq = 0;
  const env = process.env.EINVOICE_DRIVER;

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const newDoc = (profile?: string | null) => {
    seq += 1;
    const uuid = randomUUID();
    return { uuid, xml: ubl({ uuid, no: `YNT2027${String(seq).padStart(9, '0')}`, sender: supplierVkn, receiver: ownVkn, profile }) };
  };
  const upload = async (profile?: string | null) => {
    const d = newDoc(profile);
    const r = await api().post('/finance/e-belge/upload').query({ businessId: A.businessId }).attach('file', Buffer.from(d.xml, 'utf8'), 'fatura.xml').expect(201);
    return r.body.incoming.id as string;
  };
  const respond = (id: string, body: object, p: { token: string } = A) => api(p).post(`/finance/e-belge/incoming/${id}/respond`).send(body);
  const revert = (id: string, p: { token: string } = A) => api(p).post(`/finance/e-belge/incoming/${id}/response/revert`).send({});
  const detail = async (id: string) => (await api().get(`/finance/e-belge/incoming/${id}`).expect(200)).body;
  const listIds = async (query: object) => ((await api().get('/finance/e-belge/incoming').query({ businessId: A.businessId, status: 'ALL', limit: 200, ...query }).expect(200)).body.items as any[]).map((i) => i.id);
  const settings = (secret?: string) => api().put('/finance/e-belge/settings').send({ businessId: A.businessId, provider: 'FAKE', username: 'kafe', ...(secret ? { secret } : {}) }).expect(200);

  beforeAll(async () => {
    process.env.EINVOICE_DRIVER = 'fake';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    fake = (app.get(EINVOICE_PROVIDERS) as EInvoiceProvider[]).find((p) => p.key === 'FAKE') as FakeEInvoiceProvider;
    A = await signup(app, 'Yanıt Kafe');
    await api().patch(`/businesses/${A.businessId}`).send({ taxNumber: ownVkn }).expect(200);
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const roles = await api().get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'Personel').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('yanit'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Ali Personel', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staff = { token: acc.body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    if (env === undefined) delete process.env.EINVOICE_DRIVER;
    else process.env.EINVOICE_DRIVER = env;
  });

  describe('entegratör bağlı değilken', () => {
    let id: string;
    it('kabul yalnız yerelde kaydedilir, "iletilmedi" diye işaretlenir ve geri alınır', async () => {
      id = await upload();
      const before = await detail(id);
      expect(before).toMatchObject({ responseStatus: 'NONE', responseApplicable: true, responseChannel: 'LOCAL', acceptBlockedReason: null, rejectBlockedReason: null });
      expect(new Date(before.responseDeadline).getTime() - new Date(before.receivedAt).getTime()).toBe(8 * DAY);
      expect(before.responseRemainingMs).toBeGreaterThan(7 * DAY);

      const r = await respond(id, { decision: 'ACCEPT' }).expect(201);
      expect(r.body.sent).toBe(false);
      expect(r.body.message).toContain("GİB'e iletilmedi");
      expect(r.body.incoming).toMatchObject({ responseStatus: 'ACCEPTED', responseSent: false, responseProvider: null, respondedByName: expect.any(String), revertBlockedReason: null });
      expect(r.body.incoming.rejectBlockedReason).toContain('geri alın');
      // Entegratör yokken aynı kararı yeniden göndermek bir şey iletmez.
      expect((await respond(id, { decision: 'ACCEPT' }).expect(409)).body.message).toContain('yeniden iletilemez');
      expect((await respond(id, { decision: 'REJECT', note: 'Yanlış' }).expect(409)).body.message).toContain('geri alın');

      const back = await revert(id).expect(201);
      expect(back.body).toMatchObject({ responseStatus: 'NONE', respondedByName: null, responseNote: null });
      expect((await revert(id).expect(409)).body.message).toContain('yanıt yok');
    });

    it('ret gerekçe ister; reddedilen fatura aktarılamaz, bağlanamaz; süzgeçte görünür', async () => {
      await respond(id, { decision: 'REJECT' }).expect(400);
      await respond(id, { decision: 'REJECT', note: '   ' }).expect(400);
      const r = await respond(id, { decision: 'REJECT', note: 'Fiyat siparişten yüksek' }).expect(201);
      expect(r.body.incoming).toMatchObject({ responseStatus: 'REJECTED', responseNote: 'Fiyat siparişten yüksek' });
      const conv = await api().post(`/finance/e-belge/incoming/${id}/convert`).send({ branchId: A.branchId, createParty: true }).expect(409);
      expect(conv.body).toMatchObject({ code: 'EINVOICE_REJECTED' });
      await api().post(`/finance/e-belge/incoming/${id}/link`).send({ invoiceId: randomUUID() }).expect(409);
      expect(await listIds({ response: 'REJECTED' })).toContain(id);
      expect(await listIds({ response: 'UNSENT' })).toContain(id);
      expect(await listIds({ response: 'ACCEPTED' })).not.toContain(id);
      const all = (await api().get('/finance/e-belge/incoming').query({ businessId: A.businessId, status: 'ALL' }).expect(200)).body;
      expect(all.responseCounts.REJECTED).toBeGreaterThanOrEqual(1);
    });

    it('ret geri alınınca aktarma açılır; aktarılan taslak iptal edilmeden reddedilemez', async () => {
      await revert(id).expect(201);
      const conv = await api().post(`/finance/e-belge/incoming/${id}/convert`).send({ branchId: A.branchId, createParty: true }).expect(201);
      const rej = await respond(id, { decision: 'REJECT', note: 'Mal gelmedi' }).expect(409);
      expect(rej.body.message).toContain('iptal edin');
      expect((await detail(id)).rejectBlockedReason).toContain('iptal edin');
      // Aktarılmış faturaya kabul verilebilir.
      await respond(id, { decision: 'ACCEPT' }).expect(201);
      expect(conv.body.invoiceId).toBeTruthy();
    });

    it('temel faturada ve profilsiz faturada yanıt yoktur', async () => {
      const temel = await upload('TEMELFATURA');
      const d = await detail(temel);
      expect(d).toMatchObject({ responseApplicable: false, responseDeadline: null, responseRemainingMs: null });
      expect(d.acceptBlockedReason).toContain('Temel faturada');
      const r = await respond(temel, { decision: 'ACCEPT' }).expect(409);
      expect(r.body).toMatchObject({ code: 'EINVOICE_RESPONSE_BLOCKED' });
      expect(r.body.message).toContain('Temel faturada');
      const bos = await upload(null);
      expect((await respond(bos, { decision: 'REJECT', note: 'x' }).expect(409)).body.message).toContain('senaryosu');
      expect(await listIds({ response: 'AWAITING' })).not.toContain(temel);
    });

    it('8 gün geçince yanıt engellenir ve nedeni söylenir', async () => {
      const late = await upload();
      expect(await listIds({ response: 'AWAITING' })).toContain(late);
      await db.query(`UPDATE incoming_einvoices SET created_at = now() - interval '9 days' WHERE id = $1`, [late]);
      const r = await respond(late, { decision: 'REJECT', note: 'Geç' }).expect(409);
      expect(r.body.message).toContain('doldu');
      expect(r.body.message).toContain('kabul edilmiş sayılır');
      expect((await detail(late)).responseRemainingMs).toBeLessThan(0);
      expect(await listIds({ response: 'AWAITING' })).not.toContain(late);
    });

    it('personel yanıt veremez, geri alamaz', async () => {
      const x = await upload();
      await respond(x, { decision: 'ACCEPT' }, staff).expect(403);
      await revert(x, staff).expect(403);
    });
  });

  describe('deneme entegratörü bağlıyken', () => {
    const synced = async () => {
      const d = newDoc();
      fake.inbox.push({ uuid: d.uuid, xml: d.xml });
      await api().post('/finance/e-belge/sync').send({ businessId: A.businessId }).expect(201);
      const row = await db.query(`SELECT id FROM incoming_einvoices WHERE business_id = $1 AND uuid = $2`, [A.businessId, d.uuid.toLowerCase()]);
      expect(row.rows).toHaveLength(1);
      return { id: row.rows[0].id as string, uuid: d.uuid };
    };

    it('ret entegratöre iletilir; kuyruktaki yanıt geri çekilir', async () => {
      await settings('dogru-parola');
      const { id, uuid } = await synced();
      expect((await detail(id)).responseChannel).toBe('PROVIDER');
      const r = await respond(id, { decision: 'REJECT', note: 'Eksik teslim' }).expect(201);
      expect(r.body.sent).toBe(true);
      expect(r.body.incoming).toMatchObject({ responseStatus: 'REJECTED', responseSent: true, responseProvider: 'FAKE', responseReference: expect.stringMatching(/^FAKE-YANIT-/), responseError: null, revertBlockedReason: null });
      expect(fake.responses.get(uuid.toLowerCase())).toMatchObject({ decision: 'REJECT', note: 'Eksik teslim', state: 'QUEUED' });
      expect((await respond(id, { decision: 'REJECT', note: 'tekrar' }).expect(409)).body.message).toContain('iletildi');

      await revert(id).expect(201);
      expect(fake.responses.has(uuid.toLowerCase())).toBe(false);
      expect((await detail(id)).responseStatus).toBe('NONE');
    });

    it("GİB'e ulaşan kabul geri alınamaz", async () => {
      const { id, uuid } = await synced();
      await respond(id, { decision: 'ACCEPT' }).expect(201);
      fake.deliver(uuid);
      const r = await revert(id).expect(409);
      expect(r.body).toMatchObject({ code: 'EINVOICE_REVERT_BLOCKED' });
      expect(r.body.message).toContain('geri alınamaz');
      expect((await detail(id)).responseStatus).toBe('ACCEPTED');
    });

    it('iletim hatası yazılır; parola düzelince aynı kararla yeniden iletilir', async () => {
      const { id } = await synced();
      await settings('yanlis-parola');
      const r = await respond(id, { decision: 'REJECT', note: 'Kalite düşük' }).expect(201);
      expect(r.body.sent).toBe(false);
      expect(r.body.message).toContain('iletilemedi');
      expect(r.body.incoming).toMatchObject({ responseStatus: 'REJECTED', responseSent: false, responseError: expect.stringContaining('kabul etmedi') });
      await settings('dogru-parola');
      const again = await respond(id, { decision: 'REJECT', note: 'Kalite düşük' }).expect(201);
      expect(again.body.incoming).toMatchObject({ responseSent: true, responseError: null, respondedByName: r.body.incoming.respondedByName });
    });

    it('entegratörde olmayan (elle yüklenen) faturada bilinmeyen ETTN hatası yazılır', async () => {
      const id = await upload();
      const r = await respond(id, { decision: 'ACCEPT' }).expect(201);
      expect(r.body.incoming).toMatchObject({ responseSent: false, responseError: expect.stringContaining('ETTN') });
      // İletilmeyen yanıt geri alınabilir.
      await revert(id).expect(201);
    });

    it('her yanıt ve geri alma denetim kaydına düşer', async () => {
      const logs = async (action: string) => (await api().get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
      const responded = await logs('einvoice.responded');
      const reverted = await logs('einvoice.response_reverted');
      expect(responded.length).toBeGreaterThanOrEqual(8);
      expect(reverted.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(responded)).toContain('Eksik teslim');
      expect(JSON.stringify(responded)).not.toContain('dogru-parola');
    });
  });
});
