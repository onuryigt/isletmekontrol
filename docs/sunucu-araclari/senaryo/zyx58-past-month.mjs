/** Geçmiş ay önerisi (#570): gerçek sunucuda, yorumsuz. Kaybolan yanıt aynı sohbeti bulur; satışsız ay anlaşılır söylenir; bir önceki şube seçimi. */
import assert from 'node:assert/strict';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, pair, sleep, until } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx58', title: 'Geçmiş ay önerisi', timeoutMs: 200_000, async run(t) {
  const { owner, items, staff, terminals: [till] } = await seed(); const api = ownerApi(owner); const { businessId, branchId } = owner; await api.put('/modules/AI', { enabled: true });
  const { page: a } = await t.newDevice('Kasa'); await pair(a, till.code).catch(() => {}); const d = await deviceToken(a); const k = terminalApi(d, await terminalApi(d).login(staff.waiter.membershipId, staff.waiter.pin)); await k.ensureDrawer();
  const nakit = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((m) => m.kind === 'CASH' || m.name === 'Nakit').id;
  const sat = async (n, q) => { let v = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket; v = (await k.cmd(v.id, { version: v.version, type: 'ADD_ITEM', menuItemId: items[n].id ?? items[n], quantity: q, options: [] })).ticket; await k.cmd(v.id, { version: v.version, type: 'PAY', paymentMethodId: nakit, amount: v.total }); return v.id; };
  await sat('Kahve', 3); await sat('Tost', 2); await sleep(500); const ay = (n) => { const x = new Date(Date.UTC(2026, 11 - n, 10, 9)); return x.toISOString(); };
  const once = (await sql('SELECT id FROM sales WHERE branch_id=$1 ORDER BY created_at', [branchId])); t.log('satış ' + once.length); for (const [i, s] of once.entries()) await sql('UPDATE sales SET sold_at=$2::timestamptz, business_date=$3::date, given_business_date=NULL, closed_at=$2::timestamptz, opened_at=$2::timestamptz WHERE id=$1', [s.id, ay(2 + (i ? 0 : 1)), ay(2 + (i ? 0 : 1)).slice(0, 10)]);
  const { page, context } = await t.newDevice('Panel'); await page.goto('/giris'); await page.getByLabel(/E-posta/).fill(owner.email); await page.getByLabel(/^Parola/).first().fill(PASSWORD); await page.getByRole('button', { name: 'Giriş yap' }).click(); await page.waitForURL(/panel/); await page.keyboard.press('Escape');
  await page.goto('/panel/yapay-zeka?sekme=bildirimler'); await sleep(2500); await page.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 3000 }).catch(() => {});
  const bas = page.getByText('Geçmiş bir ay için öneri'); await bas.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.OUT}-zyx58-form.png` });
  const aySec = async (ad) => { await page.getByRole('combobox', { name: /^Ay / }).click(); const o = page.getByRole('option'); t.log('ay seçenekleri ' + await o.count() + ' ilk ' + await o.first().innerText() + ' son ' + await o.last().innerText()); await o.filter({ hasText: ad }).click(); };
  const hazirla = page.getByRole('button', { name: 'Öneriyi hazırla' }); const sayi = async () => (await sql('SELECT count(*)::int n FROM ai_conversations WHERE account_id=$1', [owner.accountId]))[0].n;
  await aySec('Ocak 2026'); await hazirla.click(); await sleep(2500); t.log('satışsız ay: ' + (await page.getByRole('alert').allInnerTexts()).join(' | ')); assert.equal(await sayi(), 0);
  const kimlik = []; let kes = true; await context.route(/\/ai\/monthly-advice/, async (r) => { kimlik.push(r.request().postDataJSON().requestId); const y = await r.fetch(); if (kes) { kes = false; return r.abort(); } return r.fulfill({ response: y }); });
  await aySec('Ekim 2026'); await hazirla.click(); await sleep(2500); t.log('kaybolan yanıt: ' + (await page.getByRole('alert').allInnerTexts()).join(' | ')); assert.equal(await sayi(), 1); await page.reload(); await sleep(2500); await aySec('Ekim 2026'); await hazirla.dblclick().catch(() => {}); await page.waitForURL(/sohbet=/, { timeout: 15_000 }); assert.equal(new Set(kimlik).size, 1); assert.equal(await sayi(), 1);
  await sleep(2500); const y = (await page.getByRole('main').innerText()).replace(/\s+/g, ' '); t.log('sohbet: ' + y.slice(-1100)); await page.screenshot({ path: `${process.env.OUT}-zyx58-sohbet.png` }); t.log(JSON.stringify(await sql('SELECT credits_used, title, unread_count FROM ai_conversations WHERE account_id=$1', [owner.accountId])));
} };
