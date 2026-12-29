/** X raporunda açık/kapalı adisyon seçimi: ekran, sunucu, baskı isteği. */
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx16', title: 'X raporunda adisyon durumu', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const id = (n) => s.items[n].id ?? s.items[n]; const m = await addMudur(api, s.owner.branchId);
  await api.post('/pos/printers', { branchId: s.owner.branchId, name: 'Fiş', kind: 'PRINTER', connection: 'NETWORK', host: '192.168.1.50', isDefault: true }).catch((e) => t.log('yazıcı ' + e.message.slice(0, 200)));
  const { page: p } = await t.newDevice('Kasa'); p.setDefaultTimeout(12000); await p.goto('/kasa'); await pair(p, s.terminals[0].code).catch(() => {});
  const dev = await deviceToken(p); const k = terminalApi(dev, await terminalApi(dev).login(m, '8642')); await k.ensureDrawer(); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [s.owner.businessId]))[0].id;
  const ac = async (u, ode) => { const x = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket.id; for (const n of u) await k.cmd(x, { type: 'ADD_ITEM', menuItemId: id(n), quantity: 1 }); if (ode) await k.cmd(x, { type: 'PAY', paymentMethodId: nakit, amount: ode, tendered: ode, mode: 'AMOUNT' }); return x; };
  await ac(['Tost', 'Çay'], 11000); await ac(['Kahve', 'Su'], 0); await ac(['Kahve'], 2000);
  await enterPin(p, 'Mine Müdür', '8642'); await sleep(1500); const T = async (l) => (await l.innerText().catch((e) => e.message.slice(0, 90))).replace(/\s+/g, ' ');
  await p.getByRole('button', { name: 'Diğer işlemler' }).click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1500); await p.getByRole('tab', { name: 'X raporu' }).or(p.getByRole('button', { name: 'X raporu' })).first().click(); await sleep(2500);
  const kok = p.getByRole('dialog').last(); const govde = (await kok.count()) ? kok : p.locator('body'); t.log('0 ' + (await T(govde)).slice(0, 900)); await p.screenshot({ path: `${process.env.OUT}-zyx16-0.png` });
  for (const durum of ['Açık adisyonlar', 'Kapalı adisyonlar', 'Tümü']) {
    await p.getByRole('combobox', { name: /^Adisyon durumu/ }).click(); await p.getByRole('option', { name: durum }).click(); await sleep(400);
    const yaz = p.getByRole('button', { name: /Yazdır/ }).first(); t.log(`${durum} seçildi, göstermeden yazdır kapalı=${await yaz.isDisabled().catch(() => 'yok')}`);
    await p.getByRole('button', { name: /^Filtrele/ }).first().click(); await sleep(2500); t.log(durum + ' ' + (await T(govde)).slice(150, 1100));
    const u = p.getByRole('button', { name: /^Ürün/ }).first(); if (await u.count()) { await u.click(); await sleep(800); t.log(durum + ' ÜRÜN ' + (await T(govde)).slice(500, 1300)); await p.screenshot({ path: `${process.env.OUT}-zyx16-${durum[0]}.png` }); }
    if (durum[0] === 'A') { p.on('request', (r) => { if (r.method() === 'POST' && /report/.test(r.url())) t.log('İSTEK ' + r.url().slice(-40) + ' ' + r.postData()); }); await yaz.click().catch((e) => t.log('yazdır ' + e.message.slice(0, 80))); await sleep(1500); const d = p.getByRole('dialog').last(); t.log('BASKI ' + (await T(d)).slice(0, 700)); const b = d.getByRole('button', { name: /^Yazdır/ }).last(); await b.dblclick().catch((e) => t.log('b ' + e.message.slice(0, 80))); await sleep(2000); t.log('BASKI2 ' + (await T(p.getByRole('dialog').last())).slice(0, 300)); if (await d.getByRole('button', { name: /Kapat|Vazgeç/ }).count()) await d.getByRole('button', { name: /Kapat|Vazgeç/ }).last().click(); await sleep(600); }
  }
} };
