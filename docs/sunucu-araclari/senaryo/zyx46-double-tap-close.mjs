/** Kasada pencereyi kapatan düğmeye çift dokunma: ikinci dokunuş arkadaki ekranda bir şey değiştiriyor mu? */
import { sql } from '../lib/db.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx46', title: 'Kapatırken çift dokunma', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); await addMudur(api, s.owner.branchId); const { page: a } = await t.newDevice('A'); a.setDefaultTimeout(8000);
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a); await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' });
  const od = async () => { const b = a.getByRole('button', { name: 'Ödeme ekranı' }); if (await b.count()) await b.click(); else await a.getByRole('button', { name: /^Ödeme al/ }).last().click(); await sleep(1000); };
  const tutar = async () => (await a.getByRole('dialog').first().innerText().catch(() => 'yok')).replace(/\s+/g, ' ').match(/Ödenecek tutar.{0,50}/)?.[0];
  await od(); await a.getByRole('dialog').first().getByRole('button', { name: /^Nakit/ }).click(); await sleep(1200); if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); await a.keyboard.press('Escape'); await sleep(900); if (!(await a.getByRole('dialog').count())) await od(); }
  t.log('başta ' + await tutar());
  for (const ad of [/^Nakit/, /^Kredi kartı/, /^Yemek kartı/]) { const once = await tutar(); await a.getByRole('dialog').first().getByRole('button', { name: ad }).click(); await sleep(900); if (!(await tutar()) && (await a.getByRole('dialog').count()) === 0) { await od(); } const v = a.getByRole('dialog').last().getByRole('button', { name: /^Vazgeç/ }); const kutu = await v.boundingBox(); await v.dblclick({ delay: 60 }); await sleep(900); t.log(`${ad} Vazgeç iki kez: ${once} → ${await tutar()} (düğme ${kutu && Math.round(kutu.x) + ',' + Math.round(kutu.y)}) pencere ${await a.getByRole('dialog').count()}`); await a.screenshot({ path: `${process.env.OUT}-zyx46-${String(ad).replace(/\W/g, '')}.png` }); }
  t.log(JSON.stringify(await sql('SELECT total, status FROM pos_tickets WHERE branch_id=$1', [s.owner.branchId])));
} };
