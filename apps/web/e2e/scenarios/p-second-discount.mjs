/**
 * Rol sınırı %10 olan kasiyer: ilk %10 onaysız, üstüne ikinci %10 toplamı
 * sınırı aştığı için müdür onayı ister. Küçük parçalarla sınır aşılamaz.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, until, visible } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';

async function member(api, branchId, fullName, pin, roleId) {
  const invite = await api.post('/invitations', { email: `e2e-${pin}.${Date.now()}@ornek.test`, roleId, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin });
  return { name: fullName, pin };
}

export default {
  name: 'p',
  title: 'İkinci indirim: rol sınırı toplamla tartılır, aşınca müdür onayı ister; izinli oran sınırı aşılamaz',
  timeoutMs: 120_000,
  async run(t) {
    const { owner } = await seed();
    const { businessId, branchId } = owner;
    const api = ownerApi(owner);
    const role = await api.post('/roles', {
      name: 'İndirimli kasiyer',
      permissions: ['BUSINESS_VIEW', 'BRANCH_VIEW', 'POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_DISCOUNT'].map((permission) => ({ permission, scope: 'BRANCH' })),
    });
    await api.put('/pos/ops/limits', { businessId, limits: [{ roleId: role.id, maxDiscountPercent: 10 }] });
    await api.put('/pos/ops/policy', {
      businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'],
      allowedDiscountRates: [10, 20], onlyDefinedDiscounts: false,
    });
    const manager = await member(api, branchId, 'Mine Müdür', '8642', (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü').id);
    const cashier = await member(api, branchId, 'Kaan Kasiyer', '6420', role.id);

    const { page } = await t.newDevice('Kasa');
    await pair(page, (await newTerminal(owner, 'Kasa')).code);
    await enterPin(page, cashier.name, cashier.pin);
    const total = async () => (await sql('SELECT total FROM pos_tickets WHERE branch_id = $1', [branchId]))[0].total;
    const dialog = page.getByRole('dialog').last();
    const discount = async (action, rate) => {
      // Kapanmakta olan önceki pencere açılmış sayılmasın.
      await until(async () => !(await page.getByRole('dialog').count()), { message: 'önceki pencere kapanmadı' });
      const item = dialog.locator('button', { hasText: action });
      await until(async () => (await item.count()) || (await page.keyboard.press('F6'), false), { message: 'adisyon işlemleri açılmadı' });
      await item.click();
      await dialog.locator('button', { hasText: new RegExp(`^%${rate}$`) }).click();
      await dialog.getByRole('radio', { name: 'Sadık müşteri' }).click();
      await dialog.locator('button', { hasText: /^İndirim uygula/ }).click();
    };

    await openTable(page, 'Masa 1');
    await addItem(page, 'Tost');
    await addItem(page, 'Su');
    await until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });
    assert.equal(await total(), 10_000);

    await discount('Adisyon indirimi', 10);
    await until(async () => await total() === 9_000, { message: 'ilk %10 uygulanmadı' });
    t.log('ilk %10 onaysız: ₺90');

    await discount('Ek indirim', 10);
    const approval = page.getByRole('dialog', { name: 'Yönetici onayı' });
    await visible(approval.getByText(manager.name), 10_000, 'ikinci indirim müdür onayı ister');
    await visible(approval.getByText('Rol limiti: indirim en çok %10.'), 5_000, 'onay sebebi');
    assert.equal(await total(), 9_000, 'onaydan önce tutar değişmez');
    await page.keyboard.type(manager.pin, { delay: 40 });
    await page.getByRole('button', { name: 'Onayla', exact: true }).click();
    await until(async () => await total() === 8_100, { message: 'ikinci %10 uygulanmadı' });
    t.log('ikinci %10 müdür onayıyla: ₺81');

    // En yüksek izinli oran %20: üçüncü %10 toplamı %27,1 yapar, müdür de geçemez.
    await discount('Ek indirim', 10);
    await visible(dialog.getByText('İndirimlerin toplamı izin verilen en yüksek oranı (%20) aşıyor.'), 10_000, 'oran sınırı uyarısı');
    assert.equal(await total(), 8_100, 'izinli oranı aşan indirim uygulanmaz');
    t.log('üçüncü %10 geri çevrildi: izinli en yüksek oran %20');
  },
};
