/** Toplu düzenlemede yazıcı ve seçim grubu yalnız seçilen şubede değişir; öteki şubenin fişi, menüsü ve satışı aynı kalır. */
import { type Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180_000);

describe('Şubeye özel yazıcı ve seçim grubu', () => {
  let k: Till;
  let other: string;
  let size: { id: string };
  let syrup: { id: string };
  const admin = () => k.kit.api(k.A);
  const item = () => k.items.cay;
  const edit = (set: object, extra: object = {}, status = 200, path = '') =>
    admin().post(`/pos/menu/items/bulk-edit${path}`).send({ businessId: k.A.businessId, ids: [item()], branchId: k.A.branchId, set, ...extra }).expect(status).then((r) => r.body);
  const menuGroups = async () => (await k.M().get('/pos/menu/terminal').expect(200)).body.items.find((i: { id: string }) => i.id === item()).groupIds;
  const printer = (branchId: string, name: string) => admin().post('/pos/printers').send({ branchId, name, connection: 'NETWORK', host: '10.0.0.9' }).expect(201).then((r) => r.body.id as string);
  const routes = async () => (await k.db.query('SELECT printer_id, station_id FROM pos_station_routes WHERE menu_item_id = $1', [item()])).rows;
  const adminItem = async () => (await admin().get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body.items.find((i: { id: string }) => i.id === item());

  beforeAll(async () => {
    k = await tillKit('Şubede yazıcı ve seçim');
    other = (await admin().post('/branches').send({ businessId: k.A.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const group = (body: object) => admin().post('/pos/option-groups').send({ businessId: k.A.businessId, ...body }).expect(201).then((r) => r.body);
    size = await group({ name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük' }, { name: 'Büyük', priceDelta: 500 }] });
    syrup = await group({ name: 'Şurup', minSelect: 0, maxSelect: 1, options: [{ name: 'Vanilya' }] });
    await admin().put(`/pos/menu/items/${item()}/option-groups`).send({ groupIds: [size.id, syrup.id] }).expect(200);
  });
  afterAll(async () => k?.close());

  it('yazıcı yalnız o şubede değişir; öteki şubenin yazıcısı ve ürünün istasyonu kalır', async () => {
    const [mine, mine2, far] = [await printer(k.A.branchId, 'Bar'), await printer(k.A.branchId, 'Teras'), await printer(other, 'İkinci bar')];
    expect(await edit({ branchPrinterIds: [far] }, { branchId: other })).toMatchObject({ scope: 'BRANCH', changed: 1, fields: { branchPrinterIds: 1 } });
    expect(await edit({ branchPrinterIds: [mine] }, {}, 200, '/preview')).toMatchObject({ changed: 1, fields: { branchPrinterIds: 1 } });
    expect((await routes()).map((r) => r.printer_id)).toEqual([far]);
    await edit({ branchPrinterIds: [mine] }, { expected: 1 });
    expect((await routes()).map((r) => r.printer_id).sort()).toEqual([far, mine].sort());
    expect(await edit({ branchPrinterIds: [mine] })).toMatchObject({ changed: 0, unchanged: 1 });
    await edit({ branchPrinterIds: [mine2] });
    expect((await routes()).map((r) => r.printer_id).sort()).toEqual([far, mine2].sort());
    // Başka şubenin yazıcısı bu kapsamda seçilemez ve hiçbir şey değişmez.
    expect((await edit({ branchPrinterIds: [far] }, {}, 400)).code).toBe('POS_PRINTER_NOT_FOUND');
    await edit({ branchPrinterIds: [] });
    expect((await routes()).map((r) => r.printer_id)).toEqual([far]);
  });

  it('seçim grubu yalnız o şubede sorulmaz; satış o grup olmadan yapılır, geri açılınca yeniden sorulur', async () => {
    expect(await menuGroups()).toEqual([size.id, syrup.id]);
    expect(await edit({ hideGroupIds: [size.id] }, { branchId: other })).toMatchObject({ changed: 1, fields: { hideGroupIds: 1 } });
    // Öteki şubede gizlemek burayı etkilemez.
    expect(await menuGroups()).toEqual([size.id, syrup.id]);

    await k.open();
    expect(await edit({ hideGroupIds: [size.id] }, { expected: 1 })).toMatchObject({ changed: 1 });
    expect(await menuGroups()).toEqual([syrup.id]);
    expect((await adminItem()).optionGroupHiddenBranches).toEqual({ [size.id]: expect.arrayContaining([k.A.branchId, other]) });
    await k.sell(item());

    expect(await edit({ showGroupIds: [size.id] })).toMatchObject({ changed: 1, fields: { showGroupIds: 1 } });
    expect(await menuGroups()).toEqual([size.id, syrup.id]);
    expect((await adminItem()).optionGroupHiddenBranches).toEqual({ [size.id]: [other] });
    expect(await edit({ showGroupIds: [size.id] })).toMatchObject({ changed: 0 });
  });

  it('koşullu grup açık kalırken bağlı olduğu grup şubede kapatılamaz; ikisi birlikte kapanır ve açılır', async () => {
    const groups = (conditions: object[]) => admin().put(`/pos/menu/items/${item()}/option-groups`).send({ groupIds: [size.id, syrup.id], conditions }).expect(200);
    const sizes = (await admin().get('/pos/option-groups').query({ businessId: k.A.businessId }).expect(200)).body.groups.find((g: { id: string }) => g.id === size.id).options;
    await groups([{ groupId: syrup.id, showWhenOptionIds: [sizes[1].id] }]);
    for (const path of ['/preview', '']) expect((await edit({ hideGroupIds: [size.id] }, {}, 400, path)).code).toBe('POS_GROUP_CONDITION');
    expect(await menuGroups()).toEqual([size.id, syrup.id]);
    expect(await edit({ hideGroupIds: [size.id, syrup.id] })).toMatchObject({ changed: 1 });
    expect(await menuGroups()).toEqual([]);
    // Koşullu grup, bağlı olduğu grup kapalıyken tek başına açılamaz.
    expect((await edit({ showGroupIds: [syrup.id] }, {}, 400)).code).toBe('POS_GROUP_CONDITION');
    expect(await edit({ showGroupIds: [size.id, syrup.id] })).toMatchObject({ changed: 1 });
    // Önce koşullu grup, sonra bağlı olduğu grup da kapatılabilir.
    await edit({ hideGroupIds: [syrup.id] });
    expect(await edit({ hideGroupIds: [size.id] })).toMatchObject({ changed: 1 });
    await edit({ showGroupIds: [size.id] });
    await edit({ showGroupIds: [syrup.id] });
    await groups([]);
  });

  it('ürünün grupları yeniden kaydedilince ve ürün kopyalanınca şube seçimi kalır', async () => {
    await edit({ hideGroupIds: [syrup.id] });
    await admin().put(`/pos/menu/items/${item()}/option-groups`).send({ groupIds: [syrup.id, size.id] }).expect(200);
    expect(await menuGroups()).toEqual([size.id]);
    const copy = (await admin().post(`/pos/menu/items/${item()}/copy`).send({}).expect(201)).body;
    const row = (await k.db.query('SELECT hidden_branch_ids FROM pos_menu_item_option_groups WHERE item_id = $1 AND group_id = $2', [copy.id, syrup.id])).rows[0];
    expect(row.hidden_branch_ids).toEqual([k.A.branchId]);
  });

  it('şube müdürü yalnız kendi şubesinde değiştirir ve yalnız onun yazıcılarını görür; şube kopyasında seçim sürer', async () => {
    const manager = await k.kit.invite('Şube Müdürü', [{ branchId: other }], 'İkinci Müdür');
    const as = (branchId: string, status: number) => k.kit.api(manager).post('/pos/menu/items/bulk-edit').send({ businessId: k.A.businessId, ids: [item()], branchId, set: { hideGroupIds: [syrup.id] } }).expect(status);
    await as(k.A.branchId, 403);
    await as(other, 200);
    const seen = (await k.kit.api(manager).get('/pos/menu').query({ businessId: k.A.businessId }).expect(200)).body.printers;
    expect(seen.map((p: { branchId: string }) => p.branchId)).toEqual([other]);
    const copied = (await admin().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Kopya şube' }).expect(201)).body;
    const id = copied.id ?? copied.branch.id;
    expect((await adminItem()).optionGroupHiddenBranches[syrup.id].sort()).toEqual([k.A.branchId, other, id].sort());
  });

  it('şube alanı şubesiz, aynı grup iki listede ve bilinmeyen grup reddedilir', async () => {
    expect((await edit({ hideGroupIds: [size.id] }, { branchId: undefined }, 400)).code).toBe('POS_BULK_SCOPE');
    expect((await edit({ hideGroupIds: [size.id], showGroupIds: [size.id] }, {}, 400)).code).toBe('POS_OPTIONS_INVALID');
    expect((await edit({ hideGroupIds: [item()] }, {}, 400)).code).toBe('POS_OPTIONS_INVALID');
    expect((await edit({ stationIds: [] }, {}, 400)).code).toBe('POS_BULK_SCOPE');
  });
});
