/** Kasa açılışındaki 17 isteğin aynı anda gitmesi: ilk ve son yanıtın süresi (N tur). */
import { deviceToken, pair } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
const U = ['/pos/terminal/subscription', '/pos/terminal/work', '/pos/terminal/approvals', '/pos/terminal/delivery/inbox', '/pos/print/status', '/pos/print/kit', '/pos/terminal/settings', '/pos/floor', '/pos/menu/terminal?areaPrices=1&typePrices=1', '/pos/menu/terminal?areaPrices=1&typePrices=1&channel=DINE_IN', '/pos/terminal/ops', '/pos/terminal/work', '/pos/terminal/rollout', '/pos/tickets?view=OPEN', '/pos/drawers/status', '/pos/terminal', '/pos/waiter-calls'];
export default { name: 'zyx137', title: 'Açılış isteği yığını', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const m = await addMudur(api, s.owner.branchId); const { page: a } = await t.newDevice('Kasa', {}); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); await a.close(); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  const burst = async (n) => { const all = []; const t0 = performance.now(); await Promise.all(Array.from({ length: n }).flatMap(() => U.map(async (u) => { const b = performance.now(); await k.get(u).catch((e) => { if (!t.zz) { t.zz = 1; t.log('hata ' + u + ' ' + e.message.slice(0, 160)); } all.hata = (all.hata ?? 0) + 1; }); all.push(performance.now() - b); }))); all.sort((x, y) => x - y); return { orta: all[all.length >> 1], son: performance.now() - t0, hata: all.hata ?? 0 }; };
  for (let i = 0; i < 5; i++) await burst(1);
  for (const n of [1, 3]) { const r = []; for (let i = 0; i < 25; i++) r.push(await burst(n)); const med = (f) => r.map(f).sort((x, y) => x - y)[12].toFixed(0); t.log(`${n} kasa aynı anda: yanıt ortancası ${med((x) => x.orta)} ms, hepsi ${med((x) => x.son)} ms, hata ${r.reduce((a2, x) => a2 + x.hata, 0)}`); }
} };
