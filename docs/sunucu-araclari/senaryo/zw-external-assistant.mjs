import { createHash, randomBytes } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
/** Dış asistan bağlantısı: izin ekranı, bağlanma, çağrı kaydı, taslak onayı ve kesme. */
export default { name: 'zw', title: 'Dış asistan bağlantısı baştan sona', timeoutMs: 240_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); for (const m of ['AI', 'FINANCE', 'STOCK']) await api.put('/modules/' + m, { enabled: true });
  const donus = 'http://127.0.0.1:59999/cb'; const verifier = randomBytes(40).toString('base64url'); const challenge = createHash('sha256').update(verifier).digest('base64url');
  const cid = (await call('POST', '/oauth/register', { body: { client_name: 'Deneme Asistan', redirect_uris: [donus] }, expect: 201 })).client_id;
  const { page: p } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const istek = [];
  p.on('request', (r) => { if (r.method() !== 'GET' && /\/ai\//.test(r.url())) istek.push(r.method() + ' ' + r.url().split('/api')[1] + ' ' + (r.postData() ?? '').slice(0, 260)); });
  p.on('response', (r) => { if (r.status() >= 400 && r.request().method() !== 'GET') r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))).catch(() => {}); });
  let geri; await p.route('http://127.0.0.1:59999/**', (r) => { geri = r.request().url(); return r.fulfill({ contentType: 'text/html', body: 'tamam' }); });
  const pic = (n) => p.screenshot({ path: `${process.env.OUT}-zw-${n}.png`, fullPage: true }); const yazi = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  const adres = '/baglan/yapay-zeka?' + new URLSearchParams({ client_id: cid, redirect_uri: donus, code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', response_type: 'code' });
  await p.goto(adres); await sleep(2500); t.log('izin: ' + (await yazi(p.locator('body'))).slice(0, 1500)); await pic('izin');
  const onay = p.getByRole('button', { name: 'Onayla ve bağlan' }); t.log('seçimsiz kapalı ' + await onay.isDisabled());
  await p.getByRole('button', { name: 'Reddet' }).click(); await sleep(1500); t.log('ret dönüşü ' + geri); geri = undefined;
  await p.goto(adres); await sleep(2000); await p.getByRole('textbox', { name: /Bağlantı adı/ }).fill('Muhasebe asistanım'); const kutu = p.getByRole('checkbox'); const n = await kutu.count(); for (let i = 0; i < n; i++) { const k = kutu.nth(i); t.log('kutu ' + i + ' ' + await k.isChecked() + ' ' + await k.evaluate((e) => e.closest('label')?.innerText)); }
  await p.getByRole('checkbox', { name: /Satış/ }).first().check(); await p.getByRole('checkbox', { name: /[Cc]ari kart/ }).first().check(); await onay.dblclick(); await sleep(2500); if (istek.length !== 1) throw new Error('bağlanma isteği ' + istek.length + ' kez gitti'); t.log('onay dönüşü ' + geri?.replace(/code=[^&]+/, 'code=…') + ' istek ' + JSON.stringify(istek.splice(0).map((x) => x.replace(/codeChallenge":"[^"]+/, '…'))));
  const tok = (await call('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code: new URL(geri).searchParams.get('code'), client_id: cid, redirect_uri: donus, code_verifier: verifier }, expect: 200 })).access_token;
  const rpc = (method, params) => call('POST', '/mcp', { token: tok, body: { jsonrpc: '2.0', id: 1, method, ...(params && { params }) } }).catch((e) => ({ hata: e.message.slice(0, 160) }));
  const ar = (await rpc('tools/list')).result.tools.map((x) => x.name); t.log('araçlar ' + ar.join(','));
  t.log('ciro ' + JSON.stringify(await rpc('tools/call', { name: 'revenue_today', arguments: {} })).slice(0, 260)); t.log('izinsiz ' + JSON.stringify(await rpc('tools/call', { name: 'expenses_month', arguments: {} })).slice(0, 220));
  t.log('öneri ' + JSON.stringify(await rpc('tools/call', { name: 'cari_kart_oner', arguments: { isletmeId: owner.businessId, ad: 'Uncu Kardeşler', isSupplier: true } })).slice(0, 500));
  await p.goto('/panel/yapay-zeka?sekme=baglanti'); await sleep(2500); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 1000 }).catch(() => {}); t.log('sekmeler ' + (await p.getByRole('tab').allInnerTexts()).join('|')); const tab = p.getByRole('tab', { name: /[Bb]ağlantı/ }); if (await tab.count()) await tab.first().click(); await sleep(1500);
  await pic('baglanti'); t.log('sayfa ' + (await yazi(p.locator('main').last())).slice(0, 2600));
  await p.getByRole('button', { name: /adını değiştir/ }).first().click(); await sleep(500); const d = p.getByRole('dialog').last(); await d.getByRole('textbox').first().fill('Muhasebe 2'); await d.getByRole('button', { name: /Kaydet/ }).dblclick(); await sleep(1500); t.log('ad ' + JSON.stringify(await sql('SELECT name FROM ai_connections WHERE account_id=$1', [owner.accountId])) + ' istek ' + istek.splice(0).length);
  const m = p.locator('main').last(); const say = async (n) => { const k = istek.splice(0); if (k.length !== 1) throw new Error(n + ' isteği ' + k.length + ' kez gitti'); };
  await m.getByRole('button', { name: 'Onayla', exact: true }).click(); await sleep(500); let q = p.getByRole('dialog').last(); t.log('onay penceresi ' + await yazi(q)); await q.getByRole('button').last().dblclick(); await sleep(2000); await say('onay');
  await m.getByRole('button', { name: 'Geri al', exact: true }).click(); await sleep(500); q = p.getByRole('dialog').last(); t.log('geri alma ' + await yazi(q)); if (await q.getByRole('textbox').count()) await q.getByRole('textbox').first().fill('Yanlış kart'); await q.getByRole('button').last().dblclick(); await sleep(2000); await say('geri');
  t.log('kayıt ' + (await yazi(m.getByRole('table', { name: 'Son yazma işlemleri' })))); await pic('kayit');
  await m.getByRole('combobox', { name: /Sonuç/ }).click(); await p.getByRole('option', { name: 'Hatalı' }).click(); await sleep(1500); t.log('süzgeç ' + (await yazi(m.getByRole('table', { name: 'Çağrı kaydı' }))));
  await m.getByRole('button', { name: /^İptal et|bağlantısını iptal/ }).first().click(); await sleep(500); q = p.getByRole('dialog').last(); t.log('kesme ' + await yazi(q)); await q.getByRole('button').last().dblclick(); await sleep(2000); t.log('istek ' + istek.splice(0).join(' ; ')); t.log('kesilince ' + JSON.stringify(await rpc('tools/list')).slice(0, 200));
  await p.setViewportSize({ width: 390, height: 844 }); await sleep(800); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.goto(adres); await sleep(2000); t.log('izin taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await pic('izin-tel');
  t.log('düğmeler ' + (await p.locator('main').last().getByRole('button').allInnerTexts()).filter(Boolean).join('|').slice(0, 600));
} };
