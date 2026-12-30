/** Her adisyona sıra dışılık puanı: işaretler, nedenler, şube geçmişi, yetki. */
import { signup, as, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('adisyonun sıra dışılık puanı', () => {
  let k: Pos5;
  let B: SignedUp;
  const api = (p: { token: string }, account: SignedUp = k.A) => as(k.app, p.token, account.accountId);
  const range = { from: istDay(0), to: istDay(0) };
  const odd = async (q: object = {}, status = 200) => (await api(k.A).get('/sales-alerts/oddities').query({ ...range, ...q }).expect(status)).body;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const pay = async (t: any) => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, amount: t.total })).ticket;

  beforeAll(async () => {
    k = await pos5Setup('Puanlı Lokanta', ['SALES']);
    B = await signup(k.app, 'Başka Lokanta');
  });
  afterAll(async () => k?.close());

  it('olağan adisyon listede yoktur; yeniden açılan ve kalemi silinen adisyon nedenleriyle gelir', async () => {
    await pay(await k.ticketWith(k.M(), [[k.items.kebap, 1]]));
    expect(await odd()).toMatchObject({ total: 0, rows: [], scored: 1 });

    let t = await k.ticketWith(k.M(), [[k.items.cay, 1], [k.items.tatli, 1], [k.items.buyuk, 1], [k.items.kebap, 1]]);
    const lines = t.lines.filter((l: any) => l.status !== 'VOIDED').slice(0, 3);
    for (const l of lines) t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: l.id, reason: 'Yanlış giriş' })).ticket;
    t = await pay(t);
    t = (await cmd(k.M(), t, { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    if (t.paidTotal < t.total) t = await pay({ ...t, total: t.total - t.paidTotal });
    else t = (await cmd(k.M(), t, { type: 'CLOSE' })).ticket;
    const r = await odd();
    expect(r).toMatchObject({ total: 1, scored: 2 });
    expect(r.rows[0]).toMatchObject({ branchId: k.A.branchId, score: 40, review: null });
    expect(r.rows[0].reasons.map((x: any) => x.code)).toEqual(['REOPEN', 'VOIDS']);
    expect(r.rows[0].reasons[1].text).toBe('Adisyondan 3 kalem silinmiş.');
    // Geçmişi az olan şubede yalnız geçmişe bakmayan işaretler çalışır ve bu söylenir.
    expect(r.branches).toEqual([{ branchId: k.A.branchId, branchName: 'Merkez', receipts: 0, compared: false }]);
    expect((await odd({ minScore: 41 })).total).toBe(0);
  });

  it('kaydedilmemiş ürünü çıkarmak silme sayılmaz; onun geri alınması gerçek silmeyi gizlemez', async () => {
    const draft = async (t: any) => (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
    const drop = async (t: any) => cmd(k.M(), t, { type: 'VOID_LINE', lineId: t.lines.at(-1).id });
    const before = (await odd({ minScore: 1 })).total;
    // Dürüst kasiyer: üç kez yanlış ürüne basıp hemen çıkarır.
    let honest = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    for (let i = 0; i < 3; i++) honest = (await drop(await draft(honest))).ticket;
    await pay(honest);
    expect((await odd({ minScore: 1 })).total).toBe(before);

    let t = await k.ticketWith(k.M(), [[k.items.cay, 1], [k.items.tatli, 1], [k.items.buyuk, 1], [k.items.kebap, 1]]);
    for (const l of t.lines.slice(0, 3)) t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: l.id, reason: 'Yanlış giriş' })).ticket;
    const dropped = await drop(await draft(t));
    t = (await cmd(k.M(), dropped.ticket, { type: 'UNDO_REMOVE', eventId: dropped.eventId })).ticket;
    await pay(t);
    const r = await odd({ minScore: 1 });
    expect(r.total).toBe(before + 1);
    expect(r.rows.at(-1).reasons.map((x: any) => x.text)).toEqual(['Adisyondan 3 kalem silinmiş.']);
  });

  it('kurala girmeyen sıra dışı adisyon da incelenir ve süzülür', async () => {
    const { id } = (await odd()).rows[0];
    await api(k.A).put(`/sales-alerts/${id}/review`).send({ status: 'OK' }).expect(400);
    await api(k.A).put(`/sales-alerts/${id}/review`).send({ status: 'OK', note: 'Masa ürün değiştirdi', odd: true }).expect(200);
    expect((await odd({ review: 'PENDING' })).total).toBe(0);
    expect((await odd({ review: 'OK' })).rows[0].review).toMatchObject({ status: 'OK', note: 'Masa ürün değiştirdi' });
  });

  it('şube geçmişine göre: olağan indirimin çok üstü, geç saat ve çok yüksek tutar', async () => {
    const id = (await odd()).rows[0].id;
    // Geçmiş: son 60 günde 600 fiş, hepsi aynı saatte, indirimsiz.
    await k.db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, source_id, 'gecmis-' || n, date_trunc('day', now()) - make_interval(days => 1 + n % 60) + interval '9 hours', 10000, now() FROM sales, generate_series(1, 600) n WHERE id = $1`, [id]);
    await k.db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, discount_total, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, source_id, 'buyuk', sold_at, 90000, 60000, now() FROM sales WHERE id = $1`, [id]);
    const r = await odd();
    expect(r.branches[0]).toMatchObject({ receipts: 600, compared: true });
    const big = r.rows.find((x: any) => x.externalId === 'buyuk');
    expect(big.reasons.map((x: any) => x.code)).toEqual(expect.arrayContaining(['DISCOUNT', 'TOTAL']));
    expect(r.rows.map((x: any) => x.score)).toEqual([...r.rows.map((x: any) => x.score)].sort((a: number, b: number) => b - a));
  });

  it('iptal ve iade puanlanır; satış görmeyen ve başka hesap göremez', async () => {
    const id = (await odd()).rows[0].id;
    await k.db.query(`UPDATE sales SET status = 'CANCELLED', cancelled_after_close = true, cancelled_at = now() WHERE id = $1`, [id]);
    expect((await odd()).rows.find((x: any) => x.id === id).reasons.map((x: any) => x.code)).toContain('LATE_CANCEL');
    await api(B, B).get('/sales-alerts/oddities').query({ ...range, branchId: k.A.branchId }).expect((r) => expect([403, 404]).toContain(r.status));
    await odd({ minScore: 0 }, 400);
    expect((await api(k.A).get('/sales-alerts/settings').expect(200)).body.oddity).toBe(true);
  });
});
