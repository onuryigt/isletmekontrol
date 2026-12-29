/** Terminalde görünecek bölümler: panelden seçim, kasada yansıma, gizli bölümdeki açık hesap, silinen bölüm. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, lockScreen, openTable, pair, sleep, visible, noPendingLines, until } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx4', title: 'Terminalde görünecek bölümler', timeoutMs: 260_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); const api = ownerApi(owner);
  for (const [ad, on] of [['Bahçe', 'B'], ['Teras', 'T']]) { const a = await api.post('/pos/areas', { branchId: owner.branchId, name: ad }); await api.put(`/pos/areas/${a.id}/layout`, { layoutVersion: 1, tables: [1, 2].map((n) => ({ name: `${on}${n}`, shape: 'RECT', x: n * 3, y: 0, w: 2, h: 2, rotation: 0, seats: 4 })), fixtures: [] }); }
  const { page: p } = await t.newDevice('Panel'); const { page: k } = await t.newDevice('Kasa'); for (const x of [p, k]) x.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.setDefaultTimeout(9000);
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  const git = async () => { await p.goto(`/panel/satis-ekrani/terminaller?isletme=${owner.businessId}&sube=${owner.branchId}`); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 2500 }).catch(() => {}); await sleep(800); };
  const kayit = async () => JSON.stringify((await sql('SELECT name, settings FROM pos_terminals WHERE account_id = $1 ORDER BY name', [owner.accountId])).map((x) => [x.name, x.settings?.areaIds?.length, x.settings?.startAreaId]));
  const ac = async () => { await p.getByRole('button', { name: /bu terminale özel ayarlar/ }).first().click(); const d = p.getByRole('dialog'); await visible(d, 8000); await sleep(1500); const g = d.getByRole('group', { name: 'Görünecek bölümler' }); await g.scrollIntoViewIfNeeded(); return { d, g }; };
  const hal = async (g) => (await g.getByRole('button').evaluateAll((b) => b.map((x) => `${x.textContent}${x.getAttribute('aria-pressed') === 'true' ? '✓' : ''}${x.disabled ? '(kapalı)' : ''}`))).join(' | ');
  const kaydet = async (d) => { await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1800); t.log('kayıt ' + await kayit()); };
  const kasa = async (ad) => { await lockScreen(k).catch(() => {}); await enterPin(k, staff.waiter.name, staff.waiter.pin).catch((e) => t.log(e.message.slice(0, 80))); await goFloor(k).catch(() => {}); await sleep(1500); t.log(`${ad}: ` + (await k.locator('main,body').first().innerText()).replace(/\s+/g, ' ').slice(0, 330)); await k.screenshot({ path: `${process.env.OUT}-zyx4-${ad.replace(/\W+/g, '')}.png` }); };
  await pair(k, terminal.code); await enterPin(k, staff.waiter.name, staff.waiter.pin); await goFloor(k); await sleep(800); await k.getByRole('button', { name: /^Teras/ }).or(k.getByRole('tab', { name: /^Teras/ })).first().click(); await openTable(k, 'T1'); await addItem(k, 'Çay'); await until(() => noPendingLines(k), { message: 'x' }).catch(() => {}); await k.locator('button', { hasText: /^Gönder$/ }).first().click().catch(() => {}); await sleep(1000);
  await git(); let { d, g } = await ac(); t.log('ilk ' + await hal(g)); const s = d.getByRole('combobox', { name: /Açılış bölümü/ }); await s.click(); await p.getByRole('option', { name: 'Teras' }).click();
  await g.getByRole('button', { name: 'Bahçe' }).click(); t.log('Bahçe seçildi ' + await hal(g) + ' · açılış: ' + (await s.innerText())); await g.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${process.env.OUT}-zyx4-panel.png` }); await kaydet(d); await kasa('yalnız Bahçe');
  await git(); ({ d, g } = await ac()); t.log('yeniden açınca ' + await hal(g)); await d.getByRole('button', { name: /Vazgeç|Kapat/ }).first().click();
  const b = (await sql("SELECT id FROM pos_areas WHERE account_id = $1 AND name='Bahçe'", [owner.accountId]))[0].id; await sql('UPDATE pos_areas SET archived_at = now() WHERE id = $1', [b]).catch((e) => t.log('arşiv ' + e.message.slice(0, 120)));
  await git(); ({ d, g } = await ac()); t.log('Bahçe silinince ' + await hal(g)); await kasa('Bahçe silinince'); await g.getByRole('button', { name: 'Teras' }).click(); t.log('Teras eklenince ' + await hal(g)); await kaydet(d); await kasa('yalnız Teras');
  await git(); ({ d, g } = await ac()); await g.getByRole('button', { name: 'Tüm bölümler' }).click(); await kaydet(d); await kasa('tümü');
} };
