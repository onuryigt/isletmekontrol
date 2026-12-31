/** PIN'den hemen sonra açılan ⋮ menüsünde satırlar sonradan kayıyor mu? GEC=ms ops yanıtı gecikmesi. */
import { ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep } from '../lib/pos.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default {
  name: 'zyx187', title: '⋮ menüsü açıkken satır kayması', timeoutMs: 120_000,
  async run(t) {
    const s = await seed(); const api = ownerApi(s.owner);
    await addMudur(api, s.owner.branchId);
    const { page: p, context } = await t.newDevice('Kasa');
    p.setDefaultTimeout(8000);
    await pair(p, s.terminals[0].code);
    await context.route(/\/api\/pos\/(terminal\/ops|ops)/, async (r) => { await sleep(Number(process.env.GEC ?? 2000)); await r.continue(); });
    await enterPin(p, 'Mine Müdür', '8642');
    await p.getByRole('button', { name: 'Diğer işlemler' }).click();
    const bak = async () => p.getByRole('menuitem').evaluateAll((l) => l.map((e) => `${e.innerText.split('\n')[0]}@${Math.round(e.getBoundingClientRect().top)}`).slice(0, 8));
    await sleep(500); const once = await bak();
    await sleep(3500); const sonra = await bak();
    t.log?.(`önce ${JSON.stringify(once)}`); t.log?.(`sonra ${JSON.stringify(sonra)}`); console.log('    · önce', once.join(' | ')); console.log('    · sonra', sonra.join(' | '));
  },
};
