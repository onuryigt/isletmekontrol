/** #708: şube kartındaki uyarı sayısı, şubeye dokununca görünenle aynı mı. EN */
import { ownerApi } from '../lib/http.mjs'; import { seed, PASSWORD } from '../lib/seed.mjs'; import { sleep } from '../lib/pos.mjs';
export default { name: 'zyx255', title: '#708 şubeler', timeoutMs: 200_000, async run(t) {
  const EN = +(process.env.EN || 1366), J = JSON.stringify, s = await seed(), { owner } = s, api = ownerApi(owner), B = owner.businessId, b1 = owner.branchId;
  for (const m of ['STOCK', 'FINANCE']) await api.put('/modules/' + m, { enabled: true });
  const r2 = await api.post('/branches', { businessId: B, name: 'Kadıköy' }), b2 = r2.id ?? r2.branch.id;
  const units = await api.get('/stock/units'); const unit = (units.items ?? units).find((u) => /adet/i.test(u.name)) ?? (units.items ?? units)[0];
  const wh = await api.get('/stock/warehouses'); const w = (b) => (wh.items ?? wh).find((x) => x.branchId === b).id;
  if (!(wh.items ?? wh).some((x) => x.branchId === b2)) (wh.items ?? wh).push({ ...(await api.post('/stock/warehouses', { branchId: b2, name: 'İkinci depo' })), branchId: b2 }); const cat = await api.post('/stock/categories', { businessId: B, name: 'Kuru' });
  const urun = async (name) => (await api.post('/stock/products', { businessId: B, name, unitId: unit.id, categoryId: cat.id, type: 'RAW', criticalLevel: 10 })).id;
  const p1 = await urun('Un'), p2 = await urun('Şeker');
  const giris = (b, p, q) => api.post('/stock/entries', { warehouseId: w(b), lines: [{ productId: p, quantity: q, unitId: unit.id, unitPrice: 1000 }] });
  const oku = async (ad) => { const g = async (b) => (await api.get(`/overview/today?detail=true${b ? '&branchId=' + b : ''}`)).attention; const all = await g(), x = await g(b1), y = await g(b2);
    const say = (b) => all.byBranch.find((z) => z.branchId === b)?.count ?? 0; t.log(`${ad}: kartta Merkez ${say(b1)}, Kadıköy ${say(b2)} · dokununca Merkez ${x.total} ${J(x.items.map((i) => i.kind))}, Kadıköy ${y.total} ${J(y.items.map((i) => i.kind))} · hepsi ${J(all.items.map((i) => i.kind + (i.branchId ? '' : ' (şubesiz)')))}`); };
  await giris(b1, p1, 3); await oku('yalnız Merkez az'); await giris(b2, p2, 2); await oku('ikisi de az');
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: EN, height: 800 } } }); p.setDefaultTimeout(8000); const h = []; p.on('response', (r) => { if (r.status() >= 400) h.push(r.status() + ' ' + new URL(r.url()).pathname); });
  await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}/giris`); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola|^Şifre/).first().fill(PASSWORD); await p.getByRole('button', { name: /^Giriş/ }).first().click(); await sleep(6000); await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}/panel`); await sleep(5000);
  for (let i = 0; i < 4 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(700); } if (await p.getByRole('dialog').count()) { const d = p.getByRole('dialog').last(); t.log('pencere düğmeleri ' + J((await d.getByRole('button').allInnerTexts()))); } const kart = p.getByRole('region', { name: 'Şubelere göre' }).filter({ has: p.getByRole('article') }).first(); t.log('kartlar: ' + (await kart.innerText().catch((e) => 'YOK')).replace(/\n+/g, ' | ').slice(0, 400)); if (await kart.count()) await kart.scrollIntoViewIfNeeded(); await p.screenshot({ path: `/tmp/p708-${EN}.png` });
  await kart.getByRole('button', { name: 'Kadıköy' }).dblclick(); await sleep(3000); t.log('dokununca adres ' + new URL(p.url()).pathname + ' şube ' + (await p.getByRole('combobox', { name: 'Şube' }).first().innerText().catch(() => '?')) + ' sayfa: ' + (await p.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 300)); await p.screenshot({ path: `/tmp/p708-sec-${EN}.png` }); t.log('hatalar ' + J([...new Set(h)]));
} };
