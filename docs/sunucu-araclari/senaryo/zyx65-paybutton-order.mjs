/** Ödeme düğmesi sırası (#581): panelde klavyeyle taşıma, kaydetme, kasada aynı sıra. */
import assert from 'node:assert/strict';
import { ownerApi } from '../lib/http.mjs';
import { pair, enterPin, goQuickSale, addItem, sel, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx65', title: 'Ödeme düğmesi sırası', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT;
  const m = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((x) => x.kind === 'CASH' || x.name === 'Nakit');
  const dg = (name) => ({ name, steps: [{ type: 'PAY', paymentMethodId: m.id }] });
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false, payButtons: ['Bir', 'İki', 'Üç'].map(dg) } });
  const { page: p } = await t.newDevice('panel'); await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`/panel/satis-ekrani/ayarlar?isletme=${businessId}&sube=${branchId}`); await sleep(3000); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {});
  if (!await p.getByRole('button', { name: 'Üç · Yukarı taşı' }).count()) { const d = p.getByRole('button', { name: /Ödeme düğme/ }); t.log('açma: ' + JSON.stringify(await d.allInnerTexts())); if (await d.count()) await d.first().click(); await sleep(1500); }
  const up = p.getByRole('button', { name: 'Üç · Yukarı taşı' }); await up.waitFor({ timeout: 8000 }); await up.scrollIntoViewIfNeeded(); const odak = () => p.evaluate(() => document.activeElement.getAttribute('aria-label'));
  assert.equal(await p.getByRole('button', { name: 'Bir · Yukarı taşı' }).isDisabled(), true); assert.equal(await p.getByRole('button', { name: 'Üç · Aşağı taşı' }).isDisabled(), true);
  await up.focus(); await p.keyboard.press('Enter'); await sleep(200); t.log('1. ' + await odak()); await p.keyboard.press('Enter'); await sleep(200); t.log('2. ' + await odak()); await p.screenshot({ path: `${O}-zyx65-panel.png` });
  await p.getByRole('button', { name: 'Ayarları kaydet' }).first().click(); await sleep(2000); const d = await api.get(`/pos/settings?businessId=${businessId}`); const bul = JSON.stringify(d).match(/"payButtons":\[.*?\]\}\]/)?.[0].match(/"name":"[^"]+"/g); t.log('kayıt ' + bul); assert.deepEqual(bul.slice(0, 3), ['"name":"Üç"', '"name":"Bir"', '"name":"İki"']);
  const { page: k } = await t.newDevice('kasa'); await pair(k, s.terminals[0].code).catch(() => {}); await enterPin(k, 'Selin Sorumlu', '9753'); await goQuickSale(k); await addItem(k, 'Çay'); await sleep(500);
  const ad = async () => (await k.getByRole('button', { name: /^(Bir|İki|Üç)$/ }).allInnerTexts()).join(','); t.log('kasa sepette: ' + await ad()); if (!await ad()) { await sel.payCash(k).first().waitFor(); await k.getByRole('button', { name: 'Ödeme ekranı' }).click(); await sleep(1500); t.log('kasa ödemede: ' + await ad()); } await k.screenshot({ path: `${O}-zyx65-kasa.png` });
} };
