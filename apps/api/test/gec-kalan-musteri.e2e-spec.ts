/** Bu kez geç kalan müşteri: docs/sozlesme/gec-kalan-musteri.md. Hesap kuralları src/finance/late-payers.spec.ts'te. */
import { MerkezKit, merkezKit, Kisi } from './merkez-kit';
import { istDayAgo } from './saat-kit';

const TOTAL = 12_000;

describe('bu kez geç kalan müşteri', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let personel: Kisi;
  let no = 0;

  const musteri = async (name: string, over: object = {}) => (await k.api(k.A).post('/finance/parties').send({ businessId: k.A.businessId, name, isCustomer: true, ...over }).expect(201)).body.id as string;
  const belge = async (body: object) => {
    const id = (await k.api(k.A).post('/finance/invoices').send({ branchId: k.A.branchId, partyType: 'CUSTOMER', ...body }).expect(201)).body.id as string;
    await k.api(k.A).post(`/finance/invoices/${id}/approve`).send({}).expect(200);
    return id;
  };
  const satis = (partyId: string, back: number, over: object = {}) =>
    belge({ kind: 'SALES', partyId, documentNo: `SF-${++no}`, documentDate: istDayAgo(back), lines: [{ productName: 'Yemek', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }], ...over });
  const tahsilat = (partyId: string, back: number, invoiceId?: string) =>
    belge({ kind: 'COLLECTION', partyId, documentDate: istDayAgo(back), paymentMethod: 'BANK_TRANSFER', amount: TOTAL, allocations: invoiceId ? [{ invoiceId, amount: TOTAL }] : [] });
  /** Dört faturayı da 10 günde ödemiş. */
  const aliskanlik = async (partyId: string) => {
    for (const back of [140, 110, 80, 50]) await tahsilat(partyId, back - 10, await satis(partyId, back));
  };
  const liste = async (p: { token: string } = k.A) => (await k.api(p).get('/finance/parties/late-payers').query({ businessId: k.A.businessId }).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Geç Kalan');
    await k.api(k.A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
  });
  afterAll(() => k.kapat());

  it('alışkanlığını aşan müşteri en eski faturası ve telefonuyla gelir; zamanında ödeyen ve yeni müşteri gelmez', async () => {
    const geciken = await musteri('Ada Ofis', { phone: '0532 000 00 01', contactName: 'Derya' });
    await aliskanlik(geciken);
    const acik = await satis(geciken, 25);
    await satis(geciken, 5);
    const duzenli = await musteri('Bora Ltd.');
    await aliskanlik(duzenli);
    await satis(duzenli, 9);
    const yeni = await musteri('Yeni Firma');
    await satis(yeni, 90);

    expect(await liste()).toEqual({
      total: TOTAL,
      items: [
        {
          id: geciken, name: 'Ada Ofis', contactName: 'Derya', phone: '0532 000 00 01', usualDays: 10, settled: 4, count: 1, amount: TOTAL, promise: null, canManage: true,
          oldest: expect.objectContaining({ id: acik, day: istDayAgo(25), daysOpen: 25 }),
        },
      ],
    });
  });

  it('söz görünür; itirazlı fatura ve eşlenmemiş tahsilat listeden düşürür', async () => {
    const [{ id, oldest }] = (await liste()).items;
    await k.api(k.A).post(`/finance/parties/${id}/payment-promises`).send({ side: 'RECEIVABLE', promiseDate: istDayAgo(-3), amount: 5_000 }).expect(201);
    expect((await liste()).items[0].promise).toEqual({ day: istDayAgo(-3), amount: 5_000 });

    const itiraz = (await k.api(k.A).post(`/finance/invoices/${oldest.id}/disputes`).send({ raisedBy: 'PARTY', reason: 'Tutar yanlış' }).expect(201)).body.id;
    expect((await liste()).items).toEqual([]);
    await k.api(k.A).post(`/finance/invoice-disputes/${itiraz}/resolve`).send({ outcome: 'REJECTED', note: 'Tutar doğru' }).expect(200);
    expect((await liste()).items).toHaveLength(1);

    const ikinci = await musteri('Cem A.Ş.');
    await aliskanlik(ikinci);
    await satis(ikinci, 30);
    expect((await liste()).items.map((i: any) => i.name)).toEqual(['Cem A.Ş.', 'Ada Ofis']);
    await tahsilat(ikinci, 1);
    expect((await liste()).items.map((i: any) => i.name)).toEqual(['Ada Ofis']);
  });

  it('fatura seçilmeden yapılan ödeme planı müşteriyi listeden düşürür', async () => {
    const id = await musteri('Taksitli A.Ş.');
    await aliskanlik(id);
    await satis(id, 30);
    await satis(id, 28);
    const mine = async () => (await liste()).items.find((i: any) => i.id === id);
    expect(await mine()).toMatchObject({ count: 2, amount: 2 * TOTAL });
    await k.api(k.A).post(`/finance/parties/${id}/payment-plans`).send({ side: 'RECEIVABLE', totalAmount: TOTAL, count: 2, firstDueDate: istDayAgo(-10), interval: 'MONTH' }).expect(201);
    expect(await mine()).toMatchObject({ count: 1, amount: TOTAL });
    // Plandan sonraki faturasını ödeyince plan azalmaz: eski fatura listeye dönmez.
    await k.db.query(`UPDATE ledger_payment_plans SET count_from = $2::date WHERE party_id = $1`, [id, istDayAgo(5)]);
    await tahsilat(id, 0, await satis(id, 2));
    expect(await mine()).toMatchObject({ count: 1, amount: TOTAL });
  });

  it('başka şubenin müdürü bu şubenin alacağını görmez; personel ve komşu hesap giremez', async () => {
    expect((await liste(mudur)).items).toEqual([]);
    await k.api(personel).get('/finance/parties/late-payers').expect(403);
    await k.api(k.B, k.B).get('/finance/parties/late-payers').query({ businessId: k.A.businessId }).expect((r) => expect([403, 404]).toContain(r.status));
  });
});
