/** Kasa açılışındaki isteklerin veritabanı maliyeti: istek başına komut sayısı ve süre. */
import { readFileSync, statSync } from 'node:fs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx136', title: 'İstek maliyeti', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const m = await addMudur(api, s.owner.branchId); const { page: a } = await t.newDevice('Kasa', {}); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); await a.close(); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); const L = '/var/tmp/pgE2E/log';
  for (const u of ['/pos/terminal', '/pos/drawers/status', '/pos/terminal/subscription', '/pos/terminal/work', '/pos/terminal/approvals', '/pos/terminal/delivery/inbox', '/pos/print/status', '/pos/print/kit', '/pos/terminal/settings', '/pos/floor', '/pos/menu/terminal?areaPrices=1&typePrices=1', '/pos/terminal/ops', '/pos/tickets?view=OPEN']) {
    await k.get(u).catch(() => {}); await sleep(250); const b = statSync(L).size; const t0 = performance.now(); let e = ''; await k.get(u).catch((x) => (e = x.message.slice(0, 80))); const ms = performance.now() - t0; await sleep(150); const y = readFileSync(L).subarray(b).toString('utf8'); const q = y.split('\n').filter((l) => /LOG: .*(statement|execute)/.test(l)).map((l) => l.replace(/^.*?(statement|execute [^:]*): /, '').replace(/"public"\./g, '').replace(/SELECT .*? FROM/, 'SELECT… FROM').slice(0, 170));
    const say = {}; for (const x of q) { const n = /^BEGIN/.test(x) ? 'BEGIN' : /^COMMIT/.test(x) ? 'COMMIT' : /set_config|^SET/i.test(x) ? 'ayar' : 'sorgu'; say[n] = (say[n] ?? 0) + 1; } t.log(`${ms.toFixed(0)}ms ${q.length} ${JSON.stringify(say)} ${u} ${e}`); if (process.env.DOK && u === '/pos/terminal') for (const x of q) t.log('   ' + x); }
} };
