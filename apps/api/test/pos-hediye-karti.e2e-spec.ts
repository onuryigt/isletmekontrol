/**
 * Hediye ve ön ödemeli kart uçtan uca (docs/sozlesme/hediye-karti.md): grup ve
 * ödeme yöntemi, toplu üretme ve dosyadan alma, kasada yükleme (tekrarı
 * zararsız), kartla ödeme, yetmeyen bakiye, iade ve ödeme silme, yüklemenin
 * geri alınması, SMS onayı, günlük bakiye, eşzamanlı harcama, yetki, hesap
 * ayrımı. Her adımdan sonra cari bakiyesi kart bakiyelerinin toplamına eşittir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { MemorySmsSender } from '../src/phone/sms';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('hediye ve ön ödemeli kart', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let manager: Person;
  let device: string;
  let sC: string;
  let sM: string;
  let kebap: string;
  let gift: string;
  let group: string;
  const sms = new MemorySmsSender();
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(device, sC);
  const M = () => terminal(device, sM);

  async function ticket(quantity = 1) {
    let tk = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await cmd(C(), tk, { type: 'ADD_ITEM', menuItemId: kebap, quantity })).ticket;
    return (await C().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const newGroup = async (body: object) => (await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const cards = async (groupId: string) => (await api(A).get('/finance/gift-cards/cards').query({ businessId: A.businessId, groupId }).expect(200)).body.items as any[];
  async function newCard(groupId: string, amount = 0): Promise<{ id: string; number: string }> {
    const { batchId } = (await api(A).post('/finance/gift-cards/cards/generate').send({ requestId: randomUUID(), groupId, count: 1, amount }).expect(201)).body;
    return (await api(A).get('/finance/gift-cards/cards').query({ businessId: A.businessId, batchId }).expect(200)).body.items[0];
  }
  const look = async (number: string) => (await C().post('/pos/gift-cards/lookup').send({ number }).expect(200)).body;
  const load = (id: string, body: object, t = C()) => t.post(`/pos/gift-cards/${id}/load`).send({ clientRequestId: randomUUID(), method: 'CASH', ...body });
  const pay = (tk: any, number: string, extra: object = {}, status = 200) => cmd(C(), tk, { type: 'PAY', paymentMethodId: gift, giftCardNumber: number, ...extra }, status);

  /** Cari bakiyesi = kart bakiyeleri = kart hareketleri. */
  afterEach(async () => {
    const { rows } = await db.query(`SELECT g.name,
      (SELECT COALESCE(SUM(balance),0)::int FROM pos_gift_cards c WHERE c.group_id = g.id) AS cards,
      (SELECT COALESCE(SUM(amount),0)::int FROM pos_gift_card_entries e WHERE e.group_id = g.id) AS entries,
      (SELECT COALESCE(SUM(amount),0)::int FROM pos_account_entries a WHERE a.party_id = g.party_id AND a.reversed_at IS NULL) AS party
      FROM pos_gift_card_groups g`);
    for (const r of rows) expect(r).toEqual({ name: r.name, cards: r.cards, entries: r.cards, party: r.cards });
  });

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kartlı Lokanta');
    B = await signup(app, 'Başka Hesap');
    for (const x of [A, B]) {
      await api(x, x).put('/modules/POS').send({ enabled: true }).expect(200);
      await api(x, x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    }
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    kebap = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sM = await login(device, manager.membershipId, '8642');
    sC = await login(device, cashier.membershipId, '1357');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('grup açılınca kasadaki ödeme yöntemi de açılır; carisi satış ekranı carisi yapılamaz', async () => {
    const r = (await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'Yılbaşı', validDays: 365 }).expect(201)).body;
    group = r.id;
    gift = r.paymentMethod.id;
    expect(r.paymentMethod.name).toBe('Hediye kartı');
    const again = (await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body;
    expect(again.paymentMethod.id).toBe(gift);
    expect((await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'YILBAŞI' }).expect(409)).body.code).toBe('GIFT_GROUP_NAME_IN_USE');
    const party = (await db.query('SELECT party_id FROM pos_gift_card_groups WHERE id = $1', [group])).rows[0].party_id;
    expect((await api(A).patch(`/finance/parties/${party}`).send({ posAccount: true }).expect(409)).body.code).toBe('GIFT_CARD_PARTY');
    expect((await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'X', partyId: party }).expect(409)).body.code).toBe('GIFT_CARD_PARTY');
  });

  it('toplu üretme: aynı istek ikinci kez kart üretmez, başka içerik reddedilir', async () => {
    const g = await newGroup({ name: 'Toplu' });
    const body = { requestId: randomUUID(), groupId: g, count: 1200, amount: 500 };
    const [a, b] = await Promise.all([1, 2].map(() => api(A).post('/finance/gift-cards/cards/generate').send(body)));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.batchId).toBe(b.body.batchId);
    expect([a.body.duplicate, b.body.duplicate].filter(Boolean)).toHaveLength(1);
    const { rows } = await db.query('SELECT count(*)::int AS n, count(DISTINCT number)::int AS d, sum(balance)::int AS s, bool_and(number ~ \'^[0-9]{16}$\') AS f FROM pos_gift_cards WHERE group_id = $1', [g]);
    expect(rows[0]).toEqual({ n: 1200, d: 1200, s: 600_000, f: true });
    expect((await api(A).post('/finance/gift-cards/cards/generate').send({ ...body, count: 3 }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    // Bütün gruba bakiye; ikinci gönderim yazmaz.
    const grant = { requestId: randomUUID(), groupId: g, amount: 250, note: 'Bayram' };
    expect((await api(A).post('/finance/gift-cards/cards/grant').send(grant).expect(200)).body).toMatchObject({ count: 1200, amount: 300_000, skipped: 0 });
    expect((await api(A).post('/finance/gift-cards/cards/grant').send(grant).expect(200)).body).toMatchObject({ count: 1200, duplicate: true });
    expect((await api(A).get('/finance/gift-cards/groups').query({ businessId: A.businessId }).expect(200)).body.items.find((x: any) => x.id === g)).toMatchObject({ cards: 1200, balance: 900_000, granted: 900_000, loaded: 0, spent: 0 });
    // Birinde yetmeyen düşüş ve toplu eksi tutar reddedilir.
    const one = (await cards(g))[0];
    expect((await api(A).post('/finance/gift-cards/cards/grant').send({ ...grant, requestId: randomUUID(), amount: -1 }).expect(400)).body.code).toBe('GIFT_CARD_GRANT_NEGATIVE');
    expect((await api(A).post('/finance/gift-cards/cards/grant').send({ ...grant, requestId: randomUUID(), amount: -751, cardIds: [one.id] }).expect(409)).body.code).toBe('GIFT_CARD_BALANCE_LOW');
    await api(A).post('/finance/gift-cards/cards/grant').send({ ...grant, requestId: randomUUID(), amount: -750, cardIds: [one.id] }).expect(200);
  });

  it('dosyadan alma: ya hepsi ya hiçbiri; hatalı satırların sırası döner', async () => {
    const send = (rows: object[]) => api(A).post('/finance/gift-cards/cards/import').send({ requestId: randomUUID(), groupId: group, cards: rows });
    expect((await send([{ number: 'AB-1' }, { number: 'ab 12 34', phone: '12' }]).expect(400)).body).toMatchObject({ code: 'GIFT_CARD_ROWS', rows: [1, 2] });
    expect((await send([{ number: 'ab-1234' }, { number: 'AB1234' }]).expect(409)).body).toMatchObject({ code: 'GIFT_CARD_NUMBER_IN_USE', rows: [1, 2] });
    expect((await send([{ number: 'ab-1234', holderName: 'Ayşe Yılmaz', phone: '0532 111 22 33', amount: 1500 }, { number: 'CD5678' }]).expect(201)).body).toMatchObject({ count: 2, amount: 1500 });
    expect((await send([{ number: 'XY9999' }, { number: 'cd-5678' }]).expect(409)).body.rows).toEqual([2]);
    expect(await db.query(`SELECT 1 FROM pos_gift_cards WHERE number = 'XY9999'`)).toHaveProperty('rowCount', 0);
    const r = await look('ab 1234');
    expect(r.card).toMatchObject({ balance: 1500, state: 'ACTIVE', usable: true, phoneEnd: '33' });
    expect(r.card.phone).toBeUndefined();
  });

  it('kasada yükleme bir kez yazılır, kasaya tahsilat olarak girer; kartla ödenir, kalanı kartta durur', async () => {
    const c = await newCard(group);
    const requestId = randomUUID();
    const [a, b] = await Promise.all([1, 2].map(() => load(c.id, { clientRequestId: requestId, amount: 25_000 })));
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.card.balance, b.body.card.balance]).toEqual([25_000, 25_000]);
    expect((await load(c.id, { clientRequestId: requestId, amount: 1 }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    // Yanıtı kaybolan yüklemenin sonucu yazmadan sorulur; kartın son hareketlerinden düşmüş olsa da bulunur.
    const result = async (id: string, t = C()) => (await t.get(`/pos/gift-cards/loads/${id}`).expect(200)).body;
    expect(await result(requestId.toUpperCase())).toEqual({ recorded: true, cardId: c.id, amount: 25_000, bonus: 0, gift: null, method: 'CASH', note: null, createdAt: expect.any(String), reversed: false });
    expect(await result(randomUUID())).toEqual({ recorded: false });
    const undone = randomUUID();
    await load(c.id, { clientRequestId: undone, amount: 700 }).expect(200);
    await M().post(`/pos/gift-cards/loads/${undone}/reverse`).send({ reason: 'Yanlış tutar' }).expect(200);
    expect(await result(undone)).toMatchObject({ recorded: true, amount: 700, reversed: true });
    const money = (await db.query(`SELECT kind, amount, method, drawer_session_id IS NOT NULL AS till FROM pos_account_entries WHERE id = $1`, [requestId])).rows;
    expect(money).toEqual([{ kind: 'COLLECTION', amount: 25_000, method: 'CASH', till: true }]);
    // Yükleme satış değildir.
    expect((await db.query('SELECT count(*)::int AS n FROM sales WHERE account_id = $1', [A.accountId])).rows[0].n).toBe(0);

    const paid = await pay(await ticket(2), c.number);
    expect(paid.ticket.status).toBe('PAID');
    expect((await look(c.number)).card.balance).toBe(5_000);
    const tk = await ticket();
    expect(await pay(tk, c.number, {}, 422)).toMatchObject({ code: 'GIFT_CARD_BALANCE', balance: 5_000, approvable: false });
    const part = await pay(tk, c.number, { mode: 'AMOUNT', amount: 5_000 });
    expect(part.ticket.status).toBe('OPEN');
    const r = await look(c.number);
    expect(r.card.balance).toBe(0);
    expect(r.entries.map((e: any) => [e.kind, e.amount, e.balanceAfter])).toEqual([['SPEND', -5_000, 0], ['SPEND', -20_000, 5_000], ['LOAD_BACK', -700, 25_000], ['LOAD', 700, 25_700], ['LOAD', 25_000, 25_000]]);
  });

  it('ödeme silinince ve iade edilince para karta döner; kart kapalı olsa da', async () => {
    const c = await newCard(group, 30_000);
    const tk = await pay(await ticket(2), c.number, { mode: 'AMOUNT', amount: 10_000 });
    expect((await look(c.number)).card.balance).toBe(20_000);
    await C().post(`/pos/tickets/${tk.ticket.id}/unlock`).expect(200);
    const back = await cmd(M(), tk.ticket, { type: 'PAYMENT_VOID', paymentId: tk.ticket.payments[0].id, reason: 'Yanlış yöntem' });
    expect((await look(c.number)).card.balance).toBe(30_000);
    await M().post(`/pos/tickets/${back.ticket.id}/unlock`).expect(200);
    const full = await pay(back.ticket, c.number);
    expect(full.ticket.status).toBe('PAID');
    await api(A).patch(`/finance/gift-cards/cards/${c.id}`).send({ blocked: true, blockedReason: 'Kayıp' }).expect(200);
    expect(await pay(await ticket(), c.number, {}, 409)).toMatchObject({ code: 'GIFT_CARD_BLOCKED' });
    await cmd(M(), full.ticket, { type: 'REFUND', reason: 'Müşteri iade etti' });
    const r = await look(c.number);
    expect(r.card).toMatchObject({ balance: 30_000, state: 'BLOCKED', usable: false });
    expect(r.entries.map((e: any) => e.kind)).toEqual(['RETURN', 'SPEND', 'RETURN', 'SPEND', 'GRANT']);
    // Kayıp kartın yerine yeni numara: bakiye taşınır, eski numara geçmez.
    await api(A).patch(`/finance/gift-cards/cards/${c.id}`).send({ blocked: false, number: 'YENI-0001' }).expect(200);
    expect((await look('yeni0001')).card.balance).toBe(30_000);
    await C().post('/pos/gift-cards/lookup').send({ number: c.number }).expect(404);
  });

  it('kartların sonucu: kartın üstüne ödenen, uzun süredir duran ve süresi dolacak para; liste aynı kartları verir', async () => {
    const read = async (who = A) => (await api(who).get('/finance/gift-cards/results').query({ businessId: who.businessId }).expect(200)).body;
    const before = await read();
    const g = await newGroup({ name: 'Sonuç' }), daily = await newGroup({ name: 'Günlük sonuç', dailyAmount: 10_000 });
    const tk = await ticket(2), spent = await newCard(g, tk.total - 4_000);
    const part = await pay(tk, spent.number, { mode: 'AMOUNT', amount: tk.total - 4_000 });
    // Açık adisyon sayılmaz; kapanınca kartın üstüne ödenen görünür.
    expect(await read()).toMatchObject({ bills: before.bills });
    const cash = (await db.query(`SELECT id FROM pos_payment_methods WHERE business_id = $1 AND kind = 'CASH' LIMIT 1`, [A.businessId])).rows[0].id;
    await cmd(C(), part.ticket, { type: 'PAY', paymentMethodId: cash });
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const idle = await newCard(g, 7_000), soon = await newCard(g, 9_000), empty = await newCard(g), blocked = await newCard(g, 1_000), late = await newCard(g, 2_000), meal = await newCard(daily);
    await db.query(`UPDATE pos_gift_cards SET created_at = now() - interval '70 days' WHERE id = ANY($1::uuid[])`, [[idle.id, empty.id, blocked.id, late.id, meal.id]]);
    await db.query(`UPDATE pos_gift_card_entries SET created_at = now() - interval '70 days' WHERE card_id = ANY($1::uuid[])`, [[idle.id, blocked.id, late.id, meal.id]]);
    await db.query(`UPDATE pos_gift_cards SET blocked_at = now() WHERE id = $1`, [blocked.id]);
    await db.query(`UPDATE pos_gift_cards SET expires_on = $2 WHERE id = $1`, [soon.id, day(10)]);
    await db.query(`UPDATE pos_gift_cards SET expires_on = $2 WHERE id = $1`, [late.id, day(-3)]);
    const r = await read();
    expect(r).toMatchObject({ days: 90, bills: before.bills + 1, extraBills: before.extraBills + 1, card: before.card + tk.total - 4_000, extra: before.extra + 4_000 });
    expect(r.idle).toEqual({ days: 60, cards: before.idle.cards + 1, balance: before.idle.balance + 7_000 });
    expect(r.expiring).toEqual({ days: 30, cards: before.expiring.cards + 1, balance: before.expiring.balance + 9_000 });
    const list = async (state: string) => (await api(A).get('/finance/gift-cards/cards').query({ businessId: A.businessId, groupId: g, state }).expect(200)).body.items.map((c: any) => c.id);
    // Süresiz kart da "Kullanımda" süzgecinde görünür.
    expect((await list('ACTIVE')).sort()).toEqual([spent, idle, soon, empty].map((c) => c.id).sort());
    expect(await list('IDLE')).toEqual([idle.id]);
    expect(await list('EXPIRING')).toEqual([soon.id]);
    expect((await api(A).get('/finance/gift-cards/groups').query({ businessId: A.businessId }).expect(200)).body.results).toBe(true);
    await api(B).get('/finance/gift-cards/results').query({ businessId: A.businessId }).expect((x) => expect([403, 404]).toContain(x.status));
  });

  it('yükleme geri alınır; harcanmışsa alınamaz; kasiyer geri alamaz ve havaleyle yükleyemez', async () => {
    const c = await newCard(group);
    const first = (await load(c.id, { amount: 10_000 }).expect(200)).body.entryId;
    await C().post(`/pos/gift-cards/loads/${first}/reverse`).send({ reason: 'Yanlış' }).expect(403);
    await load(c.id, { amount: 10_000, method: 'EFT' }).expect(403);
    const r = (await M().post(`/pos/gift-cards/loads/${first}/reverse`).send({ reason: 'Yanlış tutar' }).expect(200)).body;
    expect(r.card.balance).toBe(0);
    expect(r.entries.find((e: any) => e.id === first).reversed).toBe(true);
    expect((await M().post(`/pos/gift-cards/loads/${first}/reverse`).send({ reason: 'Yine' }).expect(200)).body).toMatchObject({ duplicate: true });
    const second = (await load(c.id, { amount: 15_000, method: 'CARD' }).expect(200)).body.entryId;
    await pay(await ticket(), c.number);
    expect((await M().post(`/pos/gift-cards/loads/${second}/reverse`).send({ reason: 'Geç kaldı' }).expect(409)).body).toMatchObject({ code: 'GIFT_CARD_BALANCE_LOW', balance: 5_000 });
  });

  it('yükleme bonusu: karta kendiliğinden eklenir, kasaya ve yükleme toplamına girmez, yükleme geri alınınca o da düşer', async () => {
    const g = await newGroup({ name: 'Bonuslu', loadBonusBp: 1000 });
    const view = async () => (await api(A).get('/finance/gift-cards/groups').query({ businessId: A.businessId }).expect(200)).body.items.find((x: any) => x.id === g);
    expect(await view()).toMatchObject({ loadBonusBp: 1000 });
    const c = await newCard(g);
    const clientRequestId = randomUUID();
    const r = (await load(c.id, { clientRequestId, amount: 25_055 }).expect(200)).body;
    // Kuruşun altı işletmede kalır.
    expect(r).toMatchObject({ bonus: 2_505, card: { balance: 27_560, loadBonusBp: 1000 } });
    expect(r.entries.slice(0, 2).map((e: any) => [e.kind, e.amount, e.note])).toEqual([['GRANT', 2_505, 'Yükleme bonusu'], ['LOAD', 25_055, null]]);
    // Yinelenen istek ikinci bonus yazmaz; kaybolan yanıtın sonucu bonusu da söyler.
    expect((await load(c.id, { clientRequestId, amount: 25_055 }).expect(200)).body).toMatchObject({ duplicate: true, bonus: 2_505, card: { balance: 27_560 } });
    expect((await C().get('/pos/gift-cards/loads/' + clientRequestId).expect(200)).body).toMatchObject({ recorded: true, amount: 25_055, bonus: 2_505 });
    expect(await view()).toMatchObject({ balance: 27_560, loaded: 25_055, granted: 2_505 });
    expect((await db.query(`SELECT kind, amount FROM pos_account_entries WHERE party_id = (SELECT party_id FROM pos_gift_card_groups WHERE id = $1) ORDER BY kind`, [g])).rows).toEqual([{ kind: 'ADJUST', amount: 2_505 }, { kind: 'COLLECTION', amount: 25_055 }]);

    // Oran sonradan değişse de geri alınan, o yüklemede verilen bonustur.
    await api(A).patch('/finance/gift-cards/groups/' + g).send({ loadBonusBp: 5000 }).expect(200);
    expect((await M().post(`/pos/gift-cards/loads/${clientRequestId}/reverse`).send({ reason: 'Yanlış tutar' }).expect(200)).body.card.balance).toBe(0);
    expect(await view()).toMatchObject({ balance: 0, loaded: 0, granted: 0 });

    // Bonusun bir kısmı harcandıysa yükleme geri alınamaz.
    const spent = randomUUID();
    await load(c.id, { clientRequestId: spent, amount: 10_000 }).expect(200);
    await pay(await ticket(), c.number, { mode: 'AMOUNT', amount: 1_000 });
    expect((await M().post(`/pos/gift-cards/loads/${spent}/reverse`).send({ reason: 'Yanlış tutar' }).expect(409)).body).toMatchObject({ code: 'GIFT_CARD_BALANCE_LOW', balance: 14_000 });

    // Kapatılınca yeni yüklemeye bonus verilmez; sınır dışı oran ve günlük kart reddedilir.
    await api(A).patch('/finance/gift-cards/groups/' + g).send({ loadBonusBp: 0 }).expect(200);
    expect((await load(c.id, { amount: 1_000 }).expect(200)).body).toMatchObject({ bonus: 0, card: { balance: 15_000 } });
    for (const loadBonusBp of [-1, 10_001, 5.5]) await api(A).patch('/finance/gift-cards/groups/' + g).send({ loadBonusBp }).expect(400);
    await api(A).post('/finance/gift-cards/groups').send({ businessId: A.businessId, name: 'Günlük bonuslu', dailyAmount: 1000, loadBonusBp: 1000 }).expect(400);
  });

  it('aynı karttan aynı anda iki ödeme bakiyeyi aşamaz', async () => {
    const c = await newCard(group, 15_000);
    const tickets = [await ticket(), await ticket(), await ticket()];
    const all = await Promise.all(tickets.map((tk) => C().post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, type: 'PAY', paymentMethodId: gift, giftCardNumber: c.number })));
    expect(all.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    expect((await look(c.number)).card.balance).toBe(5_000);
  });

  it('SMS isteyen grupta kodsuz ve yanlış kodla ödeme alınmaz; kod bir kez geçer', async () => {
    const g = await newGroup({ name: 'Onaylı', smsRequired: true });
    const c = await newCard(g, 50_000);
    expect((await C().post(`/pos/gift-cards/${c.id}/code`).expect(400)).body.code).toBe('GIFT_CARD_PHONE');
    await api(A).patch(`/finance/gift-cards/cards/${c.id}`).send({ phone: '0532 444 55 66' }).expect(200);
    const tk = await ticket();
    expect(await pay(tk, c.number, {}, 400)).toMatchObject({ code: 'GIFT_CARD_CODE_REQUIRED' });
    await C().post(`/pos/gift-cards/${c.id}/code`).expect(200);
    expect((await C().post(`/pos/gift-cards/${c.id}/code`).expect(429)).body.code).toBe('CODE_COOLDOWN');
    const message = sms.sent[sms.sent.length - 1];
    expect(message.to).toBe('905324445566');
    const code = /(\d{6})/.exec(message.text)![1];
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await pay(tk, c.number, { giftCardCode: wrong }, 400)).toMatchObject({ code: 'WRONG_CODE' });
    expect((await db.query('SELECT attempts FROM pos_gift_card_codes WHERE card_id = $1', [c.id])).rows).toEqual([{ attempts: 1 }]);
    expect((await pay(tk, c.number, { giftCardCode: code })).ticket.status).toBe('PAID');
    expect(await pay(await ticket(), c.number, { giftCardCode: code }, 400)).toMatchObject({ code: 'CODE_EXPIRED' });
    // Başka kartın kodu bu kartta geçmez.
    expect((await look(c.number)).card).toMatchObject({ balance: 40_000, smsRequired: true });
  });

  it('günlük kart: para yüklenmez, ertesi gün bakiye yenilenir, dünkü ödemenin iadesi bugüne eklenmez', async () => {
    const g = await newGroup({ name: 'Personel yemeği', dailyAmount: 20_000 });
    const c = await newCard(g);
    expect((await look(c.number)).card).toMatchObject({ balance: 20_000, canLoad: false });
    expect((await load(c.id, { amount: 1_000 }).expect(409)).body.code).toBe('GIFT_CARD_DAILY');
    const paid = await pay(await ticket(), c.number);
    expect((await look(c.number)).card.balance).toBe(10_000);
    // Dünmüş gibi: kartın günü ve hareketi bir gün geri.
    await db.query(`UPDATE pos_gift_cards SET balance_day = balance_day - 1 WHERE id = $1`, [c.id]);
    await db.query(`UPDATE pos_gift_card_entries SET business_date = business_date - 1 WHERE card_id = $1`, [c.id]);
    expect((await look(c.number)).card.balance).toBe(20_000);
    await cmd(M(), paid.ticket, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect((await look(c.number)).card.balance).toBe(20_000);
    expect((await pay(await ticket(2), c.number)).ticket.status).toBe('PAID');
    expect((await look(c.number)).card.balance).toBe(0);
    const card = await newCard(g);
    expect((await api(A).patch(`/finance/gift-cards/groups/${g}`).send({ dailyAmount: null }).expect(409)).body.code).toBe('GIFT_GROUP_DAILY_FIXED');
    // Müşteri parası olan grup kaldırılamaz, günlük grup kalan hakkı sıfırlayıp kaldırılır.
    expect((await api(A).patch(`/finance/gift-cards/groups/${group}`).send({ archived: true }).expect(409)).body.code).toBe('GIFT_GROUP_HAS_BALANCE');
    await api(A).patch(`/finance/gift-cards/groups/${g}`).send({ archived: true }).expect(200);
    expect(await pay(await ticket(), card.number, {}, 409)).toMatchObject({ code: 'GIFT_CARD_ARCHIVED' });
  });

  it('şube ve son gün denetlenir; kart yöntemi numarasız, numara başka yöntemle geçmez', async () => {
    const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Öbür Şube' }).expect(201)).body.id;
    const c = await newCard(await newGroup({ name: 'Öbür şubenin', branchIds: [other] }), 10_000);
    expect((await look(c.number)).card).toMatchObject({ validHere: false, usable: false });
    const tk = await ticket();
    expect(await pay(tk, c.number, {}, 409)).toMatchObject({ code: 'GIFT_CARD_BRANCH' });
    const old = await newCard(group, 10_000);
    await db.query(`UPDATE pos_gift_cards SET expires_on = '2020-01-01' WHERE id = $1`, [old.id]);
    expect(await pay(tk, old.number, {}, 409)).toMatchObject({ code: 'GIFT_CARD_EXPIRED' });
    expect(await cmd(C(), tk, { type: 'PAY', paymentMethodId: gift }, 400)).toMatchObject({ code: 'GIFT_CARD_REQUIRED' });
    const account = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    expect(await cmd(C(), tk, { type: 'PAY', paymentMethodId: account, giftCardNumber: old.number }, 400)).toMatchObject({ code: 'GIFT_CARD_METHOD' });
  });

  it('döküm ve dosyalar; yetkisiz kişi ve başka hesap göremez, denetim kaydında tam numara ve ad yoktur', async () => {
    const q = { businessId: A.businessId, groupId: group };
    const m = (await api(A).get('/finance/gift-cards/movements').query({ ...q, kind: 'LOAD' }).expect(200)).body;
    expect(m.total).toBe(4);
    expect(m.totals).toEqual([{ kind: 'LOAD', label: 'Yükleme', count: 4, amount: 50_700 }]);
    for (const path of ['cards', 'movements']) {
      for (const [format, type] of [['csv', /csv/], ['xlsx', /spreadsheet/], ['pdf', /pdf/]] as const) {
        const f = await api(A).get(`/finance/gift-cards/${path}/export`).query({ ...q, format }).expect(200);
        expect(f.headers['content-type']).toMatch(type);
      }
    }
    await api(cashier).get('/finance/gift-cards/cards').query(q).expect(403);
    await api(manager).post('/finance/gift-cards/cards/generate').send({ requestId: randomUUID(), groupId: group, count: 1, amount: 100 }).expect(403);
    await api(B, B).get('/finance/gift-cards/cards').query(q).expect(404);
    await api(B, B).patch(`/finance/gift-cards/groups/${group}`).send({ name: 'Ele geçti' }).expect(404);
    const logs = (await db.query(`SELECT meta::text AS m FROM audit_logs WHERE action LIKE 'pos.gift%'`)).rows.map((r) => r.m).join(' ');
    expect(logs).toContain('••••');
    expect(logs).not.toMatch(/Ayşe|\d{16}|AB1234|90532/);
  });

  it('eski panelin ödeme yöntemi formu kart yöntemini bozmaz: sağlayıcı ve tür korunur, arşivlenebilir', async () => {
    const c = await newCard(group, 10_000);
    const path = `/pos/payment-methods/${gift}`;
    const saved = (await api(A).patch(path).send({ name: 'Hediye kartı', kind: 'OTHER', provider: null, shortcut: 'F10' }).expect(200)).body;
    expect(saved).toMatchObject({ kind: 'ACCOUNT', provider: 'GIFT_CARD', shortcut: 'F10' });
    expect((await pay(await ticket(), c.number)).ticket.status).toBe('PAID');
    // Yöntem hâlâ bulunur: grup kaydı ikincisini açmaz.
    await api(A).patch(`/finance/gift-cards/groups/${group}`).send({ validDays: 365 }).expect(200);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_payment_methods WHERE account_id = $1 AND provider = 'GIFT_CARD'`, [A.accountId])).rows[0].n).toBe(1);
    expect((await api(A).patch(path).send({ provider: null, archived: true }).expect(200)).body).toMatchObject({ provider: 'GIFT_CARD', archivedAt: expect.any(String) });
    await api(A).patch(path).send({ archived: false }).expect(200);
  });

  it('aynı kartta iade, ödeme, yükleme ve toplu bakiye aynı anda kilitlenmez', async () => {
    const g = await newGroup({ name: 'Yoğun' });
    const c = await newCard(g, 200_000);
    for (let round = 0; round < 6; round++) {
      const paid = (await pay(await ticket(), c.number)).ticket;
      const open = await ticket();
      const send = (t: ReturnType<typeof C>, tk: any, command: object) => t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, ...command });
      const all = await Promise.all([
        send(M(), paid, { type: 'REFUND', reason: 'Müşteri iade etti' }),
        send(C(), open, { type: 'PAY', paymentMethodId: gift, giftCardNumber: c.number }),
        load(c.id, { amount: 1_000 }),
        api(A).post('/finance/gift-cards/cards/grant').send({ requestId: randomUUID(), groupId: g, amount: 100, note: 'Yoğunluk' }),
      ]);
      expect(all.map((r) => [r.status, r.body.code])).toEqual(all.map(() => [200, undefined]));
    }
    expect((await look(c.number)).card.balance).toBe(200_000 - 6 * 10_000 + 6 * 1_100);
  });

  it('kart üretilirken ve dosyadan alınırken grup kaydedilebilir', async () => {
    const g = await newGroup({ name: 'Üretim' });
    for (let round = 0; round < 3; round++) {
      const send = (path: string, body: object) => api(A).post(`/finance/gift-cards/cards/${path}`).send({ requestId: randomUUID(), groupId: g, ...body });
      const files = Array.from({ length: 1500 }, (_, i) => ({ number: `U${round}-${10_000 + i}`, amount: 10 }));
      const work = [send('generate', { count: 2000, amount: 10 }), send('import', { cards: files })].map((r) => r.then((x) => x));
      const saves = [0, 50, 100, 200, 300, 400].map(async (ms, i) => {
        await new Promise((r) => setTimeout(r, ms));
        return api(A).patch(`/finance/gift-cards/groups/${g}`).send({ name: `Üretim ${round}${i}` });
      });
      expect((await Promise.all([...work, ...saves])).map((r) => r.status)).toEqual([201, 201, ...saves.map(() => 200)]);
    }
  });

  it('kaldırılan gruba aynı anda para yüklenemez: ya yükleme ya kaldırma geçer', async () => {
    for (let round = 0; round < 6; round++) {
      const g = await newGroup({ name: `Kapanan ${round}` });
      const c = await newCard(g);
      const [l, a] = await Promise.all([load(c.id, { amount: 1_000 }), api(A).patch(`/finance/gift-cards/groups/${g}`).send({ archived: true })]);
      expect([[200, 409], [409, 200]]).toContainEqual([l.status, a.status]);
    }
    // Kaldırma sürerken gelen yükleme onu bekler ve kaldırılmış grubu görür.
    const g = await newGroup({ name: 'Kapanıyor' });
    const c = await newCard(g);
    await db.query('BEGIN');
    try {
      await db.query('SELECT 1 FROM ledger_parties WHERE id = (SELECT party_id FROM pos_gift_card_groups WHERE id = $1) FOR UPDATE', [g]);
      await db.query('UPDATE pos_gift_card_groups SET archived_at = now() WHERE id = $1', [g]);
      const waiting = load(c.id, { amount: 1_000 }).then((r) => r);
      await new Promise((r) => setTimeout(r, 500));
      await db.query('COMMIT');
      expect((await waiting).body.code).toBe('GIFT_CARD_ARCHIVED');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });

  it('numara deneyerek kart bulunamaz: art arda yanlış numaradan sonra kasa bekler', async () => {
    const c = await newCard(group, 100);
    for (let i = 0; i < 12; i++) await C().post('/pos/gift-cards/lookup').send({ number: `9999${i}000` });
    expect((await C().post('/pos/gift-cards/lookup').send({ number: c.number }).expect(429)).body.code).toBe('POS_COUPON_LOCKED');
    expect(await pay(await ticket(), c.number, {}, 429)).toMatchObject({ code: 'POS_COUPON_LOCKED' });
  });
});
