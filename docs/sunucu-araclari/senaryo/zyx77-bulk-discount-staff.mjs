/** Personel ve referans isteyen indirim: toplu kalem, yetkisi yetmeyen kişide müdür onayı, ortak bilgi (#587). */
import { call, ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx77', title: 'Toplu indirimde personel, onaylı indirim', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; await addMudur(api, branchId); const O = process.env.OUT;
  await api.post('/pos/ops/discounts', { businessId, name: 'Personel kalemi', type: 'PERCENT', scope: 'LINE', value: 2000, staffRequired: true, referenceRequired: true });
  await api.post('/pos/ops/discounts', { businessId, name: 'Personel yemeği', type: 'PERCENT', scope: 'TICKET', value: 1000, staffRequired: true, referenceRequired: true });
  await api.put('/pos/ops/policy', { businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: true });
  const rol = await api.post('/roles', { name: 'İndirimli kasiyer', permissions: ['BUSINESS_VIEW', 'BRANCH_VIEW', 'POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_DISCOUNT'].map((permission) => ({ permission, scope: 'BRANCH' })) }); await api.put('/pos/ops/limits', { businessId, limits: [{ roleId: rol.id, maxDiscountPercent: 5 }] });
  const dv = await api.post('/invitations', { email: `e2e.${Date.now()}@ornek.test`, roleId: rol.id, units: [{ branchId }] }); const kt = await call('POST', '/invitations/accept', { body: { token: dv.token, fullName: 'Kaan Kasiyer', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${kt.membershipId}/pin`, { pin: '6420' });
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false } });
  let { page: a } = await t.newDevice('A'); a.setDefaultTimeout(9000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(a, s.terminals[0].code).catch(() => {});
  const D = () => a.getByRole('dialog').last(); const foto = (n) => a.screenshot({ path: `${O}-zyx77-${n}.png` }); const metin = async () => (await D().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 420);
  const olay = async () => JSON.stringify(await sql("SELECT payload FROM pos_ticket_events WHERE account_id=$1 AND type='DISCOUNT' ORDER BY created_at", [accountId])).slice(0, 1500); const satir = async () => JSON.stringify(await sql("SELECT l.name, l.total FROM pos_ticket_lines l JOIN pos_tickets k ON k.id=l.ticket_id WHERE k.branch_id=$1 ", [branchId]).catch((e) => e.message));
  const pen = async (hangi) => { for (let i = 0; i < 20 && !await D().locator('button', { hasText: hangi }).count(); i++) { await a.keyboard.press('F6'); await sleep(500); } await D().locator('button', { hasText: hangi }).first().click(); await sleep(800); };
  const sec = async (ad) => { await D().getByRole('radio', { name: new RegExp(ad) }).or(D().locator('button', { hasText: ad })).first().click(); await sleep(900); };
  const doldur = async (kim, ref) => { await D().getByRole('combobox', { name: /Personel/ }).selectOption({ label: kim }); await D().getByRole('textbox', { name: 'Referans' }).fill(ref); };
  await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a); await addItem(a, 'Tost'); await addItem(a, 'Kahve'); await addItem(a, 'Su'); await sleep(1500);
  await pen('Toplu işlem'); await D().getByRole('checkbox').nth(0).check(); await D().getByRole('checkbox').nth(1).check(); await D().getByRole('button', { name: 'İndirim uygula' }).click(); await sleep(700); await sec('Personel kalemi'); await foto('toplu'); t.log('toplu pencere: ' + await metin());
  await D().locator('button', { hasText: /^İndirim uygula/ }).click(); await sleep(600); t.log('boşken ' + await olay()); await doldur('Ali Garson', 'Kart 7'); await D().locator('button', { hasText: /^İndirim uygula/ }).dblclick(); await sleep(2200); t.log('toplu ' + await olay()); t.log('satırlar ' + await satir() + ' pencere ' + await a.getByRole('dialog').count()); await foto('toplu-son');
  for (let i = 0; i < 3 && await a.getByRole('dialog').count(); i++) { await a.keyboard.press('Escape'); await sleep(400); }
  ({ page: a } = await t.newDevice('B')); a.setDefaultTimeout(9000); await pair(a, (await newTerminal(s.owner, 'İki')).code).catch(() => {}); await enterPin(a, 'Kaan Kasiyer', '6420'); await sleep(1500); t.log('selin: ' + (await a.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160)); await goQuickSale(a).catch(() => {}); await sleep(800);
  await addItem(a, 'Çay'); await sleep(1500); await pen('Adisyon indirimi').catch(async (e) => t.log('indirim yok: ' + e.message.slice(0, 80) + ' ' + await metin())); t.log('selin pencere: ' + await metin()); await foto('selin');
  if (await D().getByText('Personel yemeği').count()) { await sec('Personel yemeği'); await doldur('Veli Yeni', 'Onaylı 3'); await D().locator('button', { hasText: /^İndirim uygula/ }).click(); await sleep(1500); t.log('onay: ' + await metin()); await foto('onay');
    if (/onay/i.test(await metin())) { await D().getByRole('button', { name: /Mine Müdür/ }).or(D().getByRole('radio', { name: /Mine Müdür/ })).first().click().catch(() => {}); await sleep(500); for (const c of '8642') await D().getByRole('button', { name: c, exact: true }).click().catch(() => a.keyboard.press(c)); await sleep(500); const on = D().getByRole('button', { name: /^Onayla/ }); if (await on.count()) await on.click().catch(() => {}); await sleep(2200); } }
  t.log('son ' + await olay()); t.log('pencere ' + await a.getByRole('dialog').count() + ' ' + await metin()); await foto('son');
} };
