// Şube kurulum sihirbazı: 8 adım gezilir, ayara gidip dönülür, atlanır, bitirilir, sonra düzeltmek için yeniden açılır.
import { ownerApi } from '../lib/http.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
import { newTerminal } from '../lib/seed.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`;
const EN = Number(process.env.EN || 1366), BOY = Number(process.env.BOY || 800);
export default {
  name: 'şube kurulum sihirbazı', timeoutMs: 280_000,
  async run(t) {
    const s = await seed(); const api = ownerApi(s.owner); const B = s.owner.branchId;
    const { page: p } = await t.newDevice('panel', { contextOptions: { viewport: { width: EN, height: BOY } } }); p.setDefaultTimeout(6000);
    const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
    const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx139-${EN}-${n}.png` });
    await p.goto(W + '/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/panel/); await sleep(1500);
    await p.goto(W + '/panel/satis-ekrani/kurulum?sube=' + B); await sleep(3000);
    await p.getByRole('button', { name: 'Sonra' }).click({ timeout: 1500 }).catch(() => {});
    await foto('sayfa'); t.log('sayfa ' + (await oku(p.locator('main'))).slice(0, 900));
    const ac = async () => { await p.getByRole('button', { name: /Kurulum sihirbazı|Kuruluma devam et/ }).first().click(); await sleep(1500); };
    const d = p.getByRole('dialog', { name: /Kurulum sihirbazı/ });
    await ac(); await foto('ilk'); t.log('ilk ' + (await oku(d)).slice(0, 700));
    const durum = async () => (await api.get('/pos/setup/' + B)).steps.map((x) => `${x.key}:${x.status}${x.ready ? '+' : ''}`).join(' ');
    t.log('durum ' + await durum());
    for (let i = 0; i < 9; i++) {
      const ad = await oku(d.getByRole('combobox', { name: /^Adım/ })).catch(() => '');
      const kay = d.getByRole('button', { name: 'Kaydet ve devam et' });
      if (!(await kay.count())) break;
      if (/İşletme/.test(ad) && !(await d.getByRole('checkbox', { checked: true }).count())) await d.getByRole('checkbox', { name: 'Masa servisi' }).check();
      const acik = await kay.isEnabled(); t.log(`${i + 1} ${ad} · kaydet ${acik ? 'açık' : 'kapalı'} · ${(await oku(d.locator('p').first())).slice(0, 160)}`);
      if (acik) await kay.click(); else { const at = d.getByRole('button', { name: 'Atla' }); if (await at.count()) await at.click(); else { await foto('takildi'); await d.getByRole('button', { name: 'Ayarları düzenle' }).click(); await sleep(2000); await foto('ayar'); t.log('ayar ' + p.url() + ' ' + (await oku(p.locator('main'))).slice(0, 500)); break; } }
      await sleep(1300);
      const son = await durum(); if (son.split(' ').every((x) => !/OPEN/.test(x))) { t.log('hepsi ' + son); break; }
    }
    t.log('durum ' + await durum());
    if (await d.count()) {
      const bit = d.getByRole('button', { name: 'Kurulumu tamamla' }); t.log('bitir ' + await bit.isEnabled()); await foto('son');
      if (await bit.isEnabled()) { await bit.click(); await sleep(1300); await foto('bitti'); t.log('bitti ' + (await oku(d)).slice(0, 300)); await d.getByRole('button', { name: 'Yeniden aç' }).click(); await sleep(1200); t.log('yeniden ' + (await oku(d)).slice(0, 200)); }
      await d.getByRole('combobox', { name: /^Adım/ }).click(); await p.getByRole('option', { name: /Çalışma saatleri/ }).click(); await sleep(400);
      await d.getByRole('button', { name: 'Ayarları düzenle' }).click(); await sleep(2500); await foto('saat'); t.log('saat ' + p.url() + ' ' + (await oku(p.locator('main'))).slice(0, 700));
      await ac(); t.log('dönüş ' + await oku(d.getByRole('combobox', { name: /^Adım/ })));
    }
  },
};
