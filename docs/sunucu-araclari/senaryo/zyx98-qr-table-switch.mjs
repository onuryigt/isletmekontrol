/** QR menü: konum beklenirken başka masanın kodu açılınca eski masaya sipariş ya da çağrı gitmez; yeni masa ve konumsuz sipariş çalışır (#616). */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: true, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: false, direct: true };
export default { name: 'zyx98', title: 'QR menüde masa değişimi', timeoutMs: 240_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId: br } = s.owner; const uye = await addMudur(api, br); await api.put('/modules/QR', { enabled: true });
  await sql('UPDATE branches SET latitude=38, longitude=27, geofence_radius_m=500 WHERE id=$1', [br]); await api.post(`/pos/delivery/${br}/menu`, QR);
  const { page: a } = await t.newDevice('Kasa'); await pair(a, s.terminals[0].code).catch(() => {}); const d = await deviceToken(a); const k = terminalApi(d, await terminalApi(d).login(uye, '8642')); await k.ensureDrawer();
  const ms = await sql('SELECT id, name FROM pos_tables WHERE branch_id=$1 ORDER BY name LIMIT 2', [br]); for (const m of ms) { const r = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID(), tableId: m.id }); await k.cmd(r.ticket.id, { type: 'ADD_ITEM', menuItemId: s.items['Su'].id ?? s.items['Su'], quantity: 1 }); await k.cmd(r.ticket.id, { type: 'SEND' }); await k.post('/pos/tickets/' + r.ticket.id + '/unlock', {}).catch((e) => t.log('kilit ' + e.message.slice(0, 160))); }
  const links = (await api.get(`/pos/delivery/${br}`)).links; const adr = ms.map((m) => { const l = links.find((x) => JSON.stringify(x).includes(m.id)) ?? links.find((x) => (x.name ?? x.label ?? '').includes(m.name)); return (l.url ?? l.path ?? l.href).replace(/^https?:\/\/[^/]+/, ''); });
  const { page: p } = await t.newDevice('Misafir', { contextOptions: { viewport: { width: 390, height: 844 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await p.addInitScript(() => { window.__b = []; Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok) => { window.__b.push(() => ok({ coords: { latitude: 38, longitude: 27 } })); } } }); });
  const ag = []; p.on('response', (r) => { const m = r.url().match(/\/qr\/(order|call)$/); if (m) { ag.push(m[1] + ' ' + r.status()); if (r.status() >= 400) r.text().then((x) => t.log('yanıt ' + x.slice(0, 200))).catch(() => {}); } });
  const ver = () => p.evaluate(() => { const n = window.__b.length; window.__b.splice(0).forEach((f) => f()); return n; }); const B = (n) => p.getByRole('button', { name: n }).first();
  const bak = async (n) => t.log(`${n} | ağ ${ag.splice(0).join(', ') || 'istek yok'} | ` + JSON.stringify(await sql('SELECT m.name masa, l.name, l.quantity::float adet FROM pos_ticket_lines l JOIN pos_tickets k ON k.id=l.ticket_id JOIN pos_tables m ON m.id=k.table_id WHERE k.branch_id=$1 ORDER BY 1,2', [br])));
  const ekle = async () => { await B(/^Çay.*[Ss]epete ekle/).click(); for (let i = 0; i < 8; i++) { await sleep(400); await ver(); } }; const gonder = () => B(/Siparişi gönder|Mutfağa gönder/);
  await p.goto(adr[0]); await sleep(2500); await ekle(); t.log('sepet: ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(-260));
  await gonder().click(); await sleep(600); t.log('bekleyen konum ' + await p.evaluate(() => window.__b.length)); await p.evaluate((h) => { location.hash = h; }, adr[1].split('#')[1]); await sleep(2500); await ver(); await sleep(1800); await bak('sipariş beklerken masa değişti');
  await ekle(); await gonder().click(); await sleep(500); await ver(); await sleep(2500); await bak('yeni masada sipariş');
  await B(/Garson çağır/).click(); await sleep(400); await p.evaluate((h) => { location.hash = h; }, adr[0].split('#')[1]); await sleep(2500); await ver(); await sleep(1500); await bak('çağrı beklerken masa değişti'); await B(/Garson çağır/).click(); await sleep(400); await ver(); await sleep(1500); await bak('yeni masada çağrı'); await p.screenshot({ path: `${process.env.OUT}-zyx98.png` });
  await api.post(`/pos/delivery/${br}/menu`, { ...QR, gps: false }); await p.goto('about:blank'); await p.goto(adr[0]); await sleep(2500); await ekle(); await gonder().dblclick(); await sleep(2500); await bak('konumsuz sipariş, çift dokunuş');
} };
