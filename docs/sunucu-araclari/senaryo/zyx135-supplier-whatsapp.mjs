/** Tedarikçiye WhatsApp ile sipariş ve dış programın bildirdiği durum (#644). */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx135', title: 'Tedarikçiye WhatsApp, dış durum', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; const Q = `?isletme=${businessId}&sube=${branchId}`;
  for (const m of ['STOCK', 'FINANCE', 'API_ACCESS']) await api.put('/modules/' + m, { enabled: true });
  const unit = Object.fromEntries((await api.get('/stock/units')).items.map((u) => [u.abbreviation, u.id])); const depo = (await api.get('/stock/warehouses')).items.find((w) => w.isSales).id; const cat = (await api.post('/stock/categories', { businessId, name: 'Gıda' })).id;
  const seker = await api.post('/stock/products', { businessId, categoryId: cat, name: 'Şeker & "Pudra" #1', unitId: unit.kg });
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  const git = async (y) => { await p.goto(y); await sleep(2500); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); };
  const key = (await api.post('/api-access/keys', { name: 'Muhasebe', scope: 'READ_WRITE', dataGroups: ['PURCHASES'], branchIds: [branchId], monitorDays: 7 }).catch((e) => (t.log('anahtar ' + e.message.slice(0, 300)), {}))).key;
  const dis = async (id, b) => { const r = await fetch(`http://127.0.0.1:3905/v1/purchase-orders/${id}/status`, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(b) }); t.log('dış ' + r.status + ' ' + (await r.text()).slice(0, 160)); };
  for (const [ad, tel] of [['Toptancı', '0532 111 22 33'], ['Telefonsuz', undefined]]) {
    const sup = (await api.post('/finance/parties', { businessId, isSupplier: true, name: ad, ...(tel ? { phone: tel } : {}) })).id; const o = await api.post('/purchasing/orders', { warehouseId: depo, supplierId: sup, lines: [{ productId: seker.id, quantity: 10, unitId: unit.kg, unitPrice: 1000 }] }); await api.post(`/purchasing/orders/${o.id}/approve`, {});
    const ac = async () => { await git(`/panel/stok/satin-alma${Q}`); await p.getByRole('tab', { name: 'Siparişler' }).click(); await sleep(1200); await p.getByText(o.no).first().click(); await sleep(1500); };
    await ac(); await p.getByRole('button', { name: 'Tedarikçiye gönder' }).click(); await sleep(1500); const D = p.getByRole('dialog').last(); const a = D.getByRole('link', { name: /WhatsApp/ }); t.log(ad + ' ' + decodeURIComponent(await a.getAttribute('href')).replace(/\n/g, '⏎').slice(0, 420)); t.log((await D.innerText()).replace(/\s+/g, ' ').slice(0, 700)); await p.screenshot({ path: `${O}-zyx135-${tel ? 'tel' : 'yok'}.png` });
    await p.context().route('**wa.me**', (r) => r.fulfill({ body: 'wa' })); await a.click(); await sleep(800); t.log('açıldıktan sonra ' + (await D.innerText()).replace(/\s+/g, ' ').slice(-260) + ' | durum ' + (await api.get('/purchasing/orders/' + o.id)).status);
    await D.getByRole('button', { name: 'Gönderildi olarak işaretle' }).dblclick(); await sleep(1500); t.log('işaretlenince ' + (await api.get('/purchasing/orders/' + o.id)).status);
    if (tel) for (const b of [{ status: 'SHIPPED', reference: 'IRS-77', note: 'Yarın 10.00' }, { status: 'REJECTED', note: 'Stok yok' }]) { await dis(o.id, b); await ac(); t.log((await p.getByRole('region', { name: /Dış program/ }).innerText()).replace(/\s+/g, ' ')); await p.screenshot({ path: `${O}-zyx135-${b.status}.png` }); }
  }
} };
