/** Kurulum sihirbazı: adımlar, kaldığı yerden devam, iki sekmede çakışma, bitirme, yeniden açma, bozulan adım uyarısı, telefon boyu. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx26', title: 'Kurulum sihirbazı baştan sona', timeoutMs: 300_000, async run(t) {
  const s = await seed(); const { businessId, branchId, accountId } = s.owner; const api = ownerApi(s.owner);
  await sql("UPDATE accounts SET business_model='FRANCHISE' WHERE id=$1", [accountId]); const b2 = await api.post('/branches', { businessId, name: 'Moda' });
  const ac = async (ad, opt) => { const { page: p } = await t.newDevice(ad, opt); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && /setup|onboarding/.test(r.url())) r.text().then((x) => t.log(ad + ' RET ' + r.status() + ' ' + r.url().split('/pos/')[1] + ' ' + x.slice(0, 150))); });
    await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape'); return p; };
  const git = async (p, sube = branchId) => { await p.goto(`/panel/satis-ekrani/kurulum?isletme=${businessId}&sube=${sube}`); await sleep(3000); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); await p.getByRole('button', { name: 'Kurulum sihirbazı' }).click(); await sleep(1500); };
  const d = (p) => p.getByRole('dialog').filter({ hasText: 'Kurulum sihirbazı' }).last(); const yaz = async (p, e) => t.log(e + ': ' + (await d(p).innerText().catch(() => '(pencere yok)')).replace(/\s+/g, ' ').slice(0, 520));
  const kayit = async () => (await api.get(`/pos/setup/${branchId}`)); const ozet = async (e) => { const k = await kayit(); t.log(`   ${e} sürüm ${k.version} adım ${k.currentStep} bitti ${!!k.finishedAt} ` + k.steps.filter((x) => x.status !== 'OPEN').map((x) => x.key + ':' + x.status + (x.ready ? '' : '(hazır değil)')).join(' ')); };
  const p = await ac('panel'); await git(p); await yaz(p, 'ilk açılış'); await p.screenshot({ path: `${process.env.OUT}-zyx26-1.png` });
  const kaydet = (q = p) => d(q).getByRole('button', { name: 'Kaydet ve devam et' });
  const p2 = await ac('sekme2'); await git(p2);
  if (!(await d(p).getByRole('checkbox', { checked: true }).count())) await d(p).getByRole('checkbox', { name: 'Masa servisi' }).check(); await kaydet().dblclick(); await sleep(1500); await ozet('işletme kaydedildi'); await yaz(p, 'sonraki adım');
  await d(p2).getByRole('checkbox', { name: 'QR menü' }).click(); await kaydet(p2).click(); await sleep(2000); await yaz(p2, 'eski sekmede kaydet'); await ozet('çakışmadan sonra'); t.log('   seçim korundu mu ' + JSON.stringify(await d(p2).getByRole('checkbox').evaluateAll((x) => x.map((c) => c.checked)))); await kaydet(p2).click(); await sleep(1500); await ozet('ikinci kez kaydedince');
  await d(p).getByRole('button', { name: 'Kapat' }).click(); await git(p); await yaz(p, 'yeniden açınca');
  for (let i = 0; i < 9; i++) { const k = await kayit(); const st = k.steps.find((x) => x.key === k.currentStep); if (k.steps.filter((x) => x.relevant).every((x) => x.status !== 'OPEN')) break; const at = d(p).getByRole('button', { name: 'Atla', exact: true }); if (await kaydet().isEnabled()) await kaydet().click(); else if (await at.count()) await at.click(); else { t.log('TAKILDI ' + k.currentStep + ' ' + JSON.stringify(st)); break; } await sleep(1200); }
  await ozet('adımlar bitince'); await yaz(p, 'son'); const bit = d(p).getByRole('button', { name: 'Kurulumu tamamla' }); t.log('tamamla açık ' + await bit.isEnabled()); await bit.dblclick(); await sleep(1500); await ozet('tamamlandı'); await yaz(p, 'tamamlanınca'); await p.screenshot({ path: `${process.env.OUT}-zyx26-2.png` });
  await sql("UPDATE pos_tables SET archived_at=now() WHERE branch_id=$1", [branchId]); await git(p); await yaz(p, 'masalar silinmiş, yeniden açılış'); await d(p).getByRole('button', { name: 'Yeniden aç' }).click(); await sleep(1500); await ozet('yeniden açıldı'); await yaz(p, 'düzenleme');
  await d(p).getByRole('combobox', { name: /^Adım/ }).click(); await p.getByRole('option', { name: /Salon ve masalar/ }).click(); await sleep(500); await d(p).getByRole('button', { name: 'Ayarları düzenle' }).click(); await sleep(1500); t.log('ayarları düzenle → ' + p.url().split('/panel')[1] + ' | taslak düğmesi ' + await p.getByRole('button', { name: /Toplu masa/ }).count());
  await git(p, b2.id); await yaz(p, 'öteki şube');
  const tel = await ac('telefon', { contextOptions: { viewport: { width: 390, height: 844 } } }); await git(tel); await tel.screenshot({ path: `${process.env.OUT}-zyx26-tel.png` }); t.log('telefon taşma ' + await tel.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
