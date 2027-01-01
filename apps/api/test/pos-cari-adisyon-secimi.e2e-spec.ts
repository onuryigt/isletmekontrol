import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);

/** Cari tahsilat seçilen adisyonları kapatır; bakiye yalnız hareketlerin toplamıdır ve eşleşmeyle hiç değişmez. */
describe('Caride adisyon seçerek kapatma', () => {
  let k: Till, method: string, kebap: string, cay: string;
  const query = async (sql: string, values: unknown[] = []) => (await k.db.query(sql, values)).rows;
  const post = (path: string, body: object = {}, t = k.M()) => t.post('/pos/accounts/' + path).send(body);
  const party = async () => {
    const { id } = (await k.M().post('/pos/accounts').send({ name: 'Cari ' + randomUUID().slice(0, 8) }).expect(200)).body;
    await query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]);
    return id as string;
  };
  const command = async (t: any, body: Record<string, unknown>, status = 200) => k.kit.cmd(k.M(), t, body, status);
  const buy = async (id: string, items: [string, number][] = [[kebap, 1]]) => {
    const t = (await command(await k.ticketWith(k.M(), items), { type: 'PAY', paymentMethodId: method, partyId: id })).ticket;
    expect(t.status).toBe('PAID');
    return t;
  };
  const pay = (amount: number, extra: object = {}) => ({ clientRequestId: randomUUID(), amount, method: 'EFT', ...extra });
  const collect = async (id: string, body: object, status = 200) => {
    const r = await post(id + '/collect', body);
    if (r.status !== status) throw new Error(`Beklenen ${status}, gelen ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  /** Özellikten önceki sürümün yazdığı tahsilat. */
  const legacy = (id: string, amount: number) => query("INSERT INTO pos_account_entries(id,account_id,business_id,branch_id,party_id,kind,amount,method,by_name,business_date) VALUES($1,$2,$3,$4,$5,'COLLECTION',$6,'EFT','Eski',current_date)",
    [randomUUID(), k.A.accountId, k.A.businessId, k.A.branchId, id, amount]);
  /** Her okumada bakiye, adisyon kalanları ve eşleşme satırları birbirini tutar. */
  const sheet = async (id: string) => {
    const [open, detail] = [(await k.M().get(`/pos/accounts/${id}/open-tickets`).expect(200)).body, (await k.M().get('/pos/accounts/' + id).expect(200)).body];
    const [{ balance }] = await query('SELECT coalesce(sum(amount),0)::int AS balance FROM pos_account_entries WHERE party_id=$1 AND reversed_at IS NULL', [id]);
    expect(open.totals.balance).toBe(balance);
    expect(detail.account.balance).toBe(balance);
    expect(open.items.reduce((a: number, t: any) => a + t.remaining, 0)).toBe(open.totals.remaining);
    expect(Object.values(open.aging).reduce((a: any, x: any) => a + x, 0)).toBe(open.totals.due);
    const over = await query(`SELECT e.id FROM pos_account_entries e JOIN pos_account_allocations a ON a.released_at IS NULL AND e.id IN (a.credit_entry_id, a.charge_entry_id)
      WHERE e.party_id=$1 GROUP BY e.id HAVING sum(a.amount) > abs(e.amount) OR e.reversed_at IS NOT NULL`, [id]);
    expect(over).toEqual([]);
    return open;
  };
  const left = async (id: string) => (await sheet(id)).items.map((t: any) => [t.ticketNumber, t.remaining, t.status]);

  beforeAll(async () => {
    k = await tillKit('Adisyon seçen kafe', ['FINANCE']);
    const { api } = k.kit;
    await api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    method = (await api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    ({ kebap, cay } = k.items);
    await k.open(0);
  });
  afterAll(async () => k?.close());

  it('300 + 300 borçta 400 girilince seçim sırasıyla biri kapanır, öteki 200 kalır', async () => {
    const id = await party(), a = await buy(id), b = await buy(id);
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body).toMatchObject({ acceptsTickets: true, canReverseCollection: true });
    expect((await sheet(id)).items).toMatchObject([
      { id: a.id, ticketId: a.id, ticketNumber: a.number, saleId: expect.any(String), amount: 30000, paid: 0, remaining: 30000, due: 30000, status: 'OPEN', overdue: false },
      { id: b.id, remaining: 30000, status: 'OPEN' }]);
    const r = await collect(id, pay(40000, { tickets: [{ id: b.id, remaining: 30000 }, { id: a.id, amount: 10000, remaining: 30000 }] }));
    expect(r.matching).toEqual({ advance: 0, tickets: expect.arrayContaining([
      { id: b.id, ticketId: b.id, ticketNumber: b.number, amount: 30000, remaining: 0, closed: true },
      { id: a.id, ticketId: a.id, ticketNumber: a.number, amount: 10000, remaining: 20000, closed: false }]) });
    expect(await left(id)).toEqual([[a.number, 20000, 'PARTIAL']]);
    expect(r.account.balance).toBe(-20000);
    const entries = (await k.M().get('/pos/accounts/' + id).expect(200)).body.entries;
    expect(entries.find((e: any) => e.kind === 'COLLECTION').match).toMatchObject({ status: 'MATCHED', matched: 40000, free: 0 });
  });

  it('seçim yoksa en eski borçtan başlar; fazlası avans kalır ve sonraki alışverişi kapatır', async () => {
    const id = await party();
    await buy(id);
    const b = await buy(id);
    // Eski cihaz: alan yok, yanıt eskisi gibi.
    expect(Object.keys(await collect(id, pay(40000))).sort()).toEqual(['account', 'discount', 'entry', 'net']);
    expect(await left(id)).toEqual([[b.number, 20000, 'PARTIAL']]);
    const r = await collect(id, pay(35000, { tickets: [] }));
    expect(r.matching).toMatchObject({ advance: 15000, tickets: [{ id: b.id, amount: 20000, remaining: 0, closed: true }] });
    expect((await sheet(id)).totals).toEqual({ remaining: 0, unmatched: 0, advance: 15000, balance: 15000, due: 0 });
    const c = await buy(id);
    expect(await left(id)).toEqual([[c.number, 15000, 'PARTIAL']]);
    expect((await sheet(id)).totals).toMatchObject({ advance: 0, balance: -15000 });
  });

  it('seçilen adisyonu aşan para başka borca dağılmaz, avans kalır; indirim de adisyonu kapatır', async () => {
    const id = await party(), a = await buy(id), b = await buy(id);
    const r = await collect(id, pay(35000, { tickets: [{ id: b.id }] }));
    expect(r.matching).toMatchObject({ advance: 5000, tickets: [{ id: b.id, closed: true }] });
    expect(await left(id)).toEqual([[a.number, 30000, 'OPEN']]);
    const cut = await collect(id, pay(25000, { discount: 5000, tickets: [{ id: a.id }] }));
    expect(cut).toMatchObject({ net: 20000, matching: { advance: 0, tickets: [{ amount: 25000, remaining: 5000 }] }, account: { balance: 0 } });
    // Duran 50 TL kişinin isteğiyle bağlanır; tekrarı bir şey değiştirmez.
    expect((await post(id + '/match', { tickets: [a.id] }).expect(200)).body).toMatchObject({ matched: 5000, items: [], totals: { balance: 0, advance: 0 } });
    expect((await post(id + '/match', { tickets: [a.id] }).expect(200)).body.matched).toBe(0);
    await sheet(id);
  });

  it('borcun tamamı indirimle silinir: açıklama ister, kasaya para yazmaz, tekrarı ve geri alması tutar',async () => {
    const id = await party(), a = await buy(id), b = await buy(id);
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body.account).toMatchObject({ canDiscount: true, fullDiscount: true });
    const session = (await k.M().get('/pos/day-end').expect(200)).body.session.id;
    const cash = () => query("SELECT coalesce(sum(amount),0)::int AS n FROM pos_account_entries WHERE drawer_session_id=$1 AND kind='COLLECTION' AND method='CASH'", [session]);
    const before = await cash();
    const body = pay(30000, { discount: 30000, method: 'CASH', sessionId: session, tickets: [{ id: a.id }] });
    expect(await collect(id, body, 400)).toMatchObject({ code: 'COLLECTION_NOTE_REQUIRED' });
    expect(await collect(id, { ...body, discount: 30001, note: 'Fazla' }, 400)).toMatchObject({ statusCode: 400 });
    const full = { ...body, note: 'Uzlaşıldı, silindi' };
    expect(await collect(id, full)).toMatchObject({ net: 0, discount: 30000, account: { balance: -30000 }, matching: { tickets: [{ id: a.id, amount: 30000, remaining: 0, closed: true }] } });
    expect(await collect(id, full)).toMatchObject({ duplicate: true, net: 0, discount: 30000 });
    expect(await left(id)).toEqual([[b.number, 30000, 'OPEN']]);
    expect(await cash()).toEqual(before);
    expect((await k.M().get('/pos/accounts/requests/' + full.clientRequestId).expect(200)).body).toMatchObject({ recorded: true, kind: 'COLLECTION', amount: 30000, discount: 30000, net: 0, method: 'CASH' });
    await post(`${id}/collections/${full.clientRequestId}/reverse`, { reason: 'Yanlış cari' }).expect(200);
    expect(await left(id)).toEqual([[a.number, 30000, 'OPEN'], [b.number, 30000, 'OPEN']]);
    expect(await cash()).toEqual(before);
  });

  it('aynı borcu iki kasa aynı anda kapatamaz; tekrar gönderilen tahsilat bir kez eşleşir', async () => {
    for (let i = 0; i < 4; i++) {
      const id = await party(), a = await buy(id);
      const race = await Promise.all([1, 2, 3].map(() => post(id + '/collect', pay(30000, { tickets: [{ id: a.id, remaining: 30000 }] }))));
      expect(race.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      for (const r of race.filter((x) => x.status === 409)) expect(r.body).toMatchObject({ code: 'ACCOUNT_TICKET_SETTLED', ticketId: a.id });
      expect((await sheet(id)).totals).toMatchObject({ remaining: 0, balance: 0 });
    }
    const id = await party(), a = await buy(id), b = await buy(id);
    const body = pay(10000, { tickets: [{ id: a.id, remaining: 30000 }] });
    const same = await Promise.all([1, 2, 3, 4].map(() => collect(id, body)));
    expect(same.filter((r) => r.duplicate)).toHaveLength(3);
    for (const r of same) expect(r.matching).toMatchObject({ tickets: [{ id: a.id, amount: 10000, remaining: 20000 }] });
    expect((await collect(id, { ...body, tickets: [{ id: b.id }] }, 409)).code).toBe('REQUEST_ID_REUSED');
    expect((await collect(id, { ...body, tickets: undefined }, 409)).code).toBe('REQUEST_ID_REUSED');
    expect(await collect(id, pay(10000, { tickets: [{ id: a.id, remaining: 30000 }] }), 409)).toMatchObject({ code: 'ACCOUNT_TICKET_CHANGED', remaining: 20000 });
    expect((await collect(id, pay(100, { tickets: [{ id: a.id }, { id: a.id }] }), 400)).code).toBe('ACCOUNT_SELECTION_INVALID');
    expect((await collect(id, pay(100, { tickets: [{ id: a.id, amount: 101 }] }), 400)).code).toBe('ACCOUNT_SELECTION_INVALID');
    expect(await left(id)).toEqual([[a.number, 20000, 'PARTIAL'], [b.number, 30000, 'OPEN']]);
  });

  it('adisyon iade edilince ya da ödeme silinince eşleşme geri alınır, para avans olur', async () => {
    const id = await party(), a = await buy(id, [[kebap, 1], [cay, 5]]);
    await collect(id, pay(40000, { tickets: [{ id: a.id }] }));
    const line = a.lines.find((l: any) => l.menuItemId === kebap);
    const part = (await command(a, { type: 'REFUND', reason: 'Ürün hatalı', restock: false, lines: [{ lineId: line.id, quantity: 1 }] })).ticket;
    expect((await sheet(id)).totals).toEqual({ remaining: 0, unmatched: 0, advance: 30000, balance: 30000, due: 0 });
    await command(part, { type: 'REFUND', reason: 'Ürün hatalı', restock: false });
    expect((await sheet(id)).totals).toMatchObject({ remaining: 0, advance: 40000, balance: 40000 });
    // Açık adisyonda cari ödemenin silinmesi.
    const other = await party(), t = await k.ticketWith(k.M(), [[kebap, 1]]);
    const paid = (await command(t, { type: 'PAY', paymentMethodId: method, partyId: other, mode: 'AMOUNT', amount: 12000 })).ticket;
    await collect(other, pay(12000, { tickets: [{ id: t.id }] }));
    await command(paid, { type: 'PAYMENT_VOID', paymentId: paid.payments[0].id, reason: 'Yanlış tutar' });
    expect((await sheet(other)).totals).toMatchObject({ remaining: 0, advance: 12000, balance: 12000 });
  });

  it('geri alınan tahsilat adisyonu yeniden açar; indirimi de geri gelir, tekrarı zararsızdır', async () => {
    const id = await party(), a = await buy(id), session = (await query('SELECT id FROM pos_drawer_sessions WHERE branch_id=$1 AND closed_at IS NULL', [k.A.branchId]))[0].id;
    const body = pay(30000, { discount: 1000, method: 'CASH', sessionId: session, tickets: [{ id: a.id }] });
    await collect(id, body);
    expect((await sheet(id)).items).toEqual([]);
    const path = `${id}/collections/${body.clientRequestId}/reverse`;
    await post(path, {}).expect(400);
    const races = await Promise.all([1, 2, 3].map(() => post(path, { reason: 'Yanlış cari' }).expect(200)));
    expect(races.filter((r) => r.body.duplicate)).toHaveLength(2);
    expect(races[0].body).toMatchObject({ account: { balance: -30000 }, entry: { id: body.clientRequestId, reversed: true, reversal: { reason: 'Yanlış cari', entryId: null } }, items: [{ id: a.id, remaining: 30000 }] });
    expect(await left(id)).toEqual([[a.number, 30000, 'OPEN']]);
    expect((await k.M().get('/pos/accounts/requests/' + body.clientRequestId).expect(200)).body).toMatchObject({ recorded: true, reversed: true });
    await post(`${id}/collections/${randomUUID()}/reverse`, { reason: 'Yok' }).expect(404);
    // Kasadan düştü: sayım yalnız kalan parayı arar.
    expect((await k.count(session, { cash: 0, endDay: false })).system.cash).toBe(0);
    await k.open(0);
  });

  it('kasası sayılmış tahsilatın parası bugünkü kasadan çıkar; eski sayım değişmez', async () => {
    const id = await party(), a = await buy(id);
    const old = (await query('SELECT id FROM pos_drawer_sessions WHERE branch_id=$1 AND closed_at IS NULL', [k.A.branchId]))[0].id;
    const body = pay(30000, { method: 'CASH', tickets: [{ id: a.id }] });
    await collect(id, body);
    await k.count(old, { cash: 30000, endDay: false });
    const path = `${id}/collections/${body.clientRequestId}/reverse`;
    expect((await post(path, { reason: 'Yanlış cari' }).expect(409)).body.code).toBe('DRAWER_REQUIRED');
    expect((await sheet(id)).items).toEqual([]);
    const now = (await k.open(50000)).id;
    const back = (await post(path, { reason: 'Yanlış cari', sessionId: now }).expect(200)).body;
    expect(back.entry.reversal.entryId).toEqual(expect.any(String));
    expect((await post(path, { reason: 'Yanlış cari' }).expect(200)).body.duplicate).toBe(true);
    expect(await left(id)).toEqual([[a.number, 30000, 'OPEN']]);
    expect(await query('SELECT kind, amount, drawer_session_id AS s, reversed_at AS r FROM pos_account_entries WHERE party_id=$1 AND kind=$2 ORDER BY created_at', [id, 'COLLECTION']))
      .toEqual([{ kind: 'COLLECTION', amount: 30000, s: old, r: null }, { kind: 'COLLECTION', amount: -30000, s: now, r: null }]);
    expect((await k.count(now, { cash: 20000, endDay: false })).system.cash).toBe(20000);
    await k.open(0);
  });

  it('eski tahsilat eşleşmemiş görünür, hangi adisyonu kapattığı uydurulmaz; kişi isterse bağlar', async () => {
    const id = await party(), a = await buy(id), b = await buy(id);
    await legacy(id, 40000);
    expect(await left(id)).toEqual([[a.number, 30000, 'UNMATCHED'], [b.number, 30000, 'PARTIAL']]);
    expect((await sheet(id)).totals).toEqual({ remaining: 60000, unmatched: 40000, advance: 0, balance: -20000, due: 20000 });
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body.entries.find((e: any) => e.kind === 'COLLECTION').match).toEqual({ status: 'UNMATCHED', matched: 0, free: 40000, tickets: [] });
    expect(await query('SELECT id FROM pos_account_allocations WHERE party_id=$1', [id])).toEqual([]);
    // Yeni tahsilat eski paranın karşıladığı borcu ikinci kez kapatmaz.
    expect((await collect(id, pay(20000, { tickets: [] }))).matching).toMatchObject({ advance: 0, tickets: [{ id: b.id, amount: 20000 }] });
    expect((await sheet(id)).totals).toMatchObject({ due: 0, balance: 0 });
    expect((await post(id + '/match').expect(200)).body).toMatchObject({ matched: 40000, items: [], totals: { remaining: 0, unmatched: 0, balance: 0 } });
    await sheet(id);
  });

  it('gecikme kalan borçtan hesaplanır: eski adisyon seçilip kapanınca gecikme biter', async () => {
    const id = await party(), a = await buy(id), b = await buy(id);
    await query("UPDATE pos_account_entries SET created_at=created_at - interval '45 days' WHERE ticket_id=$1", [a.id]);
    expect(await sheet(id)).toMatchObject({ aging: { notDue: 30000, days30: 30000, days60: 0, days90: 0, older: 0 }, items: [{ overdue: true, overdueDays: 15 }, { overdue: false }] });
    await collect(id, pay(30000, { tickets: [{ id: b.id }] }));
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body.account).toMatchObject({ overdue: true, overdueAmount: 30000 });
    await collect(id, pay(30000, { tickets: [{ id: a.id }] }));
    expect((await k.M().get('/pos/accounts/' + id).expect(200)).body.account).toMatchObject({ overdue: false, overdueAmount: 0 });
  });

  it('tahsilat, geri alma, iade ve cariye satış aynı anda gelir; kilitlenmez, hesap her an tutar', async () => {
    for (let round = 0; round < 3; round++) {
      const id = await party(), sold = [await buy(id), await buy(id), await buy(id)];
      const first = pay(45000);
      await collect(id, first);
      const next = await k.ticketWith(k.M(), [[kebap, 1]]);
      const send = (t: any, body: object) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
      const all = await Promise.all([
        send(sold[0], { type: 'REFUND', reason: 'Ürün hatalı', restock: false }), send(sold[1], { type: 'REFUND', reason: 'Ürün hatalı', restock: false }),
        send(next, { type: 'PAY', paymentMethodId: method, partyId: id }), post(`${id}/collections/${first.clientRequestId}/reverse`, { reason: 'Yarış' }),
        post(id + '/collect', pay(20000)), post(id + '/collect', pay(5000, { method: 'CASH' })), post(id + '/match')]);
      expect(all.filter((r) => r.status !== 200).map((r) => r.body)).toEqual([]);
      expect((await sheet(id)).totals.balance).toBe(-60000 + 25000);
    }
  });

  it('carinin aldığı ürünler: iadeler düşer, toplam cari hareketlerindeki satışa eşittir', async () => {
    const id = await party(), finance = k.kit.api(k.A), base = `/finance/parties/${id}/pos-products`;
    const a = await buy(id, [[kebap, 2], [cay, 5]]);
    // Yarısı nakit, yarısı cari: yalnız cariye yazılan pay sayılır.
    const half = (await command(await k.ticketWith(k.M(), [[kebap, 1]]), { type: 'PAY', paymentMethodId: method, partyId: id, mode: 'AMOUNT', amount: 15000 })).ticket;
    await command(half, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    await command(a, { type: 'REFUND', reason: 'Ürün hatalı', restock: false, lines: [{ lineId: a.lines.find((l: any) => l.menuItemId === kebap).id, quantity: 1 }] });
    await legacy(id, 5000);
    await query("INSERT INTO pos_account_entries(id,account_id,business_id,branch_id,party_id,kind,amount,by_name,business_date) VALUES($1,$2,$3,$4,$5,'CHARGE',-700,'Eski','2020-01-01')", [randomUUID(), k.A.accountId, k.A.businessId, k.A.branchId, id]);
    const all = (await finance.get(base).expect(200)).body;
    const day = a.businessDate?.slice(0, 10) ?? expect.any(String);
    expect(all).toMatchObject({ total: 55700, items: [
      { kind: 'PRODUCT', menuItemId: kebap, name: 'Kebap', quantity: 1.5, amount: 45000, lastPurchase: day },
      { kind: 'PRODUCT', menuItemId: cay, name: 'Çay', quantity: 5, amount: 10000 },
      { kind: 'UNLISTED', name: null, quantity: null, amount: 700, lastPurchase: '2020-01-01' }] });
    const [{ sold }] = await query("SELECT -sum(amount)::int AS sold FROM pos_account_entries WHERE party_id=$1 AND reversed_at IS NULL AND kind<>'COLLECTION'", [id]);
    expect(all.total).toBe(sold);
    expect((await finance.get(base + '?from=2021-01-01').expect(200)).body).toMatchObject({ total: 55000, from: '2021-01-01' });
    expect((await finance.get(base + '?to=2019-12-31').expect(200)).body).toMatchObject({ total: 0, items: [] });
    await finance.get(base + '?from=dün').expect(400);
    const csv = await finance.get(base + '/export?format=csv').expect(200);
    expect(csv.headers['content-type']).toContain('csv');
    expect(csv.text).toMatch(/Kebap.*1[.,]5.*450/);
    expect(csv.text).toMatch(/Toplam.*557/);
    const xlsx = await finance.get(base + '/export?format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheet');
  });

  it('carinin almayı bıraktığı ürün yazılır; satıştan kalkınca listeden düşer', async () => {
    const id = await party(), finance = k.kit.api(k.A), url = `/finance/parties/${id}/pos-products/dropped`;
    const onDay = async (ago: number, items: [string, number][]) => {
      const t = await buy(id, items);
      await query('UPDATE pos_account_entries SET business_date = current_date - $2::int WHERE ticket_id = $1', [t.id, ago]);
    };
    for (let i = 0; i < 5; i++) await onDay(40 - i, [[kebap, 1], [cay, 1]]);
    await onDay(20, [[cay, 1]]);
    expect((await finance.get(url).expect(200)).body).toEqual({ days: 180, items: [] });
    for (const ago of [15, 10, 5]) await onDay(ago, [[cay, 1]]);
    const items = (await finance.get(url).expect(200)).body.items;
    expect(items).toMatchObject([{ menuItemId: kebap, name: 'Kebap', days: 5, of: 5, since: 4, monthly: 150000 }]);
    expect((await finance.get(`/finance/parties/${id}/pos-products`).expect(200)).body.dropped).toBe(true);
    await query('UPDATE pos_menu_items SET active = false WHERE id = $1', [kebap]);
    expect((await finance.get(url).expect(200)).body.items).toEqual([]);
    await query('UPDATE pos_menu_items SET active = true WHERE id = $1', [kebap]);
    // Ürünü aldığı şubede satıştan kaldırılmışsa bırakan cari değildir.
    const off = (available: boolean) => query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, available, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) ON CONFLICT (item_id, branch_id) DO UPDATE SET available = $4`, [k.A.accountId, kebap, k.A.branchId, available]);
    await off(false);
    expect((await finance.get(url).expect(200)).body.items).toEqual([]);
    await off(true);
    expect((await finance.get(url).expect(200)).body.items).toHaveLength(1);
    await finance.get(`/finance/parties/${randomUUID()}/pos-products/dropped`).expect(404);
  });

  it('yetkisiz kişi, başka şube ve başka hesap', async () => {
    const { kit, A } = k, id = await party(), a = await buy(id), body = pay(30000);
    await collect(id, body);
    const reverse = `${id}/collections/${body.clientRequestId}/reverse`, why = { reason: 'Deneme' };
    for (const r of [await k.W().get(`/pos/accounts/${id}/open-tickets`), await post(id + '/match', {}, k.W()), await post(reverse, why, k.W())]) expect(r.status).toBe(403);
    const device = async (owner: typeof A, branchId: string, name: string) => {
      const boss = await kit.invite('Şube Müdürü', [{ branchId }], name, owner);
      await kit.api(owner, owner).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '2648' }).expect(200);
      const { deviceToken } = await kit.pairedTerminal(owner, branchId, name);
      return kit.terminal(deviceToken, await kit.login(deviceToken, boss.membershipId, '2648'));
    };
    const branch = (await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body;
    const foreign = await signup(k.app, 'Başka hesap');
    for (const m of ['POS', 'FINANCE']) await kit.api(foreign, foreign).put('/modules/' + m).send({ enabled: true }).expect(200);
    await kit.api(foreign, foreign).put('/pos/ops/policy').send({ businessId: foreign.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const second = await device(A, branch.id, 'İkinci'), stranger = await device(foreign, foreign.branchId, 'Yabancı');
    expect((await post(reverse, why, second).expect(409)).body.code).toBe('COLLECTION_OTHER_BRANCH');
    for (const r of [await stranger.get(`/pos/accounts/${id}/open-tickets`), await post(id + '/match', {}, stranger), await post(reverse, why, stranger),
      await kit.api(foreign, foreign).get(`/finance/parties/${id}/pos-products`), await kit.api(foreign, foreign).get(`/finance/parties/${id}/pos-products/export`)]) expect(r.status).toBe(404);
    // Başka carinin adisyonu bu tahsilatla kapanmaz.
    const other = await party();
    expect((await collect(other, pay(100, { tickets: [{ id: a.id }] }), 409)).code).toBe('ACCOUNT_TICKET_SETTLED');
    expect((await sheet(id)).items).toEqual([]);
  });
});
