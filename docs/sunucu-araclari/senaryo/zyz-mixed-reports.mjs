/** Bir lira, bir euro işletmesi: hangi rapor iki birimi tek rakamda topluyor? Tutarlar ayırt edilebilir: 123,45 ve 77,77. */
// /tmp/uclar.txt: apps/api/src içindeki @Get yolları, her satırda bir (parametreli yollar hariç).
import { writeFileSync, readFileSync } from 'node:fs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyz', title: 'Raporlarda karışık para birimi', timeoutMs: 420_000, async run(t) {
  const { owner, terminals: [t1], staff } = await seed(); const api = ownerApi(owner);
  await sql("UPDATE accounts SET business_model='FRANCHISE' WHERE id=$1", [owner.accountId]);
  for (const m of ['FINANCE', 'STOCK', 'LOYALTY', 'CHANNELS', 'AI', 'PAYROLL', 'FRANCHISE']) await api.put(`/modules/${m}`, { enabled: true }).catch(() => {});
  const b2 = await api.post('/businesses', { name: 'Berlin' }); const br2 = await api.post('/branches', { businessId: b2.id, name: 'Berlin Şube' }); await api.patch(`/businesses/${b2.id}`, { currency: 'EUR' });
  await api.put('/pos/settings', { businessId: b2.id, settings: { askGuestCount: false } }).catch((e) => t.log(e.message));
  const o2 = { ...owner, businessId: b2.id, branchId: br2.id }; const t2 = await newTerminal(o2, 'Kasa Berlin');
  const mid = ((r) => (r.rows ?? r)[0].id)(await sql('SELECT id FROM memberships WHERE account_id=$1 AND user_id=$2', [owner.accountId, owner.userId])); await api.put(`/pos/staff/${mid}/pin`, { pin: '8642' });
  for (const [o, term, fiyat, birim] of [[owner, t1, 12345, 'TRY'], [o2, t2, 7777, 'EUR']]) {
    const c = await api.post('/pos/menu/categories', { businessId: o.businessId, name: 'Deneme' }); const it = await api.post('/pos/menu/items', { businessId: o.businessId, name: 'Deneme ürün', price: fiyat, taxRateBp: 1000, menuCategoryId: c.id });
    const { page: p } = await t.newDevice('Kasa ' + birim); await pair(p, term.code).catch(() => {}); await sleep(800); const d = await deviceToken(p); const k = terminalApi(d, await terminalApi(d).login(mid, '8642')); await k.ensureDrawer();
    const a = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); const id = (a.ticket ?? a).id; await k.cmd(id, { type: 'ADD_ITEM', menuItemId: it.id, quantity: 1 });
    const pm = (await api.get(`/pos/payment-methods?businessId=${o.businessId}`)); const m = (pm.items ?? pm.methods ?? pm).find((x) => x.kind === 'CASH'); await k.cmd(id, { type: 'PAY', paymentMethodId: m.id, amount: fiyat, tendered: fiyat, mode: 'AMOUNT' });
    t.log(birim + ' ' + JSON.stringify((await sql('SELECT currency,total,status FROM sales WHERE branch_id=$1', [o.branchId]))));
  }
  if (process.env.EKRAN) { const { PASSWORD } = await import('../lib/seed.mjs'); const { page: p } = await t.newDevice('Panel'); p.setDefaultTimeout(9000); await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
    for (const y of process.env.EKRAN.split(',')) { await p.goto(y); await sleep(2500); const b = p.getByRole('button', { name: 'Sonra', exact: true }); if (await b.count()) await b.first().click(); await p.keyboard.press('Escape'); const oku = async () => (await p.locator('main').innerText()).replace(/\s+/g, ' '); for (const s of ['', 'Tahmini kâr', 'Gider grafiği']) { if (s) { const tab = p.getByRole('tab', { name: s }); if (!await tab.count()) continue; await tab.click(); await sleep(1500); } const x = await oku(); t.log(`${y} ${s}: ${x.includes('201,22') ? '201,22 GÖRÜNÜYOR ' + x.slice(Math.max(0, x.indexOf('201,22') - 60), x.indexOf('201,22') + 30) : 'toplam yok ' + x.slice(0, 200)}`); } await p.screenshot({ path: `${process.env.OUT}-zyz-${y.replaceAll('/', '_')}.png` }); }
    return; }
  const gun = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); const ay = gun.slice(0, 7);
  const denemeler = ['', `from=${gun}&to=${gun}`, `from=${ay}-01&to=${gun}`, `from=${gun}&to=${gun}&groupBy=day`, `date=${gun}`, `day=${gun}`, `month=${ay}`, `year=${ay.slice(0, 4)}`, `period=TODAY`, `range=today`, `weekStart=${gun}`];
  const hedef = [20122, 18293, 18292, 18294]; const sonuc = {}; const H = { authorization: `Bearer ${owner.token}`, 'x-account-id': owner.accountId };
  const bul = (v, yol, out) => { if (typeof v === 'number' && (hedef.includes(v) || hedef.includes(Math.round(v * 100)))) out.push(yol + '=' + v); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) bul(x, yol + '.' + k, out); };
  for (const u of readFileSync('/tmp/uclar.txt', 'utf8').split('\n')) { if (/stream|export|file|events|\/hub|logout|\.csv|\.xlsx|platform/.test(u)) continue; const r = { tam: [], durum: {} };
    for (const q of denemeler) { let y; try { const x = await fetch(`http://127.0.0.1:3905${u}${q ? '?' + q : ''}`, { headers: H, signal: AbortSignal.timeout(8000) }); r.durum[x.status] = (r.durum[x.status] ?? 0) + 1; if (!x.ok) { if (x.status === 401 || x.status === 404) break; continue; } y = await x.json(); } catch { continue; }
      const o = []; bul(y, '', o); const j = JSON.stringify(y); if (o.length) { r.tam.push({ q, o: o.slice(0, 8), birim: [...new Set((j.match(/"currency":("[A-Z]{3}"|null)/g) ?? []))] }); break; } }
    sonuc[u] = r; }
  writeFileSync(process.env.CIKTI ?? '/tmp/zyz.json', JSON.stringify(sonuc)); t.log('uç ' + Object.keys(sonuc).length + ' toplayan ' + Object.values(sonuc).filter((r) => r.tam.length).length);
} };
