import { payments, sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zy3', title: 'Menüde olmayan ürün satışı', timeoutMs: 120_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner); await api.put('/pos/settings', { businessId: owner.businessId, settings: { customItems: true } });
  const { page: a } = await t.newDevice('A'); a.on('request', (r) => { if (r.method() !== 'GET' && /tickets/.test(r.url())) t.log('İSTEK ' + Date.now() % 100000 + ' ' + r.url().slice(21) + ' ' + (r.postData() ?? '').slice(0, 330)); }); a.on('response', (r) => { if (r.status() >= 400 && r.request().method() !== 'GET') r.text().then((x) => t.log('RET ' + r.status() + ' ' + r.url().slice(21) + ' ' + (r.request().postData() ?? '').slice(0, 300) + ' → ' + x.slice(0, 100))).catch(() => {}); });
  const pic = (n) => a.screenshot({ path: `${process.env.OUT}-zy3-${n}.png` });
  await pair(a, terminal.code); await enterPin(a, s.staff.lead.name, s.staff.lead.pin); await goQuickSale(a); await sleep(800); await pic('1');
  await a.getByRole('button', { name: 'Diğer işlemler' }).last().click(); await sleep(500); t.log('menü ' + (await a.getByRole('menuitem').allInnerTexts()).join('|')); await a.getByRole('menuitem', { name: 'Menü dışı ürün' }).click(); await sleep(600); const d = a.getByRole('dialog').last(); t.log('pencere ' + (await d.innerText()).replace(/\s+/g, ' ')); await pic('2');
  await d.getByRole('textbox', { name: /Ürün adı/ }).first().fill('Doğum günü pastası'); await d.getByRole('textbox', { name: /fiyat/ }).first().fill('350,50'); await d.getByRole('button', { name: '%10', exact: true }).click().catch(() => {}); await sleep(300); const kaydet = d.getByRole('button', { name: /Ekle|Kaydet/ }).last(); await kaydet.dblclick(); await sleep(2500); await pic('3');
  t.log('ekran ' + (await a.getByRole('dialog').count()) + ' ' + JSON.stringify(await a.getByRole('alert').allInnerTexts()));
  t.log('adisyonlar ' + JSON.stringify(await sql('SELECT t.number, t.total, l.name, l.quantity, l.menu_item_id, l.tax_rate_bp FROM pos_tickets t LEFT JOIN pos_ticket_lines l ON l.ticket_id = t.id WHERE t.account_id = $1', [owner.accountId]).catch((e) => e.message)));
} };
