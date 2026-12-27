/**
 * Yerel GMP3 yazar kasa (docs/pos-yazarkasa.md §6) uçtan uca, sahte kasa
 * köprüsüyle: ödeme emir açar, kasa köprüsü yoklamayla emri alır, sonucu
 * yazar. Belirsiz sonuç, yinelenen sonuç, yalıtım ve kapalı bayrak.
 * Gerçek cihaz ya da üretici kütüphanesi yoktur.
 */
import { pos5Setup, Pos5 } from './pos5-kit';
import { Kit, setup, root, device } from './pos9-kit';
import { posKit } from './pos-helpers';
import { signup } from './helpers';

jest.setTimeout(120000);

type Order = { number: string; deviceId: string; payload: { orderId: string; amount: number; lines: { name: string; quantity: number; unitPrice: number; amount: number; vatRate: number; department: number }[]; payments: { type: string; amount: number }[] } };

describe('ÖKC · yerel GMP3 (sahte kasa köprüsü)', () => {
  let k: Pos5, f: Kit, till: string;
  const gmp3 = () => ({ ...device, id: f.id, brand: 'Hugin', connection: 'ETHERNET', host: '192.168.1.70', port: 4444, protocol: 'GMP3_LOCAL', mode: 'OK', terminalId: till });
  /** Kasanın köprüsü: terminal cihaz anahtarı, oturum yok. */
  const bridge = (token = k.deviceToken) => {
    const B = k.kit.terminal(token);
    return {
      hello: (state = 'CONNECTED') => B.post('/pos/bridge/hello').send({ version: 'kasa-1', platform: 'windows kasa',
        capabilities: { print: [], ecr: [{ serial: 'TEST-S', brand: 'Hugin', protocol: 'GMP3_LOCAL', state }] } }).expect(200),
      poll: async (state = 'CONNECTED', status = 200) => (await B.post('/pos/bridge/fiscal/poll')
        .send({ devices: [{ id: f.id, state, ...(state === 'CONNECTED' ? {} : { message: 'Hugin üretici kütüphanesi takılı değil.' }) }] }).expect(status)).body as
        { enabled: boolean; devices: { id: string; brand: string; host: string }[]; orders: Order[] },
      result: (number: string, body: object, status = 200) => B.post('/pos/bridge/fiscal/orders/' + number + '/result').send(body).expect(status),
    };
  };
  const paid = async (items: [string, number][] = [[k.items.cay, 1]], status = 200) => (await f.pay(await k.ticketWith(k.M(), items), {}, status));
  const state = async (id: string) => (await f.detail(id)).state;
  const take = async () => {
    const r = await bridge().poll();
    expect(r.orders).toHaveLength(1);
    return r.orders[0];
  };

  beforeAll(async () => {
    k = await pos5Setup('GMP3 deneme');
    f = await setup(k);
    till = (await k.db.query("SELECT id FROM pos_terminals WHERE branch_id=$1 AND name='Kasa'", [k.A.branchId])).rows[0].id;
    await f.api.put(f.url + '/device').send(gmp3()).expect(200);
    await f.cfg();
    await bridge().hello();
  });
  afterAll(async () => k?.close());
  beforeEach(async () => {
    delete process.env.FISCAL_GMP3_LOCAL;
    await k.db.query("UPDATE pos_fiscal_orders SET status='CANCELLED' WHERE status IN ('PENDING','FETCHED','UNKNOWN')");
  });

  it('cihaz kaydı: yalnız Hugin/Ingenico, USB ya da ağ, ve bir kasaya bağlı', async () => {
    await f.api.put(f.url + '/device').send({ ...gmp3(), connection: 'CLOUD' }).expect(400);
    await f.api.put(f.url + '/device').send({ ...gmp3(), brand: 'Beko' }).expect(400);
    await f.api.put(f.url + '/device').send({ ...gmp3(), terminalId: undefined }).expect(400);
    await f.api.put(f.url + '/device').send({ ...gmp3(), brand: 'Ingenico' }).expect(200);
    await f.api.put(f.url + '/device').send(gmp3()).expect(200);
  });

  it('silinen ödeme geri alınıp adisyon kapanınca tek emir açılır', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = (await f.pay(t, { mode: 'AMOUNT', amount: 1_500 })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    t = (await f.pay(t, { mode: 'AMOUNT', amount: 500 })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'PAYMENT_RESTORE', paymentId: t.payments[0].id })).ticket;
    expect(t.status).toBe('PAID');
    const order = await take();
    expect(order.payload.amount).toBe(2_000);
    expect(order.payload.payments.map((p) => p.amount).sort((a, b) => a - b)).toEqual([500, 1_500]);
  });

  it('mutlu yol: ödeme emir açar, kasa çeker, kuruşla kalemler; sonuç adisyona fiş no ile işlenir; yinelenen sonuç tek belge', async () => {
    const t = (await paid()).ticket;
    expect(t.status).toBe('PAID');
    expect(await state(t.id)).toMatchObject({ state: 'BUSY', owner: 'Deneme ÖKC' });
    const r = await bridge().poll();
    expect(r.enabled).toBe(true);
    expect(r.devices).toEqual([expect.objectContaining({ id: f.id, brand: 'Hugin', host: '192.168.1.70' })]);
    expect(JSON.stringify(r.devices)).not.toMatch(/pin/i);
    const o = r.orders[0];
    expect(o.payload).toMatchObject({ orderId: o.number, amount: 2000,
      lines: [{ name: 'Çay', quantity: 1000, unitPrice: 2000, amount: 2000, vatRate: 10, department: 1 }], payments: [{ type: 'CASH', amount: 2000 }] });
    expect((await f.detail(t.id)).orders[0]).toMatchObject({ number: o.number, status: 'FETCHED' });
    // Kasa aynı emri ikinci kez çekebilir (yeniden başlama); emir açık kaldıkça listede durur.
    expect((await bridge().poll()).orders.map(x => x.number)).toEqual([o.number]);
    const done = { status: 'DONE', receiptNo: '0001', zNo: '0012', amount: 2000 };
    const [a, b] = await Promise.all([bridge().result(o.number, done), bridge().result(o.number, done)]);
    expect([a.body.status, b.body.status]).toEqual(['DONE', 'DONE']);
    expect([a.body.duplicate, b.body.duplicate].filter(Boolean)).toHaveLength(1);
    const d = await f.detail(t.id);
    expect(d.state).toMatchObject({ state: 'ISSUED', number: '0001' });
    expect(d.documents).toEqual([expect.objectContaining({ kind: 'RECEIPT', status: 'OK', amount: 2000, number: '0001' })]);
    expect(d.orders[0]).toMatchObject({ status: 'DONE', receiptNo: '0001', zNo: '0012' });
    expect((await bridge().poll()).orders).toEqual([]);
    const hb = (await k.M().post(root + 'heartbeat').expect(201)).body;
    expect(hb).toMatchObject({ protocol: 'GMP3_LOCAL', online: true, error: null });
    const panel = (await f.api.get(f.url).expect(200)).body;
    expect(panel.devices[0]).toMatchObject({ protocol: 'GMP3_LOCAL', online: true, lastReceipt: '0001', lastZ: '0012' });
  });

  it('kütüphane takılı değil: kasada görünür, emir FAILED olur, eşleme yeni emir açar', async () => {
    await bridge().hello('NOT_INSTALLED');
    const t = (await paid()).ticket;
    const o = (await bridge().poll('NOT_INSTALLED')).orders[0];
    const hb = (await k.M().post(root + 'heartbeat').expect(201)).body;
    expect(hb).toMatchObject({ protocol: 'GMP3_LOCAL', online: false });
    await bridge().result(o.number, { status: 'FAILED', code: 'NOT_INSTALLED', message: 'Hugin üretici kütüphanesi takılı değil.' });
    expect(await state(t.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('NOT_INSTALLED') });
    // Aynı hata ikinci kez: değişiklik yok, tek kayıt.
    expect((await bridge().result(o.number, { status: 'FAILED', code: 'PAPER_OUT' })).body).toMatchObject({ duplicate: true });
    const n = await k.db.query("SELECT count(*)::int AS n FROM pos_device_commands WHERE ticket_id=$1 AND type='FISCAL_GMP3_FAILED'", [t.id]);
    expect(n.rows[0].n).toBe(1);
    await bridge().hello();
    await f.act(t.id, 'MATCH');
    const again = await take();
    expect(again.number).not.toBe(o.number);
    await bridge().result(again.number, { status: 'DONE', receiptNo: '0002', amount: 2000 });
    expect(await state(t.id)).toMatchObject({ state: 'ISSUED', number: '0002' });
  });

  it('belirsiz: kasa yanıt alamadıysa adisyon eşleme bekler; kasa son fişi sorgulayıp bildirince kalkar; geç hata yok sayılır', async () => {
    const t = (await paid()).ticket;
    const o = await take();
    await bridge().result(o.number, { status: 'UNKNOWN', code: 'TIMEOUT', message: 'Cihaz yanıt vermedi.' });
    const check = (await f.act(t.id, 'CHECK')).body;
    expect(check).toMatchObject({ state: 'UNMATCHED', order: { status: 'UNKNOWN' }, reason: expect.stringContaining('belirsiz') });
    // Belirsiz emir yeniden verilmez: kasa yeniden basmaz.
    expect((await bridge().poll()).orders).toEqual([]);
    await bridge().result(o.number, { status: 'DONE', receiptNo: '0003', zNo: '0012', amount: 2000, recovered: true });
    expect(await state(t.id)).toMatchObject({ state: 'ISSUED', number: '0003' });
    await bridge().result(o.number, { status: 'FAILED', code: 'PAPER_OUT' });
    expect(await state(t.id)).toMatchObject({ state: 'ISSUED', number: '0003' });
    expect((await f.detail(t.id)).documents).toHaveLength(1);
  });

  it('süre aşımı: alınmayan emir EXPIRED; tutar farklı gelen fiş eşleme bekler', async () => {
    const t1 = (await paid()).ticket;
    await k.db.query("UPDATE pos_fiscal_orders SET expires_at = now() - interval '1 second' WHERE ticket_id=$1", [t1.id]);
    expect((await bridge().poll()).orders).toEqual([]);
    expect((await f.detail(t1.id)).orders[0]).toMatchObject({ status: 'EXPIRED' });
    expect(await state(t1.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('emri almadı') });

    const t2 = (await paid()).ticket;
    const o = await take();
    await bridge().result(o.number, { status: 'DONE', receiptNo: '0004', amount: 1900 });
    expect(await state(t2.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('uyuşmuyor') });
  });

  it('kesirli KDV emir açmaz; geçersiz sonuç gövdesi reddedilir', async () => {
    const group = (await f.api.put(f.url + '/group').send({ name: 'Kesirli', rateBp: 150, fiscalDepartment: 3 }).expect(200)).body.id;
    await f.api.put(f.url + '/item/' + k.items.tatli).send({ groupId: group }).expect(200);
    const t = (await paid([[k.items.tatli, 1]])).ticket;
    expect(await state(t.id)).toMatchObject({ state: 'UNMATCHED', reason: expect.stringContaining('%1,5') });
    expect((await bridge().poll()).orders).toEqual([]);
    await paid();
    const o = await take();
    await bridge().result(o.number, { status: 'DONE', amount: 20.5 }, 400);
    await bridge().result(o.number, { status: 'BELKI' }, 400);
    await bridge().result('yok', { status: 'DONE', amount: 1 }, 404);
  });

  it('yalıtım: başka kasa, başka şube ve başka hesap emri göremez, sonucunu yazamaz; anahtarsız istek 401', async () => {
    const t = (await paid()).ticket;
    const { default: request } = await import('supertest');
    await request(k.app.getHttpServer()).post('/pos/bridge/fiscal/poll').send({}).expect(401);
    // Aynı şubede başka kasa: cihaz ona bağlı değil.
    const other = (await k.kit.pairedTerminal(k.A, k.A.branchId, 'Kasa 2')).deviceToken;
    await bridge(other).poll('CONNECTED', 400); // el sıkışmadan olmaz
    await k.kit.terminal(other).post('/pos/bridge/hello').send({ capabilities: {} }).expect(200);
    const seen = await bridge(other).poll();
    expect(seen).toMatchObject({ devices: [], orders: [] });
    const o = await take();
    await bridge(other).result(o.number, { status: 'DONE', receiptNo: 'X', amount: 2000 }, 404);
    // Başka şube.
    const branchB = (await f.api.post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201)).body.id as string;
    const inB = (await k.kit.pairedTerminal(k.A, branchB, 'Kadıköy kasa')).deviceToken;
    await k.kit.terminal(inB).post('/pos/bridge/hello').send({ capabilities: {} }).expect(200);
    await bridge(inB).result(o.number, { status: 'DONE', receiptNo: 'X', amount: 2000 }, 404);
    // Başka hesap.
    const B = await signup(k.app, 'GMP3 yabancı');
    const kitB = posKit(() => k.app, () => B);
    await kitB.api(B).put('/modules/POS').send({ enabled: true }).expect(200);
    const foreign = (await kitB.pairedTerminal(B, B.branchId, 'Yabancı kasa')).deviceToken;
    await kitB.terminal(foreign).post('/pos/bridge/hello').send({ capabilities: {} }).expect(200);
    expect((await kitB.terminal(foreign).post('/pos/bridge/fiscal/poll').send({ devices: [{ id: f.id, state: 'ERROR', message: 'x' }] }).expect(200)).body)
      .toMatchObject({ devices: [], orders: [] });
    await kitB.terminal(foreign).post('/pos/bridge/fiscal/orders/' + o.number + '/result').send({ status: 'DONE', amount: 2000 }).expect(404);
    expect(await state(t.id)).toMatchObject({ state: 'BUSY' });
    // Yabancı hesabın bildirdiği durum bu cihaza yazılmadı.
    expect((await k.db.query('SELECT error FROM pos_fiscal_devices WHERE id=$1', [f.id])).rows[0].error).toBeNull();
    await bridge().result(o.number, { status: 'DONE', receiptNo: '0005', amount: 2000 });
    expect(await state(t.id)).toMatchObject({ state: 'ISSUED', number: '0005' });
  });

  it('bayrak kapalıyken: ödeme ÖKC engeline takılır, kasaya emir ve cihaz verilmez; kesilmiş fişin sonucu yine kaydedilir', async () => {
    await paid();
    const o = await take();
    process.env.FISCAL_GMP3_LOCAL = 'off';
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    const res = await f.pay(t, {}, 503);
    expect(res).toMatchObject({ code: 'FISCAL_UNAVAILABLE', message: expect.stringContaining('devre dışı') });
    expect(await bridge().poll()).toEqual({ enabled: false, devices: [], orders: [] });
    await bridge().result(o.number, { status: 'DONE', receiptNo: '0006', amount: 2000 });
    const ticketId = (await k.db.query('SELECT ticket_id FROM pos_fiscal_orders WHERE number=$1', [o.number])).rows[0].ticket_id as string;
    expect(await state(ticketId)).toMatchObject({ state: 'ISSUED', number: '0006' });
  });
});
