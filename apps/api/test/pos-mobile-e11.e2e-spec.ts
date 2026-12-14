import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120000);

describe('E11 · yönetici telefonu', () => {
  let app: INestApplication;
  let a: SignedUp, b: SignedUp;
  const { api, pairedTerminal, terminal, login, invite, cmd } = posKit(() => app, () => a, { startDrawer: false });
  const path = (branch: string, part: string) => '/pos-admin/mobile/' + branch + '/' + part;
  const range = { period: 'custom', from: '2025-01-10T09:00', to: '2025-01-10T11:00' };

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme A');
    b = await signup(app, 'Deneme B');
    for (const account of [a, b]) await api(account, account).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it.each(['sales', 'attendance'])('%s · başka hesabın şubesi ve yetkisiz kişi, en fazla 45 gün', async part => {
    const own = path(a.branchId, part);
    const other = await api(b, b).get(own).query(range);
    expect([403, 404]).toContain(other.status);
    const staff = await invite('Personel', [{ branchId: a.branchId }], 'Deneme Personel');
    await api(staff).get(own).query(range).expect(403);
    await api(a).get(own).query({ ...range, to: '2025-03-01T10:00' }).expect(400);
  });

  it('F·M-01/36–37 · şube uyarıları hesap ve onay yetkisiyle sınırlı', async () => {
    const url = '/pos-admin/mobile/notices';
    const staff = await invite('Personel', [{ branchId: a.branchId }], 'Örnek Personel');
    await api(staff).get(url).expect(403);
    expect((await api(b, b).get(url).expect(200)).body).toEqual({ sessions: [], orders: [] });
  });

  it('E·S-05/05–11 · şube saatinde giriş dahil, bitiş hariç, personelin net süresi', async () => {
    const member = await invite('Personel', [{ branchId: a.branchId }], 'Örnek Görevli');
    await api(a).post('/attendance').send({ membershipId: member.membershipId, branchId: a.branchId,
      clockInAt: '2025-01-10T06:00:00Z', clockOutAt: '2025-01-10T07:00:00Z' }).expect(201);
    const url = path(a.branchId, 'attendance');
    const view = await api(a).get(url).query(range).expect(200);
    expect(view.body.rows).toEqual([expect.objectContaining({ name: member.name, minutes: 60, pause: 0 })]);
    expect((await api(a).get(url).query({ ...range, from: '2025-01-10T08:00', to: range.from }).expect(200)).body.rows).toEqual([]);
  });

  it('F·M-01, F·M-02 · açık adisyon ve karar yalnız kendi hesabında, uygulama kanalı ve karar notu', async () => {
    await api(a).post('/roles').send({ name: 'Deneme Satış', permissions: ['POS_SELL', 'POS_TREAT'].map(permission => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const staff = await invite('Deneme Satış', [{ branchId: a.branchId }], 'Deneme Satıcı');
    const manager = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Deneme Onaycı');
    await api(a).put('/pos/approvals/settings/' + a.branchId).send({ minutes: 5, timeout: 'WAIT', people: [{ membershipId: manager.membershipId }],
      roles: [], rules: [{ action: 'TREAT', enabled: true, threshold: 1000 }] }).expect(200);
    const device = await pairedTerminal(a, a.branchId);
    await api(a).put('/pos/staff/' + staff.membershipId + '/pin').send({ pin: '2853' }).expect(200);
    const pos = terminal(device.deviceToken, await login(device.deviceToken, staff.membershipId, '2853'));
    const item = (await api(a).post('/pos/menu/items').send({ businessId: a.businessId, name: 'Deneme Ürün', price: 1000, taxRateBp: 1000 }).expect(201)).body;
    const opened = (await pos.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const { ticket } = await cmd(pos, opened, { type: 'ADD_ITEM', menuItemId: item.id });
    const report = (await api(a).get(path(a.branchId, 'sales')).query(range).expect(200)).body;
    expect(report.open).toContainEqual(expect.objectContaining({ ticketId: ticket.id, total: 1000, unpaid: 1000 }));
    await api(a).get('/pos-admin/tickets/' + ticket.id).expect(200);
    await api(b, b).get('/pos-admin/tickets/' + ticket.id).expect(404);
    const { id } = (await pos.post('/pos/terminal/approvals/ticket/' + ticket.id).send({ type: 'TREAT', reason: 'İşletme ikramı',
      version: ticket.version, lineId: ticket.lines[0].id, clientOpId: randomUUID() }).expect(201)).body;
    const decision = { decision: 'REJECTED', channel: 'APP', note: 'Kayıt kontrol edildi' };
    const url = '/pos/approvals/' + id + '/decision';
    expect((await api(b, b).get('/pos/approvals').expect(200)).body.rows).toEqual([]);
    await api(b, b).post(url).send(decision).expect(404);
    await api(manager).post(url).send({ ...decision, note: 'a'.repeat(501) }).expect(400);
    await api(manager).post(url).send(decision).expect(200);
    await api(manager).post(url).send(decision).expect(409);
    const history = (await api(manager).get('/pos/approvals').expect(200)).body.rows;
    expect(history).toContainEqual(expect.objectContaining({ id, decidedVia: 'APP', decisionNote: decision.note, decision: 'REJECTED' }));
  });
});
