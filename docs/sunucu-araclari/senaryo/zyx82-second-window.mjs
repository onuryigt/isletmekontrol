/** İkinci pencere müşteri ekranı: adisyon gizlenince geç dönen eski yanıt ya da hata sepeti geri getirmez; ayar yeniden açılınca sepet görünür (#598). */
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx82', title: 'İkinci pencere müşteri ekranı', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId } = s.owner;
  const { page: a, context } = await t.newDevice('A'); a.setDefaultTimeout(9000); await pair(a, s.terminals[0].code); await enterPin(a, s.staff.lead.name, s.staff.lead.pin);
  let plan = null, say = 0; const tutulan = []; await context.route(/customer-display\/local/, async (r) => { say++; const p = plan; if (!p) return r.continue(); plan = p.sonra ?? null; const x = await r.fetch(); const j = await x.json(); if (p.tut) await new Promise((c) => tutulan.push(c)); if (p.hata) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"x"}' }); await r.fulfill({ response: x, json: p.goster === undefined ? j : { ...j, showTicket: p.goster } }).catch(() => {}); });
  await goQuickSale(a); await addItem(a, 'Çay'); await sleep(1500);
  if (!await a.getByRole('button', { name: 'Mutfak ve fiş' }).isVisible().catch(() => false)) { await a.getByRole('button', { name: 'Sepet araçları' }).first().click().catch(() => {}); await sleep(500); }
  await a.getByRole('button', { name: /Mutfak ve fiş/ }).first().click(); const yeni = context.waitForEvent('page'); await a.getByRole('button', { name: 'Müşteri ekranını ikinci pencerede aç' }).click(); const w = await yeni;
  await a.keyboard.press('Escape'); const oku = async (n) => t.log(n + ': ' + (await w.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 170) + ` [istek ${say}]`);
  await sleep(4000); await oku('açık'); await w.screenshot({ path: `${process.env.OUT}-zyx82-acik.png` });
  const bekle = async (n) => { const x = say; for (let i = 0; i < 80 && say < x + n; i++) await sleep(500); await sleep(800); };
  plan = { tut: true, goster: true, sonra: { goster: false } }; await bekle(1); await oku('eski istek bekliyor'); await bekle(1); await oku('yeni yanıt gizledi'); plan = { goster: false, sonra: { goster: false } }; tutulan.shift()?.(); await sleep(3500); await oku('eski yanıt geldi');
  plan = { tut: true, hata: true, sonra: { goster: false } }; await bekle(1); await bekle(1); tutulan.shift()?.(); await sleep(3000); await oku('eski istek hata verdi');
  plan = null; await bekle(1); await sleep(2500); await oku('ayar yeniden açık'); await addItem(a, 'Tost').catch((e) => t.log('ekle ' + e.message.slice(0, 90))); await sleep(3000); await oku('ürün eklendi');
} };
