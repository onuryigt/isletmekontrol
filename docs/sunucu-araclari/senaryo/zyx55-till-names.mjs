/** İki kasalı şubede kasa adı (#568): başlık, kasa kapatma ve gün kapatma onayında doğru ad; tek kasada ad yok. */
import assert from 'node:assert/strict';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { enterPin, pair, sleep, visible } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx55', title: 'Kasa adı', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId } = s.owner; await addMudur(api, branchId); const D = (p) => p.getByRole('dialog').last();
  const ac = async (p) => { await p.getByRole('button', { name: 'Diğer işlemler' }).click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1200); };
  const baslik = async (p) => (await p.locator('#drawer-title').innerText()).replace(/\s+/g, ' ');
  const { page: a } = await t.newDevice('A'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await ac(a); t.log('tek kasa: ' + await baslik(a)); await a.keyboard.press('Escape');
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Bahçe ve uzun adlı arka bar kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`); const bahce = tills.find((x) => !x.main); const bt = await newTerminal(s.owner, 'Bahçe'); await api.patch(`/pos/terminals/${bt.id}`, { drawerId: bahce.id });
  const { page: b } = await t.newDevice('B'); await pair(b, bt.code).catch(() => {}); await enterPin(b, 'Mine Müdür', '8642');
  for (const p of [a, b]) { await p.reload(); await sleep(2500); if (await p.getByText('Kim satış yapıyor?').isVisible()) await enterPin(p, 'Mine Müdür', '8642'); await ac(p); t.log('kapalı: ' + await baslik(p)); await D(p).getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); await D(p).getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); t.log('açık: ' + await baslik(p)); }
  assert.match(await baslik(b), /Bahçe ve uzun/); assert.doesNotMatch(await baslik(a), /Bahçe/);
  const kapat = async (p, gun, nakit = '100', kart, neden) => { await D(p).getByRole('tab', { name: 'Gün sonu' }).click(); await sleep(1000); const kup = D(p).getByLabel('Küpür adediyle say'); if (await kup.count() && await kup.isChecked()) await kup.uncheck(); await D(p).getByLabel(/^Nakit/).fill(nakit); if (kart) await D(p).getByLabel('Kart (₺)').fill(kart); if (neden) await D(p).getByRole('textbox', { name: /^Fark varsa/ }).fill(neden); await D(p).getByLabel('Kasada bırakılan (₺)').fill('0'); await D(p).getByRole('button', { name: gun ? 'Sayımı kaydet ve Z al' : 'Yalnız kasayı kapat' }).click(); await sleep(900); };
  await b.setViewportSize({ width: 844, height: 390 }); await sleep(400); await b.screenshot({ path: `${process.env.OUT}-zyx55-yatay.png` }); await b.setViewportSize({ width: 1366, height: 900 });
  await kapat(b, false); let y = (await D(b).innerText()).replace(/\s+/g, ' '); t.log('onay B: ' + y); assert.match(y, /Bahçe ve uzun/); await b.screenshot({ path: `${process.env.OUT}-zyx55-onay.png` }); await D(b).getByRole('button', { name: 'Sayımı kaydet' }).click(); await sleep(2500);
  await a.keyboard.press('Escape'); await ac(a); await kapat(a, true, '90', '10', 'Deneme farkı'); y = (await D(a).innerText()).replace(/\s+/g, ' '); t.log('onay A: ' + y); assert.doesNotMatch(y, /Bahçe/); await a.screenshot({ path: `${process.env.OUT}-zyx55-gun.png` });
  await a.getByRole('button', { name: 'Günü kapat' }).click(); await visible(a.getByText(/Toplam fark ₺0,00/), 20_000); await a.screenshot({ path: `${process.env.OUT}-zyx55-fark.png` }); t.log('sonuç: ' + (await D(a).innerText()).replace(/\s+/g, ' ').slice(0, 420));
} };
