import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zs', title: 'Panel rezervasyonu yavaş bağlantıda: gün, numara, kişi ve saat değişirken eski bilgiyle işlem yapılamaz', timeoutMs: 280_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); await api.put('/modules/RESERVATION', { enabled: true });
  const { page: p } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const gun = (n) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + n * 86400_000));
  const book = (name, day, extra = {}) => api.post(`/pos/reservations/${owner.branchId}`, { clientRequestId: randomUUID(), name, partySize: 2, day, time: '19:00', tableIds: [], ...extra });
  await book('Yarınki', gun(1)); await book('Öbürgünkü', gun(2)); await book('Tanınan', gun(5), { phone: '05321112233' }); const eng = await book('Engelli', gun(6), { phone: '05324445566' });
  await api.put(`/pos/reservations/${owner.branchId}/guests/${eng.guest.id}`, { block: 'gelmiyor' });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1200);
  await p.goto(`/panel/satis-ekrani/rezervasyonlar?isletme=${owner.businessId}&sube=${owner.branchId}`); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 4000 }).catch(() => {});
  const sonraki = p.getByRole('button', { name: 'Sonraki gün' }); await sonraki.click(); await visible(p.getByRole('group', { name: /Yarınki/ }), 8000);
  const yazilan = []; let gecik = 2500;
  await p.route(/\/pos\/reservations\//, async (r) => { const q = r.request(); const yol = new URL(q.url()).pathname; if (q.method() !== 'GET' && !/suggest|lookup/.test(yol)) yazilan.push(q.postDataJSON()); else await sleep(gecik); await r.continue().catch(() => {}); });
  await sonraki.click(); await sleep(300); t.log('gün geçişi: eski kayıt ' + await p.getByRole('group', { name: /Yarınki/ }).count() + ', iptal ' + await p.getByRole('button', { name: 'İptal et' }).count() + ', gün ' + await p.locator('input[type=date]').first().inputValue());
  await sonraki.click(); await p.getByRole('button', { name: 'Önceki gün' }).click(); await visible(p.getByRole('group', { name: /Öbürgünkü/ }), 12_000); assert.equal(await p.getByRole('group', { name: /Yarınki/ }).count(), 0);
  const f = p.getByRole('dialog'); const tel = f.getByLabel('Telefon'); const ad = f.getByLabel(/Misafirin adı/); const kaydet = f.getByRole('button', { name: 'Kaydet' }); const kisi = f.getByLabel('Kişi sayısı');
  await p.getByRole('button', { name: 'Rezervasyon al' }).click(); t.log('açılışta kaydet kapalı ' + await kaydet.isDisabled());
  await tel.fill('05321112233'); await sleep(1500); await tel.fill('05329998877'); await sleep(5000); t.log('numara değişti: ad "' + await ad.inputValue() + '", uyarı ' + JSON.stringify(await f.getByRole('alert').allInnerTexts()));
  await tel.fill('05321112233'); await sleep(4500); t.log('tanınan: ad "' + await ad.inputValue() + '"'); await tel.fill('05324445566'); t.log('hemen sonra: ad "' + await ad.inputValue() + '"'); await sleep(4500); t.log('engelli: ad "' + await ad.inputValue() + '" kaydet açık ' + !(await kaydet.isDisabled()));
  await kaydet.click(); const yine = f.getByRole('button', { name: 'Yine de al' }); await visible(yine, 8000); await sleep(3200);
  await kisi.fill('9'); t.log('kişi değişti: kaydet kapalı ' + await kaydet.isDisabled() + ', yine de al kapalı ' + await yine.isDisabled()); await yine.click({ force: true, timeout: 800 }).catch(() => {}); await kisi.press('Enter'); await sleep(200); t.log('yazılan ' + yazilan.length);
  await sleep(3800); t.log('öneri geldi: seçili ' + JSON.stringify(await f.locator('button[aria-pressed=true]').allInnerTexts())); await f.getByLabel('Saat').fill('23:30'); t.log('saat değişti: yine de al kapalı ' + await yine.isDisabled()); await sleep(4000);
  await tel.fill('05320001122'); t.log('numara değişti: yine de al ' + await yine.count()); await ad.fill('Yeni kişi'); await sleep(4000); await kaydet.click(); await sleep(1500);
  t.log('istekler ' + JSON.stringify(yazilan.map((x) => [x.name, x.phone, x.partySize, x.time, x.tableIds?.length, x.acceptBlocked ?? null])));
  // İlk öneri gelmeden basılan düğme: bekleyen misafir masasız onaylanmamalı.
  await api.post(`/pos/reservations/${owner.branchId}`, { clientRequestId: randomUUID(), name: 'Bekleyen', partySize: 2, status: 'WAITING' });
  await p.reload(); const satir = p.getByRole('group', { name: /Bekleyen/ }); await visible(satir, 15_000); yazilan.length = 0;
  await satir.getByRole('button', { name: 'Masa ver' }).click(); const ver = f.getByRole('button', { name: 'Masayı ver' }); const kapali = await ver.isDisabled(); await p.screenshot({ path: `${process.env.OUT}-zs-ilk.png` });
  if (!kapali) await ver.click(); await sleep(6000);
  t.log('ilk öneriden önce: düğme kapalı ' + kapali + ', istek ' + JSON.stringify(yazilan.map((x) => x.tableIds ?? 'masasız')) + ', kayıt ' + JSON.stringify(await sql('SELECT r.status, (SELECT count(*)::int FROM pos_reservation_tables k WHERE k.reservation_id = r.id) AS masa FROM pos_reservations r WHERE r.account_id = $1 AND r.name = $2', [owner.accountId, 'Bekleyen'])));
  if (kapali) { await ver.click(); await sleep(1500); }
  assert.equal((await sql('SELECT count(*)::int AS n FROM pos_reservation_tables k JOIN pos_reservations r ON r.id = k.reservation_id WHERE r.account_id = $1 AND r.name = $2', [owner.accountId, 'Bekleyen']))[0].n, 1, 'bekleyen misafir masasız onaylandı');
} };
