/**
 * d1c (Kardo çizelgesi B·S4, §6.4.1): POS-4 adisyon notunun üstüne — not
 * komutu `clientOpId` ile yinelenmez; adisyon notu varken ayardan gelen
 * açıklama zorunluluğu ikram/iptal/zayi/adisyon iptalinde karşılanmış sayılır
 * (K kod/A:82, 87), sebebin kendi açıklama isteği ve indirim sayılmaz.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('adisyon notu (d1c)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let senior: Person;
  let deviceToken: string;
  let sS: string;
  let cayId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const S = () => terminal(deviceToken, sS);
  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings }).expect(200);
  async function saved(items: [string, number][]) {
    let tk = (await S().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(S(), tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await S().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Notlu Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A)
      .post('/roles')
      .send({ name: 'Kıdemli Garson', permissions: ['POS_SELL', 'POS_TREAT', 'POS_VOID', 'POS_WASTE', 'POS_DISCOUNT'].map((permission) => ({ permission, scope: 'BRANCH' })) })
      .expect(201);
    senior = await invite('Kıdemli Garson', [{ branchId: A.branchId }], 'Can Kıdemli');
    await api(A).put(`/pos/staff/${senior.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sS = await login(deviceToken, senior.membershipId, '2468');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('SET_TICKET_NOTE aynı clientOpId ile ikinci kez gelince yinelenmez: sürüm ilerlemez, tek olay kaydı', async () => {
    const t = await saved([[cayId, 1]]);
    const opId = randomUUID();
    const body = { clientOpId: opId, version: t.version, type: 'SET_TICKET_NOTE', ticketNote: 'Doğum günü, pasta 21:00' };
    const first = (await S().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(first).toMatchObject({ duplicate: false, ticket: { ticketNote: 'Doğum günü, pasta 21:00', version: t.version + 1 } });
    // Ağ kopması sonrası aynı istek (eski sürümle) yeniden gönderilir.
    const again = (await S().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(again).toMatchObject({ duplicate: true, ticket: { ticketNote: 'Doğum günü, pasta 21:00', version: t.version + 1 } });
    const n = (await db.query(`SELECT COUNT(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'SET_TICKET_NOTE'`, [t.id])).rows[0].n;
    expect(n).toBe(1);
  });

  it('adisyon notu zayi açıklamasını karşılayınca stok sebebinin kimliği olayda korunur', async () => {
    await putSettings({ noteOnWaste: true });
    let t = await saved([[cayId, 2]]);
    t = (await cmd(S(), t, { type: 'SET_TICKET_NOTE', ticketNote: 'Tepsi devrildi' })).ticket;
    const reason = 'Kırılma ya da dökülme';
    await cmd(S(), t, { type: 'WASTE_LINE', lineId: t.lines[0].id, quantity: 1, reason });
    const event = await db.query(`SELECT payload FROM pos_ticket_events WHERE account_id = $1 AND ticket_id = $2 AND type = 'WASTE_LINE'`, [A.accountId, t.id]);
    expect(event.rows[0].payload).toMatchObject({ reason, reasonId: expect.any(String), note: 'Adisyon notu: Tepsi devrildi' });
    await putSettings({ noteOnWaste: null });
  });

  it('ayar açıklama isterken adisyon notu ikramda açıklama yerine geçer (iptal/zayi/adisyon iptali aynı yoldan); "Diğer" ve indirim için geçmez', async () => {
    await putSettings({ noteOnTreat: true, noteOnVoid: true, noteOnDiscount: true });
    let t = await saved([[cayId, 3]]);
    const line = t.lines[0].id;
    // Notsuz adisyonda açıklama zorunlu.
    expect((await cmd(S(), t, { type: 'TREAT', lineId: line, quantity: 1, reason: 'Sadık müşteri' }, 422)).code).toBe('NOTE_REQUIRED');
    t = (await cmd(S(), t, { type: 'SET_TICKET_NOTE', ticketNote: 'Firma toplantısı, hesap şirkete' })).ticket;
    t = (await cmd(S(), t, { type: 'TREAT', lineId: line, quantity: 1, reason: 'Sadık müşteri' })).ticket;
    const treated = t.lines.find((l: any) => l.treat);
    expect(treated.treat).toMatchObject({ reason: 'Sadık müşteri', note: 'Adisyon notu: Firma toplantısı, hesap şirkete' });
    // Kişinin yazdığı açıklama önceliklidir.
    const plain = t.lines.find((l: any) => !l.treat);
    t = (await cmd(S(), t, { type: 'TREAT', lineId: plain.id, quantity: 1, reason: 'Sadık müşteri', reasonNote: 'her gün gelir' })).ticket;
    expect(t.lines.filter((l: any) => l.treat).map((l: any) => l.treat.note).sort()).toEqual(['Adisyon notu: Firma toplantısı, hesap şirkete', 'her gün gelir']);
    // Sebebin kendisi açıklama isterse ("Diğer") adisyon notu yetmez.
    const rest = t.lines.find((l: any) => !l.treat);
    expect((await cmd(S(), t, { type: 'VOID_LINE', lineId: rest.id, reason: 'Diğer' }, 422)).code).toBe('NOTE_REQUIRED');
    // İndirimde açıklama tutara özgüdür; adisyon notu geçmez.
    expect((await cmd(S(), t, { type: 'DISCOUNT', lineId: rest.id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' }, 422)).code).toBe('NOTE_REQUIRED');
    // Not kaldırılınca zorunluluk geri gelir.
    t = (await cmd(S(), t, { type: 'SET_TICKET_NOTE', ticketNote: null })).ticket;
    expect((await cmd(S(), t, { type: 'TREAT', lineId: rest.id, quantity: 1, reason: 'Sadık müşteri' }, 422)).code).toBe('NOTE_REQUIRED');
    await putSettings({ noteOnTreat: null, noteOnVoid: null, noteOnDiscount: null });
  });
});
