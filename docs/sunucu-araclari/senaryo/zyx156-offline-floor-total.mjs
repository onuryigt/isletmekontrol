/** #653 son sürüm: kesintide açılan masanın plandaki tutarı; kısmi ödeme, indirim ve bağlantı sonrası sunucuyla aynı mı? */
import { sleep, pair, enterPin, goFloor, openTable, addItem, waitOfflineReady, waitQueueDrained, waitConn, TEXT } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { sql } from '../lib/db.mjs';
export default { name: 'zyx156', title: 'Kesintide plandaki tutar', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); await api.put('/pos/settings', { businessId: s.owner.businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true, allowOps: true } }).catch((e) => t.log(e.message.slice(0, 200)));
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, 'Ali Garson', '1357'); await sleep(1500); await goFloor(p).catch(() => {}); await waitOfflineReady(p, { requireIdb: false }).catch(() => {}); await sleep(3000);
  const kart = async (n) => (await p.getByRole('button', { name: new RegExp('^Masa ' + n + '(,|$)') }).first().getAttribute('aria-label').catch((e) => 'yok ' + e.message.slice(0, 80)));
  await openTable(p, 'Masa 1'); await addItem(p, 'Çay'); await p.locator('button', { hasText: /^Gönder$/ }).first().click({ timeout: 2500 }).catch(() => t.log('Gönder yok')); await sleep(1500); await goFloor(p).catch(() => {}); await sleep(1000); t.log('çevrimiçi Masa 1: ' + await kart(1));
  await context.setOffline(true); await waitConn(p, TEXT.offline, 40_000).catch(() => {});
  await openTable(p, 'Masa 2'); await addItem(p, 'Tost'); await addItem(p, 'Çay'); await p.locator('button', { hasText: /^Gönder$/ }).first().click({ timeout: 2500 }).catch(() => t.log('Gönder yok')); await sleep(1500); await goFloor(p).catch(() => {}); await sleep(1500); t.log('kesintide Masa 2 (beklenen 110): ' + await kart(2));
  await openTable(p, 'Masa 1'); await addItem(p, 'Kahve'); await p.locator('button', { hasText: /^Gönder$/ }).first().click({ timeout: 2500 }).catch(() => t.log('Gönder yok')); await sleep(1500); await goFloor(p).catch(() => {}); await sleep(1000); t.log('kesintide Masa 1 (20+60): ' + await kart(1)); await p.screenshot({ path: `${process.env.OUT}-zyx156.png` });
  await context.setOffline(false); await waitQueueDrained(p).catch(() => {}); await sleep(6000); t.log('sonra Masa 1: ' + await kart(1)); t.log('sonra Masa 2: ' + await kart(2));
  t.log(JSON.stringify(await sql(`select t.status, t.total from pos_tickets t where account_id='${s.owner.accountId}' order by total`)));
} };
