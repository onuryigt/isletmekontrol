/** Tanımlı indirimde "hangi personel için" ve "referans numarası" zorunluluğu. */
import { pos5Setup, Pos5 } from './pos5-kit';
import { signup } from './helpers';

jest.setTimeout(180_000);

describe('kişiye bağlı ve referans isteyen indirim', () => {
  let k: Pos5;
  const admin = () => k.kit.api(k.A);
  const create = async (body: object) => (await admin().post('/pos/ops/discounts').send({ businessId: k.A.businessId, type: 'PERCENT', value: 1_000, ...body }).expect(201)).body.id as string;
  const run = (t: any, body: object, status = 200) => k.kit.cmd(k.M(), t, { type: 'DISCOUNT', ...body }, status);
  const listed = async (id: string) => (await admin().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.discounts.find((d: any) => d.id === id);
  const onTill = async (id: string) => (await k.M().get('/pos/terminal/ops').expect(200)).body.discounts.find((d: any) => d.id === id);
  const events = async (ticketId: string) => (await k.db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'DISCOUNT' ORDER BY created_at`, [ticketId])).rows.map((r) => r.payload);
  const tea = () => k.ticketWith(k.M(), [[k.items.cay, 1], [k.items.kebap, 1]]);

  beforeAll(async () => { k = await pos5Setup('Kişiye İndirim Kafe'); });
  afterAll(async () => k?.close());

  it('zorunluluk indirim tanımında saklanır, kasaya gider ve değişikliği işlem kaydına yazılır', async () => {
    const plain = await create({ name: 'Sade' });
    expect(await listed(plain)).toMatchObject({ staffRequired: false, referenceRequired: false });
    await admin().patch(`/pos/ops/discounts/${plain}`).send({ staffRequired: true, referenceRequired: true }).expect(200);
    expect(await listed(plain)).toMatchObject({ staffRequired: true, referenceRequired: true });
    expect(await onTill(plain)).toMatchObject({ staffRequired: true, referenceRequired: true });
    await admin().patch(`/pos/ops/discounts/${plain}`).send({ name: 'Sade iki' }).expect(200);
    expect(await listed(plain)).toMatchObject({ staffRequired: true, referenceRequired: true });
    const { rows } = await k.db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.discount_saved' AND entity_id = $1 ORDER BY created_at`, [plain]);
    expect(JSON.stringify(rows[1].meta)).toContain('staffRequired');
    expect(JSON.stringify(rows[1].meta)).toContain('referenceRequired');
  });

  it('kişi seçilmeden uygulanmaz; seçilen kişi işlem kaydında görünür', async () => {
    const id = await create({ name: 'Personel yemeği', staffRequired: true });
    const t = await tea();
    expect(await run(t, { discountId: id }, 422)).toMatchObject({ code: 'DISCOUNT_STAFF_REQUIRED' });
    expect(await events(t.id)).toEqual([]);

    const people = (await k.M().get('/pos/terminal/discount-staff').expect(200)).body.staff;
    expect(people).toEqual(expect.arrayContaining([{ membershipId: k.cashier.membershipId, name: 'Ali Kasa' }]));
    const r = await run(t, { discountId: id, discountStaffId: k.cashier.membershipId });
    expect(r.ticket.total).toBe(28_800);
    expect((await events(t.id))[0]).toMatchObject({ staff: { membershipId: k.cashier.membershipId, name: 'Ali Kasa' }, discountName: 'Personel yemeği' });
    const log = (await admin().get('/pos/ops/log').query({ businessId: k.A.businessId }).expect(200)).body;
    expect(log.events.find((x: any) => x.ticketId === t.id)).toMatchObject({ staffName: 'Ali Kasa', reference: null });
  });

  it('başka hesabın, başka şubenin ya da ayrılmış kişi seçilemez ve listede görünmez', async () => {
    const id = await create({ name: 'Personel tatlısı', staffRequired: true });
    const other = await signup(k.app, 'Başka Kafe');
    const branch = (await admin().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    const away = await k.kit.invite('Personel', [{ branchId: branch }], 'Moda Garson');
    const left = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], 'Ayrılan Garson');
    await k.db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [left.membershipId]);
    const t = await tea();
    for (const discountStaffId of [away.membershipId, left.membershipId, (await k.db.query('SELECT id FROM memberships WHERE account_id = $1', [other.accountId])).rows[0].id])
      expect(await run(t, { discountId: id, discountStaffId }, 400)).toMatchObject({ code: 'DISCOUNT_STAFF_INVALID' });
    const names = (await k.M().get('/pos/terminal/discount-staff').expect(200)).body.staff.map((s: any) => s.name);
    expect(names).toContain('Ali Kasa');
    expect(names).not.toContain('Moda Garson');
    expect(names).not.toContain('Ayrılan Garson');
  });

  it('referans boş geçilemez; toplu indirimde her kalemin kaydına yazılır', async () => {
    const id = await create({ name: 'Otel misafiri', referenceRequired: true });
    const t = await tea();
    expect(await run(t, { discountId: id }, 422)).toMatchObject({ code: 'DISCOUNT_REFERENCE_REQUIRED' });
    await run(t, { discountId: id, discountReference: '   ' }, 400);
    const r = await run(t, { discountId: id, lineIds: t.lines.map((l: any) => l.id), discountReference: ' Oda 204 ' });
    expect(r.ticket.total).toBe(28_800);
    expect((await events(t.id)).map((e) => e.reference)).toEqual(['Oda 204', 'Oda 204']);
  });

  it('istemeyen indirimde gönderilen kişi ve referans da saklanır; elle indirimde yok sayılmaz, reddedilir', async () => {
    const id = await create({ name: 'Serbest' });
    const t = await tea();
    await run(t, { discountId: id, discountStaffId: k.manager.membershipId, discountReference: 'A-1' });
    expect((await events(t.id))[0]).toMatchObject({ staff: { name: 'Mine Müdür' }, reference: 'A-1' });
    expect(await run(await tea(), { discountType: 'PERCENT', discountValue: 1_000, discountReference: 'A-1' }, 400)).toMatchObject({ code: 'POS_COMMAND_INVALID' });
  });
});
