/** Asistan: kredisiz hazır soru, tablo, çubuk ve çizgi grafik, kaynak, son konuşmalar; ücretli sağlayıcı kullanılmaz. */
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyc', title: 'Asistan sohbeti', timeoutMs: 200_000, async run(t) {
  const { owner, staff, items, terminals: [terminal] } = await seed(); const api = ownerApi(owner); await api.put('/modules/AI', { enabled: true });
  const { page: k } = await t.newDevice('Kasa'); await pair(k, terminal.code); const device = await deviceToken(k); const l = staff.lead; let ta = terminalApi(device, await terminalApi(device).login(l.membershipId ?? l.id, l.pin)); await ta.ensureDrawer();
  const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [owner.businessId]))[0].id;
  for (const [n, q] of [['Çay', 5], ['Tost', 2], ['Kahve', 1]]) { const { ticket } = await ta.post('/pos/tickets', { clientOpId: randomUUID() }); await ta.cmd(ticket.id, { type: 'ADD_ITEM', menuItemId: items[n].id ?? items[n], quantity: q }); await ta.cmd(ticket.id, { type: 'PAY', paymentMethodId: nakit }); }
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyc-${n}.png` }); const oku = async (x) => (await x.innerText()).replace(/\s+/g, ' ');
  await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}/giris`); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await p.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 3000 }).catch(() => {}); await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /^Asistanı aç/ }).first().click(); await sleep(1500); await foto('bos'); const d = p.getByRole('dialog').last(); t.log('boş ' + (await oku(await d.count() ? d : p.locator('body'))).slice(0, 700));
  let kredi = 0; p.on('request', (r) => { if (r.method() === 'POST' && /\/ai\//.test(r.url())) kredi++; });
  await p.getByRole('button', { name: 'Bugün en çok hangi ürünler satıldı?' }).first().click(); await sleep(3500); const a = p.getByTestId('ai-answer').last(); t.log('yanıt ' + (await oku(a)).slice(0, 600)); await foto('yanit');
  for (const b of ['Grafik', 'Çizgi']) { const x = a.getByRole('button', { name: b, exact: true }); t.log(b + ' ' + await x.count()); if (await x.count()) { await x.click(); await sleep(400); t.log(b + ' çizim ' + await a.locator('svg[data-answer-chart]').count()); await foto(b); } }
  await p.setViewportSize({ width: 360, height: 740 }); await sleep(800); await foto('dar'); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.setViewportSize({ width: 1366, height: 900 }); await p.reload(); await sleep(3500); await p.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 2000 }).catch(() => {}); await p.keyboard.press('Escape'); await sleep(500);
  if (!await p.getByText(/Yeni konuşma/).count()) await p.getByRole('button', { name: /^Asistanı aç/ }).first().click(); await sleep(1500); const yeni = p.getByRole('button', { name: /Yeni konuşma/ }); if (await yeni.count()) await yeni.first().click(); await sleep(1000); await foto('son'); const g = await oku(p.locator('body')); t.log('son konuşmalar ' + (g.match(/Son konuşmalar.{0,200}/)?.[0]) + ' istek ' + kredi);
} };
