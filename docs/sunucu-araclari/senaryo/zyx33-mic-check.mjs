/** Sesle sorma hatası ve mikrofon denemesi. Ses tanıma servisi başsız tarayıcıda yok; yalnız onun hatası taklit edilir, mikrofon ve ses ölçümü tarayıcınındır. Asistan özelliği yalnız tarayıcıya gelen yanıtta açık gösterilir; soru gönderilmez. */
import { createRequire } from 'node:module';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx33', title: 'Mikrofon denemesi', timeoutMs: 240_000, async run(t) {
  const s = await seed(); await ownerApi(s.owner).put('/modules/AI', { enabled: true }); const { chromium } = createRequire('/tmp/x.js')('playwright');
  for (const [ad, args, izin] of [['takılı mikrofon', ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], true], ['izin yok', ['--use-fake-device-for-media-stream'], false], ['mikrofon yok', [], true]]) {
    const br = await chromium.launch({ args }); try {
      const c = await br.newContext({ baseURL: `http://127.0.0.1:${process.env.E2E_WEB_PORT ?? 4922}`, locale: 'tr-TR', viewport: { width: 1366, height: 900 }, permissions: izin ? ['microphone'] : [] }); await c.addInitScript((kod) => { const T = class { start() { setTimeout(() => { this.onstart?.(); this.onerror?.({ error: kod }); this.onend?.(); }, 300); } stop() {} abort() {} }; window.SpeechRecognition = T; window.webkitSpeechRecognition = T; }, ad === 'takılı mikrofon' ? 'no-speech' : ad === 'izin yok' ? 'not-allowed' : 'audio-capture'); const q = await c.newPage(); q.setDefaultTimeout(12000);
      await q.route(/\/api\/ai\//, async (r) => { if (r.request().method() !== 'GET') return r.abort(); const y = await r.fetch(); const j = await y.json().catch(() => null); if (j?.features && 'assistant' in j.features) { j.features.assistant = true; return r.fulfill({ response: y, json: j }); } return r.fulfill({ response: y }); });
      await q.goto('/giris'); await q.getByLabel(/E-posta/).fill(s.owner.email); await q.getByLabel(/^Parola/).first().fill(PASSWORD); await q.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await q.keyboard.press('Escape');
      await q.goto(`/panel/yapay-zeka?sekme=asistan&isletme=${s.owner.businessId}&sube=${s.owner.branchId}`); await sleep(3000); const so = q.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {});
      const b = q.getByRole('button', { name: 'Sesle sor' }).first(); t.log(ad + ' sesle sor açık ' + await b.isEnabled()); await b.click(); await sleep(1500); const m = q.getByRole('button', { name: 'Mikrofonu dene' }); t.log(ad + ' uyarı: ' + (await q.getByRole('alert').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 260));
      if (!(await m.count())) { t.log(ad + ' deneme düğmesi yok'); continue; } await m.first().click(); const sev = []; for (let i = 0; i < 12; i++) { await sleep(250); sev.push(await q.getByRole('progressbar', { name: 'Ses seviyesi' }).getAttribute('aria-valuenow', { timeout: 300 }).catch(() => '-')); }
      t.log(ad + ' pencere: ' + (await q.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ') + ' | seviye ' + sev.join(',')); await q.screenshot({ path: `${process.env.OUT}-zyx33.png` }); await q.getByRole('dialog').last().getByRole('button', { name: 'Kapat' }).click(); await sleep(500); t.log(ad + ' kapandı ' + (await q.getByRole('progressbar', { name: 'Ses seviyesi' }).count() === 0));
    } catch (e) { t.log(ad + ' HATA ' + e.message.slice(0, 200)); } finally { await br.close(); } }
} };
