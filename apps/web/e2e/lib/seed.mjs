/**
 * Tohum verisi, API testlerindeki yardımcılarla aynı yoldan (HTTP):
 * hesap + sahip, SALES ve POS modülleri, şube, 2 kategoride 5 ürün,
 * "Salon" bölümünde 12 masa, PIN'li 3 personel (biri devralma yetkili
 * vardiya sorumlusu, biri bu cihazlarda hiç girmeyecek), 2 terminal ve
 * eşleme kodları. Senaryolar kendi terminallerini `newTerminal` ile açar
 * (kodlar tek kullanımlık ve 15 dk geçerli).
 */
import { call, ownerApi } from './http.mjs';
import { sql } from './db.mjs';

export const PASSWORD = 'parola-12345';

export const MENU = {
  İçecekler: [
    ['Çay', 2_000],
    ['Kahve', 6_000],
    ['Su', 1_000],
  ],
  Yiyecekler: [
    ['Tost', 9_000],
    ['Simit', 2_500],
  ],
};

/** Personel: ad, rol, PIN. `never` bu cihazlarda çevrimiçi hiç giriş yapmaz (çevrimdışı PIN reddi için). */
export const STAFF = {
  waiter: { name: 'Ali Garson', role: 'Personel', pin: '1357' },
  lead: { name: 'Selin Sorumlu', role: 'Vardiya Sorumlusu', pin: '9753' },
  never: { name: 'Veli Yeni', role: 'Personel', pin: '2468' },
};

let n = 0;
const unique = (p) => `${p}.${Date.now()}.${++n}@ornek.test`;
const phone = () => `05${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

export async function seed() {
  const email = unique('e2e-sahip');
  const su = await call('POST', '/auth/signup', {
    body: { fullName: 'E2E Sahip', email, phone: phone(), password: PASSWORD, businessName: 'E2E Kafe', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true },
    expect: 201,
  });
  await sql('UPDATE users SET email_verified_at = now() WHERE id = $1', [su.user.id]);
  const owner = { token: su.accessToken, accountId: su.account.id, businessId: su.business.id, branchId: su.branch.id, userId: su.user.id, email, password: PASSWORD };
  const api = ownerApi(owner);

  await api.put('/modules/SALES', { enabled: true });
  await api.put('/modules/POS', { enabled: true });
  // Masa açarken kişi sayısı sorulmasın (akış kısa kalsın); diğer ayarlar varsayılan (hareketsizlik kilidi 5 dk).
  await api.put('/pos/settings', { businessId: owner.businessId, settings: { askGuestCount: false } });

  const items = {};
  for (const [cat, list] of Object.entries(MENU)) {
    const c = await api.post('/pos/menu/categories', { businessId: owner.businessId, name: cat });
    for (const [name, price] of list) {
      const it = await api.post('/pos/menu/items', { businessId: owner.businessId, name, price, taxRateBp: 1000, menuCategoryId: c.id });
      items[name] = it.id;
    }
  }

  const area = await api.post('/pos/areas', { branchId: owner.branchId, name: 'Salon' });
  await api.post(`/pos/areas/${area.id}/tables`, { count: 12, prefix: 'Masa' });
  const plan = await api.get(`/pos/floor-plan?branchId=${owner.branchId}`);
  const tables = plan.areas.flatMap((a) => a.tables).map((t) => t.name);

  const roles = await api.get('/roles');
  const staff = {};
  for (const [key, s] of Object.entries(STAFF)) {
    const roleId = roles.find((r) => r.name === s.role).id;
    const inv = await api.post('/invitations', { email: unique('e2e-pos'), roleId, units: [{ branchId: owner.branchId }] });
    const acc = await call('POST', '/invitations/accept', {
      body: { token: inv.token, fullName: s.name, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true },
      expect: 200,
    });
    await api.put(`/pos/staff/${acc.membershipId}/pin`, { pin: s.pin });
    staff[key] = { ...s, membershipId: acc.membershipId };
  }

  const terminals = [await newTerminal(owner, 'Kasa A'), await newTerminal(owner, 'Kasa B')];
  return { owner, items, areaId: area.id, tables, staff, terminals };
}

let termSeq = 0;
/** Yeni terminal + eşleme kodu (adı şubede tekil olmalı). */
export async function newTerminal(owner, name) {
  const unique = `${name} ${Date.now().toString(36)}${++termSeq}`;
  const r = await ownerApi(owner).post('/pos/terminals', { branchId: owner.branchId, name: unique });
  return { id: r.terminal.id, name: unique, code: r.pairingCode };
}

/** Senaryoya özel boş masalar (yeniden çalıştırmada dolu masaya düşmesin). */
export async function newTables(owner, areaId, count, prefix) {
  const before = new Set((await ownerApi(owner).get(`/pos/floor-plan?branchId=${owner.branchId}`)).areas.flatMap((a) => a.tables).map((t) => t.id));
  await ownerApi(owner).post(`/pos/areas/${areaId}/tables`, { count, prefix });
  const after = (await ownerApi(owner).get(`/pos/floor-plan?branchId=${owner.branchId}`)).areas.flatMap((a) => a.tables);
  return after.filter((t) => !before.has(t.id)).map((t) => t.name);
}
