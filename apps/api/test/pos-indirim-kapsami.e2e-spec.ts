/**
 * Tanımlı indirimde kategoriye göre oran, şube seçimi ve ad çevirisi.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('tanımlı indirimin kapsamı', () => {
  let k: Pos5;
  let food: string;
  let drinks: string;
  let hot: string;
  const admin = () => k.kit.api(k.A);
  const create = (body: object, status = 201) => admin().post('/pos/ops/discounts').send({ businessId: k.A.businessId, type: 'PERCENT', ...body }).expect(status);
  const run = async (t: any, body: object, status = 200) => k.kit.cmd(k.M(), t, { type: 'DISCOUNT', ...body }, status);
  const lineOf = (t: any, name: string) => t.lines.find((l: any) => l.name === name);
  const three = () => k.ticketWith(k.M(), [[k.items.cay, 2], [k.items.kebap, 1], [k.items.tatli, 1]]);
  const listed = async (id: string) => (await admin().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.discounts.find((d: any) => d.id === id);

  beforeAll(async () => {
    k = await pos5Setup('Kategori İndirim Kafe');
    const category = async (name: string, parentId?: string) => (await admin().post('/pos/menu/categories').send({ businessId: k.A.businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id;
    food = await category('Yemek');
    drinks = await category('İçecek');
    hot = await category('Sıcak içecek', drinks);
    for (const [id, menuCategoryId] of [[k.items.cay, hot], [k.items.kebap, food]]) await admin().patch(`/pos/menu/items/${id}`).send({ menuCategoryId }).expect(200);
  });
  afterAll(async () => k?.close());

  it('her kalem kendi kategorisinin oranını alır, alt kategori üsttekine uyar, oranı sıfır olan ürün indirilmez', async () => {
    const id = (await create({ name: 'Personel', value: 0, categoryRates: [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 1_000 }] })).body.id;
    const t = await three();
    const r = await run(t, { discountId: id, lineIds: [lineOf(t, 'Çay').id, lineOf(t, 'Kebap').id] });
    // Çay 40 ₺ × %50, kebap 300 ₺ × %10
    expect(r.result.bulk).toEqual({ count: 2, amount: 5_000 });
    expect(lineOf(r.ticket, 'Çay').discount).toMatchObject({ value: 5_000, amount: 2_000, name: 'Personel' });
    expect(lineOf(r.ticket, 'Kebap').discount).toMatchObject({ value: 1_000, amount: 3_000 });
    expect((await run(r.ticket, { discountId: id, lineId: lineOf(t, 'Tatlı').id }, 400)).code).toBe('POS_DISCOUNT_NOT_FOR_ITEM');
  });

  it('bütün adisyona uygulanınca uygun kalemlere dağılır; ikram ve indirimli kalem atlanır, uygun kalem yoksa reddedilir', async () => {
    const id = (await create({ name: 'Otel misafiri', value: 2_000, categoryRates: [{ categoryId: food, value: 0 }] })).body.id;
    const t = await three();
    const r = await run(t, { discountId: id });
    expect(r.ticket).toMatchObject({ total: 44_000 - 800 - 2_000 });
    expect(r.ticket.discount).toBeNull();
    expect(lineOf(r.ticket, 'Kebap').discount).toBeNull();
    expect((await run(r.ticket, { discountId: id }, 400)).code).toBe('POS_DISCOUNT_NOT_FOR_ITEM');
    expect((await run(await three(), { discountId: id, addDiscount: true }, 400)).code).toBe('POS_COMMAND_INVALID');
    const w = await k.ticketWith(k.W(), [[k.items.cay, 2], [k.items.kebap, 1], [k.items.tatli, 1]]);
    expect(await k.kit.cmd(k.W(), w, { type: 'DISCOUNT', discountId: id }, 403)).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 2_800 });
    let i = await three();
    i = (await k.kit.cmd(k.M(), i, { type: 'TREAT', lineId: lineOf(i, 'Tatlı').id, reason: 'Sadık müşteri' })).ticket;
    expect((await run(i, { discountId: id })).ticket.total).toBe(44_000 - 10_000 - 800);
  });

  it('en yakın kategorinin oranı geçerlidir ve tek satırlık indirimde onay kişinin gerçek oranıyla tartılır', async () => {
    const id = (await create({ name: 'Kahve saati', value: 1_000, scope: 'LINE', categoryRates: [{ categoryId: drinks, value: 2_000 }, { categoryId: hot, value: 4_000 }] })).body.id;
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1], [k.items.tatli, 1]]);
    const need = await k.kit.cmd(k.W(), t, { type: 'DISCOUNT', discountId: id, lineId: lineOf(t, 'Çay').id }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 800, percent: 40 });
    const ok = await k.kit.cmd(k.W(), t, { type: 'DISCOUNT', discountId: id, lineId: lineOf(t, 'Tatlı').id, ...k.approve() });
    expect(lineOf(ok.ticket, 'Tatlı').discount).toMatchObject({ value: 1_000, amount: 1_000 });
    expect((await k.kit.cmd(k.W(), t, { type: 'DISCOUNT', discountId: id }, 409)).code).toBe('TICKET_VERSION');
    expect((await k.kit.cmd(k.W(), ok.ticket, { type: 'DISCOUNT', discountId: id }, 400)).code).toBe('POS_DISCOUNT_SCOPE');
  });

  it('kategori oranı üst sınırla birlikte kullanılır: sınır bütün adisyonundur, kalemlere indirimleri oranında dağılır', async () => {
    const id = (await create({ name: 'Sınırlı', value: 1_000, maxAmount: 3_000, categoryRates: [{ categoryId: drinks, value: 5_000 }] })).body.id;
    expect(await listed(id)).toMatchObject({ maxAmount: 3_000, categoryRates: [{ categoryId: drinks, value: 5_000 }] });
    expect((await admin().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.discountRateCap).toBe(true);
    expect((await k.M().get('/pos/terminal/ops').expect(200)).body.discountRateCap).toBe(true);
    const t = await three();
    // Çay 2.000, kebap 3.000, tatlı 1.000: toplam 6.000, sınır 3.000 → yarısı.
    const r = await run(t, { discountId: id });
    expect(['Çay', 'Kebap', 'Tatlı'].map((n) => lineOf(r.ticket, n).discount.amount)).toEqual([1_000, 1_500, 500]);
    expect(r.result.bulk).toEqual({ count: 3, amount: 3_000 });
    expect(r.ticket.total).toBe(44_000 - 3_000);
    // Sınır doluyken yeni ürüne işlemez; indirimli kalem çıkınca kalan kadar işler, öbür kalemler değişmez.
    let more = (await k.kit.cmd(k.M(), r.ticket, { type: 'ADD_ITEM', menuItemId: k.items.kebap, quantity: 1 })).ticket;
    expect(await run(more, { discountId: id }, 400)).toMatchObject({ code: 'POS_DISCOUNT_CAP_REACHED' });
    more = (await k.kit.cmd(k.M(), more, { type: 'REMOVE_DISCOUNT', lineId: lineOf(r.ticket, 'Tatlı').id })).ticket;
    const again = await run(more, { discountId: id, lineId: more.lines.find((l: any) => l.name === 'Kebap' && !l.discount).id });
    expect(again.ticket.discountTotal).toBe(3_000);
    expect(lineOf(again.ticket, 'Çay').discount.amount).toBe(1_000);
  });

  it('sınır dolmadan uygulanan indirim adet artınca ve kalem bölününce de sınırı aşmaz; onay sınırlı tutarla istenir', async () => {
    const id = (await create({ name: 'Geniş sınır', value: 0, maxAmount: 5_500, categoryRates: [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 1_000 }] })).body.id;
    const t = await three();
    const r = await run(t, { discountId: id });
    expect(r.ticket.discountTotal).toBe(5_000);
    const grown = (await k.kit.cmd(k.M(), r.ticket, { type: 'SET_QUANTITY', lineId: lineOf(r.ticket, 'Çay').id, quantity: 10 })).ticket;
    expect(grown.discountTotal).toBeGreaterThan(5_000);
    expect(grown.discountTotal).toBeLessThanOrEqual(5_500);
    const w = await k.ticketWith(k.W(), [[k.items.cay, 10], [k.items.kebap, 1]]);
    expect(await k.kit.cmd(k.W(), w, { type: 'DISCOUNT', discountId: id }, 403)).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 5_500 });
  });

  it('silinen ya da taşınan kalem geri alınınca kalan sınır kadar indirimle döner; hakkı kalmadıysa indirimsiz döner', async () => {
    const id = (await create({ name: 'Geri alınan', value: 0, maxAmount: 3_000, categoryRates: [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 5_000 }] })).body.id;
    const back = async (type: 'VOID_LINE' | 'MOVE_LINES') => {
      const t = (await run(await three(), { discountId: id })).ticket;
      expect(t.discountTotal).toBe(3_000);
      const cay = lineOf(t, 'Çay');
      const gone = await k.kit.cmd(k.M(), t, type === 'VOID_LINE' ? { type, lineId: cay.id, reason: 'Yanlış giriş' } : { type, lines: [{ lineId: cay.id }], targetTicketId: (await k.ticketWith(k.M(), [[k.items.tatli, 1]])).id });
      const more = (await k.kit.cmd(k.M(), gone.ticket, { type: 'ADD_ITEM', menuItemId: k.items.kebap, quantity: 1 })).ticket;
      const again = (await run(more, { discountId: id, lineId: more.lines.find((l: any) => l.name === 'Kebap' && !l.discount).id })).ticket;
      expect(again.discountTotal).toBe(3_000);
      const undone = (await k.kit.cmd(k.M(), again, { type: type === 'VOID_LINE' ? 'UNDO_REMOVE' : 'UNDO_MOVE', eventId: gone.eventId })).ticket;
      expect(undone.discountTotal).toBe(3_000);
      expect(lineOf(undone, 'Çay').discount).toBeNull();
      expect(undone.lines.filter((l: any) => l.name === 'Kebap').map((l: any) => l.discount.amount)).toEqual(again.lines.filter((l: any) => l.name === 'Kebap').map((l: any) => l.discount.amount));
    };
    await back('VOID_LINE');
    await back('MOVE_LINES');
    // Yer varsa kalem eski indirimiyle döner.
    const t = (await run(await three(), { discountId: id })).ticket;
    const gone = await k.kit.cmd(k.M(), t, { type: 'VOID_LINE', lineId: lineOf(t, 'Çay').id, reason: 'Yanlış giriş' });
    const same = (await k.kit.cmd(k.M(), gone.ticket, { type: 'UNDO_REMOVE', eventId: gone.eventId })).ticket;
    expect(lineOf(same, 'Çay').discount.amount).toBe(lineOf(t, 'Çay').discount.amount);
    // Kalan sınır kalemin eski indiriminden azsa kalem kalanla döner: 17.500 − (15.000 + 1.000).
    const wide = (await create({ name: 'Geniş geri alma', value: 0, maxAmount: 17_500, categoryRates: [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 5_000 }] })).body.id;
    const w = (await run(await three(), { discountId: wide })).ticket;
    expect(w.discountTotal).toBe(17_000);
    const out = await k.kit.cmd(k.M(), w, { type: 'VOID_LINE', lineId: lineOf(w, 'Çay').id, reason: 'Yanlış giriş' });
    const extra = (await k.kit.cmd(k.M(), out.ticket, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
    const part = (await run(extra, { discountId: wide, lineId: lineOf(extra, 'Çay').id })).ticket;
    expect(part.discountTotal).toBe(16_000);
    const last = (await k.kit.cmd(k.M(), part, { type: 'UNDO_REMOVE', eventId: out.eventId })).ticket;
    expect(last.lines.find((l: any) => l.id === lineOf(w, 'Çay').id).discount.amount).toBe(1_500);
    expect(last.discountTotal).toBe(17_500);
  });

  it('geri alınan kalem, adisyonda zaten verilmiş indirimi azaltmaz ve eskisinden fazla indirim almaz', async () => {
    const rates = [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 5_000 }];
    const def = async (name: string, maxAmount: number) => (await create({ name, value: 0, maxAmount, categoryRates: rates })).body.id as string;
    const kebap = async (id: string) => (await run(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { discountId: id })).ticket;
    const drop = (t: any, lineId: string, more = {}) => k.kit.cmd(k.M(), t, { type: 'VOID_LINE', lineId, reason: 'Yanlış giriş', ...more });
    const undo = async (t: any, eventId: string) => (await k.kit.cmd(k.M(), t, { type: 'UNDO_REMOVE', eventId })).ticket;
    const amounts = (t: any) => t.lines.map((l: any) => l.discount?.amount ?? 0);

    // Her biri kendi sınırını dolduran üç adisyon birleşir; iki kalem silinip silindiği sırayla geri alınır.
    const id = await def('Birleşen', 1_000);
    let t = await kebap(id);
    for (let i = 0; i < 2; i++) {
      await k.kit.cmd(k.M(), await kebap(id), { type: 'MERGE', targetTicketId: t.id });
      t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    }
    expect(amounts(t)).toEqual([1_000, 1_000, 1_000]);
    const [first, second] = t.lines;
    const one = await drop(t, first.id);
    const two = await drop(one.ticket, second.id);
    t = await undo(await undo(two.ticket, one.eventId), two.eventId);
    expect(amounts(t)).toEqual([1_000, 1_000, 1_000]);

    // Tanımın sınırı sonradan düşer: silme, kısmi silme ve taşıma geri alınınca indirim aynı kalır.
    const low = await def('Düşen sınır', 2_000);
    let w = (await run(await three(), { discountId: low })).ticket;
    await admin().patch(`/pos/ops/discounts/${low}`).send({ maxAmount: 1_500 }).expect(200);
    const whole = await drop(w, lineOf(w, 'Kebap').id);
    w = await undo(whole.ticket, whole.eventId);
    expect(w.discountTotal).toBe(2_000);
    const partial = await drop(w, lineOf(w, 'Çay').id, { quantity: 1 });
    w = await undo(partial.ticket, partial.eventId);
    expect(w.discountTotal).toBe(2_000);
    const moved = await k.kit.cmd(k.M(), w, { type: 'MOVE_LINES', lines: [{ lineId: lineOf(w, 'Kebap').id }], targetTicketId: (await k.ticketWith(k.M(), [[k.items.tatli, 1]])).id });
    w = (await k.kit.cmd(k.M(), moved.ticket, { type: 'UNDO_MOVE', eventId: moved.eventId })).ticket;
    expect(w.discountTotal).toBe(2_000);

    // O arada öteki kalemin indirimi azalır: dönen kalem boşalan payı almaz.
    const grow = await def('Artmayan', 3_000);
    let g = (await run(await k.ticketWith(k.M(), [[k.items.cay, 10], [k.items.kebap, 1]]), { discountId: grow })).ticket;
    const before = lineOf(g, 'Kebap').discount.amount;
    const gone = await drop(g, lineOf(g, 'Kebap').id);
    g = (await k.kit.cmd(k.M(), gone.ticket, { type: 'VOID_LINE', lineId: lineOf(gone.ticket, 'Çay').id, quantity: 9, reason: 'Yanlış giriş' })).ticket;
    g = (await k.kit.cmd(k.M(), g, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
    g = (await run(g, { discountId: grow, lineId: g.lines.find((l: any) => !l.discount).id })).ticket;
    g = await undo(g, gone.eventId);
    expect(lineOf(g, 'Kebap').discount.amount).toBe(before);
    expect(g.discountTotal).toBeLessThanOrEqual(3_000);
  });

  it('kaldırılan, ikram edilen ya da değiştirilen indirim eski toplamdan düşer; dönen kalem sınırı aşmaz', async () => {
    const rates = [{ categoryId: drinks, value: 5_000 }, { categoryId: food, value: 5_000 }];
    const cmd = async (t: any, body: Record<string, unknown>) => k.kit.cmd(k.M(), t, body);
    const drop = (t: any, name: string) => cmd(t, { type: 'VOID_LINE', lineId: lineOf(t, name).id, reason: 'Yanlış giriş' });
    /** Sınırı ayrı ayrı dolduran iki kalem birleşir (toplam 20 TL), indirimsiz Tatlı silinince toplam olaya yazılır. */
    const merged = async (id: string) => {
      const target = (await run(await k.ticketWith(k.M(), [[k.items.cay, 2], [k.items.tatli, 1]]), { discountId: id, lineId: undefined })).ticket;
      let a = target;
      if (lineOf(a, 'Tatlı').discount) a = (await cmd(a, { type: 'REMOVE_DISCOUNT', lineId: lineOf(a, 'Tatlı').id })).ticket;
      const other = (await run(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { discountId: id })).ticket;
      await cmd(other, { type: 'MERGE', targetTicketId: a.id });
      const t = (await k.M().get(`/pos/tickets/${a.id}`).expect(200)).body;
      return (await drop(t, 'Tatlı')).ticket;
    };
    const only = async (name: string) => (await create({ name, value: 0, maxAmount: 1_000, categoryRates: rates })).body.id as string;

    for (const [name, clear] of [
      ['Kaldırılan', async (t: any) => (await cmd(t, { type: 'REMOVE_DISCOUNT', lineId: lineOf(t, 'Kebap').id })).ticket],
      ['İkram edilen', async (t: any) => (await cmd((await cmd(t, { type: 'TREAT', lineId: lineOf(t, 'Kebap').id, reason: 'Personel' })).ticket, { type: 'UNTREAT', lineId: lineOf(t, 'Kebap').id })).ticket],
      ['Değiştirilen', async (t: any) => {
        const other = (await run(t, { discountType: 'AMOUNT', discountValue: 100, reason: 'Personel', lineId: lineOf(t, 'Kebap').id })).ticket;
        return (await cmd(other, { type: 'REMOVE_DISCOUNT', lineId: lineOf(other, 'Kebap').id })).ticket;
      }],
    ] as [string, (t: any) => Promise<any>][]) {
      const id = await only(name);
      let t = await clear(await merged(id));
      const cay = lineOf(t, 'Çay').discount.amount;
      const gone = await drop(t, 'Çay');
      t = (await run(gone.ticket, { discountId: id, lineId: lineOf(gone.ticket, 'Kebap').id })).ticket;
      expect([name, lineOf(t, 'Kebap').discount.amount]).toEqual([name, 1_000]);
      t = (await cmd(t, { type: 'UNDO_REMOVE', eventId: gone.eventId })).ticket;
      expect({ name, cay, total: t.discountTotal }).toEqual({ name, cay, total: 1_000 });
    }

    // Kaldırılmayan indirimler korunur: üç kalemden biri kaldırılınca öteki ikisi tam döner.
    const id = await only('Kalanlar');
    let t = await merged(id);
    const third = (await run(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { discountId: id })).ticket;
    await cmd(third, { type: 'MERGE', targetTicketId: t.id });
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    const full = t.discountTotal;
    const [k1, k2] = t.lines.filter((l: any) => l.name === 'Kebap');
    const gone = await cmd(t, { type: 'VOID_LINE', lineId: k1.id, reason: 'Yanlış giriş' });
    t = (await cmd(gone.ticket, { type: 'REMOVE_DISCOUNT', lineId: k2.id })).ticket;
    t = (await cmd(t, { type: 'UNDO_REMOVE', eventId: gone.eventId })).ticket;
    expect(t.discountTotal).toBe(full - k2.discount.amount);
  });

  it('adisyon hangi indirim türünün uygulandığını söyler: aynı adlı iki tür ayrılır, elle girilen boştur', async () => {
    const rates = [{ categoryId: drinks, value: 1_000 }];
    const one = (await create({ name: 'Aynı ad', value: 0, categoryRates: rates })).body.id;
    const two = (await create({ name: 'Aynı ad', value: 2_000 })).body.id;
    let t = (await run(await three(), { discountId: one })).ticket;
    t = (await run(t, { discountId: two, lineId: lineOf(t, 'Kebap').id })).ticket;
    t = (await run(t, { discountType: 'AMOUNT', discountValue: 100, reason: 'Personel', lineId: lineOf(t, 'Tatlı').id })).ticket;
    expect(['Çay', 'Kebap', 'Tatlı'].map((n) => lineOf(t, n).discount.discountId)).toEqual([one, two, null]);
    // Ad değişse de kimlik aynıdır.
    await admin().patch(`/pos/ops/discounts/${one}`).send({ name: 'Yeni ad' }).expect(200);
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(t.lines.find((l: any) => l.name === 'Çay').discount).toMatchObject({ discountId: one, name: 'Aynı ad' });
    const whole = (await run(await three(), { discountId: two })).ticket;
    expect(whole.discount.discountId).toBe(two);
    const both = (await run(whole, { discountType: 'AMOUNT', discountValue: 100, reason: 'Personel', addDiscount: true })).ticket;
    expect(both.discounts.map((d: any) => d.discountId)).toEqual([two, null]);
  });

  it('yalnız seçilen şubede görünür ve uygulanır', async () => {
    const other = (await admin().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    const id = (await create({ name: 'Moda açılışı', value: 1_000, branchIds: [other], nameI18n: { en: 'Moda opening' } })).body.id;
    const terminal = async () => (await k.M().get('/pos/terminal/ops').expect(200)).body.discounts.find((d: any) => d.id === id);
    expect(await terminal()).toBeUndefined();
    const t = await three();
    expect((await run(t, { discountId: id }, 400)).code).toBe('POS_DISCOUNT_NOT_IN_BRANCH');
    await admin().patch(`/pos/ops/discounts/${id}`).send({ branchIds: [other, k.A.branchId] }).expect(200);
    expect(await terminal()).toMatchObject({ name: 'Moda açılışı', nameI18n: { en: 'Moda opening' }, categoryRates: [] });
    expect((await run(t, { discountId: id })).ticket.total).toBe(39_600);
  });

  it('kayıt kuralları: tutar türünde ya da yabancı kategori ve şubeyle olmaz; okunan kayıt aynen kaydedilir', async () => {
    const rates = [{ categoryId: food, value: 1_500 }];
    const foreign = '00000000-0000-4000-8000-000000000001';
    for (const body of [
      { value: 0 }, { value: 500, type: 'AMOUNT', categoryRates: rates }, { value: 500, maxAmount: 0, categoryRates: rates },
      { value: 500, categoryRates: [...rates, ...rates] }, { value: 500, categoryRates: [{ categoryId: food, value: 10_001 }] },
      { value: 500, categoryRates: [{ categoryId: foreign, value: 100 }] }, { value: 0, categoryRates: [{ categoryId: food, value: 0 }] },
      { value: 500, branchIds: [foreign] }, { value: 500, nameI18n: { xx: 'x' } },
    ]) await create({ name: 'Hatalı', ...body }, 400);

    const id = (await create({ name: 'Yemek indirimi', value: 0, categoryRates: rates })).body.id;
    const saved = await listed(id);
    expect(saved).toMatchObject({ value: 0, categoryRates: rates, branchIds: [], nameI18n: null });
    const { id: _, usage: __, ...body } = saved;
    await admin().patch(`/pos/ops/discounts/${id}`).send(body).expect(200);
    expect(await listed(id)).toEqual(saved);
    await admin().patch(`/pos/ops/discounts/${id}`).send({ type: 'AMOUNT', value: 500 }).expect(400);
    await admin().patch(`/pos/ops/discounts/${id}`).send({ categoryRates: [] }).expect(400);
    await admin().patch(`/pos/ops/discounts/${id}`).send({ categoryRates: [], value: 700 }).expect(200);
    expect(await listed(id)).toMatchObject({ value: 700, categoryRates: [] });
  });
});
