/** Davetten gün sonuna, yalnız ekrandan. Davet bağlantısı dışında API kullanılmaz. */
import { davetiKabulEt, gunuYasa, panelRaporu, pinBelirle, terminalYap } from '../lib/gun.mjs';
import { ownerApi } from '../lib/http.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

export default {
  name: 'zz1',
  title: 'Şube Müdürü davetinden gün sonuna, yalnız ekrandan',
  timeoutMs: 280_000,
  async run(t) {
    const { owner } = await seed();
    const api = ownerApi(owner);
    const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
    const inv = await api.post('/invitations', { email: `gun.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
    const { page } = await t.newDevice('GUN');
    await davetiKabulEt(page, `/davet#${inv.token}`, { ad: 'Deniz Müdür', parola: PASSWORD });
    t.log('davet kabul edildi');
    await pinBelirle(page, '864213'); t.log('PIN belirlendi');
    await terminalYap(page, 'Deneme kasası'); t.log('cihaz terminal oldu');
    const s = await gunuYasa(page, { log: t.log, kisi: 'Deniz Müdür', pin: '864213' });
    await panelRaporu(page, s, t.log);
  },
};
