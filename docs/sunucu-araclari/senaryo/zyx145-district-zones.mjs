/** Aynı adlı iki mahalle ilçesiyle ayrılır (#649): panelde bölge kur, kasadan üç adresle sor ve sipariş aç. EN= genişlik. */
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
import { sql } from '../lib/db.mjs';
export default { name: 'zyx145', title: 'İlçeli mahalle', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; const m = await addMudur(api, branchId); const EN = Number(process.env.EN ?? 1366);
  await api.put('/modules/CHANNELS', { enabled: true }).catch((e) => t.log('modül ' + e.message.slice(0, 120)));
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(4000);
  await p.goto(`/panel/satis-ekrani/paket/bolgeler?sube=${branchId}`); await sleep(3500); for (let i = 0; i < 3; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 900 }).catch(() => {});
  t.log('sayfa: ' + (await p.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(0, 350));
  const ekle = async (ad, mah, ucret) => { await p.getByRole('button', { name: /Bölge ekle|Yeni bölge/ }).first().click(); await sleep(600); const d = p.getByRole('dialog').last(); await d.getByLabel(/ad[ıi]/i).first().fill(ad); await d.locator('textarea').fill(mah); await d.getByLabel(/Teslimat ücreti/).fill(ucret); await d.locator('select').last().selectOption({ label: '%10' }); if (ad === 'Şişli') { t.log('açıklama: ' + (await d.innerText()).match(/\d+ mahalle\..{0,190}/s)?.[0].replace(/\s+/g, ' ')); await p.screenshot({ path: `${O}-zyx145-form-${EN}.png` }); } await d.getByRole('button', { name: /Kaydet/ }).click(); await sleep(1800); t.log(`${ad} kaydı: ` + (await p.getByRole('dialog').count() ? (await p.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ').slice(-250) : 'kapandı')); };
  await ekle('Şişli', 'Cumhuriyet Mah. (Şişli)\nFeriköy', '20'); await ekle('Beykoz', 'Cumhuriyet (Beykoz)', '45');
  await p.getByRole('button', { name: /Bölge ekle|Yeni bölge/ }).first().click(); await sleep(500); const d = p.getByRole('dialog').last(); await d.getByLabel(/ad[ıi]/i).first().fill('Yinelenen'); await d.locator('textarea').fill('CUMHURİYET MAHALLESİ (şişli)'); await d.getByLabel(/Teslimat ücreti/).fill('9'); await d.locator('select').last().selectOption({ label: '%10' }); await d.getByRole('button', { name: /Kaydet/ }).click(); await sleep(1500); t.log('yinelenen: ' + (await d.innerText().catch(() => 'KAPANDI')).replace(/\s+/g, ' ').slice(-260)); await p.keyboard.press('Escape'); await sleep(500);
  await p.reload(); await sleep(3000); await p.screenshot({ path: `${O}-zyx145-liste-${EN}.png` }); t.log('liste: ' + (await p.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(0, 700)); t.log('bölgeler ' + JSON.stringify(await sql('SELECT name, neighborhoods, fee FROM pos_delivery_zones WHERE branch_id=$1', [branchId]).catch((e) => e.message)));
  const { page: a } = await t.newDevice('Kasa'); await pair(a, s.terminals[0].code).catch(() => {}); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  let n = 0; for (const [address, neighborhood] of [['Cumhuriyet Mah. Halaskargazi Cad. No 5 Şişli/İstanbul'], ['Cumhuriyet Mah. Okul Sok. No 3 Beykoz'], ['Cumhuriyet Mah. Okul Sok. No 3'], ['Şişli Cad. No 4, Beykoz', 'Cumhuriyet'], ['Okul Sok. No 3', 'Cumhuriyet (Beykoz)'], ['Okul Sok. No 3', 'Cumhuriyet'], ['Feriköy Mah. Avukat Cad. 9'], ['Merkez Mah. 1. Sok']]) {
    n++; const body = { address, ...(neighborhood ? { neighborhood } : {}) }; const q = await k.post('/pos/terminal/delivery/quote', body).then((r) => JSON.stringify(r).slice(0, 160), (e) => 'RET ' + e.message.slice(-200)); t.log(`${n}. ${address} | ${neighborhood ?? '-'} → ${q}`);
  }
} };
