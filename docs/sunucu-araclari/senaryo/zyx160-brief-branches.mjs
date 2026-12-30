/** #656: günlük özete öteki şubeler, zamanlanmış gönderim, zilde ve bildirimlerde görünüş; yapay zekâ ve yazıcı sayfaları. EN=390 */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { seed, PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx160', title: 'Çok şubeli özet', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const O = process.env.OUT; const EN = +(process.env.EN ?? 1366);
  for (const m of ['AI', 'STOCK', 'FINANCE']) await api.put('/modules/' + m, { enabled: true });
  const ek = []; for (const name of ['Sahil', 'Çarşı', 'İstasyon']) ek.push(await api.post('/branches', { businessId: s.owner.businessId, name }));
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: EN, height: 850 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400) t.log(r.status() + ' ' + r.request().method() + ' ' + new URL(r.url()).pathname); });
  const tasma = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const kapat = async () => { for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /^(Sonra|Geç)$/ }).first().click({ timeout: 700 }).catch(() => {}); };
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await p.goto('/panel/yapay-zeka?sekme=bildirimler'); await sleep(3500); await kapat();
  const kutu = p.getByRole('combobox', { name: 'Özete eklenecek diğer şubeler' }); t.log('şube seçmeden kutu: ' + await kutu.count());
  if (!(await kutu.count())) { await p.getByRole('combobox', { name: /^Şube/ }).first().click(); t.log('şubeler: ' + (await p.getByRole('option').allInnerTexts()).join('|')); await p.getByRole('option').first().click(); await sleep(500); }
  for (const n of ['Sahil', 'Çarşı', 'İstasyon']) { await kutu.click(); await kutu.pressSequentially(n); await sleep(500); const o = p.getByRole('option'); t.log(n + ' seçenekleri: ' + (await o.allInnerTexts()).join('|')); if (await o.count()) await o.first().click(); else await p.screenshot({ path: `${O}-zyx160-hata.png`, fullPage: true }); await sleep(200); }
  await p.keyboard.press('Escape'); await kutu.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${O}-zyx160-${EN}-1.png`, fullPage: true }); t.log('taşma ' + await tasma());
  t.log('düğmeler: ' + (await p.getByRole('main').last().getByRole('button').allInnerTexts()).filter(Boolean).join('|').slice(0, 400));
  await p.getByRole('button', { name: /^(Kaydet|Özeti etkinleştir|Özeti aç|Değişiklikleri kaydet)/ }).first().dblclick(); await sleep(2500); t.log('durum: ' + (await p.getByRole('status').allInnerTexts()).concat(await p.getByRole('alert').allInnerTexts()).join(' / ').slice(0, 300));
  const pref = await api.get('/notifications/preferences'); t.log('sunucu: ' + JSON.stringify({ ...pref.assistantBrief, moreBranchIds: pref.assistantBrief.moreBranchIds?.length, eksik: pref.assistantBriefMissing }));
  await sql(`update notification_preferences set assistant_brief_hour=0, assistant_brief_next_at=now()-interval '1 minute' where assistant_brief_branch_id is not null and account_id='${s.owner.accountId}'`);
  for (let i = 0; i < 16; i++) { const r = await sql(`select title, body, array_length(scope_branch_ids,1) n from notifications where account_id='${s.owner.accountId}' and kind like '%BRIEF%'`); if (r.length) { t.log('bildirim ' + JSON.stringify(r)); break; } await sleep(5000); }
  await p.goto('/panel/bildirimler'); await sleep(3000); await p.screenshot({ path: `${O}-zyx160-${EN}-2.png` }); t.log('bildirimler taşma ' + await tasma());
  await p.goto('/panel/yapay-zeka?sekme=ayarlar'); await sleep(3000); await p.screenshot({ path: `${O}-zyx160-${EN}-3.png`, fullPage: true }); t.log('ayarlar taşma ' + await tasma());
  await p.goto('/panel/yapay-zeka'); await sleep(2500); await p.screenshot({ path: `${O}-zyx160-${EN}-4.png` }); t.log('sohbet taşma ' + await tasma());
  await p.goto('/panel/satis-ekrani/yazicilar'); await sleep(3000); await p.screenshot({ path: `${O}-zyx160-${EN}-5.png`, fullPage: true }); t.log('yazıcılar taşma ' + await tasma());
} };
