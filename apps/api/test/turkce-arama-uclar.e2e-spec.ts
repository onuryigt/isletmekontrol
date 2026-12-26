/**
 * Ortak arama kuralı ekranların kullandığı gerçek uçlarda: müşteri, kişi,
 * tedarikçi, stok, fatura, gider, sadakat üyesi. Arama başka hesabın ya da
 * yetki dışındaki şubenin kaydını getirmez.
 */
import { INestApplication } from '@nestjs/common';

import { foldTr } from '../src/db/tr-search';
import { as, createTestApp, signup, SignedUp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const NAMES = ['IŞIK Gıda', 'ılık süt', 'İĞDE', 'ÇİĞ KÖFTE', 'çiğ köfte (acısız)', '%50 İndirim', 'a_b', `Şef'in "Özel"i`, 'مطعم النور', 'ISIRGAN', 'Üzüm ÖZÜ', 'C:\\Ürün', 'KÂĞIT Havlu'];
const TERMS = ['IŞIK', 'ışık', 'Işık', 'ışIK', 'isik', 'ISIK', 'iğde', 'İĞDE', 'IGDE', 'igde', 'ılık', 'ILIK', 'ılık  süt', 'çiğ köfte', 'ÇİĞ KÖFTE', 'cig kofte', 'Köfte (ACI', '%', '%5', '_', '_b', '\\', ':\\ü', `şef'in "ö`, 'النور', 'مطعم', 'ısırgan', 'özü', ' süt ', 'kâğıt', 'KÂĞIT', 'sosis'];

describe('Türkçe arama: uçlar', () => {
  let app: INestApplication;
  let K: DeliveryKit;
  let B: SignedUp;
  beforeAll(async () => {
    app = await createTestApp();
    K = await deliveryKit(app, 'IŞIK İşletmesi');
    B = await signup(app, 'IŞIK Rakip');
  });
  afterAll(() => app.close());

  it('her uç aynı kuralla arar', async () => {
    const { api, businessId, branchId } = K;
    for (const m of ['FINANCE', 'STOCK', 'LOYALTY']) await api.put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const rival = as(app, B.token, B.accountId);
    await rival.put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await rival.post('/finance/parties').send({ businessId: B.businessId, name: 'IŞIK Rakip Gıda', isSupplier: true }).expect(201);
    const categoryId = (await api.post('/stock/categories').send({ businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const unitId = (await api.get('/stock/units').expect(200)).body.items[0].id;
    const expenseCategory = (await api.get('/finance/categories').query({ businessId }).expect(200)).body.items[0].id;
    await api.put('/loyalty/program').send({ businessId, enabled: true, active: true }).expect((r) => { if (r.status >= 500) throw new Error(r.text); });
    for (const [i, name] of NAMES.entries()) {
      const partyId = (await api.post('/finance/parties').send({ businessId, name, isSupplier: true }).expect(201)).body.id;
      await api.post('/stock/products').send({ businessId, categoryId, name, unitId }).expect(201);
      await api.post('/finance/expenses').send({ branchId, categoryId: expenseCategory, businessDate: day(), amount: 100, paymentMethod: 'CASH', description: name }).expect(201);
      const invoice = (await api.post('/finance/invoices').send({ branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: `9-${i}`, documentDate: day(), lines: [{ productName: name, quantity: 1, unit: 'kg', unitPrice: 100, vatRate: 1 }] }).expect(201)).body.id;
      await api.post(`/finance/invoices/${invoice}/approve`).send({}).expect((r) => { if (r.status >= 300) throw new Error(r.text); });
      await api.post('/loyalty/members').send({ businessId, name, consent: true }).expect(201);
      await K.save('/import', { rows: [{ name, kind: 'x', phone: '0532' + String(1_000_000 + i) }] });
    }
    const read: Record<string, (q: string) => Promise<string[]>> = {
      cari: async (q) => (await api.get('/finance/parties').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.name),
      stok: async (q) => (await api.get('/stock/products').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.name),
      stokSeviye: async (q) => (await api.get('/stock/levels').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.name ?? x.product.name),
      gider: async (q) => (await api.get('/finance/expenses').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.description),
      fatura: async (q) => (await api.get('/finance/invoices').query({ businessId, q }).expect(200)).body.items.map((x: any) => NAMES[Number(x.documentNo.slice(2))]),
      kalem: async (q) => (await api.get('/finance/invoice-lines').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.productName),
      sadakat: async (q) => (await api.get('/loyalty/members').query({ businessId, q }).expect(200)).body.items.map((x: any) => x.name),
      musteri: async (q) => (await K.save('/customers', { query: q })).body.map((x: any) => x.name),
    };
    const wrong: unknown[] = [];
    for (const q of TERMS) {
      const expected = NAMES.filter((n) => foldTr(n).includes(foldTr(q))).sort();
      for (const [where, run] of Object.entries(read)) {
        const got = (await run(q)).sort();
        if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push({ where, q, got, expected });
      }
    }
    expect(wrong).toEqual([]);
  });

  it('kişi araması ve yetki sınırı: şube müdürü başka şubeyi ve hesabı bulmaz', async () => {
    const { api, businessId, branchId, kit } = K;
    const other = (await api.post('/branches').send({ businessId, name: 'IĞDIR Şubesi' }).expect((r) => { if (r.status >= 300) throw new Error(r.text); })).body.id;
    await kit.invite('Personel', [{ branchId: other }], 'ILGIN IŞIKLI');
    const mine = await kit.invite('Personel', [{ branchId }], 'Işıl Çığ');
    const manager = await kit.invite('Şube Müdürü', [{ branchId }], 'Müdür Bey');
    const titles = async (token: string, q: string) =>
      (await as(app, token, K.accountId).get('/search').query({ q }).expect(200)).body.groups.flatMap((g: any) => g.items.map((i: any) => i.title)).sort();
    for (const q of ['ışı', 'IŞI', 'isi', 'ISI']) {
      expect(await titles(K.owner.token, q)).toEqual(expect.arrayContaining(['ILGIN IŞIKLI', 'Işıl Çığ', 'IŞIK Gıda']));
      const seen = await titles(manager.token, q);
      expect(seen).toContain('Işıl Çığ');
      expect(seen).not.toContain('ILGIN IŞIKLI');
      expect(JSON.stringify([seen, await titles(K.owner.token, q)])).not.toContain('Rakip');
    }
    expect(mine.membershipId).toBeTruthy();
    expect(await titles(K.owner.token, 'ığdır')).toContain('IĞDIR Şubesi');
    expect(await titles(manager.token, 'ığdır')).toEqual([]);
    // Yakın yazım da aynı sınırda kalır.
    for (const [q, title] of [['iğdit', 'IĞDIR Şubesi'], ['ilgım', 'ILGIN IŞIKLI']]) {
      expect(await titles(K.owner.token, q)).toContain(title);
      expect(await titles(manager.token, q)).not.toContain(title);
    }
    expect(await titles(manager.token, 'ısıl çıg')).toContain('Işıl Çığ');
    expect(await titles(manager.token, 'işil çit')).toEqual(['Işıl Çığ']);
  });
});
