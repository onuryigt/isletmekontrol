/** Kişi ayrımı ayarı: işletmede seçilir, kasa uyar; tek terminal kendi seçimine ve geri işletmeninkine döner. */
import { sql } from '../lib/db.mjs';
import { sleep, enterPin, pair, goFloor, openTable } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyw5', title: 'Kişi ayrımı ayarının mirası', timeoutMs: 260_000, async run(t) {
  const s = await seed(); const { owner } = s;
  const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1280, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const foto = (g, n) => g.screenshot({ path: `${process.env.OUT}-zyw5-${n}.png` });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(owner.password ?? PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
  const ac = async (yol) => { await p.goto(yol); await sleep(1800); const x = p.getByRole('button', { name: 'Sonra', exact: true }); if (await x.count()) await x.first().click(); await p.keyboard.press('Escape'); await sleep(300); };
  const sec = async (kok, ad) => { await kok.getByRole('combobox', { name: /^Kişi sayısı/ }).click(); await p.getByRole('option', { name: ad, exact: true }).click(); };
  const kayit = async () => JSON.stringify(await sql(`SELECT 'isletme' k, settings->>'guestMix' v FROM pos_settings WHERE business_id=$1 UNION ALL SELECT name, settings->>'guestMix' FROM pos_terminals WHERE branch_id=$2`, [owner.businessId, owner.branchId]).catch((e) => e.message));
  await ac('/panel/satis-ekrani/ayarlar'); t.log('alan ' + await p.getByRole('combobox', { name: /^Kişi sayısı/ }).count());
  await sec(p, 'Kadın · Erkek'); await foto(p, 'isletme'); await p.getByRole('button', { name: 'Ayarları kaydet' }).click(); await sleep(1500); t.log('kayıt ' + await kayit());
  const { page: k } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 850 } } }); k.setDefaultTimeout(9000); k.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await k.goto('/satis'); await pair(k, s.terminals[0].code).catch((e) => t.log('eşleme ' + e.message.slice(0, 80))); await enterPin(k, s.staff.waiter.name, s.staff.waiter.pin); await sleep(1500);
  const masa = async (n) => { await goFloor(k).catch(() => {}); await sleep(600); await k.locator('button', { hasText: n }).first().click(); await sleep(1500); await k.getByRole('button', { name: /kişi/i }).first().click().catch((e) => t.log('kişi düğmesi ' + e.message.slice(0, 60))); await sleep(700); const d = k.getByRole('dialog'); t.log(`${n}: ` + (await d.count() ? (await oku(d.last())).slice(0, 260) : 'pencere yok')); await foto(k, n.replace(/\W/g, '')); if (await d.count()) { await k.keyboard.press('Escape'); await sleep(500); } };
  await masa('Masa 1');
  await ac('/panel/satis-ekrani/terminaller');
  const dlg = async () => { await p.getByRole('button', { name: /bu terminale özel ayarlar/ }).first().click(); await sleep(900); return p.getByRole('dialog').last(); };
  let d = await dlg(); t.log('terminalde miras: ' + await oku(d.getByRole('combobox', { name: /^Kişi sayısı/ }))); await sec(d, 'Toplam'); await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500); t.log('kayıt ' + await kayit());
  await k.reload(); await sleep(2500); await enterPin(k, s.staff.waiter.name, s.staff.waiter.pin).catch((e) => t.log('pin ' + e.message.slice(0, 80))); await sleep(1500); await masa('Masa 2');
  await ac('/panel/satis-ekrani/terminaller'); d = await dlg(); await sec(d, 'Kadın · Erkek'); await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500); t.log('geri miras ' + await kayit());
} };
