/** Kâr raporu: çalışmış ama ücreti girilmemiş kişi varken marj yazılmaz ve nedeni görünür; dosyada da yazar. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyy', title: 'Kâr raporunda eksik ücret uyarısı', timeoutMs: 120_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); await api.put('/modules/FINANCE', { enabled: true }).catch(() => {});
  const m = await sql('SELECT id FROM memberships WHERE account_id=$1 AND user_id=$2', [owner.accountId, owner.userId]); const mid = (m.rows ?? m)[0].id;
  const g = new Date(Date.now() - 86400e3).toISOString().slice(0, 10); await api.post('/attendance', { membershipId: mid, branchId: owner.branchId, clockInAt: `${g}T08:00:00.000Z`, clockOutAt: `${g}T14:00:00.000Z` });
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 390, height: 844 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); let y; p.on('response', async (r) => { if (/reports\/profit\?/.test(r.url())) y = await r.json().catch(() => null); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(owner.password ?? PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
  const bak = async (ad) => { y = null; await p.goto('/panel/finans/raporlar'); await sleep(1500); const sonra = p.getByRole('button', { name: 'Sonra', exact: true }); if (await sonra.count()) await sonra.first().click(); await p.keyboard.press('Escape'); await p.getByRole('tab', { name: 'Tahmini kâr' }).click(); await sleep(2000); const x = (await p.locator('main').innerText()).replace(/\s+/g, ' '); t.log(`${ad}: ${y ? JSON.stringify({ d: y.staffCostStatus, eksik: y.staffMissingRates, marj: y.total?.marginPct, personel: y.total?.staffCost }) : 'yanıt yok'} | ${x.slice(0, 900)}`); await p.screenshot({ path: `${process.env.OUT}-zyy-${ad}.png`, fullPage: true }); };
  await bak('ucretsiz');
  await api.post(`/payroll/members/${mid}/rates`, { payType: 'HOURLY', amount: 100, effectiveFrom: '2026-01-01' }); await bak('ucretli');
} };
