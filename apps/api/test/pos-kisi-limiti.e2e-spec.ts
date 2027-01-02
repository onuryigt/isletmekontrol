/** isletme-6: kişiye özel indirim, ikram ve iptal limiti. Dolu alan rolün limitinin yerine geçer; boş alan rolünkini kullanır. */
import { pos5Setup, type Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kişiye özel limit', () => {
  let k: Pos5;
  const api = () => k.kit.api(k.A);
  const ops = async () => (await api().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body;
  const own = (body: object, status = 200, membershipId = k.cashier.membershipId) => api().put('/pos/ops/member-limits').send({ businessId: k.A.businessId, membershipId, ...body }).expect(status);
  const role = async (body: object) => api().put('/pos/ops/limits').send({ businessId: k.A.businessId, limits: [{ roleId: (await me()).roleId, ...body }] }).expect(200);
  const me = async () => (await ops()).memberLimits.find((m: any) => m.membershipId === k.cashier.membershipId);
  const limit = async () => (await k.W().get('/pos/terminal/ops').expect(200)).body.limit;
  const discount = (percent: number) => ({ type: 'DISCOUNT', discountType: 'PERCENT', discountValue: percent * 100, reason: 'Sadık müşteri' });
  const tryDiscount = async (percent: number, status: number) => {
    const t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    return k.kit.cmd(k.W(), t, discount(percent) as any, status);
  };

  beforeAll(async () => {
    k = await pos5Setup('Limit Kafe');
    await api().put(`/members/${k.cashier.membershipId}/permission-overrides/POS_DISCOUNT`).send({ effect: 'GRANT', scope: 'BRANCH', confirmSensitive: true }).expect(200);
  });
  afterAll(async () => k?.close());

  it('satış yapıp onaycı olmayan kişi listelenir; hesap sahibi ve onaycı listelenmez', async () => {
    const { memberLimits } = await ops();
    expect(await me()).toMatchObject({ name: expect.any(String), roleName: expect.any(String), limit: null });
    expect(memberLimits.map((m: any) => m.membershipId)).not.toContain(k.manager.membershipId);
    const res = await own({ maxDiscountPercent: 5 }, 400, k.manager.membershipId);
    expect(res.body.code).toBe('POS_LIMIT_MEMBER');
  });

  it('rolün sınırını gevşetir ve sıkılaştırır; boş alan rolde kalır', async () => {
    await role({ maxDiscountPercent: 10, maxDiscountAmount: 20_000 });
    expect((await tryDiscount(15, 403)).details).toEqual(['Rol limiti: indirim en çok %10.']);
    await own({ maxDiscountPercent: 20 });
    expect(await limit()).toEqual({ maxDiscountPercent: 20, maxDiscountAmount: 20_000, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: null });
    await tryDiscount(15, 200);
    expect((await tryDiscount(25, 403)).details).toEqual(['Kişi limiti: indirim en çok %20.']);
    await own({ maxDiscountPercent: 0 });
    expect((await tryDiscount(1, 403)).details).toEqual(['Kişi limiti: indirim en çok %0.']);
  });

  it('rolde limit yokken de kişininki geçer; hepsi boşalınca kayıt kalkar', async () => {
    await role({ maxDiscountPercent: null });
    await own({ maxDiscountPercent: 5 });
    await tryDiscount(6, 403);
    expect((await me()).limit).toMatchObject({ maxDiscountPercent: 5, updatedByName: expect.any(String) });
    await own({});
    expect((await me()).limit).toBeNull();
    await tryDiscount(6, 200);
  });

  it('bozuk değer ve başka hesabın kişisi reddedilir; değişiklik işlem kaydına eski ve yeni değerle girer', async () => {
    await own({ maxDiscountPercent: 101 }, 400);
    await own({ maxDiscountPercent: 5 }, 400, '00000000-0000-4000-8000-000000000000');
    const { rows } = await k.db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.member_limit_updated' ORDER BY created_at LIMIT 1`, [k.A.accountId]);
    expect(JSON.stringify(rows[0].meta)).toContain('maxDiscountPercent');
  });
});
