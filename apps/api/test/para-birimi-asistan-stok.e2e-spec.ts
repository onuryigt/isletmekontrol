/**
 * Para birimi sözleşmesi, kendi birimini saklamayan kayıtlar: asistanın gider
 * ve vadesi geçen fatura yanıtları işletme ayarının birimiyle yazılır, birden
 * çok ayar varsa tutar verilmez. Stok kartı, satışlar ayardan farklı
 * birimdeyken reçete maliyetini satışın yanına yazmaz.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { productKeyOf } from '../src/sales/normalized';
import { as, createTestApp, setBusinessModel, signup, SignedUp, uniqueEmail } from './helpers';

const day = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const LIRA = /\bTL\b|₺/;

describe('asistan finans yanıtları ve stok kartında para birimi', () => {
  let app: INestApplication;
  let L: SignedUp; // yalnız lira
  let E: SignedUp; // yalnız avro
  let M: SignedUp; // lira işletmesi + avro işletmesi
  let C: SignedUp; // liradan avroya geçen
  let manager: string; // M'de yalnız lira şubesini gören müdür
  let n = 0;

  const api = (who: SignedUp, token = who.token) => as(app, token, who.accountId);
  const setCurrency = (who: SignedUp, currency: string) => api(who).patch(`/businesses/${who.businessId}`).send({ currency }).expect(200);
  const ask = async (who: SignedUp, tool: string, token = who.token) => {
    const m = (await api(who, token).post('/ai/ask').send({ text: 'Durum nedir?', tool }).expect(200)).body.messages[1];
    expect(m.intent).toBe(tool);
    return m as { content: string; table: { columns: string[]; rows: (string | number)[][] } | null };
  };
  /** Aracın ham çıktısı: ekrana gitmeyen `data` alanı da denetlenir. */
  async function raw(who: SignedUp, tool: string): Promise<any> {
    const { AccessService } = await import('../src/access/access.service');
    const { AiToolsService } = await import('../src/ai/tools');
    const { access } = (await app.get(AccessService).load(who.userId, who.accountId)) as { access: any };
    return app.get(AiToolsService).run(tool, access);
  }

  async function sell(who: SignedUp, businessId: string, branchId: string) {
    const src = await api(who).post('/sales-sources').send({ businessId, name: `Kasa ${++n}`, kind: 'API' }).expect(201);
    const key = (await api(who).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key;
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({
      sales: [{
        externalId: `satis-${n}`, soldAt: new Date(Date.now() - 60_000).toISOString(), total: 200,
        items: [
          { name: 'Tost', code: 'T1', quantity: 1, unitPrice: 200 },
          { name: 'Tost', code: 'T1', quantity: 1, unitPrice: 200, treat: true },
          { name: 'Tost', code: 'T1', quantity: 1, unitPrice: 200, treat: true, discountName: 'Personel tüketimi' },
        ],
      }],
    }).expect(200);
  }
  /** 100,00 gider ve vadesi geçmiş 10,10 tedarikçi faturası. */
  async function spend(who: SignedUp, businessId: string, branchId: string) {
    const categoryId = (await api(who).get('/finance/categories').query({ businessId }).expect(200)).body.items.find((c: any) => c.name === 'Kira').id;
    await api(who).post('/finance/expenses').send({ branchId, categoryId, businessDate: day(0), amount: 10_000, paymentMethod: 'BANK_TRANSFER' }).expect(201);
    const partyId = (await api(who).post('/finance/parties').send({ businessId, name: 'Toptancı', isSupplier: true }).expect(201)).body.id;
    const inv = (await api(who).post('/finance/invoices').send({
      branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: `PB-${++n}`, documentDate: day(10), dueDate: day(3),
      lines: [{ productName: 'Un', quantity: 1, unit: 'adet', unitPrice: 1_000, vatRate: 1 }],
    }).expect(201)).body;
    expect(inv.grandTotal).toBe(1_010);
    await api(who).post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
  }
  /** Birimi 1,00 olan malzemeden iki tane isteyen tost reçetesi. */
  async function recipe(who: SignedUp) {
    const adet = (await api(who).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const depo = (await api(who).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === who.branchId).id;
    const categoryId = (await api(who).post('/stock/categories').send({ businessId: who.businessId, name: 'Fırın' }).expect(201)).body.id;
    const bread = (await api(who).post('/stock/products').send({ businessId: who.businessId, categoryId, name: 'Ekmek', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(who).post('/stock/entries').send({ warehouseId: depo, entryDate: day(1), lines: [{ productId: bread, quantity: 20, unitId: adet, unitPrice: 100 }] }).expect(201);
    await api(who).post('/stock/recipes').send({ businessId: who.businessId, kind: 'MENU', productKey: productKeyOf('Tost', 'T1'), name: 'Tost', lines: [{ productId: bread, quantity: 2, unitId: adet }] }).expect(201);
  }
  const pulse = async (who: SignedUp) => {
    const body = (await api(who).get('/overview/stock-pulse').query({ preset: 'today' }).expect(200)).body;
    return { ...body, by: Object.fromEntries(body.lines.map((l: any) => [l.kind, l])) };
  };

  beforeAll(async () => {
    app = await createTestApp();
    L = await signup(app, 'Lira Kafe');
    E = await signup(app, 'Avro Kafe');
    M = await signup(app, 'Karışık Kafe');
    C = await signup(app, 'Değişen Kafe');
    for (const who of [L, E, M, C]) {
      await setBusinessModel(who.accountId, 'MULTI_BRANCH');
      for (const m of ['STOCK', 'FINANCE', 'AI']) await api(who).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    }
    await setCurrency(E, 'EUR');
    for (const who of [L, E, M, C]) await sell(who, who.businessId, who.branchId);
    await setCurrency(C, 'EUR');
    for (const who of [L, E, M, C]) await spend(who, who.businessId, who.branchId);
    const businessId = (await api(M).post('/businesses').send({ name: 'Avro Şubesi', currency: 'EUR' }).expect(201)).body.id;
    const branchId = (await api(M).post('/branches').send({ businessId, name: 'Avro' }).expect(201)).body.id;
    await spend(M, businessId, branchId);
    for (const who of [M, C]) await recipe(who);

    const role = (await api(M).post('/roles').send({ name: 'Finans', permissions: ['AI_USE', 'FINANCE_VIEW'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api(M).post('/invitations').send({ email: uniqueEmail('finans'), roleId: role, units: [{ branchId: M.branchId }] }).expect(201);
    manager = (await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Lira Müdürü', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('lira hesabında gider ve fatura yanıtı eskisi gibi', async () => {
    const e = await ask(L, 'expenses_month');
    expect(e.content).toMatch(/^Bu ay \(\S+–\S+\) 1 gider kaydı, toplam 100,00 TL\. Ciroya oranı %50\.$/);
    expect(e.table).toEqual({ columns: ['Kategori', 'Tutar', 'Kayıt', 'Pay'], rows: [['Kira', '100,00 TL', 1, '%100']] });
    expect((await raw(L, 'expenses_month')).data).toEqual({ from: `${day(0).slice(0, 7)}-01`, to: day(0), total: 10_000, count: 1, currency: 'TRY', unit: 'kuruş' });
    const i = await ask(L, 'overdue_invoices');
    expect(i.content).toBe('Vadesi geçen 1 tedarikçi faturası (10,10 TL borç) ve 0 müşteri faturası (0,00 TL alacak) var.');
    expect(i.table!.rows[0]).toEqual(['Vadesi geçen borç', 1, '10,10 TL']);
  });

  it('avro hesabı tutarları kendi koduyla okur', async () => {
    const e = await ask(E, 'expenses_month');
    expect(e.content).toContain('1 gider kaydı, toplam 100,00 EUR. Ciroya oranı %50.');
    expect(e.table!.rows).toEqual([['Kira', '100,00 EUR', 1, '%100']]);
    const i = await ask(E, 'overdue_invoices');
    expect(i.content).toBe('Vadesi geçen 1 tedarikçi faturası (10,10 EUR borç) ve 0 müşteri faturası (0,00 EUR alacak) var.');
    expect(i.table!.rows.map((r) => r[2])).toEqual(['10,10 EUR', '0,00 EUR', '0,00 EUR', '0,00 EUR']);
    for (const tool of ['expenses_month', 'overdue_invoices']) {
      const r = await raw(E, tool);
      expect(r.data.currency).toBe('EUR');
      expect(JSON.stringify(r)).not.toMatch(LIRA);
    }
    expect(JSON.stringify(await ask(E, 'daily_priorities'))).not.toMatch(LIRA);
  });

  it('karışık hesapta yalnız adet verilir; tutar ve pay hiçbir alanda yoktur', async () => {
    const e = await ask(M, 'expenses_month');
    expect(e.content).toMatch(/^Bu ay \(\S+–\S+\) 2 gider kaydı var\. Birden çok para birimi olduğu için tutar verilmedi; Giderler sayfasında bir şube seçin\.$/);
    expect(e.table!.columns).toEqual(['Kategori', 'Kayıt']);
    expect(e.table!.rows.reduce((a, r) => a + Number(r[1]), 0)).toBe(2);
    expect((await raw(M, 'expenses_month')).data).toEqual({ from: `${day(0).slice(0, 7)}-01`, to: day(0), count: 2, currency: null, currencies: ['EUR', 'TRY'] });

    const i = await ask(M, 'overdue_invoices');
    expect(i.content).toBe('Vadesi geçen 2 tedarikçi faturası ve 0 müşteri faturası var. Birden çok para birimi olduğu için tutar verilmedi; Faturalar sayfasında bir şube seçin.');
    expect(i.table!.columns).toEqual(['', 'Adet']);
    expect(i.table!.rows[0]).toEqual(['Vadesi geçen borç', 2]);
    expect((await raw(M, 'overdue_invoices')).data).toEqual({ overduePayable: { count: 2 }, overdueReceivable: { count: 0 }, awaitingApproval: 0, currency: null, currencies: ['EUR', 'TRY'] });
    // Günün öncelikleri aynı yanıtı kullanır; geciken fatura öncelikli kalır.
    const p = await ask(M, 'daily_priorities');
    expect(p.table!.rows.find((r) => r[0] === 'Finans')).toEqual(['Finans', i.content, 'Vadesi geçen ödemeleri ve tahsilatları inceleyin.']);
  });

  it('yalnız lira şubesini gören müdür kendi tutarını görür', async () => {
    expect((await ask(M, 'expenses_month', manager)).content).toContain('1 gider kaydı, toplam 100,00 TL.');
    expect((await ask(M, 'overdue_invoices', manager)).content).toContain('1 tedarikçi faturası (10,10 TL borç)');
  });

  it('aranan fatura ve cari kendi işletmesinin birimiyle yazılır', async () => {
    const find = async (who: SignedUp, text: string, tool: string) => {
      const m = (await api(who).post('/ai/ask').send({ text }).expect(200)).body.messages[1];
      expect(m.intent).toBe(tool);
      return m;
    };
    const no = async (who: SignedUp) => (await api(who).get('/finance/invoices').expect(200)).body.items[0].documentNo;
    expect((await find(L, `${await no(L)} numaralı fatura`, 'find_invoice')).content).toContain('10,10 TL');
    const invoice = await find(E, `${await no(E)} numaralı fatura`, 'find_invoice');
    expect(invoice.content).toContain('10,10 EUR');
    expect(JSON.stringify(invoice)).not.toMatch(LIRA);
    const parties = await find(M, 'Toptancı carisi', 'find_party');
    expect(parties.table.rows.map((r: string[]) => r[2]).sort()).toEqual(['10,10 EUR', '10,10 TL']);
  });

  it('gider başka birimdeki satışa oranlanmaz', async () => {
    const e = await ask(C, 'expenses_month');
    expect(e.content).toContain('1 gider kaydı, toplam 100,00 EUR.');
    expect(e.content).not.toContain('Ciroya oranı');
  });

  it('stok kartı: ayar satışların biriminden farklıysa reçete maliyeti verilmez', async () => {
    const changed = await pulse(C);
    expect(changed).toMatchObject({ currency: 'TRY', currencies: ['TRY'], costAvailable: true, coverage: { items: 0, known: 0 } });
    expect(Object.keys(changed.by)).toEqual(['sale', 'waste', 'treat', 'staff']);
    expect(changed.by.sale).toMatchObject({ revenue: 20_000, value: 20_000 });
    // Kalem sayısı da sıfır: ekran bu satırda "0" değil "–" gösterir, eksik reçete uyarısı çıkmaz.
    for (const kind of ['sale', 'treat', 'staff']) expect(changed.by[kind]).toMatchObject({ quantity: 1, value: 20_000, cost: null, items: 0, knownItems: 0, unknown: [] });

    // Ayar satışların birimine dönünce maliyet yine gelir.
    await setCurrency(C, 'TRY');
    const back = await pulse(C);
    for (const kind of ['sale', 'treat', 'staff']) expect(back.by[kind]).toMatchObject({ cost: 200, items: 1, knownItems: 1 });
    expect(back.coverage).toEqual({ items: 1, known: 1 });
  });

  it('stok kartı: satışı olmayan avro işletmesi lira maliyetini gizlemez', async () => {
    const m = await pulse(M);
    expect(m).toMatchObject({ currency: 'TRY', branchCount: 2, coverage: { items: 1, known: 1 } });
    expect(m.by.sale).toMatchObject({ revenue: 20_000, cost: 200 });
  });
});
