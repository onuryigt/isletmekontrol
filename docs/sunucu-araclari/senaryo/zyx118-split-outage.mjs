/** İkiye bölünmüş, yarısı ödenmiş adisyonda internet kesilir: kalan nakit alınabiliyor mu? (#626) */
import { TEXT, deviceToken, enterPin, goQuickSale, pair, addItem, sleep, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx118', title: 'Bölünmüş hesapta kesinti', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; const m = await addMudur(api, branchId); await sql('UPDATE pos_terminals SET revoked_at=now() WHERE id=$1', [s.terminals[1].id]).catch(() => {});
  await api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true } });
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); a.setDefaultTimeout(8000);
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  const met = async (l) => t.log(l + ' | ' + (await a.getByRole('dialog').count() ? (await a.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(0, 330) : 'pencere yok') + ' | uyarı ' + JSON.stringify((await a.locator('[role=alert]:visible').allInnerTexts()).map((x) => x.slice(0, 130))));
  await goQuickSale(a); await waitOfflineReady(a, { requireIdb: false }).catch(() => {}); await addItem(a, 'Çay'); await addItem(a, 'Su'); await addItem(a, 'Tost'); await sleep(1200);
  await a.locator('button:visible', { hasText: /^Böl$/ }).first().click(); await sleep(600);
  const bol = () => a.getByRole('dialog').filter({ hasText: 'Kaç kişiye' });
  if (process.env.ACIK) { await bol().getByRole('button', { name: '2 kişi', exact: true }).click(); await context.setOffline(true); await waitConn(a, TEXT.offline, 40_000).catch((e) => t.log(e.message)); await sleep(500); t.log('kesintide bölme penceresi ' + await bol().count()); await context.setOffline(false); await sleep(12000); t.log('dönünce pencere ' + await bol().count()); await met('dönünce'); return; }
  await bol().getByRole('button', { name: '2 kişi', exact: true }).click(); await bol().getByRole('button', { name: 'Böl', exact: true }).click(); await sleep(1500);
  await a.getByRole('button', { name: /^Nakit ile öde/ }).last().click(); await sleep(700); await a.locator('button[aria-keyshortcuts="Enter"]:visible').last().click(); await sleep(1800);
  await context.setOffline(true); await waitConn(a, TEXT.offline, 40_000).catch((e) => t.log(e.message)); await sleep(800); await met('kesinti');
  await a.getByRole('button', { name: /^Nakit ile öde/ }).last().click({ timeout: 2500 }).catch((e) => t.log('nakit basılamadı')); await sleep(900); await met('nakit'); await a.screenshot({ path: `${process.env.OUT}-zyx118.png` });
  const dene = async (l) => { await a.getByRole('button', { name: /^Nakit/ }).last().click({ timeout: 2500 }).catch(() => t.log(l + ': nakit basılamadı')); await sleep(900); const ok = await a.getByRole('dialog').filter({ hasText: /Alınan nakit/ }).count(); t.log(l + ' → nakit penceresi ' + ok); if (ok) { await a.keyboard.press('Escape'); await sleep(500); } return ok; };
  for (const x of ['6', '0']) await a.getByRole('button', { name: x, exact: true }).last().click(); await dene('60 yazınca');
  t.log('Bölmeyi bitir açık: ' + await a.getByRole('button', { name: 'Bölmeyi bitir' }).isEnabled().catch(() => 'yok'));
  await a.getByRole('button', { name: 'Temizle' }).click(); for (const x of ['5', '0']) await a.getByRole('button', { name: x, exact: true }).last().click(); await dene('50 yazınca');
  await a.keyboard.press('Escape'); await sleep(900); await met('satış ekranı'); await dene('satış ekranından');
  await context.setOffline(false); await sleep(12000);
  t.log(JSON.stringify(await sql('SELECT p.amount, p.status, k.status AS adisyon FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE p.account_id=$1', [accountId])));
} };
