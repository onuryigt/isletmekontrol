/**
 * POS-3: "tükendi" işaretleri uçtan uca: yetki (POS_STOCK_OUT), ürün ve
 * seçenek işareti, diğer terminalde ekleme engeli, satış paketinde
 * `soldOut`, zorunlu tekli grupta varsayılan seçenek tükenince eksik seçim,
 * set menüde tükenen bileşenin gizlenmesi, işaretin kaldırılması, şube
 * ayrımı ve tükendi listesi.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-3 tükendi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let personel: Person;
  let lead: Person;
  let kemal: Person;
  const ids: Record<string, string> = {};
  const s: Record<string, { deviceToken: string; session: string }> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  /** Merkez: Selin (Vardiya Sorumlusu) kasa 1'de, Ayşe (Personel) kasa 2'de; Kadıköy: Kemal. */
  const Lead = () => terminal(s.lead.deviceToken, s.lead.session);
  const Staff = () => terminal(s.staff.deviceToken, s.staff.session);
  const Kad = () => terminal(s.kad.deviceToken, s.kad.session);

  const mark = (t: ReturnType<typeof terminal>, body: Record<string, unknown>) => t.put('/pos/stock-outs').send(body);
  const pkg = async (t: ReturnType<typeof terminal>) => (await t.get('/pos/menu/terminal').expect(200)).body;
  const open = async (t: ReturnType<typeof terminal>) => (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const add = (t: ReturnType<typeof terminal>, ticket: { id: string; version: number }, body: Record<string, unknown>) =>
    t.post(`/pos/tickets/${ticket.id}/commands`).send({ clientOpId: randomUUID(), version: ticket.version, type: 'ADD_ITEM', ...body });
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Tükenen Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    personel = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasa');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    kemal = await invite('Vardiya Sorumlusu', [{ branchId: kadikoyId }], 'Kemal Kadıköy');
    for (const [p, pin] of [[personel, '2580'], [lead, '9753'], [kemal, '4826']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);

    ids.latte = await item({ name: 'Latte', price: 9_000 });
    ids.kola = await item({ name: 'Kola', price: 6_000 });
    ids.ayran = await item({ name: 'Ayran', price: 4_000 });
    ids.burger = await item({ name: 'Burger', price: 30_000 });
    ids.menu = await item({ name: 'Burger menü', price: 33_000, kind: 'SET' });
    ids.sut = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt', minSelect: 1, maxSelect: 1, options: [{ name: 'İnek', isDefault: true }, { name: 'Yulaf', priceDelta: 1_000 }] }).expect(201)).body.id;
    const groups = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
    const sut = groups.find((g: any) => g.id === ids.sut);
    ids.inek = sut.options.find((o: any) => o.name === 'İnek').id;
    ids.yulaf = sut.options.find((o: any) => o.name === 'Yulaf').id;
    await api(A).put(`/pos/menu/items/${ids.latte}/option-groups`).send({ groupIds: [ids.sut] }).expect(200);
    ids.sAna = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'Ana', items: [{ menuItemId: ids.burger, isDefault: true }] }).expect(201)).body.id;
    ids.sIcecek = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'İçecek', items: [{ menuItemId: ids.kola, isDefault: true }, { menuItemId: ids.ayran }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${ids.menu}/set-slots`).send({ slots: [{ slotId: ids.sAna }, { slotId: ids.sIcecek }] }).expect(200);

    const t1 = await pairedTerminal(A, A.branchId, 'Kasa 1');
    const t2 = await pairedTerminal(A, A.branchId, 'Kasa 2');
    const tk = await pairedTerminal(A, kadikoyId, 'Kadıköy kasa');
    s.lead = { deviceToken: t1.deviceToken, session: await login(t1.deviceToken, lead.membershipId, '9753') };
    s.staff = { deviceToken: t2.deviceToken, session: await login(t2.deviceToken, personel.membershipId, '2580') };
    s.kad = { deviceToken: tk.deviceToken, session: await login(tk.deviceToken, kemal.membershipId, '4826') };
  });
  afterAll(async () => {
    await app?.close();
  });

  it('yetkisiz personel işaretleyemez (403 POS_STOCK_OUT_NOT_ALLOWED); hatalı istek 400', async () => {
    const r = await mark(Staff(), { menuItemId: ids.kola, out: true }).expect(403);
    expect(r.body.code).toBe('POS_STOCK_OUT_NOT_ALLOWED');
    expect((await mark(Lead(), { out: true }).expect(400)).body.code).toBe('POS_COMMAND_INVALID');
    expect((await mark(Lead(), { menuItemId: ids.kola, optionId: ids.yulaf, out: true }).expect(400)).body.code).toBe('POS_COMMAND_INVALID');
    expect((await mark(Lead(), { menuItemId: randomUUID(), out: true }).expect(400)).body.code).toBe('POS_ITEM_NOT_FOUND');
    expect((await mark(Lead(), { optionId: randomUUID(), out: true }).expect(400)).body.code).toBe('POS_OPTION_INVALID');
    // Başka hesabın ürünü bulunamaz.
    const foreign = (await api(B, B).post('/pos/menu/items').send({ businessId: B.businessId, name: 'Yabancı', price: 100, taxRateBp: 1000 }).expect(201)).body.id;
    expect((await mark(Lead(), { menuItemId: foreign, out: true }).expect(400)).body.code).toBe('POS_ITEM_NOT_FOUND');
    expect((await Staff().get('/pos/stock-outs').expect(200)).body).toEqual([]);
  });

  it('ürün tükendi: diğer terminalde eklenemez, pakette soldOut, set menüde bileşen görünmez; başka şube etkilenmez', async () => {
    const r = (await mark(Lead(), { menuItemId: ids.kola, out: true }).expect(200)).body;
    expect(r).toEqual({ ok: true, out: true, name: 'Kola', remaining: null });
    const list = (await Staff().get('/pos/stock-outs').expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ menuItemId: ids.kola, optionId: null, name: 'Kola', remaining: null, soldOut: true, setByName: 'Selin Sorumlu' })]);

    const t = await open(Staff());
    const e = await add(Staff(), t, { menuItemId: ids.kola }).expect(400);
    expect(e.body).toMatchObject({ code: 'POS_ITEM_UNAVAILABLE', soldOut: true, menuItemId: ids.kola });
    const p = await pkg(Staff());
    expect(p.items.find((i: any) => i.id === ids.kola).soldOut).toBe(true);
    expect(p.items.find((i: any) => i.id === ids.ayran).soldOut).toBe(false);
    const set = p.items.find((i: any) => i.id === ids.menu);
    expect(set.slots.find((x: any) => x.id === ids.sIcecek).components.map((c: any) => c.name)).toEqual(['Ayran']);
    // Menü tükenen bileşenle eklenemez; varsayılan seçimle kalan bileşen gelir.
    const bad = await add(Staff(), t, { menuItemId: ids.menu, components: [{ slotId: ids.sAna, menuItemId: ids.burger }, { slotId: ids.sIcecek, menuItemId: ids.kola }] }).expect(400);
    expect(bad.body.code).toBe('POS_SET_INVALID');
    const withMenu = (await cmd(Staff(), t, { type: 'ADD_ITEM', menuItemId: ids.menu })).ticket;
    expect(withMenu.lines[0].children.map((c: any) => c.name)).toEqual(['Burger', 'Ayran']);

    // Kadıköy şubesi etkilenmez.
    const k = await pkg(Kad());
    expect(k.items.find((i: any) => i.id === ids.kola).soldOut).toBe(false);
    expect(k.items.find((i: any) => i.id === ids.menu).slots.find((x: any) => x.id === ids.sIcecek).components.map((c: any) => c.name)).toEqual(['Kola', 'Ayran']);
    const kt = await open(Kad());
    await cmd(Kad(), kt, { type: 'ADD_ITEM', menuItemId: ids.kola });
    expect((await Kad().get('/pos/stock-outs').expect(200)).body).toEqual([]);
  });

  it('seçenek tükendi: pakette soldOut, o seçenekle 400 POS_OPTION_UNAVAILABLE; varsayılan tükenince zorunlu tekli grupta eksik seçim', async () => {
    expect((await mark(Lead(), { optionId: ids.yulaf, out: true }).expect(200)).body.name).toBe('Süt: Yulaf');
    const p = await pkg(Staff());
    const sut = p.optionGroups.find((g: any) => g.id === ids.sut);
    expect(sut.options).toEqual([expect.objectContaining({ id: ids.inek, isDefault: true }), expect.objectContaining({ id: ids.yulaf, soldOut: true })]);
    expect(sut.options[0].soldOut).toBeUndefined();
    expect(p.items.find((i: any) => i.id === ids.latte).soldOut).toBe(false);

    let t = await open(Staff());
    const e = await add(Staff(), t, { menuItemId: ids.latte, options: [{ optionId: ids.yulaf }] }).expect(400);
    expect(e.body.code).toBe('POS_OPTION_UNAVAILABLE');
    t = (await cmd(Staff(), t, { type: 'ADD_ITEM', menuItemId: ids.latte })).ticket;
    expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['İnek']);

    // Varsayılan (İnek) da tükenince: varsayılanla ekleme eksik seçim hatası verir.
    await mark(Lead(), { optionId: ids.inek, out: true }).expect(200);
    const missing = await add(Staff(), t, { menuItemId: ids.latte }).expect(400);
    expect(missing.body).toMatchObject({ code: 'POS_OPTION_REQUIRED', groups: [expect.objectContaining({ groupId: ids.sut })] });
    // Kadıköy'de seçenekler serbest.
    const kt = await open(Kad());
    await cmd(Kad(), kt, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: ids.yulaf }] });
    expect((await Staff().get('/pos/stock-outs').expect(200)).body.map((x: any) => x.name).sort()).toEqual(['Kola', 'Süt: Yulaf', 'Süt: İnek'].sort());
  });

  it('işaret kaldırılınca yeniden eklenebilir; liste boşalır', async () => {
    for (const body of [{ menuItemId: ids.kola }, { optionId: ids.yulaf }, { optionId: ids.inek }]) {
      expect((await mark(Lead(), { ...body, out: false }).expect(200)).body.out).toBe(false);
    }
    // Zaten kaldırılmış işaret: değişiklik yok, hata yok.
    await mark(Lead(), { menuItemId: ids.kola, out: false }).expect(200);
    // İki terminalden aynı anda aynı işaret: ikisi de başarılı, tek kayıt.
    const both = await Promise.all([mark(Lead(), { menuItemId: ids.ayran, out: true }), mark(Lead(), { menuItemId: ids.ayran, out: true })]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await Staff().get('/pos/stock-outs').expect(200)).body.map((x: any) => x.name)).toEqual(['Ayran']);
    await mark(Lead(), { menuItemId: ids.ayran, out: false }).expect(200);
    expect((await Staff().get('/pos/stock-outs').expect(200)).body).toEqual([]);
    let t = await open(Staff());
    t = (await cmd(Staff(), t, { type: 'ADD_ITEM', menuItemId: ids.kola })).ticket;
    t = (await cmd(Staff(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: ids.yulaf }] })).ticket;
    expect(t.lines.map((l: any) => l.name)).toEqual(['Kola', 'Latte']);
    const p = await pkg(Staff());
    expect(p.items.find((i: any) => i.id === ids.kola).soldOut).toBe(false);
    expect(p.items.find((i: any) => i.id === ids.menu).slots.find((x: any) => x.id === ids.sIcecek).components.map((c: any) => c.name)).toEqual(['Kola', 'Ayran']);
    expect(p.optionGroups.find((g: any) => g.id === ids.sut).options.some((o: any) => o.soldOut)).toBe(false);
  });

  it('kalan adet sayacı: satıldıkça düşer, yetmezse 400, sıfırda tükendi; kalem çıkarılınca geri artar; son adet iki terminalde bir kez satılır', async () => {
    await mark(Lead(), { optionId: ids.yulaf, out: true, remaining: 3 }).expect(400);
    expect((await mark(Lead(), { menuItemId: ids.ayran, out: true, remaining: 3 }).expect(200)).body.remaining).toBe(3);
    expect((await pkg(Staff())).items.find((i: any) => i.id === ids.ayran)).toMatchObject({ soldOut: false, remaining: 3 });
    let t = await open(Staff());
    t = (await cmd(Staff(), t, { type: 'ADD_ITEM', menuItemId: ids.ayran, quantity: 2 })).ticket;
    expect((await pkg(Staff())).items.find((i: any) => i.id === ids.ayran).remaining).toBe(1);
    const tooMany = await add(Staff(), t, { menuItemId: ids.ayran, quantity: 2 }).expect(400);
    expect(tooMany.body).toMatchObject({ code: 'POS_ITEM_UNAVAILABLE', remaining: 1, soldOut: false });
    // Adet azaltılınca sayaç geri artar, artırınca düşer.
    const line = t.lines.find((l: any) => l.menuItemId === ids.ayran);
    t = (await cmd(Staff(), t, { type: 'SET_QUANTITY', lineId: line.id, quantity: 1 })).ticket;
    expect((await pkg(Staff())).items.find((i: any) => i.id === ids.ayran).remaining).toBe(2);
    t = (await cmd(Staff(), t, { type: 'SET_QUANTITY', lineId: line.id, quantity: 2 })).ticket;
    // Son adet: iki terminal aynı anda; biri satar, diğeri 400.
    const other = await open(Lead());
    const [x, y] = await Promise.all([add(Staff(), t, { menuItemId: ids.ayran }), add(Lead(), other, { menuItemId: ids.ayran })]);
    expect([x.status, y.status].sort()).toEqual([200, 400]);
    const p = await pkg(Staff());
    expect(p.items.find((i: any) => i.id === ids.ayran)).toMatchObject({ soldOut: true });
    expect(p.items.find((i: any) => i.id === ids.ayran).remaining).toBeUndefined();
    expect((await Staff().get('/pos/stock-outs').expect(200)).body.find((r: any) => r.menuItemId === ids.ayran)).toMatchObject({ remaining: 0, soldOut: true });
    // Kalem çıkarılınca sayaç geri gelir, ürün yeniden satışta.
    const cur = x.status === 200 ? x.body.ticket : (await Staff().get(`/pos/tickets/${t.id}`).expect(200)).body;
    const l2 = cur.lines.find((l: any) => l.menuItemId === ids.ayran);
    await cmd(Staff(), cur, { type: 'REMOVE_LINE', lineId: l2.id });
    expect((await pkg(Staff())).items.find((i: any) => i.id === ids.ayran)).toMatchObject({ soldOut: false });
    await mark(Lead(), { menuItemId: ids.ayran, out: false }).expect(200);
  });
});
