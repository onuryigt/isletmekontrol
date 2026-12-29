/** Salon planında 200 masa: çift tıklama tek istek, sınır, kasada açılış süresi; yanıt kaybolursa ikinci deneme. */
import { sql } from '../lib/db.mjs';
import { sel, sleep, enterPin, pair, goFloor } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyw6', title: 'Toplu 200 masa', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner } = s; const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1280, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const say = async () => (await sql('SELECT count(*)::int n, count(DISTINCT name)::int ad FROM pos_tables WHERE branch_id=$1', [owner.branchId]).catch((e) => [e.message]))[0];
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(owner.password ?? PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
  if (!process.env.DAR) await sql('UPDATE pos_areas SET grid_cols=20, grid_rows=20 WHERE branch_id=$1', [owner.branchId]);
  await p.goto(process.env.YOL ?? '/panel/satis-ekrani/salon'); await sleep(2000); const x = p.getByRole('button', { name: 'Sonra', exact: true }); if (await x.count()) await x.first().click(); await p.keyboard.press('Escape'); await sleep(400);
  t.log('önce ' + JSON.stringify(await say())); let istek = 0, kes = false; await p.route('**/pos/areas/*/tables', async (r) => { istek++; if (kes) { kes = false; await r.fetch(); return r.abort('connectionreset'); } await sleep(600); return r.continue(); });
  const ac = async () => { await p.getByRole('button', { name: 'Toplu masa ekle' }).first().click(); await sleep(500); return p.getByRole('dialog').last(); };
  let d = await ac(); const adet = () => d.getByLabel('Adet'); const ekle = () => d.getByRole('button', { name: 'Masaları ekle' });
  for (const v of ['201', '0', '1e2', '200']) { await adet().fill(v); t.log(`adet ${v}: düğme ${await ekle().isEnabled()}`); }
  await ekle().dblclick(); await sleep(3500); t.log(`istek ${istek} · ${JSON.stringify(await say())} · ${(await p.getByRole('alert').allInnerTexts()).join(' | ')}`); await p.screenshot({ path: `${process.env.OUT}-zyw6-panel.png` });
  const { page: k } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 850 } } }); k.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(k, s.terminals[0].code); await enterPin(k, s.staff.waiter.name, s.staff.waiter.pin); await sleep(1200); const t0 = Date.now(); await goFloor(k); await sel.table(k, 'Masa 20').first().waitFor(); t.log(`masa düğmesi ${await k.locator('button', { hasText: /Masa \d+/ }).count()} · kasada salon ${Date.now() - t0} ms`); await k.screenshot({ path: `${process.env.OUT}-zyw6-kasa.png` });
  await p.reload(); await sleep(2000); await p.keyboard.press('Escape'); d = await ac(); await adet().fill('5'); kes = true; const o = await say(); await ekle().click(); await sleep(3000);
  const toplu = p.getByRole('button', { name: 'Toplu masa ekle' }).first(); const onay = p.getByRole('button', { name: 'Masaları kontrol ettim' });
  t.log('yanıt kayboldu: ' + (await p.getByRole('alert').allInnerTexts()).join(' | ') + ` · pencere ${await p.getByRole('dialog').count()} · toplu düğme ${await toplu.isEnabled()} · Masa 217 görünür ${await p.getByText('Masa 217', { exact: true }).count()} · ` + JSON.stringify([o, await say()])); await p.screenshot({ path: `${process.env.OUT}-zyw6-belirsiz.png` });
  await onay.click(); await sleep(400); t.log(`kontrol ettim: toplu düğme ${await toplu.isEnabled()} · uyarı ${await onay.count()}`);
  d = await ac(); await adet().fill('3'); await ekle().click(); await sleep(2500); t.log('yeni ekleme ' + JSON.stringify(await say()) + ` istek ${istek}`);
  await p.unroute('**/pos/areas/*/tables'); await p.route('**/pos/areas/*/tables', (r) => r.abort('connectionreset')); await p.route('**/pos/floor-plan*', (r) => r.abort('connectionreset')); d = await ac(); await ekle().click(); await sleep(9000);
  t.log('okuma da kesik: ' + (await p.getByRole('alert').allInnerTexts()).join(' | ')); await p.unroute('**/pos/floor-plan*'); await p.getByRole('button', { name: 'Tekrar dene' }).first().click(); await sleep(2500); t.log(`tekrar dene: uyarı ${await onay.count()} · toplu ${await toplu.isEnabled()} · ` + JSON.stringify(await say()));
} };
