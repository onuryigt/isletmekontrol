import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep, visible } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zp', title: 'Kasadan platform hazırlama süresi: kayıt, kayıp yanıt, iki kasa, yetkisiz personel', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals: [terminal] } = s; const api = ownerApi(owner);
  await api.put('/modules/CHANNELS', { enabled: true }).catch((e) => t.log('modül ' + e.message));
  await api.post(`/pos/delivery/${owner.branchId}/platform`, { platform: 'GETIR', enabled: true, key: 'deneme-anahtari', remoteBranch: 'ornek', autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 500, mappings: [] });
  const mgr = await addManager(api, owner.branchId).catch((e) => (t.log('yönetici ' + e.message), null)); t.log('yönetici ' + JSON.stringify(mgr)?.slice(0, 160));
  const dk = async () => (await sql('SELECT minutes FROM pos_platform_connections WHERE account_id = $1', [owner.accountId]).catch(async (e) => [e.message]))[0];
  const ikinci = await newTerminal(owner, 'İkinci'); const { page: a } = await t.newDevice('A'); const { page: b } = await t.newDevice('B');
  for (const p of [a, b]) p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const ac = async (p, kod, ad, pin) => { await pair(p, kod); await enterPin(p, ad, pin); await p.getByRole('link', { name: /Paket servis/ }).first().click(); await sleep(1500); await p.screenshot({ path: `${process.env.OUT}-zp-ilk.png` }); const d = p.locator('details.delivery-connections'); await visible(d, 8000); await d.locator('summary').click(); await sleep(300); };
  await ac(a, terminal.code, mgr?.name ?? 'Yönetici', mgr?.pin ?? '8642'); await a.screenshot({ path: `${process.env.OUT}-zp-a.png` });
  const dug = (p) => p.getByRole('button', { name: /Hazırlama süresi/ }); const dlg = (p) => p.getByRole('dialog', { name: /Hazırlama süresi/ });
  t.log('düğme ' + JSON.stringify(await dug(a).allInnerTexts()) + ' ' + JSON.stringify(await dk())); await dug(a).first().click(); await a.screenshot({ path: `${process.env.OUT}-zp-pencere.png` }); t.log('seçenekler ' + (await dlg(a).getByRole('button').allInnerTexts()).join(' | '));
  await dlg(a).getByRole('button', { name: '30 dk' }).click(); await dlg(a).getByRole('button', { name: 'Kaydet' }).dblclick(); await sleep(2000); t.log('kayıt ' + JSON.stringify([await dk(), await dlg(a).count(), await dug(a).allInnerTexts()]));
  let n = 0; await a.route('**/prep-time', async (r) => { n++; await r.fetch(); await r.abort(); }); await dug(a).first().click(); await dlg(a).getByRole('button', { name: '20 dk' }).click(); await dlg(a).getByRole('button', { name: 'Kaydet' }).click(); await sleep(2500); t.log('yanıt kayıp ' + JSON.stringify([n, await dk(), await dlg(a).allInnerTexts(), await dug(a).allInnerTexts()])); await a.unroute('**/prep-time');
  await a.route('**/prep-time', (r) => r.abort()); if (await dlg(a).count()) await dlg(a).getByRole('button', { name: 'Vazgeç' }).click(); await dug(a).first().click(); await dlg(a).getByRole('button', { name: '30 dk' }).click(); await dlg(a).getByRole('button', { name: 'Kaydet' }).click(); await sleep(2500); t.log('istek hiç gitmedi ' + JSON.stringify([await dk(), await dlg(a).allInnerTexts()])); await a.unroute('**/prep-time'); await dlg(a).getByRole('button', { name: 'Vazgeç' }).click();
  await ac(b, ikinci.code, staff.waiter.name, staff.waiter.pin); t.log('garsonda düğme ' + await dug(b).count()); await b.screenshot({ path: `${process.env.OUT}-zp-b.png` });
  await a.setViewportSize({ width: 390, height: 844 }); await sleep(600); t.log('telefon taşması ' + await a.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await a.screenshot({ path: `${process.env.OUT}-zp-telefon.png` });
} };
