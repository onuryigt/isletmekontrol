import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv } from './helpers';
import { posKit } from './pos-helpers';

// Franchise uçları yalnız franchise hesapta açık.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'FRANCHISE');
  return who;
};

describe('Şube modül talepleri', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => { await app?.close(); });

  it('liste açıldıktan sonra ödeyen değişirse yeni tarafa sessizce talep açmaz', async () => {
    const owner = await signup(app);
    const api = as(app, owner.token, owner.accountId);
    const branchId = owner.branchId;
    const path = '/modules/franchise-requests';
    const dto = { branchId, module: 'AI', reason: 'Menü hazırlığı', expectedPayer: 'MASTER' };
    expect((await api.get(path).query({ branchId }).expect(200)).body.modules)
      .toContainEqual(expect.objectContaining({ key: 'AI', payer: 'MASTER' }));
    await api.put('/modules/franchise/AI').send({ branchId, revision: 0,
      rule: { allowed: true, payer: 'BRANCH', approvalRequired: true } }).expect(200);
    await api.post(path).send({ ...dto, expectedPayer: null }).expect(400);
    await api.post(path).send({ ...dto, expectedPayer: 'UNKNOWN' }).expect(400);
    await api.post(path).send(dto).expect(409);
    expect((await api.get(path).query({ branchId }).expect(200)).body.items).toEqual([]);
    const result = await api.post(path).send({ ...dto, expectedPayer: 'BRANCH' }).expect(201);
    expect(result.body.item).toMatchObject({ status: 'PENDING', payer: 'BRANCH' });
  });

  it('şubeyi sınırlar, tek talep ve tek karar kaydeder, abonelik veya tahsilat oluşturmaz', async () => {
    const owner = await signup(app);
    const outsider = await signup(app);
    const { accountId, businessId, branchId } = owner;
    const admin = as(app, owner.token, accountId);
    const other = as(app, outsider.token, outsider.accountId);
    await admin.put('/modules/POS').send({ enabled: true }).expect(200);
    const sibling = (await admin.post('/branches').send({ businessId, name: 'Başka şube' }).expect(201)).body.id;
    const kit = posKit(() => app, () => owner);
    const branch = kit.api(await kit.invite('Şube Müdürü', [{ branchId }], 'Şube sorumlusu'));
    const path = '/modules/franchise-requests';
    const decision = (id: string) => path + '/' + id + '/decision';
    const draft = { branchId, module: 'AI', reason: 'Menü aktarımı için gerekli' };
    const approve = { decision: 'APPROVED', note: 'Talep uygundur' };
    const reject = { decision: 'REJECTED', note: 'Kural değişti' };
    await branch.get(path).expect(403);
    await branch.get(path).query({ branchId: sibling }).expect(403);
    await branch.post(path).send({ ...draft, branchId: sibling }).expect(403);
    await branch.post(path).send({ ...draft, payer: 'BRANCH' }).expect(400);
    await branch.post(path).send({ ...draft, reason: '  ' }).expect(400);
    await other.post(path).send(draft).expect(404);
    const initial = (await branch.get(path).query({ branchId }).expect(200)).body;
    expect(initial.modules).toContainEqual(expect.objectContaining({ key: 'AI', payer: 'MASTER' }));
    const responses = await Promise.all([branch.post(path).send(draft), branch.post(path).send(draft)]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    const item = responses.find(r => r.status === 201)!.body.item;
    expect(item).toMatchObject({ ...draft, mine: true, canDecide: false, status: 'PENDING' });
    expect((await admin.get(path).expect(200)).body.items).toContainEqual(
      expect.objectContaining({ id: item.id, canDecide: true, canApprove: true, mine: false }));
    await branch.post(decision(item.id)).send(approve).expect(403);
    await other.post(decision(item.id)).send(approve).expect(404);
    const rule = { allowed: false, payer: 'MASTER', approvalRequired: true };
    await admin.put('/modules/franchise/AI').send({ revision: 0, rule }).expect(200);
    await admin.post(decision(item.id)).send(approve).expect(409);
    const pending = (await admin.get(path).expect(200)).body.items[0];
    expect(pending).toMatchObject({ canApprove: false, canDecide: true });
    await admin.post(decision(item.id)).send(reject).expect(200);
    await branch.post(path).send(draft).expect(403);
    await admin.put('/modules/franchise/AI').send({ revision: 1, rule: null }).expect(200);
    const next = (await branch.post(path).send(draft).expect(201)).body.item;
    const decisions = await Promise.all([admin.post(decision(next.id)).send(approve), admin.post(decision(next.id)).send(approve)]);
    expect(decisions.map(r => r.status).sort()).toEqual([200, 409]);
    expect(decisions.find(r => r.status === 200)!.body.item).toMatchObject({ status: 'APPROVED', decisionNote: approve.note });
    const self = (await admin.post(path).send({ ...draft, module: 'STOCK' }).expect(201)).body.item;
    await admin.post(decision(self.id)).send(approve).expect(403);
    const billing = (await admin.get('/billing').expect(200)).body;
    expect(billing.subscription).toBeNull();
    expect(billing.payments).toHaveLength(0);
    expect((await admin.get('/modules').expect(200)).body).toContainEqual(expect.objectContaining({ key: 'AI', enabled: false }));
    const client = new Client({ connectionString: testEnv().ownerUrl });
    await client.connect();
    try {
      const logs = await client.query("SELECT action FROM audit_logs WHERE account_id=$1 AND action LIKE 'module.franchise_%'", [accountId]);
      expect(logs.rows.map(r => r.action)).toEqual(expect.arrayContaining([
        'module.franchise_requested', 'module.franchise_rejected', 'module.franchise_approved',
      ]));
    } finally { await client.end(); }
  });
});
