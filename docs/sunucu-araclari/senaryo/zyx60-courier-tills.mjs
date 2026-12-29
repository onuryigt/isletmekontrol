/** Kurye parasını siparişi yazan kasa değil ikinci kasa devralır (#574): ekranda alan kasa ve tutar, iki kasanın beklenen nakdi. */
import assert from 'node:assert/strict';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { deviceToken, enterPin, pair, sleep, until } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx60', title: 'Kurye parası iki kasada', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const uye = await addMudur(api, branchId); const kurye = s.staff.waiter;
  const { branch } = await api.get(`/pos/delivery/${branchId}`); await api.post(`/pos/delivery/${branchId}/settings`, { ...branch, assign: true, couriers: [kurye.membershipId] }); await api.post(`/pos/delivery/${branchId}/zones`, { name: 'Her yer', everywhere: true, fee: 0 }).catch((e) => t.log('bölge ' + e.message.slice(0, 200)));
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Paket kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`); const pk = tills.find((x) => !x.main); const pt = await newTerminal(s.owner, 'Paket'); await api.patch(`/pos/terminals/${pt.id}`, { drawerId: pk.id });
  const cihaz = async (ad, kod) => { const { page } = await t.newDevice(ad); await pair(page, kod).catch(() => {}); await enterPin(page, 'Mine Müdür', '8642'); const d = await deviceToken(page); return { page, k: terminalApi(d, await terminalApi(d).login(uye, '8642')) }; };
  const A = await cihaz('A', s.terminals[0].code), B = await cihaz('B', pt.code); await A.k.post(`/pos/drawers/${tills.find((x) => x.main).id}/open`, { opening: 0 }); await B.k.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
  const R = '/pos/terminal/delivery'; const sh = await A.k.post(R + '/shift/open', { membershipId: kurye.membershipId }); await A.k.post(R + '/customer', { name: 'Ayşe Deneme', kind: 'Bireysel', phone: '05321112233', address: 'Gül Sok. 5', note: '' }); const [m] = await A.k.post(R + '/customers', { query: '05321112233' });
  const { id } = await A.k.post(R + '/orders', { clientOpId: crypto.randomUUID(), items: [{ menuItemId: s.items['Tost'].id ?? s.items['Tost'], quantity: 2 }], orderType: 'DELIVERY', paymentChannel: 'CASH', customerId: m.id, addressId: m.addresses[0].id });
  for (const [adim, ek] of [['approve', { minutes: 15 }], ['prepared'], ['call', { shiftId: sh.id }], ['handover'], ['deliver']]) await A.k.post(`${R}/orders/${id}`, { action: adim, ...ek }).catch((e) => { t.log(adim + ' ' + e.message.slice(0, 300)); throw e; });
  const p = B.page; await p.goto('/satis/paket'); await p.getByText('Kurye hesabı').first().click(); await p.getByRole('button', { name: /Nakdi devret ve kapat/ }).click(); await sleep(600); t.log('onay: ' + (await p.getByRole('dialog').last().innerText()).replace(/\s+/g, ' ')); await p.getByRole('button', { name: 'Devri onayla' }).click();
  await until(async () => /kasasına alınan nakit/.test(await p.locator('body').innerText()), { timeoutMs: 10_000, message: 'sonuç' }); t.log((await p.locator('body').innerText()).split('\n').filter((x) => /nakdi devretti|kasasına/.test(x)).join(' / ')); await p.screenshot({ path: `${process.env.OUT}-zyx60.png` });
  for (const [ad, x] of [['ana', A], ['paket', B]]) { const g = await x.k.get('/pos/day-end'); t.log(ad + ' ' + JSON.stringify(g.system ?? g.session ?? {}).slice(0, 260)); }
} };
