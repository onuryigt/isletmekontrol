import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sel, sleep, TEXT, until, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zn', title: 'Ödeme notu ve onayı: zorunlu not, çift tıklama, eski ayarlı kasa, Ödenmez, kesinti', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner); const biz = owner.businessId;
  const lead = await t.apiTerminal('Z-kasa', 'lead').catch((e) => (t.log('kasa ' + e.message), null)); await lead?.api.ensureDrawer();
  const yontem = async () => (await api.get(`/pos/payment-methods?businessId=${biz}`)).methods; let ms = await yontem();
  t.log('yöntemler ' + ms.map((m) => `${m.name}:${m.kind}:${m.fastPayment}`).join(' | '));
  const nakit = ms.find((m) => m.kind === 'CASH'); const kart = ms.find((m) => /Kredi/.test(m.name)) ?? ms.find((m) => m.kind === 'CARD'); let bos = ms.find((m) => m.kind === 'UNPAID') ?? await api.post('/pos/payment-methods', { businessId: biz, name: 'Ödenmez', kind: 'UNPAID' }).catch((e) => t.log('ödenmez ' + e.message));
  const yama = (m, b) => api.patch(`/pos/payment-methods/${m.id}`, b).catch((e) => t.log('yama ' + e.message));
  await yama(nakit, { noteMode: 'REQUIRED', notePresets: ['Bozuk para', 'Büyük para'] }); await yama(kart, { askConfirm: true, fastPayment: true });
  const { page: a, context } = await t.newDevice('A'); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const pic = (n) => a.screenshot({ path: `${process.env.OUT}-zn-${n}.png` });
  let pay = 0; a.on('request', (r) => { if (r.method() === 'POST' && /"PAY"/.test(r.postData() ?? '')) pay++; });
  await pair(a, terminal.code); await enterPin(a, s.staff.lead.name, s.staff.lead.pin); await goQuickSale(a);
  const odemeler = () => sql('SELECT kind, amount, status, note, offline FROM pos_ticket_payments WHERE account_id = $1 ORDER BY created_at', [owner.accountId]).catch((e) => e.message);
  const kapat = async () => { const y = a.getByRole('button', { name: 'Yeni satış' }); if (await y.count()) await y.first().click(); await sleep(700); };
  const ekle = async (u) => { await addItem(a, u); await until(() => noPendingLines(a), { message: 'ürün gitmedi' }); };
  const dlg = () => a.getByRole('dialog').last(); const yaz = async (e) => t.log(e + ' ' + JSON.stringify((await a.getByRole('dialog').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 260))));
  // 1 zorunlu not
  await ekle('Çay'); await a.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(1500);
  if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(2000); await yaz('kasa açıldı'); if (!(await a.getByRole('dialog', { name: /Nakit/ }).count())) { await a.getByRole('dialog').last().getByRole('button', { name: 'Kapat', exact: true }).last().click(); await sleep(600); await a.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(1200); } }
  await yaz('nakit penceresi'); await pic('nakit');
  const onay = dlg().getByRole('button', { name: /^Ödemeyi al/ }); t.log('notsuz onay açık mı ' + await onay.isEnabled()); await dlg().getByRole('button', { name: 'Bozuk para' }).click(); const p0 = pay; await onay.dblclick(); await sleep(2500); t.log('çift tıklama istek ' + (pay - p0) + ' ' + JSON.stringify(await odemeler())); await kapat();
  // 2 not taşınıyor mu
  await ekle('Su'); await a.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(900); t.log('ikinci adisyonda not ' + JSON.stringify(await dlg().getByRole('textbox', { name: /Ödeme notu/ }).first().inputValue())); await dlg().getByRole('button', { name: 'Büyük para' }).click(); await dlg().getByRole('button', { name: /^Ödemeyi al/ }).click(); await sleep(2000); await kapat();
  // 3 hızlı kart onayı
  await ekle('Kahve'); const kd = a.getByRole('button', { name: new RegExp('^' + kart.name + ' ile öde') }); t.log('hızlı kart ' + await kd.count()); if (await kd.count()) { const p1 = pay; await kd.first().click(); await sleep(1500); await yaz('kart onayı, istek ' + (pay - p1)); await pic('kart'); await dlg().getByRole('button', { name: /al|Devam|Onay/i }).last().click().catch(() => {}); await sleep(2500); await yaz('kart sonrası'); t.log(JSON.stringify(await odemeler())); await kapat(); }
  // 4 eski ayarlı kasa: kart notu sonradan zorunlu
  await ekle('Simit'); await yama(kart, { askConfirm: false, noteMode: 'REQUIRED', fastPayment: true }); if (await kd.count()) { await kd.first().click(); await sleep(1000); const d = dlg().getByRole('button', { name: /al|Devam|Onay/i }).last(); if (await a.getByRole('dialog').count()) await d.click().catch(() => {}); await sleep(2500); await yaz('eski ayarla kart'); await pic('eski'); const not = dlg().getByRole('textbox', { name: /Ödeme notu/ }).first(); if (await not.count()) { await not.fill('Slip 42'); await dlg().getByRole('button', { name: /al|Onay/i }).last().click(); await sleep(2500); } t.log(JSON.stringify(await odemeler())); await yaz('sonra'); await kapat(); }
  // 5 kesinti
  await ekle('Çay'); await waitOfflineReady(a, { requireIdb: false }); await context.setOffline(true); await waitConn(a, TEXT.offline, 8000); await a.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(900); const ku = dlg().getByRole('button', { name: /^Ödemeyi al/ }); t.log('kesikte notsuz ' + await ku.isEnabled()); await dlg().getByRole('textbox', { name: /Ödeme notu/ }).first().fill('Kesinti notu'); await ku.dblclick(); await sleep(1500); await pic('kesinti'); await kapat(); await context.setOffline(false); await waitQueueDrained(a).catch((e) => t.log('kuyruk ' + e.message)); await sleep(2000);
  t.log('son ödemeler ' + JSON.stringify(await odemeler()));
  await a.setViewportSize({ width: 390, height: 844 });
} };
