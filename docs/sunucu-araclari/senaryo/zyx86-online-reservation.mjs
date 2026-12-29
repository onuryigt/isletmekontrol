/** Misafirin internet rezervasyonu: iki kişi aynı saate, masasız onay, gerçek sayfa (#606). */
import { randomUUID } from 'node:crypto';
import { call, ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx86', title: 'İnternetten rezervasyon', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId } = s.owner; const O = process.env.OUT;
  await api.put('/modules/RESERVATION', { enabled: true });
  const R = '/pos/reservations/' + branchId;
  const set = await api.put(R + '/page', { enabled: true, stepMinutes: 60, noticeMinutes: 60, daysAhead: 30, maxParty: 6, durationMinutes: 120, lastMinutes: 60, phone: '0212 555 00 00', note: 'Çocuk sandalyesi var', version: 0 });
  const token = set.url.split('/').pop(); t.log('masa sayısı ' + set.tables + ' adres ' + set.url.slice(0, 50));
  // Tek masa kalsın
  const masa = await sql('SELECT t.id,t.name,t.seats FROM pos_tables t WHERE t.branch_id=$1 AND t.archived_at IS NULL ORDER BY t.name', [branchId]);
  await sql('UPDATE pos_tables SET archived_at=now() WHERE branch_id=$1 AND id<>$2', [branchId, masa[0].id]);
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10); const P = '/public/rezervasyon/';
  const slots = async (n = 2) => (await call('GET', `${P}${token}/slots?day=${day}&partySize=${n}`, {})).times;
  const ask = (name, phone, time = '19:00') => call('POST', P + token, { body: { clientRequestId: randomUUID(), day, time, partySize: 2, name, phone } }).then((r) => r.status + ' ' + r.ref, (e) => 'HATA ' + e.message.slice(0, 160));
  t.log('tek masa ' + masa[0].seats + ' kişilik; saatler ' + (await slots()).join(','));
  const iki = await Promise.all([ask('Ayşe Bir', '0532 700 00 01'), ask('Barış İki', '0532 700 00 02')]); t.log('aynı anda iki istek: ' + iki.map((x) => x.slice(0, 40)).join(' | '));
  const list = async () => (await api.get(`${R}?day=${day}`)); let l = await list(); const bul = (n) => [...l.requests, ...(l.reservations ?? [])].find((x) => x.name === n);
  t.log('liste anahtarları ' + Object.keys(l).join(','));
  const onay = (n, tableIds) => api.post(`${R}/${bul(n).id}/confirm`, { clientRequestId: randomUUID(), version: bul(n).version, ...(tableIds ? { tableIds } : {}) }).then((r) => r.status + ' masa:' + JSON.stringify((r.tables ?? []).map((x) => x.name)), (e) => 'HATA ' + e.message.slice(0, 200));
  if (process.env.MASALI === '1') { t.log('masalı 1 ' + await onay('Ayşe Bir', [masa[0].id])); t.log('masalı 2 ' + await onay('Barış İki', [masa[0].id])); }
  else { t.log('masasız 1 ' + await onay('Ayşe Bir')); t.log('saatler (1 masasız onaydan sonra) ' + (await slots()).join(',')); t.log('masasız 2 ' + await onay('Barış İki')); }
  t.log('saatler (onaylardan sonra) ' + (await slots()).join(',')); t.log('yeni istek ' + (await ask('Can Üç', '0532 700 00 03')).slice(0, 90));
  // Gerçek sayfa
  const { page: p } = await t.newDevice('misafir', { contextOptions: { viewport: { width: 390, height: 844 } } }); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) t.log(r.status() + ' ' + r.url().split('/api')[1].slice(0, 60)); });
  await p.goto('/rezervasyon/' + token); await sleep(2500); await p.getByLabel('Gün').fill(day); await sleep(1500); await p.screenshot({ path: `${O}-zyx86-form.png`, fullPage: true });
  t.log('sayfa ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 700));
  const saat = p.getByRole('group', { name: 'Boş saatler' }).getByRole('button'); await saat.last().click(); await p.getByLabel(/Adınız/).fill('Deniz Misafir'); await p.getByLabel(/Cep/).fill('0532 700 00 09');
  await p.getByRole('button', { name: 'Rezervasyon iste' }).dblclick(); await sleep(2500); await p.screenshot({ path: `${O}-zyx86-istek.png`, fullPage: true }); t.log('istek ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  t.log('Deniz kayıt sayısı ' + (await sql("SELECT count(*)::int n FROM pos_reservations WHERE branch_id=$1 AND name='Deniz Misafir'", [branchId]))[0].n);
  await p.getByRole('button', { name: 'Rezervasyonu iptal et' }).click(); await p.getByRole('button', { name: 'Evet, iptal et' }).click(); await sleep(1500); t.log('iptal ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260));
} };
