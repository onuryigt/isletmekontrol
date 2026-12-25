import type { INestApplication } from '@nestjs/common';
import { qrKeyFromEnv, signQr } from '../src/workforce/kiosk-qr';
import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120000);

describe('E08 · terminal, mesai ve hesap sınırı', () => {
  let app: INestApplication;
  let a: SignedUp, b: SignedUp;
  const { api, pairedTerminal, terminal, login, invite } = posKit(() => app, () => a, { startDrawer: false });

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme A');
    b = await signup(app, 'Deneme B');
    for (const account of [a, b]) await api(account, account).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it('PIN öncesi kod mesai içindir, satış oturumu vermez ve diğer hesapta kullanılamaz', async () => {
    const d = await pairedTerminal(a, a.branchId);
    const other = await pairedTerminal(b, b.branchId);
    const locked = terminal(d.deviceToken);
    await terminal('geçersiz').post('/pos/terminal/attendance-qr').expect(401);
    const qr = (await locked.post('/pos/terminal/attendance-qr').expect(200)).body;
    expect(qr.shift).toContain('<svg');
    expect(qr.pause).not.toEqual(qr.shift);
    expect(qr.sessionToken).toBeUndefined();
    await locked.get('/pos/terminal/work').expect(401);
    const member = await invite('Personel', [{ branchId: a.branchId }], 'Deneme Personel');
    await api(a).put('/pos/staff/' + member.membershipId + '/pin').send({ pin: '2846' }).expect(200);
    const token = await login(d.deviceToken, member.membershipId, '2846');
    await terminal(other.deviceToken, token).get('/pos/terminal/work').expect(401);
    const code = (mode: 'shift' | 'break') => signQr(qrKeyFromEnv(), d.id, Date.now(), mode).token;
    for (const mode of ['shift', 'break'] as const) {
      const result = await api(b, b).post('/attendance/qr').send({ token: code(mode) }).expect(403);
      expect(result.body.code).toBe('QR_OTHER_ACCOUNT');
    }
    const scan = (action: 'in' | 'out') => api(member).post('/attendance/qr').send({ token: code('shift'), action });
    await scan('in').expect(200);
    const work = (await terminal(d.deviceToken, token).get('/pos/terminal/work').expect(200)).body;
    expect(work.attendance).toEqual([expect.objectContaining({ name: member.name, end: null })]);
    const pause = await api(member).post('/attendance/qr').send({ token: code('break'), action: 'in' }).expect(200);
    expect(pause.body.action).toBe('break-start');
    const active = (await terminal(d.deviceToken, token).get('/pos/terminal/work').expect(200)).body;
    expect(active.attendance[0].resting).toBe(true);
    await scan('out').expect(200);
    // Görev kasadan başlatılır, geri alınır; başka hesabın cihazı başlatamaz.
    const task = (await api(a).post('/tasks').send({ branchId: a.branchId, assigneeId: member.membershipId, title: 'Vitrin' }).expect(201)).body;
    const start = `/pos/terminal/tasks/${task.id}/start`;
    await terminal(other.deviceToken, token).post(start).send({}).expect(401);
    await terminal(d.deviceToken, token).post(start).send({}).expect(200);
    const listed = (await terminal(d.deviceToken, token).get('/pos/terminal/work').expect(200)).body;
    expect(listed.tasks.find((t: any) => t.id === task.id).startedAt).toBeTruthy();
    expect((await terminal(d.deviceToken, token).post(start).send({ started: false }).expect(200)).body.startedAt).toBeNull();
    // Merkez onayı isteyen görev kasadan bitirilince onaya gider ve listeden düşer; yanıtı kaybolan isteğin tekrarı da geçer.
    const gated = (await api(a).post('/tasks').send({ branchId: a.branchId, assigneeId: member.membershipId, title: 'Afiş', approvalRequired: true }).expect(201)).body;
    const finish = () => terminal(d.deviceToken, token).post(`/pos/terminal/tasks/${gated.id}/complete`).send({ done: true }).expect(201);
    const sent = (await finish()).body;
    expect(sent).toMatchObject({ status: 'OPEN', awaitingApproval: true });
    expect((await finish()).body.submittedAt).toBe(sent.submittedAt);
    const left = (await terminal(d.deviceToken, token).get('/pos/terminal/work').expect(200)).body;
    expect(left.tasks.map((t: any) => t.id)).not.toContain(gated.id);
  });

  it('dil ve Self Servis ayarları işletme dışına taşınmaz', async () => {
    const settings = { languages: ['nl', 'tr'], selfServiceTable: 'Salon / 2' };
    await api(a).put('/pos/settings').send({ businessId: a.businessId, settings }).expect(200);
    const device = await pairedTerminal(b, b.branchId, 'Deneme Terminal 2');
    const home = (await terminal(device.deviceToken).get('/pos/terminal').expect(200)).body;
    expect(home.settings.settings.languages[0]).toBe('tr');
    expect(home.settings.settings.selfServiceTable).toBe('Self Servis');
    const denied = await api(a).put('/pos/settings').send({ businessId: b.businessId, settings });
    expect([403, 404]).toContain(denied.status);
  });
});
