/** Kalemler kişilere dağıtılır; seçiliyken kısa kesinti; dönünce her kişi payını bir kez öder (#626). */
import { deviceToken, enterPin, goQuickSale, pair, addItem, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx119', title: 'Kişilere böl ve kesinti', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; const m = await addMudur(api, branchId); await sql('UPDATE pos_terminals SET revoked_at=now() WHERE id=$1', [s.terminals[1].id]).catch(() => {});
  await api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true } });
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000);
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const od = async (l) => t.log(l + ' ' + JSON.stringify(await sql('SELECT p.amount, p.mode, k.status AS adisyon FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE p.account_id=$1 ORDER BY p.created_at', [accountId]).catch(async () => sql('SELECT p.amount, k.status AS adisyon FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE p.account_id=$1 ORDER BY p.created_at', [accountId]))));
  await goQuickSale(a); await addItem(a, 'Çay'); await addItem(a, 'Kahve'); await sleep(1000);
  await a.getByRole('button', { name: /^Ödeme (ekranı|al)/ }).first().click(); await sleep(1000);
  await a.getByRole('button', { name: 'Kişilere böl' }).click(); await sleep(400);
  await a.getByRole('radiogroup', { name: /Çay/ }).getByRole('radio', { name: 'Kişi 1' }).click(); await a.getByRole('radiogroup', { name: /Kahve/ }).getByRole('radio', { name: 'Kişi 2' }).click();
  await a.getByRole('button', { name: 'Bölmeyi kaydet' }).dblclick(); await sleep(1500);
  const nakit = () => a.getByRole('button', { name: /^Nakit/ }).last();
  const sec = (n) => a.getByRole('button', { name: `Kişi ${n} payını seç` });
  await sec(1).click(); await sleep(400); t.log('seçili nakit açık ' + await nakit().isEnabled());
  await context.setOffline(true); await sleep(9000); t.log('kesintide nakit açık ' + await nakit().isEnabled()); await context.setOffline(false); await sleep(14000);
  t.log('dönünce (yeniden seçmeden) nakit açık ' + await nakit().isEnabled()); await a.screenshot({ path: `${process.env.OUT}-zyx119.png` }); t.log('uyarıda kapatma düğmesi ' + await a.getByRole('alert').filter({ hasText: 'Pay değişti' }).getByRole('button').count()); await a.getByRole('button', { name: 'Kalemler' }).click(); await sleep(500); t.log('Kalemler sekmesinde nakit açık ' + await nakit().isEnabled() + ' · ' + (await a.getByText('Seçilen kalemler').count())); await a.getByRole('button', { name: 'Kişilere böl' }).click(); await sleep(300);
  for (const n of [1, 2]) { if (!await sec(n).count()) { await a.getByRole('button', { name: 'Kişilere böl' }).click(); await sleep(400); } await sec(n).click(); await sleep(400); await nakit().click(); await sleep(700); t.log(n + ' ' + ((await a.getByRole('dialog').last().innerText()).match(/Ödenecek\s*₺[\d.,]+/) ?? ['?'])[0].replace(/\s+/g, ' ')); await a.locator('button[aria-keyshortcuts="Enter"]:visible').last().dblclick(); await sleep(1800); await od(n + '. kişi'); }
} };
