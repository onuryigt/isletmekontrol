import { call } from './http.mjs';
import { PASSWORD } from './seed.mjs';
export async function addMudur(api, branchId, ad = 'Mine Müdür', pin = '8642') {
  const inv = await api.post('/invitations', { email: `e2e-${pin}.${Date.now()}@ornek.test`, roleId: (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü').id, units: [{ branchId }] });
  const m = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${m.membershipId}/pin`, { pin }); return m.membershipId;
}
