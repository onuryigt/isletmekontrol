import { sql } from '../lib/db.mjs';
import { addItem, deviceToken, enterPin, goQuickSale, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
export default { name: 'zyw8', title: 'İade penceresinde para işareti', timeoutMs: 120_000, async run(t) {
  const lead = await t.apiTerminal('R-kasa', 'lead'); await lead.api.ensureDrawer(); const { page: p } = await t.pairedDevice('R', 'lead');
  const bak = async (r) => { if (!/\/pos\/tickets(\/|\?)/.test(r.url())) return; const b = await r.json().catch(() => null); if (!b) return; const k = b.ticket ?? b; t.log(`${r.request().method()} ${r.url().replace(/.*\/pos/, '').replace(/[0-9a-f-]{36}/g, ':id').slice(0, 90)} · ${k.status ?? 'liste'} currency=${k.currency ?? JSON.stringify((k.items ?? k.tickets ?? []).slice(0, 2).map((x) => x.currency))}`); };
  await goQuickSale(p); await addItem(p, 'Çay'); await until(() => noPendingLines(p), { message: 'x' }); p.on('response', bak);
  await sel.payCash(p).click(); await visible(sel.cashDialog(p), 6000, 'nakit'); await sel.tenderButtons(p).first().click(); await sleep(400); const c = sel.cashDialog(p).getByRole('button', { name: /^Ödemeyi al/ }); if (await c.count()) await c.click().catch(() => {}); await sleep(2000); await p.getByRole('button', { name: /^Yeni satış/ }).last().click(); await sleep(500);
  await p.getByRole('button', { name: 'Son satışlar' }).click(); await sleep(1500); await p.getByRole('button', { name: /^Adisyon #\d+ iade/ }).first().click(); await sleep(2500);
  t.log('pencere: ' + (await p.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(0, 300)); void sql; void deviceToken; void enterPin; void pair;
} };
