/** Kâr raporu: personeli olmayan/ücreti eksik işletmede uyarı ve kâr marjı. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx17', title: 'Kâr raporunda ücret uyarısı', timeoutMs: 150_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); await api.put('/modules/FINANCE', { enabled: true }); const { page: p } = await t.newDevice('Panel'); p.setDefaultTimeout(12000);
  const today = new Date().toISOString().slice(0, 10);
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(4000); await p.keyboard.press('Escape');
  p.on('response', async (r) => { if (/reports\/profit/.test(r.url())) t.log('YANIT ' + r.status() + ' ' + (await r.text()).slice(0, 400)); });
  const bak = async (ad) => { await p.goto(`/panel/finans/raporlar?isletme=${s.owner.businessId}&sube=${s.owner.branchId}`); await sleep(3000); await p.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 2000 }).catch(() => {}); const k = p.getByRole('tab', { name: /kâr/i }); if (await k.count()) await k.first().click(); await sleep(2500); t.log(ad + ' ' + (await p.locator('main').innerText()).replace(/\s+/g, ' ').slice(60, 700)); await p.screenshot({ path: `${process.env.OUT}-zyx17-${ad}.png` }); };
  await bak('bos');
  const g = new Date(Date.now() - 864e5).toISOString().slice(0, 10); await api.post('/attendance', { membershipId: s.staff.waiter.membershipId ?? s.staff.waiter.id, branchId: s.owner.branchId, clockInAt: `${g}T06:00:00.000Z`, clockOutAt: `${g}T14:00:00.000Z` }).catch((e) => t.log(e.message.slice(0, 500)));
  await bak('ucretsiz');
} };
