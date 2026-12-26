/**
 * Ödeme yönteminin kuralları: yalnız seçilen roller kullanır, bahşiş tutarın
 * belirlenen yüzdesini aşamaz. Kural yokken ödeme bugünkü gibidir.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('ödeme yöntemi kuralları', () => {
  let k: Pos5;
  let waiterRole: string, managerRole: string;
  const owner = () => k.kit.api(k.A);
  const patch = (id: string, body: object, who: { token: string } = k.A) => k.kit.api(who).patch(`/pos/payment-methods/${id}`).send(body);
  const pay = (terminal: ReturnType<Pos5['W']>, t: any, method: any, extra: object = {}, status = 200) =>
    k.kit.cmd(terminal, t, { type: 'PAY', paymentMethodId: method.id, ...extra }, status);
  const ops = async (terminal: ReturnType<Pos5['W']>) => (await terminal.get('/pos/terminal/ops').expect(200)).body;
  const ticket = () => k.ticketWith(k.W(), [[k.items.buyuk, 1]]);
  const roleOf = async (membershipId: string) => (await k.db.query('SELECT role_id FROM memberships WHERE id = $1', [membershipId])).rows[0].role_id;

  beforeAll(async () => {
    k = await pos5Setup('Yöntem Kuralı Kafe');
    waiterRole = await roleOf(k.cashier.membershipId);
    managerRole = await roleOf(k.manager.membershipId);
    expect(waiterRole).not.toBe(managerRole);
  });
  afterAll(async () => k?.close());
  afterEach(async () => { await patch(k.methods.cash.id, { roleIds: [], tipMaxPercent: null }).expect(200); });

  it('kural yokken yanıtlar ve ödeme bugünkü gibidir', async () => {
    expect(await ops(k.W())).not.toHaveProperty('restrictedPaymentMethodIds');
    expect((await pay(k.W(), await ticket(), k.methods.cash)).ticket.status).toBe('PAID');
  });

  it('role kapalı yöntem reddedilir ve hiçbir şey yazılmaz; açık rol öder', async () => {
    await patch(k.methods.cash.id, { roleIds: [managerRole, managerRole] }).expect(200);
    const list = (await owner().get('/pos/payment-methods').query({ businessId: k.A.businessId }).expect(200)).body.methods;
    expect(list.find((m: any) => m.id === k.methods.cash.id).roleIds).toEqual([managerRole]);
    expect((await ops(k.W())).restrictedPaymentMethodIds).toEqual([k.methods.cash.id]);
    expect(await ops(k.M())).not.toHaveProperty('restrictedPaymentMethodIds');

    const t = await ticket();
    const refused = await pay(k.W(), t, k.methods.cash, {}, 403);
    expect(refused).toMatchObject({ code: 'POS_METHOD_ROLE' });
    expect(refused.message).toContain('Nakit');
    const after = (await k.W().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(after.payments).toEqual([]);
    expect(after.version).toBe(t.version);
    expect((await pay(k.M(), after, k.methods.cash)).ticket.status).toBe('PAID');
  });

  it('kapalı yönteme çevirme de reddedilir', async () => {
    const t = (await pay(k.W(), await ticket(), k.methods.meal, { externalCardConfirmed: true, amount: 100_000 })).ticket;
    await patch(k.methods.cash.id, { roleIds: [waiterRole] }).expect(200);
    const edit = { type: 'PAYMENT_EDIT', paymentId: t.payments[0].id, paymentMethodId: k.methods.cash.id };
    expect((await k.kit.cmd(k.M(), t, edit, 403)).code).toBe('POS_METHOD_ROLE');
  });

  it('bağlantı kesikken alınmış nakit role kapalı olsa da işlenir', async () => {
    await patch(k.methods.cash.id, { roleIds: [managerRole] }).expect(200);
    const t = await ticket();
    const paid = await pay(k.W(), t, k.methods.cash, { mode: 'FULL', offline: true, clientAt: new Date().toISOString() });
    expect(paid.ticket.status).toBe('PAID');
  });

  it('bahşiş tavanı: sınır geçer, bir kuruş fazlası geçmez; parçalı ödemede o ödemenin tutarına bakılır', async () => {
    await patch(k.methods.cash.id, { tipMaxPercent: 10 }).expect(200);
    const t = await ticket();
    const over = await pay(k.W(), t, k.methods.cash, { mode: 'AMOUNT', amount: 50_000, tip: 5_001 }, 400);
    expect(over).toMatchObject({ code: 'POS_TIP_LIMIT', maxTip: 5_000, percent: 10 });
    const part = await pay(k.W(), t, k.methods.cash, { mode: 'AMOUNT', amount: 50_000, tip: 5_000 });
    expect(part.ticket.payments[0].tip).toBe(5_000);
    // Alınan nakit yetmeyince tutar küçülür; tavan küçülen tutardan hesaplanır.
    expect((await pay(k.W(), part.ticket, k.methods.cash, { mode: 'AMOUNT', amount: 50_000, tip: 5_000, tendered: 30_000 }, 400)).code).toBe('POS_TIP_LIMIT');
  });

  it('ayar doğrulanır: geçersiz yüzde, başka hesabın rolü ve yetkisiz kişi reddedilir', async () => {
    for (const tipMaxPercent of [0, 101, 5.5]) await patch(k.methods.cash.id, { tipMaxPercent }).expect(400);
    const foreign = (await k.db.query('SELECT id FROM roles WHERE account_id <> $1 LIMIT 1', [k.A.accountId])).rows[0]?.id ?? '00000000-0000-4000-8000-000000000001';
    expect((await patch(k.methods.cash.id, { roleIds: [foreign] }).expect(400)).body.code).toBe('POS_ROLE_NOT_FOUND');
    await patch(k.methods.cash.id, { roleIds: [waiterRole] }, k.cashier).expect(403);
  });
});
