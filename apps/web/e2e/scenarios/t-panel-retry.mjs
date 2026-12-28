/**
 * Panelde yanıtı kaybolan gider: sunucu kaydı yazar, yanıt tarayıcıya ulaşmaz.
 * Kişi aynı formda yeniden kaydedince ikinci gider açılmaz; tutarı değiştirip
 * kaydederse ilk kayıt durur ve form bunu söyler.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

export default {
  name: 't',
  title: 'Panelde gider kaydının yanıtı kaybolur: yeniden kaydetmek ikinci gideri açmaz',
  timeoutMs: 150_000,
  async run(t) {
    const { owner } = await seed();
    const api = ownerApi(owner);
    await api.put('/modules/FINANCE', { enabled: true });
    const { page, context } = await t.newDevice('Panel');
    await page.goto('/giris');
    await page.getByLabel(/E-posta/).fill(owner.email);
    await page.getByLabel(/^Parola/).first().fill(PASSWORD);
    await page.getByRole('button', { name: /Giriş yap/ }).click();
    await page.waitForURL(/\/panel/);
    await page.goto('/panel/finans/giderler');

    // İlk açılıştaki tur kutusu düğmeleri örter.
    const tour = page.getByRole('button', { name: 'Sonra', exact: true });
    await tour.click({ timeout: 5_000 }).catch(() => {});

    const amounts = async () => (await sql('SELECT amount FROM expenses WHERE branch_id = $1 ORDER BY amount', [owner.branchId])).map((r) => r.amount);
    const open = async (amount) => {
      await page.getByRole('button', { name: 'Gider ekle' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Gider ekle' });
      await visible(dialog, 10_000);
      await dialog.getByRole('combobox', { name: /Kategori/ }).click();
      await page.getByRole('option').first().click();
      await dialog.getByLabel(/Tutar/).fill(amount);
      return dialog;
    };
    const url = '**/api/finance/expenses';
    const ids = [];
    const loseFirst = async () => {
      let lost = false;
      await page.route(url, async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        ids.push(route.request().postDataJSON().clientRequestId);
        if (lost) return route.continue();
        lost = true;
        const reply = await route.fetch();
        assert.equal(reply.status(), 201);
        return route.abort('connectionreset');
      });
    };
    const unsure = (dialog) => dialog.getByText(/Kayıt yapılmış olabilir/);

    // Aynı bilgilerle yeniden kayıt.
    await loseFirst();
    let dialog = await open('250,75');
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await visible(unsure(dialog), 15_000);
    assert.deepEqual(await amounts(), [25075]);
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 15_000 });
    assert.deepEqual(await amounts(), [25075]);
    assert.equal(ids.length, 2);
    assert.ok(ids[0] && ids[0] === ids[1], 'ikinci istek aynı kimliği taşımalı');
    t.log('yanıtı kaybolan gider yeniden kaydedildi: tek kayıt');

    // Tutar değişirse sessizce ikinci kayıt açılmaz.
    await page.unroute(url);
    ids.length = 0;
    await loseFirst();
    dialog = await open('100');
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await visible(unsure(dialog), 15_000);
    await dialog.getByLabel(/Tutar/).fill('120');
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await visible(dialog.getByText(/ilk hali daha önce kaydedilmiş/), 15_000);
    assert.deepEqual(await amounts(), [10000, 25075]);
    t.log('tutar değiştirilince ikinci gider açılmadı, form uyardı');

    // Bağlantı tümden kesikken hiçbir şey yazılmaz; gelince bir kez yazılır.
    await page.unroute(url);
    await page.reload();
    dialog = await open('40');
    await context.setOffline(true);
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await visible(unsure(dialog), 15_000);
    assert.deepEqual(await amounts(), [10000, 25075]);
    await context.setOffline(false);
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 15_000 });
    await until(async () => (await amounts()).length === 3, { message: 'bağlantı gelince gider yazılmadı' });
    assert.deepEqual(await amounts(), [4000, 10000, 25075]);
  },
};
