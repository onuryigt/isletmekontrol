/** Nakit uyarısı: kısmi nakitte çıkar; ödeme silinince ve iade edilince kalkar mı? */
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
import { call } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyw9', title: 'Nakit uyarısı tazelenir', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner);
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  for (const [ad, pin] of [['Mine Müdür', '8642'], ['Okan Müdür', '7531']]) { const inv = await api.post('/invitations', { email: `u${pin}.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] }); const k = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${k.membershipId}/pin`, { pin }); }
  await api.put('/pos-admin/cash-limits', { businessId: owner.businessId, tillLimit: 15000 });
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(9000); await pair(p, terminal.code); await enterPin(p, 'Mine Müdür', '8642');
  const u = async () => `${await p.getByText(/Kasada nakit birikti/).count() ? 'VAR' : 'yok'}`; const son = async () => JSON.stringify(await sql("SELECT kind,amount,status FROM pos_ticket_payments WHERE branch_id=$1 ORDER BY created_at", [owner.branchId]).catch((e) => e.message));
  await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); let d = p.getByRole('dialog').last(); await d.getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); await d.getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await d.getByRole('button', { name: 'Kapat', exact: true }).first().click(); await sleep(800);
  await goQuickSale(p); await addItem(p, 'Tost'); await until(() => noPendingLines(p), { message: 'x' }); await sel.payCash(p).click(); d = sel.cashDialog(p); await visible(d, 6000, 'nakit'); await p.getByRole('textbox', { name: 'Alınan nakit' }).first().fill('60'); await d.getByRole('button', { name: /al, kalanı bırak/ }).click(); await sleep(2500); t.log(`kısmi 60 (kasa 160): ${await u()} · ${await son()}`);
  await sel.payCash(p).click(); await visible(sel.cashDialog(p), 6000, 'nakit'); await sel.cashDialog(p).getByRole('button', { name: /^Ödemeyi al/ }).click(); await sleep(2500); await p.getByRole('button', { name: /^Yeni satış/ }).last().click().catch(() => {}); await goQuickSale(p).catch(() => {}); await sleep(1000); t.log(`kapandı (kasa 190): ${await u()}`);
  await p.getByRole('button', { name: 'Son satışlar' }).click(); await p.getByRole('button', { name: 'Adisyon #1 iade' }).click(); d = p.getByRole('dialog').last(); await d.getByText('Hatalı tahsilat').click(); await sleep(800); await d.getByRole('button', { name: /^İade et/ }).click(); await sleep(1500);
  if (await p.getByRole('dialog', { name: 'Yönetici onayı' }).count()) { await p.keyboard.type('7531', { delay: 40 }); await p.getByRole('button', { name: 'Onayla', exact: true }).click(); } await sleep(3000);
  for (let i = 0; i < 3 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(500); }
  await goQuickSale(p).catch(() => {}); await sleep(1500); t.log(`tam iade (kasa 100): ${await u()} · iade ${JSON.stringify(await sql('SELECT amount FROM pos_refunds WHERE branch_id=$1', [owner.branchId]))}`); await p.screenshot({ path: `${process.env.OUT}-zyw9.png` });
  await sleep(45_000); t.log('45 sn sonra: ' + await u());
} };
