import { createHash } from 'node:crypto';
import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup, root, device } from './pos9-kit';
import { fakeHugin } from './hugin-fake';

jest.setTimeout(120000);
const hugin = { ...device, brand: 'Hugin', connection: 'CLOUD', protocol: 'CLOUD_LINK', mode: 'OK' };

describe('ÖKC · Hugin Cloud Link (sahte cihaz)', () => {
  let k: Pos5, f: Kit, key: string;
  const cloud = () => fakeHugin(() => k.app, key);
  const newKey = async (url = f.url, id = f.id) => (await f.api.post(url + '/device/' + id + '/cloud-key').expect(201)).body as { id: string; key: string; prefix: string };
  const paid = async (items: [string, number][] = [[k.items.cay, 1]]) => (await f.pay(await k.ticketWith(k.M(), items))).ticket;
  const state = async (id: string) => (await f.detail(id)).state;
  const unmatched = async () => (await k.M().get('/pos/day-end').expect(200)).body.unmatched as { id: string; reason: string }[];

  beforeAll(async () => {
    k = await pos5Setup('Hugin deneme');
    f = await setup(k);
    await f.api.put(f.url + '/device').send({ ...hugin, id: f.id }).expect(200);
    await f.cfg();
    key = (await newKey()).key;
  });
  afterAll(async () => k?.close());
  beforeEach(async () => {
    // Önceki testin açık emirleri sonrakinin listesine karışmasın.
    await k.db.query("UPDATE pos_fiscal_orders SET status='CANCELLED' WHERE status IN ('PENDING','FETCHED')");
  });

  it('mutlu yol: ödeme emir açar, cihaz çeker, satış adisyona fiş no ve Z no ile işlenir', async () => {
    const t = await paid();
    expect(t.status).toBe('PAID');
    expect(await state(t.id)).toMatchObject({ state: 'BUSY', owner: 'Deneme ÖKC' });
    const { id, summary, order, sale } = await cloud().complete();
    expect(summary).toMatchObject({ orderId: id, orderTitle: 'Adisyon ' + t.number, amount: '20.00' });
    expect(order).toMatchObject({ documentTitle: id, isWaybill: 'false', items: [{ name: 'Çay', amount: '20.00', vatRate: 10 }],
      allowedPaymentTypes: ['CASH'], totals: { documentTotal: '20.00' } });
    expect(sale).toMatchObject({ status: 'SUCCESS', data: { confirmationCode: expect.any(String) } });
    const d = await f.detail(t.id);
    expect(d.state).toMatchObject({ state: 'ISSUED', number: 'F-0001' });
    expect(d.documents).toEqual([expect.objectContaining({ kind: 'RECEIPT', status: 'OK', amount: 2000, number: 'F-0001' })]);
    expect(d.orders[0]).toMatchObject({ number: id, status: 'DONE', receiptNo: 'F-0001', zNo: 'Z-0007' });
    await cloud().list(204);
    await cloud().fetch(id, 404);
    // Anahtar düz metin saklanmaz; panel yalnız ön eki gösterir.
    const rows = (await k.db.query('SELECT key_hash, prefix FROM pos_fiscal_cloud_keys WHERE revoked_at IS NULL')).rows;
    expect(rows).toEqual([{ key_hash: createHash('sha256').update(key).digest('hex'), prefix: key.slice(0, 10) }]);
    const panel = (await f.api.get(f.url).expect(200)).body;
    expect(JSON.stringify(panel.cloudKeys)).not.toContain(key);
    expect(panel.cloudKeys[0]).toEqual(expect.not.objectContaining({ keyHash: expect.anything() }));
    expect(panel.devices[0]).toMatchObject({ protocol: 'CLOUD_LINK', online: true, lastReceipt: 'F-0001', lastZ: 'Z-0007' });
  });

  it('yanlış, eksik ve iptal edilmiş anahtar reddedilir; yeni anahtar eskisini geçersiz kılar', async () => {
    const res = await fakeHugin(() => k.app, 'hck_yanlis').list(401);
    expect(res.body).toMatchObject({ status: 'ERROR', error: { code: 'PASSWORD_NOT_ACCEPTED' } });
    await fakeHugin(() => k.app, '').list(401);
    await fakeHugin(() => k.app, 'hck_yanlis').sell({ documentTitle: 'X' }, 401);
    const second = await newKey();
    await cloud().list(401);
    await fakeHugin(() => k.app, second.key).list(204);
    await f.api.delete(f.url + '/device/' + f.id + '/cloud-key/' + second.id).expect(200);
    await fakeHugin(() => k.app, second.key).list(401);
    key = (await newKey()).key;
    await cloud().list(204);
  });

  it('bir şubenin cihazı başka şubenin emrini göremez, sonucunu yazamaz', async () => {
    const branchB = (await f.api.post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201)).body.id as string;
    const urlB = '/pos/fiscal/' + branchB;
    const idB = (await f.api.put(urlB + '/device').send({ ...hugin, serial: 'TEST-B', name: 'Kadıköy ÖKC' }).expect(200)).body.id as string;
    const b = fakeHugin(() => k.app, (await newKey(urlB, idB)).key);
    const t = await paid();
    const { id } = await cloud().take();
    await b.list(204);
    await b.fetch(id, 404);
    await b.fail(id, undefined, 404);
    // Başka şubenin emir numarasıyla gelen satış oraya bağlanmaz, kendi şubesinde eşleme bekler.
    await b.sell({ documentTitle: id, totals: { documentTotal: '20.00' } });
    expect(await state(t.id)).toMatchObject({ state: 'BUSY', number: id });
    const panelB = (await f.api.get(urlB).expect(200)).body;
    expect(panelB.failures).toEqual([expect.objectContaining({ kind: 'DEVICE_SALE', status: 'UNMATCHED', ticketId: null })]);
    // A'nın anahtarı B'nin cihazı adına çalışmaz: emir A'da tamamlanır.
    await cloud().sell(cloud().saleOf((await cloud().fetch(id)).body.data, { receiptNo: 'F-A' }));
    expect(await state(t.id)).toMatchObject({ state: 'ISSUED', number: 'F-A' });
  });

  it('aynı hata ve aynı satış iki kez gelirse tek kez işlenir', async () => {
    const t = await paid();
    const { id, order } = await cloud().take();
    await cloud().fail(id);
    await cloud().fail(id, { code: 'ERR_OTHER', title: 'Başka', description: '' });
    expect(await state(t.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('Kâğıt bitti') });
    const failed = await k.db.query("SELECT count(*)::int AS n FROM pos_device_commands WHERE ticket_id=$1 AND type='FISCAL_CLOUD_FAILED'", [t.id]);
    expect(failed.rows[0].n).toBe(1);
    expect((await f.detail(t.id)).orders[0]).toMatchObject({ status: 'FAILED' });

    const t2 = await paid();
    const second = await cloud().take();
    const body = cloud().saleOf(second.order, { receiptNo: 'F-2' });
    const [r1, r2] = await Promise.all([cloud().sell(body), cloud().sell(body)]);
    expect(r1.body.data.confirmationCode).toBe(r2.body.data.confirmationCode);
    expect((await f.detail(t2.id)).documents).toHaveLength(1);
    // Tamamlanmış emre geç gelen hata bildirimi fişi bozmaz.
    await cloud().fail(second.id);
    expect(await state(t2.id)).toMatchObject({ state: 'ISSUED', number: 'F-2' });
    expect(order.documentTitle).toBe(id);
  });

  it('zaman aşımı: alınmayan emir EXPIRED, alınıp yanıtsız kalan belirsiz; ikisi de kasada görünür', async () => {
    const expire = (ticketId: string) => k.db.query("UPDATE pos_fiscal_orders SET expires_at = now() - interval '1 second' WHERE ticket_id=$1", [ticketId]);
    const beat = () => k.M().post(root + 'heartbeat').expect(201);

    const t1 = await paid();
    await expire(t1.id);
    const hb = (await beat()).body;
    expect(hb.states).toContainEqual(expect.objectContaining({ ticketId: t1.id, state: 'UNMATCHED' }));
    expect((await f.detail(t1.id)).orders[0]).toMatchObject({ status: 'EXPIRED' });
    expect(await unmatched()).toContainEqual(expect.objectContaining({ id: t1.id, reason: expect.stringContaining('emri almadı') }));
    await cloud().list(204);
    // Yönetici eşleme ister: yeni emir açılır, cihaz tamamlar.
    await f.act(t1.id, 'MATCH');
    await cloud().complete({ receiptNo: 'F-3' });
    expect(await state(t1.id)).toMatchObject({ state: 'ISSUED', number: 'F-3' });

    const t2 = await paid();
    const taken = await cloud().take();
    await expire(t2.id);
    const check = (await f.act(t2.id, 'CHECK')).body;
    expect(check).toMatchObject({ state: 'UNMATCHED', order: { status: 'UNKNOWN' }, reason: expect.stringContaining('belirsiz') });
    await cloud().fetch(taken.id, 404);
    // Cihaz geç de olsa satışı bildirirse belirsizlik kalkar.
    await cloud().sell(cloud().saleOf(taken.order, { receiptNo: 'F-4' }));
    expect(await state(t2.id)).toMatchObject({ state: 'ISSUED', number: 'F-4' });
    expect(await unmatched()).not.toContainEqual(expect.objectContaining({ id: t2.id }));
  });

  it('kısmi ve çoklu ödeme: ara ödemede emir yok, son ödemede tek emir bütün ödeme türleriyle', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = (await f.pay(t, { mode: 'AMOUNT', amount: 500 })).ticket;
    expect(t.status).toBe('OPEN');
    await cloud().list(204);
    expect((await f.detail(t.id)).state?.state ?? 'READY').not.toBe('BUSY');
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.card.id })).ticket;
    expect(t.status).toBe('PAID');
    const { order } = await cloud().take();
    expect(order).toMatchObject({ allowedPaymentTypes: ['CASH', 'EFT_POS.ICC'], totals: { documentTotal: '20.00' } });
    const row = (await k.db.query('SELECT amount, source FROM pos_fiscal_orders WHERE ticket_id=$1', [t.id])).rows[0];
    expect(row.amount).toBe(2000);
    expect(row.source.payments.map((p: { kind: string; amount: number }) => [p.kind, p.amount])).toEqual([['CASH', 500], ['CARD', 1500]]);
    // Cihazın bildirdiği tutar farklıysa fiş kabul edilmez, eşleme bekler.
    await cloud().sell({ ...cloud().saleOf(order), totals: { documentTotal: '19.00', netTotal: '19.00' } });
    expect(await state(t.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('uyuşmuyor') });
  });

  it('KDV oranı eşlemesi: %10 ve %20 tam yüzde gider, kesirli oran emir açmadan eşleme bekler', async () => {
    const group = async (name: string, rateBp: number, fiscalDepartment: number, item: string) => {
      const id = (await f.api.put(f.url + '/group').send({ name, rateBp, fiscalDepartment }).expect(200)).body.id;
      await f.api.put(f.url + '/item/' + item).send({ groupId: id }).expect(200);
    };
    await group('Yirmi', 2000, 2, k.items.kebap);
    await group('Kesirli', 150, 3, k.items.tatli);
    await paid([[k.items.cay, 1], [k.items.kebap, 1]]);
    const { order } = await cloud().take();
    expect(order.items.map(i => [i.name, i.vatRate, i.amount])).toEqual([['Çay', 10, '20.00'], ['Kebap', 20, '300.00']]);
    expect(order.totals.documentTotal).toBe('320.00');
    await cloud().sell(cloud().saleOf(order));

    const t = await paid([[k.items.tatli, 1]]);
    expect(await state(t.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('%1,5') });
    await cloud().list(204);
  });
});
