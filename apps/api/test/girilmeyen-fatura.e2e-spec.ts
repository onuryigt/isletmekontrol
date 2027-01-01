/** Girilmesi unutulan düzenli alış faturası: docs/sozlesme/girilmeyen-fatura.md. Hesap kuralları src/finance/missing-invoices.spec.ts'te. */
import { MerkezKit, merkezKit, Kisi } from './merkez-kit';
import { istDayAgo } from './saat-kit';

const TOTAL = 12_000;

describe('girilmesi unutulan düzenli alış faturası', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let personel: Kisi;
  let no = 0;

  const tedarikci = async (name: string, over: object = {}) => (await k.api(k.A).post('/finance/parties').send({ businessId: k.A.businessId, name, isSupplier: true, ...over }).expect(201)).body.id as string;
  const fatura = async (partyId: string, back: number, over: object = {}) =>
    (await k.api(k.A).post('/finance/invoices').send({
      branchId: k.A.branchId, partyType: 'SUPPLIER', kind: 'PURCHASE', partyId, documentNo: `AF-${++no}`, documentDate: istDayAgo(back),
      lines: [{ productName: 'Mal', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }], ...over,
    }).expect(201)).body.id as string;
  const aylik = async (partyId: string, over: object = {}, backs = [130, 100, 70, 40]) => {
    for (const b of backs) await fatura(partyId, b, over);
  };
  const liste = async (p: { token: string } = k.A, q: object = {}) => (await k.api(p).get('/finance/invoices/missing').query({ businessId: k.A.businessId, ...q }).expect(200)).body;
  const adlar = async () => (await liste()).items.map((i: { name: string }) => i.name);
  const karar = (body: object, p: { token: string } = k.A) => k.api(p).post('/finance/invoices/missing/decision').send({ branchId: k.A.branchId, ...body });

  beforeAll(async () => {
    k = await merkezKit('Eksik Fatura');
    await k.api(k.A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await k.api(k.A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
  });
  afterAll(() => k.kapat());

  let elektrik: string;
  it('her ay gelen ve bu dönem girilmemiş fatura gelir; taslağı olan, iptal edileni yenisi sayılmaz', async () => {
    elektrik = await tedarikci('Ada Elektrik', { phone: '0212 000 00 01' });
    await aylik(elektrik);
    const taslak = await tedarikci('Bora Gıda');
    await aylik(taslak);
    await fatura(taslak, 9);

    expect(await liste()).toEqual({
      total: TOTAL,
      stopped: [],
      items: [{
        partyId: elektrik, name: 'Ada Elektrik', phone: '0212 000 00 01', branchId: k.A.branchId, branchName: expect.any(String),
        everyDays: 30, monthly: false, lastDay: istDayAgo(40), expectedDay: istDayAgo(10), missed: 1, usualAmount: TOTAL, amount: TOTAL,
        deliveries: 0, inbox: null, expenseDay: null, smallExpense: null, smallExpenses: [], canCreate: true, canDecide: true,
      }],
    });

    await k.db.query(`UPDATE ledger_invoices SET status='CANCELLED' WHERE party_id=$1 AND document_date=$2`, [taslak, istDayAgo(9)]);
    expect(await adlar()).toEqual(['Ada Elektrik', 'Bora Gıda']);
    await k.api(k.A).post(`/finance/parties/${taslak}/archive`).expect(200);
    expect(await adlar()).toEqual(['Ada Elektrik']);
  });

  it('faturadan sonra gelen mal ve kutuda bekleyen e-fatura yazılır', async () => {
    await k.api(k.A).get('/stock/warehouses').expect(200);
    await k.db.query(
      `INSERT INTO stock_entries (id, account_id, business_id, branch_id, warehouse_id, entry_date, supplier_id, created_by_name, updated_at)
       SELECT gen_random_uuid(), account_id, $1, branch_id, id, d::date, $2, 'Deneme', now() FROM stock_warehouses, unnest($3::text[]) d WHERE branch_id=$4 AND archived_at IS NULL`,
      [k.A.businessId, elektrik, [istDayAgo(50), istDayAgo(12), istDayAgo(5)], k.A.branchId],
    );
    await fatura(elektrik, 5, { kind: 'DISPATCH' });
    await k.db.query(
      `INSERT INTO incoming_einvoices (id, account_id, business_id, source, uuid, document_no, issue_date, sender_tax_id, sender_name, line_total, tax_total, payable_amount, party_id, created_by_name, updated_at)
       SELECT gen_random_uuid(), account_id, id, 'UPLOAD', 'ettn-1', 'GIB1', $2::date, '1234567890', 'Ada', 100, 20, 120, $3, 'Deneme', now() FROM businesses WHERE id=$1`,
      [k.A.businessId, istDayAgo(8), elektrik],
    );
    const [x] = (await liste()).items;
    expect(x).toMatchObject({ deliveries: 2, inbox: { documentNo: 'GIB1', day: istDayAgo(8), amount: 120, currency: 'TRY', shared: false } });
    // Aynı tedarikçi öteki şubeye de kesiyor: e-fatura onun olabilir.
    await fatura(elektrik, 20, { branchId: k.sube2 });
    expect((await liste()).items[0].inbox.shared).toBe(true);
    await k.db.query(`UPDATE incoming_einvoices SET response_status='REJECTED' WHERE document_no='GIB1'`);
    expect((await liste()).items[0].inbox).toBeNull();
  });

  it('sabit maliyeti tanımlı ya da gideri doğrudan yazılmış tedarikçi söylenmez', async () => {
    const kira = await tedarikci('Cem Emlak');
    await aylik(kira);
    const su = await tedarikci('Deniz Su');
    await aylik(su);
    expect(await adlar()).toEqual(['Ada Elektrik', 'Cem Emlak', 'Deniz Su']);
    const kategori = (await k.api(k.A).get('/finance/categories').query({ businessId: k.A.businessId }).expect(200)).body;
    const categoryId = (kategori.items ?? kategori)[0].id;
    await k.api(k.A).post('/finance/recurring-costs').send({ branchId: k.A.branchId, categoryId, name: 'Kira', supplierId: kira, amount: TOTAL, schedule: 'MONTHLY', monthDays: [1], startDate: istDayAgo(0) }).expect(201);
    await k.api(k.A).post('/finance/expenses').send({ branchId: k.A.branchId, categoryId, supplierId: su, amount: TOTAL, businessDate: istDayAgo(6), paymentMethod: 'BANK_TRANSFER' }).expect(201);
    expect(await adlar()).toEqual(['Ada Elektrik']);

    // İlk eksik dönem gider yazılmış, sonraki yok: yalnız bir dönem eksiktir.
    const gaz = await tedarikci('Ece Gaz');
    await aylik(gaz, {}, [160, 130, 100, 70]);
    const satir = async () => (await liste()).items.find((i: { partyId: string }) => i.partyId === gaz);
    expect(await satir()).toMatchObject({ missed: 2, amount: 2 * TOTAL, expectedDay: istDayAgo(40), expenseDay: null });
    // Aynı firmadan küçük bir fiş o dönemin faturası değildir.
    await k.api(k.A).post('/finance/expenses').send({ branchId: k.A.branchId, categoryId, supplierId: gaz, amount: Math.floor(TOTAL / 3), businessDate: istDayAgo(42), paymentMethod: 'CASH' }).expect(201);
    expect(await satir()).toMatchObject({ missed: 2, expenseDay: null, smallExpense: { day: istDayAgo(42), amount: Math.floor(TOTAL / 3) } });
    await k.api(k.A).post('/finance/expenses').send({ branchId: k.A.branchId, categoryId, supplierId: gaz, amount: TOTAL, businessDate: istDayAgo(41), paymentMethod: 'BANK_TRANSFER' }).expect(201);
    expect(await satir()).toMatchObject({ missed: 1, amount: TOTAL, expectedDay: istDayAgo(11), expenseDay: istDayAgo(41) });
    await k.api(k.A).post(`/finance/parties/${gaz}/archive`).expect(200);
  });

  it('bu dönem gelmeyecek ve artık beklenmiyor kararı; geri alınır, yeni fatura girilince düşer', async () => {
    const p = await tedarikci('Ege Temizlik');
    await aylik(p);
    await karar({ partyId: p, decision: 'SKIP', expectedDay: istDayAgo(11) }).expect(409);
    await karar({ partyId: p, decision: 'SKIP' }).expect(400);
    await karar({ partyId: p, decision: 'SKIP', expectedDay: istDayAgo(10) }).expect(200);
    let son = await liste();
    expect(son.items.map((i: { partyId: string }) => i.partyId)).not.toContain(p);
    expect(son.stopped).toEqual([]);
    await karar({ partyId: p, decision: 'EXPECT' }).expect(200);
    expect(await adlar()).toContain('Ege Temizlik');

    await karar({ partyId: p, decision: 'STOP', expectedDay: istDayAgo(10) }).expect(200);
    son = await liste();
    expect(son.stopped).toEqual([expect.objectContaining({ partyId: p, name: 'Ege Temizlik', branchId: k.A.branchId, lastDay: istDayAgo(40), canDecide: true })]);
    await fatura(p, 39);
    son = await liste();
    expect(son.stopped).toEqual([]);
    expect(son.items).toContainEqual(expect.objectContaining({ partyId: p, lastDay: istDayAgo(39), missed: 1 }));
    expect((await k.izler('ledger.expected_invoice_decided')).length).toBe(3);
  });

  it('şube müdürü yalnız kendi şubesini görür; yetkisiz görmez ve karar veremez', async () => {
    const p = await tedarikci('Fidan Tüp');
    await aylik(p, { branchId: k.sube2 });
    const m = await liste(mudur);
    expect(m.items.map((i: { name: string }) => i.name)).toEqual(['Fidan Tüp']);
    expect((await liste(k.A, { branchId: k.sube2 })).items).toHaveLength(1);
    await karar({ partyId: elektrik, decision: 'EXPECT' }, mudur).expect(403);
    await k.api(personel).get('/finance/invoices/missing').expect(403);
    await k.api(k.B).get('/finance/invoices/missing').query({ businessId: k.A.businessId }).expect(403);
  });
});
