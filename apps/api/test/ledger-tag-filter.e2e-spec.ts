/**
 * Fatura listesinde etiket süzgeci: etiket belgenin kendisine ya da yalnızca
 * bir kalemine takılmış olabilir; ikisinde de belge listede görünür. Etiketi
 * taşımayan belge ve başka hesabın belgesi görünmez.
 */
import { INestApplication } from '@nestjs/common';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp } from './helpers';

const TZ = 'Europe/Istanbul';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('fatura listesi: kalem etiketiyle süzme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const api = (account: SignedUp) => as(app, account.token, account.accountId);
  let n = 0;
  const purchase = (account: SignedUp, supplierId: string, over: object = {}) => ({
    branchId: account.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `ET-${++n}`,
    documentDate: today(),
    lines: [{ productName: 'Un', quantity: 2, unit: 'adet', unitPrice: 5_000, vatRate: 20 }],
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp({ mail: new MemoryMailSender() });
    A = await signup(app, 'Etiket Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await app.close();
  });

  it('kalemine etiket takılan belge de, belgeye takılan da listede çıkar', async () => {
    const supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Sebze', isSupplier: true }).expect(201)).body.id;
    const tagId = (await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Hammadde', direction: 'EXPENSE', color: 'amber' }).expect(201)).body.id;
    const otherTagId = (await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Kira', direction: 'EXPENSE', color: 'blue' }).expect(201)).body.id;

    const onLine = (
      await api(A)
        .post('/finance/invoices')
        .send(purchase(A, supplierId, { lines: [{ productName: 'Şeker', quantity: 1, unit: 'kg', unitPrice: 4_000, vatRate: 10, tagIds: [tagId] }, { productName: 'Tuz', quantity: 1, unit: 'kg', unitPrice: 1_000, vatRate: 10 }] }))
        .expect(201)
    ).body;
    const onDoc = (await api(A).post('/finance/invoices').send(purchase(A, supplierId, { tagIds: [tagId] })).expect(201)).body;
    const untagged = (await api(A).post('/finance/invoices').send(purchase(A, supplierId, { tagIds: [otherTagId] })).expect(201)).body;

    const ids = (await api(A).get('/finance/invoices').query({ tagId }).expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(ids.sort()).toEqual([onLine.id, onDoc.id].sort());
    expect(ids).not.toContain(untagged.id);

    // Diğer süzgeçlerle birlikte de çalışır: arama yalnızca kalem etiketli belgeyi bırakır.
    const searched = (await api(A).get('/finance/invoices').query({ tagId, q: 'Şeker' }).expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(searched).toEqual([onLine.id]);

    // Başka hesap aynı etiket kimliğiyle hiçbir belge göremez.
    expect((await api(B).get('/finance/invoices').query({ tagId }).expect(200)).body.items).toEqual([]);
  });
});
