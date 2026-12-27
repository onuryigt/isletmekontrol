/**
 * Yetkisi olmayan kasiyer iki kalemi birden iptal eder ve zayi yazar: müdür
 * PIN'i her işlem için bir kez istenir, onaydan önce hiçbir şey değişmez,
 * ödenmiş kalem seçilemez.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, until, visible } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';

const TL = 100;

/** Onaylayan şube müdürü. */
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
  name: 'o',
  title: 'Yetkisiz kasiyer: toplu iptal ve zayi tek müdür onayıyla; ödenmiş kalem seçilemez',
  timeoutMs: 120_000,
  async run(t) {
    const { owner, staff } = await seed();
    const api = ownerApi(owner);
    const manager = await addManager(api, owner.branchId);
    // Kural olmasa yetkisiz kişiye işlem hiç gösterilmez.
    await api.put('/pos/ops/rules', { businessId: owner.businessId, rules: ['LINE_VOID', 'WASTE'].map((action) => ({ action, enabled: true, threshold: 0 })) });
    const { page } = await t.newDevice('Kasa');
    await pair(page, (await newTerminal(owner, 'Kasa')).code);
    await enterPin(page, staff.lead.name, staff.lead.pin);
    const ticket = async () => (await sql('SELECT id, total, paid_total FROM pos_tickets WHERE branch_id = $1', [owner.branchId]))[0];
    const approvals = async () => (await sql('SELECT count(*)::int AS n FROM pos_approvals WHERE branch_id = $1', [owner.branchId]))[0].n;
    const dialog = page.getByRole('dialog').last();
    const openBulk = async () => {
      // Kapanmakta olan önceki pencere açılmış sayılmasın.
      await until(async () => !(await page.getByRole('dialog').count()), { message: 'önceki pencere kapanmadı' });
      // Adisyon yeni açılırken F6 bir an etkisizdir.
      const bulk = dialog.locator('button', { hasText: 'Toplu işlem' });
      await until(async () => (await bulk.count()) || (await page.keyboard.press('F6'), false), { message: 'adisyon işlemleri açılmadı' });
      await bulk.click();
    };
    const choose = async (names) => {
      await openBulk();
      for (const name of names) await dialog.getByLabel(new RegExp(`^1 × ${name}`)).check();
    };

    await openTable(page, 'Masa 1');
    for (const name of ['Tost', 'Kahve', 'Su', 'Çay', 'Simit']) await addItem(page, name);
    await until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });
    assert.equal((await ticket()).total, 205 * TL);
    // Gönderilmemiş kalemi ekleyen onaysız çıkarabilir; onay gönderilenden sonra başlar.
    await page.locator('button', { hasText: /^Gönder/ }).click();
    await until(async () => (await sql('SELECT count(*)::int AS n FROM pos_ticket_lines WHERE ticket_id = $1 AND sent_at IS NULL', [(await ticket()).id]))[0].n === 0, { message: 'kalemler gönderilmedi' });
    await openTable(page, 'Masa 1');
    await visible(page.getByText('Geçmiş · 5'), 10_000, 'gönderilen kalemler');

    for (const [names, action, confirm, left] of [
      [['Tost', 'Kahve'], 'İptal et', /^İptal et ·/, 55],
      [['Su', 'Çay'], 'Zayi olarak düş', /^Zayi olarak düş ·/, 25],
    ]) {
      const before = await approvals();
      const { total } = await ticket();
      await choose(names);
      await dialog.getByRole('button', { name: action }).click();
      await dialog.getByRole('radio').first().click();
      await dialog.getByRole('button', { name: confirm }).click();
      const approval = page.getByRole('dialog', { name: 'Yönetici onayı' });
      await visible(approval.getByText(manager.name), 10_000, 'müdür onayı istenir');
      assert.equal((await ticket()).total, total, 'onaydan önce tutar değişmez');
      await page.keyboard.type(manager.pin, { delay: 40 });
      await page.getByRole('button', { name: 'Onayla', exact: true }).click();
      await until(async () => (await ticket()).total === left * TL, { message: `${action} uygulanmadı` });
      assert.equal(await approvals() - before, 1, 'iki kaleme tek onay');
      t.log(`${names.join(' + ')}: ${action}, tek onay, kalan ₺${left}`);
    }

    // Simit başka kasada ödenir; bu kasada satır seçilemez olur.
    for (const name of ['Tost', 'Kahve']) await addItem(page, name);
    await until(() => noPendingLines(page), { message: 'yeni kalemler gönderilmedi' });
    const { id } = await ticket();
    const { deviceToken } = await call('POST', '/pos/terminal/pair', { body: { code: (await newTerminal(owner, 'Kasa 2')).code }, expect: 200 });
    const second = terminalApi(deviceToken, await terminalApi(deviceToken).login(staff.lead.membershipId, staff.lead.pin));
    await second.ensureDrawer();
    const { lines } = await second.get(`/pos/tickets/${id}`);
    const cash = (await api.get(`/pos/payment-methods?businessId=${owner.businessId}`)).methods.find((m) => m.kind === 'CASH');
    await second.cmd(id, { type: 'PAY', paymentMethodId: cash.id, mode: 'ITEMS', lines: [{ lineId: lines.find((l) => l.name === 'Simit' && !l.removedAt).id, quantity: 1 }] });
    await openBulk();
    await visible(dialog.getByLabel(/^1 × Simit .*Ödeme var/), 15_000, 'ödenen kalem işaretli');
    assert.ok(await dialog.getByLabel(/^1 × Simit/).isDisabled(), 'ödenen kalem seçilemez');
    assert.ok(await dialog.getByLabel(/^1 × Tost/).isEnabled());
    t.log('ödenen simit toplu işlemde seçilemiyor');
  },
};
