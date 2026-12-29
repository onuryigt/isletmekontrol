/** Avro işletmesi: masa planındaki işlemler, taşıma ve birleştirme pencereleri hangi birimi yazıyor? */
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, noPendingLines, openTable, pair, sel, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyw2', title: 'Masa planında para birimi', timeoutMs: 120_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); const api = ownerApi(owner); await api.patch(`/businesses/${owner.businessId}`, { currency: process.env.BIRIM ?? 'EUR' });
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(9000); await pair(p, terminal.code); await enterPin(p, staff.lead.name, staff.lead.pin); await sleep(1000);
  const oku = async () => (await p.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(0, 420); const birim = (x) => `₺:${(x.match(/₺/g) ?? []).length} €:${(x.match(/€/g) ?? []).length}`;
  for (const m of ['Masa 1', 'Masa 2']) { await goFloor(p); await openTable(p, m); t.log('açıldı ' + m); await addItem(p, 'Tost'); await until(() => noPendingLines(p), { message: 'gönderilmedi' }); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1800); t.log('gönderildi ' + (await p.getByRole('dialog').allInnerTexts()).join('|').slice(0, 200)); }
  await goFloor(p); await sleep(1000); await sel.table(p, 'Masa 1').first().click({ button: 'right' }); await sleep(800); let x = await oku(); t.log(`masa menüsü ${birim(x)} ${x}`);
  await p.getByRole('menuitem', { name: /Masa birleştir/ }).click(); await sleep(800); x = await oku(); t.log(`birleştirme ${birim(x)} ${x}`); await p.screenshot({ path: `${process.env.OUT}-zyw2-1.png` });
  await p.getByRole('dialog').last().getByRole('button', { name: /Masa 2/ }).first().click(); await sleep(800); x = await oku(); t.log(`onay ${birim(x)} ${x}`); await p.screenshot({ path: `${process.env.OUT}-zyw2-2.png` });
} };
