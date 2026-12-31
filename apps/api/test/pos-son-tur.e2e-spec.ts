/**
 * "Bir tur daha": kasa son gönderilen siparişi kalemlerin gönderilme anından bulur.
 * Birlikte giden kalemlerde an aynıdır, gönderilmemiş kalemde boştur. Gerçek PostgreSQL.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('Son turun gönderilme anı', () => {
  let app: INestApplication;
  let A: SignedUp;
  const kit = posKit(() => app, () => A);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Tur Lokanta');
    await kit.api(A).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it('birlikte giden kalemler aynı anı, sonraki tur yeni anı, taslak boş anı taşır', async () => {
    const manager = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await kit.api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const item = async (name: string) => (await kit.api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price: 5_000, taxRateBp: 1000 }).expect(201)).body.id as string;
    const [corba, bira, kola] = [await item('Çorba'), await item('Bira'), await item('Kola')];
    const { deviceToken } = await kit.pairedTerminal(A, A.branchId, 'Kasa');
    const till = kit.terminal(deviceToken, await kit.login(deviceToken, manager.membershipId, '8642'));
    let t = (await till.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const at = (id: string, sent = true) => t.lines.find((l: { menuItemId: string; sent: boolean }) => l.menuItemId === id && l.sent === sent)?.sentAt;

    t = (await kit.cmd(till, t, { type: 'ADD_ITEM', menuItemId: corba })).ticket;
    expect(at(corba, false)).toBeNull();
    t = (await kit.cmd(till, t, { type: 'SEND' })).ticket;
    const first = at(corba);
    expect(first).toEqual(expect.any(String));

    for (const id of [bira, kola]) t = (await kit.cmd(till, t, { type: 'ADD_ITEM', menuItemId: id })).ticket;
    t = (await kit.cmd(till, t, { type: 'SEND' })).ticket;
    expect(at(bira)).toBe(at(kola));
    expect(at(bira) > first).toBe(true);
    expect(at(corba)).toBe(first);

    // Aynı ürün yeniden eklenince gönderilmiş kaleme karışmaz.
    t = (await kit.cmd(till, t, { type: 'ADD_ITEM', menuItemId: bira })).ticket;
    expect(at(bira, false)).toBeNull();
    expect(t.lines).toHaveLength(4);
  });
});
