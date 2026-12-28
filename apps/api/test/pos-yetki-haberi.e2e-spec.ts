/** Kişinin yetkisi değişince, oturumunun açık olduğu kasalar hemen haber alır; öbür şubeler almaz. */
import { PosEventsService } from '../src/pos/events.service';
import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('yetki değişince açık kasaya haber', () => {
  let k: Pos5;
  let quiet: string;
  const seen: string[] = [];
  const offs: (() => void)[] = [];
  const api = () => as(k.app, k.A.token, k.A.accountId);
  const url = (p: string) => `/members/${k.cashier.membershipId}/permission-overrides/${p}`;
  /** İşin duyurduğu şubeler: her şubeye en çok bir kez. */
  const told = async (work: () => PromiseLike<unknown>) => {
    seen.length = 0;
    await work();
    return [...seen];
  };

  beforeAll(async () => {
    k = await pos5Setup('Haber Kafe');
    quiet = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Sessiz' }).expect(201)).body.id;
    const events = k.app.get(PosEventsService);
    for (const id of [k.A.branchId, quiet]) offs.push(events.subscribe(id, (e) => { if (e.type === 'settings') seen.push(id); }));
  });
  afterAll(async () => {
    offs.forEach((off) => off());
    await k?.close();
  });

  it('kişiye özel izin verilince ve kaldırılınca duyurulur; reddedilen istek duyurulmaz', async () => {
    const p = 'POS_VIEW_CLOSED_TICKETS';
    expect(await told(() => api().put(url(p)).send({ effect: 'REVOKE' }).expect(200))).toEqual([k.A.branchId]);
    expect(await told(() => api().put(url('OLMAYAN')).send({ effect: 'REVOKE' }).expect(400))).toEqual([]);
    expect(await told(() => api().delete(url(p)).expect(200))).toEqual([k.A.branchId]);
    expect(await told(() => api().delete(url(p)).expect(404))).toEqual([]);
  });

  it('rolün izinleri değişince duyurulur; yalnız adı değişen ya da kasada kimsesi olmayan rol duyurulmaz', async () => {
    const roles = (await api().get('/roles').expect(200)).body;
    const { roleId } = (await k.db.query(`SELECT role_id AS "roleId" FROM memberships WHERE id = $1`, [k.cashier.membershipId])).rows[0];
    const role = roles.find((r: any) => r.id === roleId);
    const permissions = role.permissions.map((x: any) => ({ permission: x.permission, scope: x.scope }));
    expect(await told(() => api().patch(`/roles/${roleId}`).send({ permissions }).expect(200))).toEqual([k.A.branchId]);
    expect(await told(() => api().patch(`/roles/${roleId}`).send({ name: 'Kasa ekibi' }).expect(200))).toEqual([]);
    const empty = (await api().post('/roles').send({ name: 'Boş rol', permissions }).expect(201)).body;
    expect(await told(() => api().patch(`/roles/${empty.id}`).send({ permissions }).expect(200))).toEqual([]);
  });

  it('kişi pasife alınınca oturumu kapanan kasa da haber alır', async () => {
    expect(await told(() => api().patch(`/members/${k.cashier.membershipId}`).send({ status: 'DISABLED' }).expect(200))).toEqual([k.A.branchId]);
    // Oturum kapandı: yeniden etkinleşmesi hiçbir kasayı ilgilendirmez.
    expect(await told(() => api().patch(`/members/${k.cashier.membershipId}`).send({ status: 'ACTIVE' }).expect(200))).toEqual([]);
  });
});
