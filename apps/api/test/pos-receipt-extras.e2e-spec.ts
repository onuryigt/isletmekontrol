/**
 * Fişte aynı ürünü toplama, kişi başı pay, bahşiş önerisi ve mutfakta ikinci
 * dil uçtan uca: seçenekler kapalı gelir, açılınca yalnız kâğıt değişir
 * (adisyon satırları, tutarlar ve mutfak kalemleri aynı kalır); çevrimdışı
 * yazdırma paketi yalnız açık seçeneğin verisini taşır; öteki hesap etkilenmez.
 */
import { kitchenApp, kitchenItems, kitchenSetup, printJobs } from './pos6-kit';

jest.setTimeout(120_000);

type Setup = Awaited<ReturnType<typeof kitchenSetup>>;

describe('Fiş seçenekleri: toplama, kişi başı, bahşiş ve ikinci dil', () => {
  let k: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Setup;
  let other: Setup;
  let cay: string;
  let corba: string;
  let peynir: string;

  beforeAll(async () => {
    k = await kitchenApp();
    s = await kitchenSetup(k.app, 'Seçenekli Lokanta');
    other = await kitchenSetup(k.app, 'Komşu Lokanta');
    cay = await s.item({ name: 'Çay', price: 2_500 });
    corba = await s.item({ name: 'Mercimek çorbası', price: 5_000, nameI18n: { en: 'Lentil soup', pl: 'Żurek' } });
    peynir = await s.item({ name: 'Beyaz peynir', price: 50_000, saleUnit: 'KG', code: '00123' });
    const station = await s.station('Sıcak', { isDefault: true });
    await s.printer('Mutfak yazıcısı', { stationId: station });
  });
  afterAll(async () => {
    await k?.db.end();
    await k?.app.close();
  });

  const schemaBlocks = async (kind: string) => (await s.admin().post('/pos/receipt-templates/preview').send({ businessId: s.A.businessId, kind }).expect(200)).body.blocks as { type: string; options: Record<string, unknown> }[];
  const blocksWith = async (kind: string, type: string, options: object) => (await schemaBlocks(kind)).map((b) => (b.type === type ? { ...b, options: { ...b.options, ...options } } : b));
  const activate = async (kind: string, type: string, options: object) => {
    const t = (await s.admin().post('/pos/receipt-templates').send({ businessId: s.A.businessId, kind, name: `Deneme ${Date.now()}` }).expect(201)).body;
    await s.admin().put(`/pos/receipt-templates/${t.id}`).send({ version: t.version, blocks: await blocksWith(kind, type, options) }).expect(200);
    await s.admin().post(`/pos/receipt-templates/${t.id}/activate`).send({}).expect((r) => expect([200, 201]).toContain(r.status));
  };
  const lastBill = async (blocks?: unknown) => (await s.admin().post('/pos/receipt-templates/preview').send({ businessId: s.A.businessId, kind: 'BILL', source: 'LAST_TICKET', branchId: s.A.branchId, columns: 42, blocks }).expect(200)).body.text as string;
  const lines = (text: string, re: RegExp) => text.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter((l) => re.test(l));
  const state = async (id: string) => ({
    ticket: (await k.db.query('SELECT total, subtotal, version FROM pos_tickets WHERE id = $1', [id])).rows,
    lines: (await k.db.query('SELECT id, name, quantity, total FROM pos_ticket_lines WHERE ticket_id = $1 ORDER BY id', [id])).rows,
    kitchen: await kitchenItems(k.db, id),
  });

  it('hesap fişinde seçenekler yalnız kâğıdı değiştirir', async () => {
    await s.admin().put('/pos/settings').send({ businessId: s.A.businessId, settings: { tipPresets: [5, 10] } }).expect(200);
    const t = await s.ticket(s.M(), [cay, corba, { menuItemId: cay, note: 'Demli' }, cay], { table: 'M1', guestCount: 3 });
    await s.cmd(s.M(), await s.relock(s.M(), t.id), { type: 'ADD_ITEM', menuItemId: cay, quantity: 1 });
    await s.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const before = await state(t.id);
    const plainTea = before.lines.filter((l) => l.name === 'Çay');
    expect(plainTea.length).toBeGreaterThanOrEqual(3);

    const closed = await lastBill();
    expect(closed).not.toMatch(/KİŞİ BAŞI|Bahşiş/);
    const blocks = (await blocksWith('BILL', 'ITEMS', { mergeSame: true })).map((b) => (b.type === 'TOTALS' ? { ...b, options: { perPerson: true, tipSuggestions: true } } : b));
    const open = await lastBill(blocks);
    const tea = plainTea.reduce((n, l) => n + Number(l.quantity), 0) - 1;
    expect(lines(open, / x Çay/)).toEqual([`${tea} x Çay 25,00 ${(tea * 25).toFixed(2).replace('.', ',')}`, '1 x Çay 25,00 25,00']);
    expect(lines(open, /GENEL TOPLAM/)).toEqual(lines(closed, /GENEL TOPLAM/));
    const total = Number(before.ticket[0].total);
    const cents = (v: string) => Number(v.replace(/\./g, '').replace(',', ''));
    const shares = lines(open, /^\d+ kişi x/);
    expect(shares.reduce((n, l) => n + cents(l.split(' ').pop()!), 0)).toBe(total);
    expect(lines(open, /^%\d+ \S+$/)).toEqual([5, 10].map((p) => `%${p} ${((Math.floor((total * p + 50) / 100)) / 100).toFixed(2).replace('.', ',')}`));
    expect(await state(t.id)).toEqual(before);
  });

  it('mutfak fişi: kapalıyken satırlar ayrı ve tek dilli; açıkken toplanır ve iki dilde yazar', async () => {
    const items = [corba, { menuItemId: cay, note: 'Demli' }, corba, { menuItemId: corba, note: 'Acısız' }];
    const slip = async (table: string) => {
      const t = await s.ticket(s.M(), items, { table });
      const job = (await printJobs(k.db, t.id)).find((j) => j.kind === 'KITCHEN')!;
      return { content: job.content.replace(/\s+/g, '').toLocaleUpperCase('tr'), kitchen: await kitchenItems(k.db, t.id) };
    };
    const closed = await slip('M2');
    expect(closed.content).not.toContain('LENTİL');
    await activate('KITCHEN', 'ITEMS', { mergeSame: true, secondLanguage: 'en' });
    const open = await slip('M3');
    expect(open.content.split('LENTİLSOUP')).toHaveLength(3);
    expect(open.content).toMatch(/2XMERCİMEKÇORBASI.*1XÇAY.*1XMERCİMEKÇORBASI.*ACISIZ/);
    // Mutfak ekranının kalemleri toplanmaz.
    expect(open.kitchen.map((i) => [i.name, i.quantity]).sort()).toEqual(closed.kitchen.map((i) => [i.name, i.quantity]).sort());
  });

  it('tam kilo gelen iki tartım mutfak fişinde ayrı kalır, aynı ürünler toplanır', async () => {
    const t = await s.ticket(s.M(), [{ menuItemId: peynir, quantity: 1 }, { menuItemId: peynir, quantity: 1 }, cay, cay, cay], { table: 'M4' });
    const job = (await printJobs(k.db, t.id)).find((j) => j.kind === 'KITCHEN')!;
    const content = job.content.replace(/\s+/g, '').toLocaleUpperCase('tr');
    expect(content.split('1XBEYAZPEYNİR')).toHaveLength(3);
    expect(content.split('3XÇAY')).toHaveLength(2);
  });

  it('yazdırma paketi yalnız açık seçeneğin verisini taşır; öteki hesapta hiçbiri yoktur', async () => {
    const own = (await s.M().get('/pos/print/kit').expect(200)).body;
    expect(own.itemNames).toEqual({ [corba]: { en: 'Lentil soup' } });
    expect(own.weighedItemIds).toEqual([peynir]);
    expect(own.tipRates).toBeUndefined();
    await activate('BILL', 'TOTALS', { tipSuggestions: true });
    expect((await s.M().get('/pos/print/kit').expect(200)).body.tipRates).toEqual([5, 10]);
    const foreign = (await other.M().get('/pos/print/kit').expect(200)).body;
    for (const key of ['itemNames', 'weighedItemIds', 'tipRates']) expect(foreign).not.toHaveProperty(key);
  });

  it('bahşiş önerisi yalnız ödeme alınmamış hesap fişinde basılır', async () => {
    await s.printer('Hesap yazıcısı', { isDefault: true });
    await s.printSettings({ printOnCloseTable: true });
    const cash = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    const t = await s.ticket(s.M(), [corba, corba], { table: 'M5' });
    const jobs = async (kind: string) => (await printJobs(k.db, t.id)).filter((j) => j.kind === kind).map((j) => /Bahşiş önerisi/i.test(j.content));
    const run = async (body: Record<string, unknown>) => s.cmd(s.M(), await s.relock(s.M(), t.id), body);
    await run({ type: 'PRINT_BILL' });
    expect(await jobs('BILL')).toEqual([true]);
    // Kartın yanıtı beklenirken ödenen tutar sıfırdır ama ödeme başlamıştır.
    const waiting = (await k.db.query(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, kind, name, amount, status, taken_by_name)
      SELECT gen_random_uuid(), account_id, id, 'CARD', 'Kart', total, 'PENDING', 'Kasiyer' FROM pos_tickets WHERE id = $1 RETURNING id`, [t.id])).rows[0].id;
    await run({ type: 'PRINT_BILL' });
    expect((await jobs('BILL')).sort()).toEqual([false, true]);
    await k.db.query('DELETE FROM pos_ticket_payments WHERE id = $1', [waiting]);
    await run({ type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 5_000 });
    await run({ type: 'PRINT_BILL' });
    expect((await jobs('BILL')).sort()).toEqual([false, false, true]);
    await run({ type: 'PAY', paymentMethodId: cash });
    const receipts = await jobs('RECEIPT');
    expect(receipts.length).toBeGreaterThan(0);
    expect(receipts).not.toContain(true);
  });

  it('alınan bahşiş kapanış fişinde ödemenin altında yazılır, para üstü ve kalan doğru kalır', async () => {
    const cash = (await s.admin().get('/pos/payment-methods').query({ businessId: s.A.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    const t = await s.ticket(s.M(), [corba], { table: 'M6' });
    const total: number = (await s.relock(s.M(), t.id)).total;
    await s.cmd(s.M(), await s.relock(s.M(), t.id), { type: 'PAY', paymentMethodId: cash, tip: 3_000, tendered: total + 5_000 });
    const [receipt] = (await printJobs(k.db, t.id)).filter((j) => j.kind === 'RECEIPT');
    const rows = lines(receipt!.content, /^(Bahşiş|Verilen|Para üstü|KALAN)/i);
    expect(rows).toEqual(expect.arrayContaining(['Bahşiş 30,00', 'Para üstü 20,00']));
    expect(rows.find((l) => /^KALAN/i.test(l))).toMatch(/0,00$/);
  });

  it('basılamayan ya da bilinmeyen dil kaydedilmez; başka hesabın şablonu değiştirilemez', async () => {
    const t = (await s.admin().post('/pos/receipt-templates').send({ businessId: s.A.businessId, kind: 'KITCHEN', name: 'Dil denemesi' }).expect(201)).body;
    for (const secondLanguage of ['ru', 'ar', 'xx']) {
      const r = await s.admin().put(`/pos/receipt-templates/${t.id}`).send({ version: t.version, blocks: [{ type: 'ITEMS', options: { secondLanguage } }] }).expect(400);
      expect(r.body.code).toBe('POS_TEMPLATE_INVALID');
    }
    await other.kit.api(other.A).put(`/pos/receipt-templates/${t.id}`).send({ version: t.version, blocks: [{ type: 'ITEMS', options: { mergeSame: true } }] }).expect(404);
  });
});
