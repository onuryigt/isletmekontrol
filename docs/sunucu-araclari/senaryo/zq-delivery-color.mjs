import { ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zq', title: 'Paket servis renkleri: seçili, uyarılı, açık ve koyu', timeoutMs: 120_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); void ownerApi(owner); const { page: p } = await t.newDevice('A');
  await pair(p, terminal.code); await enterPin(p, staff.lead.name, staff.lead.pin); await p.getByRole('link', { name: /Paket servis/ }).first().click(); await visible(p.getByText('Şu anda sipariş yok'), 8000);
  for (const tema of ['acik', 'koyu']) {
    if (tema === 'koyu') { await p.getByRole('button', { name: 'Koyu tema' }).click(); await sleep(500); }
    const r = await p.evaluate(() => { document.querySelector('#orn')?.remove(); const kok = document.querySelector('.delivery-workspace'); const d = document.createElement('div'); d.id = 'orn'; d.className = 'list'; d.style.cssText = 'display:grid;gap:10px;max-width:380px;max-height:none';
      for (const [ad, c, b] of [['Normal', 'order', false], ['Normal seçili', 'order', true], ['Geciken', 'order warn', false], ['Geciken seçili', 'order warn', true]]) { const e = document.createElement('button'); e.className = c; e.setAttribute('aria-pressed', b); e.textContent = ad; d.append(e); }
      kok.append(d); return [...d.children, ...document.querySelectorAll('.delivery-header nav a, .delivery-filters button[aria-pressed=true]')].map((e) => { const s = getComputedStyle(e); return [e.textContent, s.color, s.backgroundColor, s.borderColor, s.boxShadow].join(' ; '); }); });
    t.log(tema + '\n' + r.join('\n')); await p.locator('#orn').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${process.env.OUT}-zq-${tema}.png`, fullPage: true });
  }
} };
