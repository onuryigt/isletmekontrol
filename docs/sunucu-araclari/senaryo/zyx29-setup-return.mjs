/** Kurulum: bozulan adıma tek dokunuşla git, ayarı düzenle, aynı adıma dön. */
import { sql } from '../lib/db.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
import { ownerApi } from '../lib/http.mjs';
export default { name: 'zyx29', title: 'Kurulumda eksik adıma dönüş', timeoutMs: 180_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner);
  await api.put(`/pos/setup/${branchId}/steps/BUSINESS`, { version: 0, services: ['tables'] }); await api.put(`/pos/setup/${branchId}/steps/TABLES`, { version: 1 }); await sql('UPDATE pos_tables SET archived_at=now() WHERE branch_id=$1', [branchId]);
  const { page: p } = await t.newDevice('panel'); p.setDefaultTimeout(12000); await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/satis-ekrani/kurulum?isletme=${businessId}&sube=${branchId}`); await sleep(3000); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {});
  const d = p.getByRole('dialog').last(); const yaz = async (e) => t.log(e + ': ' + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 300)); await p.getByRole('button', { name: 'Kurulum sihirbazı' }).click(); await sleep(1200); await yaz('açılış');
  await d.getByRole('button', { name: 'Salon ve masalar' }).click(); await sleep(400); await yaz('uyarıya dokununca'); await d.getByRole('button', { name: 'Ayarları düzenle' }).click(); await sleep(1200); await p.screenshot({ path: `${process.env.OUT}-zyx29.png` });
  await sql('UPDATE pos_tables SET archived_at=NULL WHERE branch_id=$1', [branchId]); await p.reload(); await sleep(3000); await p.getByRole('button', { name: 'Kuruluma devam et' }).click(); await sleep(1200); await yaz('dönünce'); await d.getByRole('button', { name: 'Kapat' }).click(); t.log('kapatınca düğme ' + await p.getByRole('button', { name: 'Kurulum sihirbazı' }).count());
} };
