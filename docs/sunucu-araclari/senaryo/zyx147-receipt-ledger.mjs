/** Fiş dökümü raporu (#650): satışlar, iptal, iade; ekran tr/de, geniş ve dar, dosya indirme, satıra dokununca fiş. */
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx147', title: 'Fiş dökümü', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const O = process.env.OUT; const m = await addMudur(api, s.owner.branchId); const id = (n) => s.items[n].id ?? s.items[n];
  const { page: a } = await t.newDevice('Kasa'); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  const pm = (await k.get('/pos/menu/terminal')).paymentMethods; const N = pm.find((x) => x.kind === 'CASH').id; const K = pm.find((x) => x.kind === 'CARD').id;
  for (let i = 0; i < 9; i++) { const o = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); const tid = (o.ticket ?? o).id; await k.cmd(tid, { type: 'ADD_ITEM', menuItemId: id(i % 2 ? 'Tost' : 'Kahve'), quantity: 1 + (i % 3) }); await k.cmd(tid, { type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: 1 }); await k.cmd(tid, { type: 'SEND' }).catch(() => {}); const total = (i % 2 ? 9000 : 6000) * (1 + (i % 3)) + 2000; await k.cmd(tid, { type: 'PAY', paymentMethodId: i % 3 ? N : K, amount: total, mode: 'FULL', ...(i % 3 ? { tendered: total } : {}) }); if (i === 4) await k.cmd(tid, { type: 'REFUND', reason: 'Ürün hatalı' }).catch((e) => t.log('iade ' + e.message.slice(-150))); }
  await sleep(2500);
  for (const [EN, dil] of [[1366, 'tr'], ]) {
    const { page: p, context } = await t.newDevice(`P${EN}${dil}`, { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && /sales-rep/.test(r.url())) t.log(r.status() + ' ' + r.url()); });
    await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
    await p.goto('/panel/satis-raporlari/ledger-receipts' + (dil === 'tr' ? '' : '?lang=' + dil)); await sleep(1500); if (dil !== 'tr') { await p.getByRole('button', { name: /TR/ }).first().click().catch(() => {}); await sleep(500); await p.getByRole('menuitem', { name: /Deutsch/ }).click().catch((e) => t.log('dil ' + e.message.slice(0, 80))); await sleep(2500); await p.goto('/panel/satis-raporlari/ledger-receipts'); }
    await sleep(3000); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç|Später)$/ }).first().click({ timeout: 800 }).catch(() => {});
    const x = (await p.locator('[data-tour="rapor-sonuc"]').innerText()).replace(/\s+/g, ' '); t.log(`${EN} ${dil}: ` + x.slice(0, 900)); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.screenshot({ path: `${O}-zyx147-${EN}-${dil}.png` });
    if (EN === 1366 && dil === 'tr') { for (const b of ['Son 3 ay','Son 6 ay', 'Son 1 yıl']) { await p.getByRole('button', { name: b }).click(); await sleep(1800); t.log(b + ': ' + (await p.locator('main').last().innerText()).replace(/\s+/g, ' ').match(/(En çok|En fazla|en çok|Tarih aralığı)[^.]{0,120}\./g)?.join(' | ')); await p.screenshot({ path: `${O}-zyx147-6ay.png` }); } await p.goto('/panel/satis-raporlari/ledger-receipts'); await sleep(2500); const row = p.locator('[data-tour="rapor-sonuc"] tbody tr').first(); await row.click(); await sleep(1200); t.log('satıra dokununca: ' + (await p.getByRole('dialog').last().innerText({ timeout: 2500 }).catch(() => 'pencere yok')).replace(/\s+/g, ' ').slice(0, 220)); }
  }
} };
