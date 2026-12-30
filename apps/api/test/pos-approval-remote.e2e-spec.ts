import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { RemoteApprovalService } from '../src/pos/remote-approval.service';
import { ApprovalDevices } from '../src/pos/remote-policy';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120000);

describe('POS-10c uzaktan karar, terminal ve telefon', () => {
  let app: INestApplication;
  let a: SignedUp, b: SignedUp;
  let db: Client, devices: ApprovalDevices, service: RemoteApprovalService;
  let device: { id: string; deviceToken: string };
  let seller: Person, manager: Person;
  let sellerRole: string;
  let sellerToken: string, managerToken: string, item: string;
  const { api, pairedTerminal, login, invite, terminal, cmd } = posKit(() => app, () => a);
  const pos = () => terminal(device.deviceToken, sellerToken);
  const settings = () => '/pos/approvals/settings/' + a.branchId;
  const endpoint = '/pos/terminal/approvals';
  const policy = () => ({ minutes: 5, timeout: 'WAIT', people: [{ membershipId: manager.membershipId }], roles: [],
    rules: [{ action: 'TREAT', enabled: true, threshold: 2000 }] });
  const decide = (id: string, data = {}) => api(manager).post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED', ...data });
  const lookup = async (id: string) => (await db.query('SELECT * FROM pos_approval_requests WHERE id=$1 AND account_id=$2', [id, a.accountId])).rows[0];

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    devices = app.get(ApprovalDevices);
    service = app.get(RemoteApprovalService);
    a = await signup(app, 'Deneme Hesabı A');
    b = await signup(app, 'Deneme Hesabı B');
    for (const account of [a, b]) await api(account, account).put('/modules/POS').send({ enabled: true }).expect(200);
    sellerRole = (await api(a).post('/roles').send({ name: 'Deneme Satış', permissions: ['POS_SELL', 'POS_TREAT'].map(permission => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    seller = await invite('Deneme Satış', [{ branchId: a.branchId }], 'Satıcı Bir');
    manager = await invite('Şube Müdürü', [{ branchId: a.branchId }], 'Yönetici Bir');
    await db.query('UPDATE users SET phone=$1 WHERE id=(SELECT user_id FROM memberships WHERE id=$2)', ['900000000001', manager.membershipId]);
    for (const [p, pin] of [[seller, '5829'], [manager, '2864']] as const) await api(a).put('/pos/staff/' + p.membershipId + '/pin').send({ pin }).expect(200);
    device = await pairedTerminal(a, a.branchId);
    sellerToken = await login(device.deviceToken, seller.membershipId, '5829');
    managerToken = await login(device.deviceToken, manager.membershipId, '2864');
    item = (await api(a).post('/pos/menu/items').send({ businessId: a.businessId, name: 'Deneme Ürün', price: 2000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(a).put(settings()).send(policy()).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    // Yarıda bırakılan canlı akıştan sonra fetch hiç istek göndermediği bir bağlantı açık bırakabiliyor; kapanış onu beklerdi.
    app?.getHttpServer().closeAllConnections();
    await app?.close();
  });

  async function prepare(waste = false) {
    const open = await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
    const { ticket } = await cmd(pos(), open.body.ticket, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
    const operation = { type: waste ? 'WASTE_LINE' : 'TREAT', lineId: ticket.lines[0].id, reason: waste ? 'Hatalı üretim' : 'İşletme ikramı' };
    const gate = await cmd(pos(), ticket, operation, 403);
    expect(gate.code).toBe('POS_APPROVAL_REQUIRED');
    if (!waste) expect(gate.reasons).toContain('RULE');
    const body = { ...operation, clientOpId: randomUUID(), version: ticket.version };
    const requestPath = endpoint + '/ticket/' + ticket.id;
    const { id } = (await pos().post(requestPath).send(body).expect(201)).body;
    return { id: id as string, ticket, requestPath, body };
  }

  it('başkasının adisyonunu göremeyen kişi, bekleyen talebin tutarını da görmez', async () => {
    const { id, ticket } = await prepare();
    const peer = await invite('Deneme Satış', [{ branchId: a.branchId }], 'Satıcı İki');
    await api(a).put('/pos/staff/' + peer.membershipId + '/pin').send({ pin: '7391' }).expect(200);
    const token = await login(device.deviceToken, peer.membershipId, '7391');
    const seen = async (session: string) => (await terminal(device.deviceToken, session).get(endpoint).expect(200)).body.rows.find((r: { id: string }) => r.id === id);
    expect(await seen(token)).toMatchObject({ ticketId: ticket.id, summary: '', amount: 0, hidden: true });
    expect(await seen(sellerToken)).toMatchObject({ own: true, amount: 2000 });
    await pos().post(endpoint + '/' + id + '/withdraw').expect(200);
  });

  it('eşikte tek talep ve bildirim, beşinci dakikada imzalı SMS, ikinci karar ve çift uygulama engeli', async () => {
    const { id, ticket, requestPath, body } = await prepare();
    expect((await pos().post(requestPath).send(body).expect(201)).body.id).toBe(id);
    expect(devices.push.sent.filter(p => p.data.id === id)).toEqual([expect.objectContaining({ token: 'member:' + manager.membershipId, data: expect.objectContaining({ kind: 'POS_APPROVAL' }) })]);
    const notices = (await api(manager).get('/notifications').expect(200)).body.items;
    expect(notices.filter((n: { entityId: string }) => n.entityId === id)).toEqual([
      expect.objectContaining({ kind: 'POS_APPROVAL', entityType: 'POS_APPROVAL', link: '/panel/satis-ekrani/onaylar?id=' + id }),
    ]);
    const row = await lookup(id);
    expect(row.snapshot).toMatchObject({ version: ticket.version, total: 2000, lines: [{ unitPrice: 2000, quantity: 1 }] });
    const panel = (await api(manager).get('/pos/approvals').expect(200)).body;
    const current = panel.rows.find((r: { id: string }) => r.id === id);
    const at = new Date(current.smsAt);
    expect(Date.parse(current.expiresAt) - at.getTime()).toBe(5 * 60000);
    // u-pano: açık talepte sunucu saatiyle bekleme süresi; yeni talep uzun beklemiyor.
    expect(current).toMatchObject({ longWait: false });
    expect(current.waitedSeconds).toBeGreaterThanOrEqual(0);
    expect(current.waitedSeconds).toBeLessThan(60);
    await service.tick(new Date(at.getTime() - 1));
    expect(devices.sms.sent.some(s => s.text.includes(id))).toBe(false);
    await Promise.all([service.tick(at), service.tick(at)]);
    const messages = devices.sms.sent.filter(s => s.text.includes(id));
    expect(messages).toHaveLength(1);
    const signature = messages[0].text.split('#sms=')[1];
    await decide(id, { signature: 'yanlış' }).expect(403);
    await db.query("UPDATE pos_approval_requests SET expires_at=expires_at + interval '1 hour' WHERE id=$1", [id]);
    await decide(id, { signature }).expect(403);
    await db.query("UPDATE pos_approval_requests SET expires_at=expires_at - interval '1 hour' WHERE id=$1", [id]);
    await decide(id, { signature }).expect(200);
    expect((await decide(id, { signature }).expect(409)).body.code).toBe('already_decided');
    expect(await lookup(id)).toMatchObject({ decision: 'APPROVED', result: 'APPLIED', decided_via: 'SMS_LINK' });
    const log = await db.query('SELECT a.method, a.approver_membership_id FROM pos_approvals a JOIN pos_ticket_events e ON e.approval_id=a.id WHERE a.id=$1', [id]);
    expect(log.rows).toEqual([{ method: 'REMOTE', approver_membership_id: manager.membershipId }]);
    const history = (await api(a).get('/pos/ops/approvals').query({ businessId: a.businessId, branchId: a.branchId }).expect(200)).body;
    expect(history.items.find((i: { id: string }) => i.id === id)).toMatchObject({
      method: 'REMOTE', decidedVia: 'SMS_LINK', applyStatus: 'APPLIED', requestedAt: current.createdAt, decisionMs: expect.any(Number),
    });
    await api(b, b).get('/pos/ops/approvals').query({ businessId: a.businessId, branchId: a.branchId }).expect(404);
  });

  it('şube kuralını uzaktan eşik ezer, devralınca terminal ve komut yine şube kuralını kullanır', async () => {
    const scope = { businessId: a.businessId, branchId: a.branchId };
    const rules = async () => (await pos().get('/pos/terminal/ops').expect(200)).body.rules;
    await api(a).put('/pos/ops/rules').send({ ...scope, rules: [{ action: 'TREAT', enabled: true, threshold: 3000 }] }).expect(200);
    try {
      expect(await rules()).toEqual([{ action: 'TREAT', threshold: 2000, scope: 'BRANCH' }]);
      const { id, ticket } = await prepare();
      await pos().post(endpoint + '/' + id + '/withdraw').expect(200);
      await api(a).put(settings()).send({ ...policy(), rules: [] }).expect(200);
      expect(await rules()).toEqual([{ action: 'TREAT', threshold: 3000, scope: 'BRANCH' }]);
      const accepted = await cmd(pos(), ticket, { type: 'TREAT', lineId: ticket.lines[0].id, reason: 'İşletme ikramı' });
      expect(accepted.ticket.treatTotal).toBe(2000);
    } finally {
      await api(a).put('/pos/ops/rules').send({ ...scope, rules: [{ action: 'TREAT', inherit: true }] }).expect(200);
      await api(a).put(settings()).send(policy()).expect(200);
    }
  });

  it('şubede seçili yönetici indirim türünün rolüne sahip değilse talep ona gönderilmez', async () => {
    const discount = await api(a).post('/pos/ops/discounts').send({
      businessId: a.businessId, name: 'Sınırlı deneme', type: 'AMOUNT', value: 100, roleIds: [sellerRole],
    }).expect(201);
    const open = await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
    const { ticket } = await cmd(pos(), open.body.ticket, { type: 'ADD_ITEM', menuItemId: item });
    const op = { type: 'DISCOUNT', discountId: discount.body.id };
    expect(await cmd(pos(), ticket, op, 403)).toMatchObject({ code: 'POS_NO_APPROVER', approvers: [] });
    const result = await pos().post(endpoint + '/ticket/' + ticket.id)
      .send({ ...op, clientOpId: randomUUID(), version: ticket.version }).expect(422);
    expect(result.body.code).toBe('APPROVER_REQUIRED');
    const requests = (await api(manager).get('/pos/approvals').expect(200)).body.rows;
    expect(requests.some((r: { ticketId: string }) => r.ticketId === ticket.id)).toBe(false);
  });

  it('iki yönde fiyat değişikliği tek uzaktan kararla uygulanır, yalnız seçili kalemler işaretlenir', async () => {
    const other = (await api(a).post('/pos/menu/items').send({ businessId: a.businessId, name: 'Deneme Büyük', price: 4000, taxRateBp: 1000 }).expect(201)).body;
    const extra = (await api(a).post('/pos/menu/items').send({ businessId: a.businessId, name: 'Deneme Ek', price: 500, taxRateBp: 1000 }).expect(201)).body;
    const open = await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
    const first = await cmd(pos(), open.body.ticket, { type: 'ADD_ITEM', menuItemId: item });
    const second = await cmd(pos(), first.ticket, { type: 'ADD_ITEM', menuItemId: other.id });
    const lineIds = second.ticket.lines.map((l: { id: string }) => l.id);
    const { ticket } = await cmd(pos(), second.ticket, { type: 'ADD_ITEM', menuItemId: extra.id });
    const body = { type: 'PRICE_OVERRIDE', lineIds, unitPrice: 3000, reason: 'Fiyat hatalı', clientOpId: randomUUID(), version: ticket.version };
    const { id } = (await pos().post(endpoint + '/ticket/' + ticket.id).send(body).expect(201)).body;
    const snapshot = (await lookup(id)).snapshot.lines;
    expect(snapshot).toHaveLength(3);
    for (const line of snapshot) expect(line.selected).toBe(lineIds.includes(line.id));
    expect((await decide(id).expect(200)).body.result).toBe('APPLIED');
    const updated = (await pos().get('/pos/tickets/' + ticket.id).expect(200)).body;
    expect(updated.lines).toHaveLength(3);
    for (const line of updated.lines) expect(line.unitPrice).toBe(lineIds.includes(line.id) ? 3000 : 500);
    const approvals = await db.query('SELECT id FROM pos_approvals WHERE account_id=$1 AND ticket_id=$2', [a.accountId, ticket.id]);
    expect(approvals.rows).toEqual([{ id }]);
  });

  it('şube eşiği altında da rol limiti hem yerinde hem uzaktan onayı zorunlu tutar', async () => {
    const limits = (maxTreatDaily: number | null) => api(a).put('/pos/ops/limits')
      .send({ businessId: a.businessId, limits: [{ roleId: sellerRole, maxTreatDaily }] }).expect(200);
    await api(a).put(settings()).send({ ...policy(), rules: [{ action: 'TREAT', enabled: true, threshold: 2001 }] }).expect(200);
    try {
      await limits(1000);
      const opened = await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
      const { ticket } = await cmd(pos(), opened.body.ticket, { type: 'ADD_ITEM', menuItemId: item });
      const operation = { type: 'TREAT', lineId: ticket.lines[0].id, reason: 'İşletme ikramı' };
      expect((await cmd(pos(), ticket, operation, 403)).reasons).toEqual(['LIMIT']);
      const { id } = (await pos().post(endpoint + '/ticket/' + ticket.id)
        .send({ ...operation, version: ticket.version, clientOpId: randomUUID() }).expect(201)).body;
      expect((await lookup(id)).snapshot.reasons).toEqual(['LIMIT']);
      await decide(id, { decision: 'CANCELED' }).expect(200);
      expect(await lookup(id)).toMatchObject({ decision: 'CANCELED', result: null });
    } finally {
      await limits(null);
      await api(a).put(settings()).send(policy()).expect(200);
    }
  });

  it('karar terminale iki saniye içinde SSE ile gelir ve iki kanaldan yalnız biri karar verir', async () => {
    const { id } = await prepare();
    const controller = new AbortController();
    try {
      const stream = await fetch((await app.getUrl()) + '/pos/stream', { signal: controller.signal,
        headers: { Authorization: 'Bearer ' + device.deviceToken, 'X-Pos-Session': sellerToken } });
      expect(stream.status).toBe(200);
      const reader = stream.body!.getReader();
      const started = performance.now();
      const result = Promise.all([decide(id, { channel: 'APP' }), decide(id, { channel: 'PANEL' })]);
      let data = '';
      const timeout = setTimeout(() => controller.abort(), 2000);
      try {
        while (!data.includes('"state":"APPLIED"')) {
          const chunk = await reader.read();
          if (chunk.done) break;
          data += new TextDecoder().decode(chunk.value);
        }
        expect(data).toContain('"requestId":"' + id + '"');
        expect(data).toContain('"state":"APPLIED"');
        expect(performance.now() - started).toBeLessThan(2000);
      } finally { clearTimeout(timeout); }
      expect((await result).map(r => r.status).sort()).toEqual([200, 409]);
    } finally { controller.abort(); }
  });

  it('değişen adisyon ve ÖKC kilidi kararı saklar, uygulamayı durdurur', async () => {
    const first = await prepare();
    await cmd(pos(), first.ticket, { type: 'ADD_ITEM', menuItemId: item });
    await decide(first.id).expect(200);
    expect(await lookup(first.id)).toMatchObject({ decision: 'APPROVED', result: 'FAILED', failure_code: 'targets_changed' });
    const second = await prepare();
    await db.query(`INSERT INTO pos_fiscal_tickets(account_id, branch_id, ticket_id, state, updated_at)
      VALUES ($1,$2,$3,'BUSY',now() AT TIME ZONE 'UTC')`, [a.accountId, a.branchId, second.ticket.id]);
    await decide(second.id).expect(200);
    expect(await lookup(second.id)).toMatchObject({ result: 'FAILED', failure_code: 'receipt_locked' });
    expect((await pos().get('/pos/tickets/' + second.ticket.id)).body.total).toBe(2000);
  });

  it('şube için on eşiği birlikte saklar, yinelenen işlemi reddeder', async () => {
    const rules = ['TREAT', 'LINE_VOID', 'WASTE', 'TICKET_CANCEL', 'PRICE_DROP', 'DISCOUNT', 'PAYMENT_DELETE', 'REFUND', 'PAYMENT_EDIT', 'REOPEN']
      .map(action => ({ action, enabled: true, threshold: 2000 }));
    try {
      await api(a).put(settings()).send({ ...policy(), rules }).expect(200);
      expect((await api(a).get(settings()).expect(200)).body.settings.rules).toEqual(rules);
      await api(a).put(settings()).send({ ...policy(), rules: [rules[0], rules[0]] }).expect(400);
    } finally { await api(a).put(settings()).send(policy()).expect(200); }
  });

  it('merkez ve şube personeli çoklu seçilir, yabancı üye, rol ve terminal reddedilir', async () => {
    const { people } = (await api(a).get(settings()).expect(200)).body;
    const center = people.find((p: { scope: string }) => p.scope === 'ACCOUNT');
    expect(center).toBeDefined();
    const local = people.find((p: { id: string }) => p.id === manager.membershipId);
    const foreign = await pairedTerminal(b, b.branchId, 'Yabancı kasa');
    const other = (await api(b, b).get('/pos/approvals/settings/' + b.branchId).expect(200)).body.people[0];
    for (const patch of [{ roles: [other.roleId] }, { people: [{ membershipId: other.id }] },
      { people: [{ membershipId: local.id, terminalId: foreign.id }] }]) {
      await api(a).put(settings()).send({ ...policy(), ...patch }).expect(422);
    }
    try {
      await api(a).put(settings()).send({ ...policy(), people: [{ membershipId: center.id }], roles: [local.roleId] }).expect(200);
      const { id } = await prepare();
      expect((await lookup(id)).recipients.sort()).toEqual([center.id, local.id].sort());
      await api(a).put(settings()).send({ ...policy(), people: [{ membershipId: center.id }] }).expect(200);
      await decide(id).expect(403);
      await api(a).post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED' }).expect(200);
      expect(await lookup(id)).toMatchObject({ result: 'APPLIED', decided_by: center.id });
    } finally { await api(a).put(settings()).send(policy()).expect(200); }
  });

  it('aynı şubede bile yalnız seçilen cihaz karar verir', async () => {
    const d = await pairedTerminal(a, a.branchId, 'Onay kasası');
    const other = terminal(d.deviceToken, await login(d.deviceToken, manager.membershipId, '2864'));
    try {
      await api(a).put(settings()).send({ ...policy(), people: [{ membershipId: manager.membershipId, terminalId: d.id }] }).expect(200);
      const { id } = await prepare();
      const path = endpoint + '/' + id + '/decision';
      const wrong = terminal(device.deviceToken, managerToken);
      await wrong.post(path).send({ decision: 'APPROVED' }).expect(403);
      expect((await wrong.get(endpoint)).body.rows.find((r: { id: string }) => r.id === id).snapshot).toBeUndefined();
      await other.post(path).send({ decision: 'APPROVED' }).expect(200);
      expect(await lookup(id)).toMatchObject({ result: 'APPLIED', decided_via: 'TERMINAL' });
    } finally { await api(a).put(settings()).send(policy()).expect(200); }
  });

  it('bir onaycıya telefon ve birden çok kasa birlikte seçilir: hepsine haber gider, hepsinden karar verilir', async () => {
    const [front, bar, other] = [await pairedTerminal(a, a.branchId, 'Ön kasa'), await pairedTerminal(a, a.branchId, 'Bar kasası'), await pairedTerminal(a, a.branchId, 'Seçilmeyen kasa')];
    const at = async (d: { deviceToken: string }) => terminal(d.deviceToken, await login(d.deviceToken, manager.membershipId, '2864'));
    const choose = (person: object, status = 200) => api(a).put(settings()).send({ ...policy(), people: [{ membershipId: manager.membershipId, ...person }] }).expect(status);
    const tokens = (id: string) => devices.push.sent.filter(p => p.data.id === id).map(p => p.token).sort();
    try {
      expect((await api(a).get(settings()).expect(200)).body.manyChannels).toBe(true);
      const both = { app: true, terminalIds: [front.id, bar.id] };
      expect((await choose(both)).body.settings.people).toEqual([{ membershipId: manager.membershipId, ...both }]);
      const first = await prepare();
      expect(tokens(first.id)).toEqual(['member:' + manager.membershipId, 'terminal:' + bar.id, 'terminal:' + front.id].sort());
      const path = (id: string) => endpoint + '/' + id + '/decision';
      await (await at(other)).post(path(first.id)).send({ decision: 'APPROVED' }).expect(403);
      await (await at(bar)).post(path(first.id)).send({ decision: 'APPROVED' }).expect(200);
      expect(await lookup(first.id)).toMatchObject({ result: 'APPLIED', decided_via: 'TERMINAL' });
      // Telefon seçilmediyse telefona bildirim gitmez. Kasalardan biri kaldırılsa da öbürüne gider.
      await choose({ terminalIds: [front.id, bar.id] });
      await api(a).delete('/pos/terminals/' + front.id).expect(r => { if (r.status > 299) throw new Error(JSON.stringify(r.body)); });
      const second = await prepare();
      expect(tokens(second.id)).toEqual(['terminal:' + bar.id]);
      await decide(second.id).expect(200);
      // Olmayan ya da iki kez yazılan kasa ve hiçbir yolu olmayan kişi kaydedilmez.
      expect((await choose({ terminalIds: [front.id] }, 422)).body.code).toBe('APPROVER_REQUIRED');
      await choose({ terminalIds: [bar.id, bar.id] }, 400);
      expect((await choose({ app: false }, 422)).body.code).toBe('APPROVER_REQUIRED');
    } finally { await api(a).put(settings()).send(policy()).expect(200); }
  });

  it('yetkisiz karar, başkasının geri çekmesi ve geri çekilen talebe karar engellenir', async () => {
    const { id } = await prepare();
    expect((await api(a).post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED' }).expect(403)).body.code).toBe('not_approver');
    await terminal(device.deviceToken, managerToken).post(endpoint + '/' + id + '/withdraw').expect(403);
    await pos().post(endpoint + '/' + id + '/withdraw').expect(200);
    await decide(id).expect(409);
    expect((await lookup(id)).decision).toBe('WITHDRAWN');
  });

  it('isteyen sonradan onay yetkisi alsa da kendi uzaktan talebini onaylayamaz', async () => {
    const { id } = await prepare();
    expect((await lookup(id)).recipients).toEqual([manager.membershipId]);
    const override = '/members/' + seller.membershipId + '/permission-overrides/POS_APPROVE';
    // Onay yetkisi kazanan kişinin başkasının belirlediği PIN'i silinir, kasadaki oturumu biter; talebi durur.
    expect((await api(a).put(override).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200)).body.pinRemoved).toBe(true);
    await pos().get(endpoint).expect(401);
    try {
      await api(a).put(settings()).send({ ...policy(), people: [{ membershipId: manager.membershipId }, { membershipId: seller.membershipId }] }).expect(200);
      // Alıcılara girse bile: yetkisi ve onaycı seçimi tamken tek engel talebin kendisinin olmasıdır.
      await db.query('UPDATE pos_approval_requests SET recipients=array_append(recipients,$2) WHERE id=$1', [id, seller.membershipId]);
      const seen = async (p: Person) => (await api(p).get('/pos/approvals').expect(200)).body.rows.find((r: { id: string }) => r.id === id);
      expect(await seen(seller)).toMatchObject({ own: true, canDecide: false });
      const own = await api(seller).post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED' }).expect(403);
      expect(own.body.code).toBe('not_approver');
      expect(await lookup(id)).toMatchObject({ decision: 'PENDING', result: null });
      expect(await seen(manager)).toMatchObject({ own: false, canDecide: true });
      await decide(id).expect(200);
      expect(await lookup(id)).toMatchObject({ decision: 'APPROVED', result: 'APPLIED', decided_by: manager.membershipId });
    } finally {
      await api(a).put(settings()).send(policy()).expect(200);
      await api(a).delete(override).expect(200);
      await api(a).put('/pos/staff/' + seller.membershipId + '/pin').send({ pin: '5829' }).expect(200);
      sellerToken = await login(device.deviceToken, seller.membershipId, '5829');
    }
  });

  it('panel listesinin canlı akışı şubedeki yeni talebi ve talebin geri çekilmesini haber verir', async () => {
    const { id } = await prepare();
    const controller = new AbortController();
    try {
      const stream = await fetch((await app.getUrl()) + '/pos/approvals/stream', { signal: controller.signal,
        headers: { Authorization: 'Bearer ' + manager.token, 'X-Account-Id': a.accountId } });
      expect(stream.status).toBe(200);
      const reader = stream.body!.getReader();
      let data = '';
      const until = async (text: string) => { while (!data.includes(text)) { const c = await reader.read(); if (c.done) break; data += new TextDecoder().decode(c.value); } };
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        await until('event: hello');
        expect(data).not.toContain('event: approval');
        // Geri çekme adisyona dokunmaz: akışa düşen yalnız talebin kendi olayıdır.
        await pos().post(endpoint + '/' + id + '/withdraw').expect(200);
        await until('event: approval');
        expect(data).toContain('event: approval');
        data = '';
        await prepare();
        await until('event: approval');
        expect(data).toContain('event: approval');
      } finally { clearTimeout(timeout); }
    } finally { controller.abort(); }
  });

  it('zayide not zorunlu, ret gerekçesi ve kanal kayda girer', async () => {
    const { id } = await prepare(true);
    expect((await decide(id).expect(422)).body.code).toBe('note_required');
    await decide(id, { note: 'a'.repeat(501) }).expect(400);
    await decide(id, { decision: 'REJECTED', note: 'Adedi düzeltin', channel: 'APP' }).expect(200);
    expect(await lookup(id)).toMatchObject({ decision: 'REJECTED', decision_note: 'Adedi düzeltin', decided_via: 'APP', result: null });
  });

  it('bekleyenden yerinde PIN yoluna aynı kimlikle geçer', async () => {
    const { id } = await prepare();
    await pos().post(endpoint + '/' + id + '/pin').send({ membershipId: manager.membershipId, pin: '2864' }).expect(200);
    expect(await lookup(id)).toMatchObject({ result: 'APPLIED', decided_via: 'POS_PIN' });
    expect((await db.query('SELECT method FROM pos_approvals WHERE id=$1', [id])).rows[0].method).toBe('PIN');
  });

  it('şube ayarında onaycı ve süre sınırı, cihaz seçimi ve süre sonunda otomatik ret', async () => {
    await api(a).put(settings()).send({ ...policy(), people: [] }).expect(422);
    for (const minutes of [0, 121]) await api(a).put(settings()).send({ ...policy(), minutes }).expect(400);
    await api(a).put(settings()).send({ ...policy(), timeout: 'REJECT', people: [{ membershipId: manager.membershipId, terminalId: device.id }] }).expect(200);
    const { id } = await prepare();
    expect(devices.push.sent.some(p => p.data.id === id && p.token === 'terminal:' + device.id)).toBe(true);
    await db.query("UPDATE pos_approval_requests SET expires_at=timestamp '2000-01-01' WHERE id=$1", [id]);
    expect((await decide(id).expect(409)).body.code).toBe('APPROVAL_EXPIRED');
    await service.tick(new Date('2000-01-02T00:00:00Z'));
    expect(await lookup(id)).toMatchObject({ decision: 'EXPIRED', result: null });
    await api(a).put(settings()).send(policy()).expect(200);
  });

  it('başka hesap talebi, şube ayarını, QR ve terminal oturumunu kullanamaz', async () => {
    const { id } = await prepare();
    const other = api(b, b);
    expect((await other.get('/pos/approvals').expect(200)).body.rows).toEqual([]);
    await other.post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED' }).expect(404);
    await other.get(settings()).expect(403);
    await other.put(settings()).send(policy()).expect(403);
    const d = await pairedTerminal(b, b.branchId);
    const foreign = terminal(d.deviceToken, sellerToken);
    await foreign.get(endpoint).expect(401);
    await foreign.get('/pos/terminal/work').expect(401);
    await foreign.post('/pos/terminal/clock-in').send({}).expect(401);
    await foreign.post('/pos/terminal/tasks/' + randomUUID() + '/complete').send({ done: true }).expect(401);
    await foreign.post('/pos/terminal/tasks/' + randomUUID() + '/photos').expect(401);
    await foreign.post(endpoint + '/' + id + '/withdraw').expect(401);
    await foreign.post(endpoint + '/' + id + '/decision').send({ decision: 'APPROVED' }).expect(401);
    await foreign.post(endpoint + '/' + id + '/pin').send({ membershipId: manager.membershipId, pin: '2864' }).expect(401);
    await foreign.post('/pos/terminal/logout').expect(200);
    await pos().get('/pos/session').expect(200);
    const { token } = (await pos().post('/pos/terminal/qr').expect(201)).body;
    await other.post('/pos/terminal/qr/confirm').send({ token }).expect(401);
    await terminal(d.deviceToken).post('/pos/terminal/qr/session').send({ token }).expect(401);
    const limited = new Client({ connectionString: testEnv().appUrl });
    await limited.connect();
    try {
      await limited.query('BEGIN');
      await limited.query("SELECT set_config('app.account_id',$1,true)", [b.accountId]);
      for (const table of ['pos_approval_requests', 'pos_remote_policies', 'pos_access_grants']) {
        expect((await limited.query('SELECT 1 FROM ' + table + ' WHERE account_id=$1', [a.accountId])).rowCount).toBe(0);
      }
      await limited.query('ROLLBACK');
    } finally { await limited.end(); }
  });

  it('talep edene göre özet şubeye ayrılır; yetki dışındaki şubeden kişi ve sayı dönmez', async () => {
    const other = (await api(a).post('/branches').send({ businessId: a.businessId, name: 'Sahil' }).expect(201)).body.id;
    const elsewhere = randomUUID();
    for (const [branchId, requesterId, name] of [[a.branchId, seller.membershipId, 'Satıcı Bir'], [other, seller.membershipId, 'Satıcı Bir'], [other, elsewhere, 'Sahil Satıcı']]) {
      await db.query(
        `INSERT INTO pos_approval_requests (id, account_id, branch_id, terminal_id, ticket_id, client_op_id, requester_id, requester_name, action, amount, summary, command, snapshot, recipients, decision, created_at, sms_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'TREAT', 1000, 'İkram', '{}', '{}', '{}', 'APPROVED', $9, $9, $9)`,
        [randomUUID(), a.accountId, branchId, randomUUID(), randomUUID(), randomUUID(), requesterId, name, '2025-03-05T10:00:00Z'],
      );
    }
    const query = { from: '2025-03-01T00:00:00+03:00', to: '2025-03-31T23:59:59+03:00' };
    const list = async (who: Parameters<typeof api>[0]) => (await api(who).get('/pos/approvals').query(query).expect(200)).body;
    type Summary = { requesterId: string; approved: number };
    const approved = (rows: Summary[], id: string) => rows.find(r => r.requesterId === id)?.approved;
    const owner = await list(a);
    const summaries = new Map<string, Summary[]>(owner.branches.map((b: { id: string; requesters: Summary[] }) => [b.id, b.requesters]));
    expect(approved(owner.requesters, seller.membershipId)).toBe(2);
    expect(approved(summaries.get(a.branchId)!, seller.membershipId)).toBe(1);
    expect(approved(summaries.get(a.branchId)!, elsewhere)).toBeUndefined();
    expect(approved(summaries.get(other)!, seller.membershipId)).toBe(1);
    expect(approved(summaries.get(other)!, elsewhere)).toBe(1);

    const limited = await list(manager);
    expect(limited.branches.map((b: { id: string }) => b.id)).toEqual([a.branchId]);
    expect(approved(limited.requesters, seller.membershipId)).toBe(1);
    expect(approved(limited.branches[0].requesters, seller.membershipId)).toBe(1);
    expect(JSON.stringify(limited)).not.toContain('Sahil');
  });

  it('süreli QR döner, bir kez giriş verir ve kilitleme sunucuda oturumu iptal eder', async () => {
    const issue = async () => (await pos().post('/pos/terminal/qr').expect(201)).body.token;
    const confirm = (token: string) => api(seller).post('/pos/terminal/qr/confirm').send({ token });
    const old = await issue();
    await db.query("UPDATE pos_access_grants SET expires_at=timestamp '2000-01-01' WHERE terminal_id=$1 AND kind='QR'", [device.id]);
    await confirm(old).expect(401);
    const token = await issue();
    expect(token).not.toBe(old);
    await confirm(token).expect(200);
    await confirm(token).expect(401);
    const path = '/pos/terminal/qr/session';
    const result = await pos().post(path).send({ token }).expect(200);
    await pos().post(path).send({ token }).expect(401);
    const staff = terminal(device.deviceToken, result.body.sessionToken);
    await staff.get('/pos/session').expect(200);
    const ticket = (await staff.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const command = () => staff.post('/pos/tickets/' + ticket.id + '/commands').send({ type: 'ADD_ITEM', clientOpId: randomUUID(), version: ticket.version, menuItemId: item });
    await command().set('X-Pos-Version', '0').expect(426);
    await staff.post('/pos/terminal/logout').expect(200);
    await command().expect(401);
  });
});
