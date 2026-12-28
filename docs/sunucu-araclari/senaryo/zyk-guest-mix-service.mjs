/** Kişi başı servis ücreti: dağılım ve ücret tek komutta kaydolur; çift dokunmada ücret bir kez girer. */
import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, pair, sel, sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId, name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zyk', title: 'Kişi dağılımı ve kişi başı servis ücreti', timeoutMs: 200_000, async run(t) {
  const { owner, terminals } = await seed(); const api = ownerApi(owner);
  await api.put('/pos/settings', { businessId: owner.businessId, settings: { guestMix: 'CHILD' } });
  await api.put('/pos/ops/policy', { businessId: owner.businessId, serviceChargeType: 'PER_GUEST', serviceChargeValue: 1500, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: false });
  await addManager(api, owner.branchId);
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  let n = []; p.on('request', (r) => { if (/commands?$/.test(r.url()) || r.postData()?.includes('SERVICE_CHARGE')) { const b = r.postData(); if (b?.includes('SERVICE_CHARGE')) n.push(b.slice(0, 300)); } });
  const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' '); const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyk-${a}.png` });
  const kayit = async (ad) => t.log(ad + ' ' + JSON.stringify(await sql('SELECT guest_count, guest_mix, total FROM pos_tickets WHERE business_id=$1', [owner.businessId])));
  await pair(p, terminals[0].code); await enterPin(p, 'Mine Müdür', '8642'); await goFloor(p); await sel.table(p, 'Masa 1').first().click(); await sleep(700); await d().getByRole('button', { name: 'Masayı aç' }).click(); await visible(sel.products(p), 15000, 'satış'); await addItem(p, 'Çay'); await sleep(800); await p.getByRole('button', { name: /^Gönder/ }).first().click().catch(() => {}); await sleep(1200); await kayit('önce');
  await p.keyboard.press('F6'); await sleep(700); await foto('menu'); await p.getByText('Servis ücreti uygula').first().click(); await sleep(900); await foto('pencere'); t.log('pencere ' + (await oku()).slice(0, 400));
  for (const [ad, k] of [['Kadın', 2], ['Erkek', 1], ['Çocuk', 1]]) for (let i = 0; i < k; i++) await d().getByRole('button', { name: ad + ' artır' }).click(); await d().getByRole('button').last().dblclick(); await sleep(1800); await foto('sonra'); t.log('istek ' + n.length + ' ' + n[0]); await kayit('sonra, beklenen 2000+4x1500=8000');
} };
