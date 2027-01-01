/** Yetkisi tek şubede geçen müdür, o şubenin işlem günlüğünü, onay geçmişini ve istasyonlarını okur; ötekini görmez, kuralları değiştiremez. */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('şube müdürünün günlüğü', () => {
  let k: Pos5, other: string, manager: any, seller: any;
  const as = (who: any) => k.kit.api(who);
  const biz = (extra: object = {}) => ({ businessId: k.A.businessId, ...extra });
  const approval = (branchId: string, summary: string) => k.db.query(
    `INSERT INTO pos_approvals (id, account_id, business_id, branch_id, action, status, summary, requested_by_name, approver_name) VALUES ($1, $2, $3, $4, 'VOID_LINE', 'PIN_FAILED', $5, 'Ali', 'Veli')`,
    [randomUUID(), k.A.accountId, k.A.businessId, branchId, summary]);

  beforeAll(async () => {
    k = await pos5Setup('Müdürlü Lokanta');
    other = (await as(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'Öteki' }).expect(201)).body.id;
    const role = (name: string, permission: string) => as(k.A).post('/roles').send({ name, permissions: [{ permission, scope: 'BRANCH' }] }).expect(201);
    await role('Müdür', 'POS_MANAGE'); await role('Satışçı', 'POS_SELL');
    manager = await k.kit.invite('Müdür', [{ branchId: k.A.branchId }], 'Meral Müdür');
    seller = await k.kit.invite('Satışçı', [{ branchId: k.A.branchId }], 'Sena Satış');
    await approval(k.A.branchId, 'bizim'); await approval(other, 'öteki');
    for (const [name, branchId] of [['Ortak', null], ['Bizim ocak', k.A.branchId], ['Öteki ocak', other]]) await as(k.A).post('/pos/stations').send(biz({ name, branchId })).expect(201);
  });
  afterAll(async () => k?.close());

  it.each([['işlem günlüğü', '/pos/ops/log', (b: any) => b.events.map((e: any) => e.note)], ['onay geçmişi', '/pos/ops/approvals', (b: any) => b.items.map((i: any) => i.summary)]])('%s yalnız kendi şubesini gösterir', async (_ad, url, notes) => {
    for (const q of [biz(), biz({ branchId: k.A.branchId })]) expect(notes((await as(manager).get(url).query(q).expect(200)).body)).toEqual(['bizim']);
    await as(manager).get(url).query(biz({ branchId: other })).expect(403);
    await as(seller).get(url).query(biz({ branchId: k.A.branchId })).expect(403);
    expect(notes((await as(k.A).get(url).query(biz()).expect(200)).body).sort()).toEqual(['bizim', 'öteki']);
  });

  it('istasyonlardan ortak olanı ve kendi şubesininkini görür; yazamaz', async () => {
    const names = async (who: any, q: object) => (await as(who).get('/pos/stations').query(q).expect(200)).body.stations.map((s: any) => s.name);
    expect(await names(manager, biz())).toEqual(expect.arrayContaining(['Ortak', 'Bizim ocak']));
    expect(await names(manager, biz())).not.toContain('Öteki ocak');
    expect(await names(k.A, biz())).toContain('Öteki ocak');
    await as(manager).get('/pos/stations').query(biz({ branchId: other })).expect(403);
    await as(manager).post('/pos/stations').send(biz({ name: 'Yeni' })).expect(403);
    // Kurallar yine işletme yetkisi ister.
    await as(manager).get('/pos/ops').query(biz()).expect(403);
  });
});
