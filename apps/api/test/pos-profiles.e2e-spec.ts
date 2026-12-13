/**
 * POS-3: satış ekranı ayarları ve terminal profilleri uçtan uca: kalıtım
 * (varsayılan → işletme → profil → terminal; `source`), "bar" ve "salon"
 * profilleri, terminal rolleri (sipariş terminali ödeme alamaz, mutfak
 * ekranı satış yapamaz), kullanılan profil arşivlenemez, köprü terminal
 * aynı şubede olmalı, geçersiz ayar reddedilir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-3 terminal profilleri ve ayar kalıtımı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let cashier: Person;
  let cayId: string;
  let cash: { id: string };
  const term: Record<string, { id: string; deviceToken: string; session: string }> = {};
  const profile: Record<string, any> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = (name: string) => terminal(term[name].deviceToken, term[name].session);

  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings });
  const effective = async (name: string) => (await T(name).get('/pos/terminal/settings').expect(200)).body;
  const patchTerminal = (name: string, body: Record<string, unknown>) => api(A).patch(`/pos/terminals/${term[name].id}`).send(body);
  const createProfile = (body: Record<string, unknown>) => api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, ...body });

  async function addTerminal(name: string, branchId = A.branchId) {
    const t = await pairedTerminal(A, branchId, name);
    term[name] = { ...t, session: branchId === A.branchId ? await login(t.deviceToken, cashier.membershipId, '2580') : '' };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Profilli Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    for (const n of ['Kasa', 'Bar', 'Garson', 'Mutfak']) await addTerminal(n);
    await addTerminal('Kadıköy kasa', kadikoyId);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('profilsiz terminal: rol kasa, her ayar varsayılandan; GET /pos/terminal yanıtında settings.role', async () => {
    const e = await effective('Kasa');
    expect(e).toMatchObject({ role: 'CASHIER', profile: null, bridge: null, settings: { startPage: 'TABLES', autoLockSec: 300, multiTicket: false } });
    expect(new Set(Object.values(e.source))).toEqual(new Set(['default']));
    const info = (await terminal(term.Kasa.deviceToken).get('/pos/terminal').expect(200)).body;
    expect(info.settings).toMatchObject({ role: 'CASHIER', roleLabel: expect.any(String), settings: { autoLockSec: 300 } });
    expect(info.settings.version).toBe(e.version);
  });

  it('kalıtım: işletme → profil → terminal; boş anahtar üsttekini alır ve kaynak doğru gösterilir', async () => {
    await putSettings({ autoLockSec: 120, multiTicket: true, colorRules: [{ minutes: 30, color: '#123456' }] }).expect(200);
    profile.salon = (await createProfile({ name: 'Salon', role: 'CASHIER', settings: { startPage: 'TABLES', autoLockSec: 60 } }).expect(201)).body;
    expect(profile.salon).toMatchObject({ name: 'Salon', role: 'CASHIER', terminalCount: 0, settings: { startPage: 'TABLES', autoLockSec: 60 }, effective: { autoLockSec: 60, multiTicket: true } });
    await patchTerminal('Kasa', { profileId: profile.salon.id, settings: { autoLockSec: 30 } }).expect(200);
    let e = await effective('Kasa');
    expect(e.profile).toEqual({ id: profile.salon.id, name: 'Salon' });
    expect(e.settings).toMatchObject({ autoLockSec: 30, multiTicket: true, startPage: 'TABLES', showImages: true, colorRules: [{ minutes: 30, color: '#123456' }] });
    expect(e.source).toMatchObject({ autoLockSec: 'terminal', multiTicket: 'business', colorRules: 'business', startPage: 'profile', showImages: 'default' });

    // Terminal katmanı boşaltılınca profilin değeri; işletme değişince ezilmemiş anahtar yeni değeri alır.
    await patchTerminal('Kasa', { settings: null }).expect(200);
    await putSettings({ autoLockSec: 120, multiTicket: false }).expect(200);
    e = await effective('Kasa');
    expect(e.settings).toMatchObject({ autoLockSec: 60, multiTicket: false });
    expect(e.source).toMatchObject({ autoLockSec: 'profile', multiTicket: 'business', colorRules: 'default' });
    // Yönetim tarafı da aynı tabloyu verir.
    const panel = (await api(A).get('/pos/settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(panel.settings).toEqual({ autoLockSec: 120, multiTicket: false });
    expect(panel.profiles.find((p: any) => p.id === profile.salon.id)).toMatchObject({ terminalCount: 1, effective: { autoLockSec: 60, multiTicket: false } });
    const listed = (await api(A).get('/pos/terminals').query({ branchId: A.branchId }).expect(200)).body;
    const row = (Array.isArray(listed) ? listed : listed.terminals ?? listed.items).find((t: any) => t.id === term.Kasa.id);
    expect(row).toMatchObject({ profileId: profile.salon.id, profileName: 'Salon', role: 'CASHIER', settings: {} });
  });

  it('"bar" profili hızlı satışla, "salon" masalarla açılır', async () => {
    profile.bar = (await createProfile({ name: 'Bar', role: 'CASHIER', settings: { startPage: 'QUICK', afterOrder: 'STAY' } }).expect(201)).body;
    await patchTerminal('Bar', { profileId: profile.bar.id }).expect(200);
    const bar = await effective('Bar');
    expect(bar).toMatchObject({ role: 'CASHIER', profile: { name: 'Bar' }, settings: { startPage: 'QUICK', afterOrder: 'STAY' }, source: { startPage: 'profile', afterOrder: 'profile' } });
    expect((await effective('Kasa')).settings.startPage).toBe('TABLES');
    // Aynı adla ikinci profil olmaz.
    expect((await createProfile({ name: 'bar', role: 'ORDER' }).expect(400)).body.code).toBe('POS_PROFILE_NAME_TAKEN');
    // Masalı satışı kapatan profilde açılış sayfası hızlı satışa düşer.
    await api(A).patch(`/pos/terminal-profiles/${profile.salon.id}`).send({ settings: { startPage: 'TABLES', tableSales: false } }).expect(200);
    expect((await effective('Kasa')).settings).toMatchObject({ tableSales: false, startPage: 'QUICK' });
    await api(A).patch(`/pos/terminal-profiles/${profile.salon.id}`).send({ settings: { startPage: 'TABLES', autoLockSec: 60 } }).expect(200);
  });

  it('sipariş terminali (ORDER): sipariş alır, ödeme alamaz ve "ödeniyor"a geçiremez (403 TERMINAL_ROLE)', async () => {
    profile.garson = (await createProfile({ name: 'Garson', role: 'ORDER' }).expect(201)).body;
    await patchTerminal('Garson', { profileId: profile.garson.id }).expect(200);
    expect((await effective('Garson')).role).toBe('ORDER');
    expect((await terminal(term.Garson.deviceToken).get('/pos/terminal').expect(200)).body.settings.role).toBe('ORDER');
    let t = (await T('Garson').post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(T('Garson'), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    t = (await cmd(T('Garson'), t, { type: 'SET_STAGE', stage: 'BILL' })).ticket;
    const pay = await T('Garson').post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: cash.id }).expect(403);
    expect(pay.body).toMatchObject({ code: 'TERMINAL_ROLE', role: 'ORDER' });
    const paying = await T('Garson').post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_STAGE', stage: 'PAYING' }).expect(403);
    expect(paying.body.code).toBe('TERMINAL_ROLE');
    // Kasa terminali (aynı kişi) ödemeyi alır.
    const paid = (await cmd(T('Kasa'), t, { type: 'PAY', paymentMethodId: cash.id })).ticket;
    expect(paid.status).toBe('PAID');
  });

  it('mutfak ekranı (KDS) adisyon açamaz ve komut gönderemez (403 TERMINAL_ROLE)', async () => {
    profile.kds = (await createProfile({ name: 'Mutfak', role: 'KDS' }).expect(201)).body;
    await patchTerminal('Mutfak', { profileId: profile.kds.id }).expect(200);
    const r = await T('Mutfak').post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(403);
    expect(r.body).toMatchObject({ code: 'TERMINAL_ROLE', role: 'KDS' });
    const t = (await T('Kasa').post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await T('Kasa').post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect((await T('Mutfak').post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: cayId }).expect(403)).body.code).toBe('TERMINAL_ROLE');
    await cmd(T('Kasa'), t, { type: 'DISCARD' });
  });

  it('kullanılan profil arşivlenemez (409 POS_PROFILE_IN_USE); arşivli profil terminale verilemez', async () => {
    const r = await api(A).patch(`/pos/terminal-profiles/${profile.kds.id}`).send({ archived: true }).expect(409);
    expect(r.body.code).toBe('POS_PROFILE_IN_USE');
    await patchTerminal('Mutfak', { profileId: null }).expect(200);
    expect((await effective('Mutfak')).role).toBe('CASHIER');
    expect((await api(A).patch(`/pos/terminal-profiles/${profile.kds.id}`).send({ archived: true }).expect(200)).body.archived).toBe(true);
    expect((await patchTerminal('Mutfak', { profileId: profile.kds.id }).expect(400)).body.code).toBe('POS_PROFILE_INVALID');
    // Arşivlenen profilin adı yeniden kullanılabilir.
    await createProfile({ name: 'Mutfak', role: 'KDS' }).expect(201);
  });

  it('köprü terminal aynı şubede başka bir terminal olmalı (400 POS_BRIDGE_INVALID)', async () => {
    expect((await patchTerminal('Kasa', { bridgeTerminalId: term['Kadıköy kasa'].id }).expect(400)).body.code).toBe('POS_BRIDGE_INVALID');
    expect((await patchTerminal('Kasa', { bridgeTerminalId: term.Kasa.id }).expect(400)).body.code).toBe('POS_BRIDGE_INVALID');
    expect((await patchTerminal('Kasa', { bridgeTerminalId: randomUUID() }).expect(400)).body.code).toBe('POS_BRIDGE_INVALID');
    await patchTerminal('Kasa', { bridgeTerminalId: term.Bar.id }).expect(200);
    expect((await effective('Kasa')).bridge).toEqual({ id: term.Bar.id, name: 'Bar' });
    await patchTerminal('Kasa', { bridgeTerminalId: null }).expect(200);
    expect((await effective('Kasa')).bridge).toBeNull();
  });

  it('geçersiz ayar 400 POS_SETTINGS_INVALID (işletme, profil, terminal); başka hesap ayarlara erişemez', async () => {
    for (const settings of [{ autoLockSec: 5 }, { autoLockSec: 7200 }, { nope: true }, { startPage: 'HOME' }, { multiTicket: 'evet' }, { colorRules: [{ minutes: 10, color: 'kırmızı' }] }, { colorRules: [{ minutes: 10, color: '#000000' }, { minutes: 10, color: '#FFFFFF' }] }]) {
      const r = await putSettings(settings).expect(400);
      expect([JSON.stringify(settings), r.body.code]).toEqual([JSON.stringify(settings), 'POS_SETTINGS_INVALID']);
    }
    expect((await createProfile({ name: 'Bozuk', role: 'CASHIER', settings: { layout: 'TV' } }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    expect((await api(A).patch(`/pos/terminal-profiles/${profile.bar.id}`).send({ settings: { afterOrder: 'HOME' } }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    expect((await patchTerminal('Kasa', { settings: { autoLockSec: -1 } }).expect(400)).body.code).toBe('POS_SETTINGS_INVALID');
    await createProfile({ name: 'Rolsüz', role: 'BOSS' }).expect(400);
    // 0 = kapalı geçerli; null anahtar silinir.
    await putSettings({ autoLockSec: 0, multiTicket: null }).expect(200);
    expect((await api(A).get('/pos/settings').query({ businessId: A.businessId }).expect(200)).body.settings).toEqual({ autoLockSec: 0 });

    const other = await api(B, B).put('/pos/settings').send({ businessId: A.businessId, settings: { autoLockSec: 60 } });
    expect([403, 404]).toContain(other.status);
    const read = await api(B, B).get('/pos/settings').query({ businessId: A.businessId });
    expect([403, 404]).toContain(read.status);
    const prof = await api(B, B).patch(`/pos/terminal-profiles/${profile.bar.id}`).send({ name: 'Sızma' });
    expect([403, 404]).toContain(prof.status);
    expect((await api(A).get('/pos/settings').query({ businessId: A.businessId }).expect(200)).body.settings).toEqual({ autoLockSec: 0 });
  });
});
