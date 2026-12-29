/** Üst sınırlı kategori indirimi kasada: önizleme, uygulama, sınır dolunca uyarı, ödeme (#607). */
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx91', title: 'Kategori tavanı kasada', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; await addMudur(api, branchId); const O = process.env.OUT;
  const kid = (await sql('SELECT id FROM pos_menu_categories WHERE business_id=$1 AND name=$2', [businessId, 'İçecekler']))[0].id;
  await api.post('/pos/ops/discounts', { businessId, name: 'Mutlu saat', type: 'PERCENT', value: 0, maxAmount: 2000, scope: 'ANY', categoryRates: [{ categoryId: kid, value: 5000 }] });
  const { page: a } = await t.newDevice('Kasa'); a.setDefaultTimeout(12000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500); await a.keyboard.press('Escape'); await goQuickSale(a); await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await sleep(1500);
  const ac = async (ad) => { await a.keyboard.press('F6'); await sleep(900); await a.getByText('Adisyon indirimi', { exact: true }).first().click(); await sleep(900); const d = a.getByRole('dialog').last(); await d.getByRole('tab', { name: 'Tanımlı' }).click(); await sleep(500); await d.getByText('Mutlu saat').first().click(); await sleep(700); t.log(ad + ' ' + (await d.innerText()).replace(/\s+/g, ' ').slice(-420)); await a.screenshot({ path: `${O}-zyx91-${ad}.png` }); return d; };
  const kayit = async () => JSON.stringify(await sql("SELECT l.name, l.discount_max_amount, t.total FROM pos_ticket_lines l JOIN pos_tickets t ON t.id=l.ticket_id WHERE t.branch_id=$1", [branchId]).catch((e) => e.message));
  let d = await ac('bir'); await d.getByRole('button', { name: 'İndirim uygula' }).dblclick(); await sleep(2000); t.log('kayıt ' + await kayit());
  await addItem(a, 'Çay'); await sleep(2000); d = await ac('iki'); t.log('düğme kapalı ' + await d.getByRole('button', { name: 'İndirim uygula' }).isDisabled());
} };
