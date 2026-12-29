/**
 * Telefon siparişinden kurye parasına, gerçek sunucuyla: müşteri kaydı →
 * kapıda nakit, kapıda kart ve teslim edilemeyen üç paket → kuryenin kendi
 * telefonundan teslim → kurye parası devredilmeden gün kapanmaz → devir →
 * gün sonu. Kuryedeki para kasaya bir kez ve kuruşu kuruşuna girer.
 *
 * Kendi hesabını açar: gün kapanınca o şubede satış yapılamaz.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { enterPin, pair, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

const TL = 100;

/** Adisyon iptalini onaylayan ve kurye parasını teslim alan şube müdürü. */
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { name: 'Mine Müdür', pin: '8642' };
}

export default {
  name: 'm',
  title: 'Paket servis: telefon siparişi → kurye → kapıda nakit ve kart → kurye devri → gün sonu',
  timeoutMs: 240_000,
  async run(t) {
    const { owner, staff, terminals: [till, phone] } = await seed();
    const api = ownerApi(owner);
    const manager = await addManager(api, owner.branchId);
    const { branch } = await api.get(`/pos/delivery/${owner.branchId}`);
    await api.post(`/pos/delivery/${owner.branchId}/settings`, { ...branch, assign: true, couriers: [staff.waiter.membershipId] });

    const { page } = await t.newDevice('Kasa');
    await pair(page, till.code);
    await enterPin(page, manager.name, manager.pin);
    const dialog = page.getByRole('dialog').last();
    const drawer = async () => {
      await page.getByRole('button', { name: 'Diğer işlemler' }).click();
      await page.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click();
    };
    await drawer();
    await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000);

    // Kurye vardiyasını kendi telefonundan açar.
    const { page: courier } = await t.newDevice('Kurye');
    await courier.setViewportSize({ width: 390, height: 844 });
    await pair(courier, phone.code);
    await enterPin(courier, staff.waiter.name, staff.waiter.pin);
    await courier.goto('/m/kurye');
    await courier.getByRole('button', { name: 'Vardiya aç' }).click();
    await visible(courier.getByRole('button', { name: 'Nakdi devret ve kapat' }), 10_000);

    const state = async (id) => (await sql('SELECT status, collected FROM pos_deliveries WHERE id = $1', [id]))[0];
    const reaches = (id, status) => until(async () => (await state(id)).status === status, { message: `paket ${status} olmadı` });
    await page.goto('/satis/paket');
    /** Siparişi yazar ve paketi yola çıkarır. */
    const order = async (products, pay, isNew) => {
      await page.getByRole('button', { name: /telefon siparişi/i }).click();
      if (isNew) {
        await page.getByRole('button', { name: 'Yeni müşteri' }).click();
        for (const [label, value] of [['Ad', 'Ayşe Yılmaz'], ['Telefon', '05321112233'], ['Adres', 'Gül Sok. 5']]) await page.getByLabel(label, { exact: true }).fill(value);
        await page.getByRole('button', { name: 'Kaydet' }).click();
      } else {
        await page.getByLabel('Müşteri ara').first().fill('05321112233');
        await page.getByRole('button', { name: 'Ara', exact: true }).click();
      }
      await page.getByRole('button', { name: 'Bu adrese gönder' }).click();
      for (const name of products) await page.locator('.dispatch-products button', { hasText: name }).click();
      await page.getByLabel('Ödeme').selectOption({ label: pay });
      const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/pos/terminal/delivery/orders'));
      await page.getByRole('button', { name: /^Siparişi aç/ }).click();
      const { id } = await (await saved).json();
      for (const name of ['Onayla', 'Hazır', /^Kurye çağır/, 'Kuryeye teslim et']) await page.locator('.delivery-detail').getByRole('button', { name }).click();
      await reaches(id, 'HANDOVER');
      return id;
    };
    const cash = await order(['Tost', 'Tost', 'Çay'], 'Kapıda nakit', true);
    const card = await order(['Kahve'], 'Kapıda kart');
    const failed = await order(['Simit'], 'Kapıda nakit');
    t.log('üç paket yolda: ₺200 nakit, ₺60 kart, ₺25 nakit');

    /** İlk istek sunucuda işlenir, yanıtı cihaza ulaşmaz. */
    const loseFirstReply = async (target, url) => {
      const seen = { count: 0 };
      await target.route(url, async (route) => {
        if (seen.count++) return route.continue();
        await route.fetch();
        return route.abort('connectionreset');
      });
      return seen;
    };
    const pack = (number) => courier.getByRole('article').filter({ has: courier.getByRole('heading', { name: new RegExp(`^#${number} `) }) });
    await courier.reload();
    await visible(courier.getByText('Yolda · 3'), 10_000);

    // Nakit teslimin yanıtı kaybolur, kurye yeniden dokunur: para bir kez yazılır.
    const delivers = await loseFirstReply(courier, `**/delivery/orders/${cash}`);
    const delivered = pack(1).getByRole('button', { name: 'Teslim edildi' });
    await delivered.click();
    await until(() => delivers.count === 1 && delivered.isEnabled(), { message: 'kayıp yanıttan sonra düğme açılmadı' });
    await reaches(cash, 'DELIVERED');
    await delivered.click();
    await until(() => delivers.count === 2, { message: 'ikinci dokunuş sunucuya gitmedi' });
    await delivered.waitFor({ state: 'detached', timeout: 10_000 });
    await pack(2).getByRole('button', { name: 'Teslim edildi' }).click();
    await reaches(card, 'DELIVERED');

    // Müşteri vazgeçti: adisyon iptalini müdür kendi PIN'iyle onaylar.
    await pack(3).getByText('İptal ve ret nedeni').click();
    await pack(3).getByRole('combobox').selectOption('Müşteri vazgeçti');
    await pack(3).getByRole('button', { name: 'Teslim başarısız' }).click();
    const approval = courier.getByRole('dialog', { name: 'Yönetici onayı' });
    await visible(approval.getByText(manager.name), 10_000);
    await courier.keyboard.type(manager.pin, { delay: 40 });
    await courier.keyboard.press('Enter');
    await reaches(failed, 'FAILED');
    await visible(courier.getByText('0 aktif · bugün 2 paket · ₺200,00 nakit'), 10_000, 'kuryenin üstündeki ₺200');
    assert.deepEqual(await Promise.all([cash, card, failed].map(state)), [
      { status: 'DELIVERED', collected: true }, { status: 'DELIVERED', collected: true }, { status: 'FAILED', collected: false },
    ]);
    t.log('teslim: ₺200 nakit bir kez, ₺60 kart; ₺25 teslim edilemedi');

    // Para kuryedeyken gün kapanmaz.
    const dayEnd = async () => {
      await page.goto('/satis');
      await drawer();
      await dialog.getByRole('tab', { name: 'Gün sonu' }).click();
    };
    const close = dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' });
    await dayEnd();
    await visible(dialog.getByText('Kurye nakdi bekliyor · 1'), 10_000);
    assert.equal(await close.isEnabled(), false, 'para kuryedeyken gün sonu açık');

    // Müdür parayı teslim alır, bu yanıt da kaybolur: ekran devri görür, ikinci kez istemez.
    await page.goto('/satis/paket');
    await page.getByRole('button', { name: 'Kurye hesabı' }).click();
    await page.getByRole('button', { name: 'Nakdi devret ve kapat' }).click();
    await visible(dialog.getByText('Devredilecek nakit · ₺200,00'), 5_000);
    const handovers = await loseFirstReply(page, '**/delivery/shift/close');
    await dialog.getByRole('button', { name: 'Devri onayla' }).click();
    await visible(page.getByText(/İşlemi tekrarlamadan önce vardiyayı kontrol edin/), 10_000);
    await visible(page.getByRole('button', { name: 'Vardiya aç' }), 10_000, 'kapanmış vardiya');
    assert.equal(handovers.count, 1, 'devir isteği kendiliğinden yinelendi');
    const shifts = await sql('SELECT cash, closed_at IS NOT NULL AS closed FROM pos_courier_shifts WHERE branch_id = $1', [owner.branchId]);
    assert.deepEqual(shifts, [{ cash: 200 * TL, closed: true }]);
    t.log('kurye ₺200 devretti');

    // Sayım: 500 açılış + 200 kurye = 700
    await dayEnd();
    await visible(dialog.getByText('Kurye nakdi bekliyor · 0'), 10_000);
    for (const [note, count] of [['₺200,00', 3], ['₺100,00', 1]]) await dialog.getByLabel(`${note} × adet`).fill(String(count));
    await dialog.getByLabel('Kart (₺)').fill('60');
    await dialog.getByLabel('Kasada bırakılan (₺)').fill('500');
    await close.click();
    await page.getByRole('button', { name: 'Günü kapat' }).click();
    for (const text of [
      'Toplam fark ₺0,00', 'Nakit · Sayılan ₺700,00 · Beklenen ₺700,00 · Fark ₺0,00', 'Kart · Sayılan ₺60,00 · Beklenen ₺60,00 · Fark ₺0,00', /Kurye nakdi ₺200,00/,
    ]) await visible(page.getByText(text), 20_000);

    const closes = await sql('SELECT business_date::text AS day, total, receipt_count, cash_total, card_total FROM pos_day_closes WHERE branch_id = $1', [owner.branchId]);
    assert.equal(closes.length, 1, 'tek gün sonu kaydı');
    const { day, ...totals } = closes[0];
    assert.deepEqual(totals, { total: 260 * TL, receipt_count: 2, cash_total: 200 * TL, card_total: 60 * TL });
    const { gross, returns, net, receipts } = (await api.get(`/sales/summary?from=${day}&to=${day}&branchId=${owner.branchId}`)).totals;
    assert.deepEqual({ gross, returns, net, receipts }, { gross: 260 * TL, returns: 0, net: 260 * TL, receipts: 2 }, 'panel satış raporu');
    t.log('gün kapandı: kasa ₺700, kart ₺60, fark ₺0; panel raporu ₺260');
  },
};
