import assert from 'node:assert/strict';
import { ownerApi, call } from '../lib/http.mjs';
import { sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed, newTerminal } from '../lib/seed.mjs';
export default { name: 'zi', title: 'Satış raporu yorumu: geciken yanıtta süzgeç değişirse eski yorum yazılmaz', timeoutMs: 200_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); await api.put('/modules/AI', { enabled: true });
  const { page: p } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); let ozellik = null, n = 0;
  await p.route('**/ai', async (r) => { const res = await r.fetch(); const j = await res.json(); ozellik = j.features; await r.fulfill({ response: res, json: { ...j, features: { ...j.features, assistant: true, freeText: true } } }); });
  const satir = [{ label: 'Çay', quantity: 3, revenue: 6000 }];
  await p.route(/sales-reports\/sell-counts(\?|$)/, async (r) => { const res = await r.fetch(); const j = await res.json(); await r.fulfill({ response: res, json: { ...j, rows: satir.map((x) => ({ ...Object.fromEntries((j.columns ?? []).map((c) => [c.key, 0])), ...x })), totals: { ...(j.totals ?? {}), revenue: 6000 } } }); });
  await p.route('**/ai/report-comment', async (r) => { n++; const k = n; t.log('istek ' + k + ' ' + Date.now() % 100000 + ' ' + r.request().postData()); const b = r.request().postDataJSON(); await sleep(2000); await r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ text: `Yorum ${k}: ${b.params.from ?? ''}..${b.params.to ?? ''}`, credits: 5, report: { totals: null, rowsUsed: 1, rowCount: 1 } }) }).catch(() => {}); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(800);
  await p.goto('/panel/satis-raporlari/sell-counts?from=2026-12-01&to=2026-12-20'); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 4000 }).catch(() => {});
  const b = p.getByRole('button', { name: 'Yapay zekâ ile yorumla' }); await visible(b, 10_000); t.log('sunucunun özellikleri ' + JSON.stringify(ozellik)); await b.dblclick(); await sleep(300); t.log(`çift tıklama sonrası istek ${n}`); const cift = n;
  await p.getByRole('button', { name: 'Tarihi temizle' }).click(); await sleep(3500); t.log(`istek ${n} · süzgeç değişince eski yorum: ${await p.getByText(/^Yorum 1/).count()}`); assert.equal(await p.getByText(/^Yorum 1/).count(), 0);
  await p.getByRole('button', { name: 'Yapay zekâ ile yorumla' }).click(); await visible(p.getByText(/^Yorum 2/), 6000); await p.screenshot({ path: `${process.env.OUT}-zi-yorum.png` }); t.log((await p.locator('main').innerText()).match(/Yorum 2[^]*?bakın\./)?.[0].replace(/\n+/g, ' | ')); assert.equal(cift, 1, 'çift tıklama iki kez sordu');
  await p.unroute('**/ai/report-comment'); await p.getByRole('button', { name: 'Yeniden yorumla' }).click(); await sleep(4000); t.log('gerçek uç (anahtar yok): ' + (await p.getByRole('alert').allInnerTexts()).join(' / '));
} };
