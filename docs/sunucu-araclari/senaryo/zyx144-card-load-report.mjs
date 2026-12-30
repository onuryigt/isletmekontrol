/** Uygulama raporu: kart yüklemeleri yönteme göre; geri alınan yükleme düşer, bonus karışmaz, dosya aynı toplamı verir (#648). */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx144', title: 'Kart yükleme raporu', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner); for (const m of ['LOYALTY', 'MOBILE_APP', 'FINANCE']) await api.put(`/modules/${m}`, { enabled: true }).catch(() => {}); await api.put('/loyalty/program', { businessId: owner.businessId, enabled: true, pointsPerUnit: 1 }).catch(() => {});
  const g = await api.post('/finance/gift-cards/groups', { businessId: owner.businessId, name: 'Hediye', loadBonusBp: 1000 }); await api.post('/finance/gift-cards/cards/import', { requestId: randomUUID(), groupId: g.id ?? g.group?.id, cards: [{ number: 'KART1001' }] });
  const m = await addMudur(api, owner.branchId); const { page: a } = await t.newDevice('Kasa', {}); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); await a.close(); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  const card = await k.post('/pos/gift-cards/lookup', { number: 'KART1001' }); const id = card.id ?? card.card?.id; const yukle = async (amount, method) => { const r = randomUUID(); await k.post(`/pos/gift-cards/${id}/load`, { clientRequestId: r, amount, method }); return r; };
  await yukle(10_000, 'CASH'); await yukle(5_050, 'CARD'); const geri = await yukle(7_000, 'CASH'); await k.post(`/pos/gift-cards/loads/${geri}/reverse`, { reason: 'Yanlış kart' });
  const { page: p } = await t.newDevice('Panel', { contextOptions: { acceptDownloads: true } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx144-${n}.png`, fullPage: true });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(800);
  await p.goto(`/panel/sadakat/mobil-uygulama?isletme=${owner.businessId}`); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 4000 }).catch(() => {}); await p.getByRole('tab', { name: /Rapor/ }).click(); await sleep(2500);
  const tablo = async (ad) => t.log(ad + ': ' + (await p.getByRole('table', { name: 'Ödeme yöntemine göre kart yüklemeleri' }).innerText().catch(() => 'yok')).replace(/\s+/g, ' ')); await tablo('gün'); for (const x of ['Ay', 'Hafta']) { await p.getByRole('button', { name: x, exact: true }).click(); await sleep(1800); await tablo(x); } await foto('genis');
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(() => null), (async () => { await p.getByRole('button', { name: /indir|dosya|aktar/i }).first().click(); await sleep(700); const mi = p.getByRole('menuitem', { name: /csv/i }); if (await mi.count()) await mi.first().click(); })()]); if (d) { const txt = await readFile(await d.path()); t.log('dosya ' + d.suggestedFilename() + ' ' + (d.suggestedFilename().endsWith('csv') ? txt.toString().split('\n').filter((l, i) => !i || /[1-9]/.test(l.split(/[;,]/).slice(3).join(''))).slice(0, 4).join(' / ').slice(0, 1500) : txt.length)); } else t.log('dosya inmedi');
  await p.setViewportSize({ width: 390, height: 844 }); await sleep(800); t.log('390 taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await foto('390');
} };
