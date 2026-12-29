/** Kişi kartında haftalık görev takvimi (kişi değişimi, gecikmeli yanıt) ve vardiya kaynağı; adlar yalnız planlayana. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx24', title: 'Kişi kartı görev takvimi ve vardiya kaynağı', timeoutMs: 240_000, async run(t) {
  const s = await seed(); const { branchId, accountId } = s.owner; const api = ownerApi(s.owner);
  const A = await addMudur(api, branchId, 'Ayşe Birinci', '8642'); const B = await addMudur(api, branchId, 'Bora İkinci', '7531');
  const gun = (d, h) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.toISOString(); };
  for (const [ad, kim, d] of [['Ayşe dolap temizliği', A, 0], ['Bora depo sayımı', B, 0], ['Ayşe geçen hafta', A, -7]]) await api.post('/tasks', { branchId, title: ad, targetKind: 'PERSON', assigneeId: kim, assignees: [{ membershipId: kim }], dueAt: gun(d, 12) }).catch(async (e) => { t.log('görev ' + e.message.slice(0, 200)); await api.post('/tasks', { branchId, title: ad, assigneeId: kim, dueAt: gun(d, 12) }).catch((x) => t.log('görev2 ' + x.message.slice(0, 200))); });
  await api.post('/shifts', { branchId, membershipId: A, startsAt: gun(0, 8), endsAt: gun(0, 14), allowWarnings: true }).catch((e) => t.log('vardiya ' + e.message.slice(0, 200))); await api.post('/shifts', { branchId, membershipId: B, startsAt: gun(0, 9), endsAt: gun(0, 15), allowWarnings: true }).catch((e) => t.log('vardiya ' + e.message.slice(0, 200)));
  await sql('UPDATE shifts SET source=NULL, proposed_by_id=NULL, approved_by_id=NULL WHERE membership_id=$1', [B]).catch((e) => t.log(e.message));
  const { page: p, context } = await t.newDevice('panel'); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && !/\/auth\//.test(r.url())) t.log('RET ' + r.status() + ' ' + r.url().split('/api')[1]?.slice(0, 120)); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  const kapat = async () => { const b = p.getByRole('button', { name: 'Sonra', exact: true }); if (await b.count()) await b.first().click().catch(() => {}); };
  const govde = async (e) => { const x = (await p.locator('main').innerText()).replace(/\s+/g, ' '); t.log(`${e}: Ayşe ${/Ayşe dolap/.test(x)} Bora ${/Bora depo/.test(x)} geçen ${/Ayşe geçen/.test(x)} | ${x.slice(x.indexOf('Liste Takvim'), x.indexOf('Liste Takvim') + 420)}`); };
  await p.goto(`/panel/kisiler/${A}?sekme=gorevler`); await sleep(3000); await kapat(); if (!(await p.getByRole('button', { name: 'Takvim', exact: true }).count())) { const g = p.getByRole('tab', { name: /Görevler/ }); t.log('sekme ' + await g.count()); if (await g.count()) await g.first().click(); await sleep(1500); }
  await govde('liste'); await p.getByRole('button', { name: 'Takvim', exact: true }).click(); await sleep(2000); await govde('takvim'); await p.screenshot({ path: `${process.env.OUT}-zyx24-takvim.png`, fullPage: true });
  await p.getByRole('button', { name: 'Önceki hafta' }).click(); await sleep(1500); await govde('önceki hafta');
  await context.route('**/tasks/calendar**', async (r) => { await sleep(2500); await r.continue(); }); await p.getByRole('button', { name: 'Önceki hafta' }).click(); await sleep(700); await govde('yavaş yanıt beklerken'); await sleep(3000); await context.unroute('**/tasks/calendar**');
  const u = new URL(p.url()); t.log('adres ' + u.search); await p.goto(`/panel/kisiler/${B}?sekme=${u.searchParams.get('sekme') ?? 'gorevler'}&gorevGorunumu=takvim&kisi=${A}`); await sleep(3000); await govde('Bora, adreste Ayşe');
  await p.goto('/panel/vardiya'); await sleep(3000); await kapat(); for (const n of [/^Gün$/, /^Günlük$/]) if (await p.getByRole('button', { name: n }).count()) { await p.getByRole('button', { name: n }).first().click(); break; } await sleep(2000);
  const v = (await p.locator('main').innerText()).replace(/\s+/g, ' '); t.log('vardiya: ' + v.slice(0, 1200)); await p.screenshot({ path: `${process.env.OUT}-zyx24-vardiya.png`, fullPage: true });
  t.log(JSON.stringify((await api.get(`/shifts?branchId=${branchId}&from=${gun(-1, 0).slice(0, 10)}&to=${gun(2, 0).slice(0, 10)}`).catch((e) => e.message))).slice(0, 700));
  const d = p.getByRole('button', { name: /Ayşe/ }); t.log('ayşe düğmeleri ' + JSON.stringify(await d.evaluateAll((x) => x.map((b) => b.getAttribute('aria-label') ?? b.textContent)))); if (await d.count()) { await d.last().click(); await sleep(1500); t.log('pencere ' + JSON.stringify((await p.getByRole('dialog').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 300)))); await p.screenshot({ path: `${process.env.OUT}-zyx24-pencere.png` }); }
} };
