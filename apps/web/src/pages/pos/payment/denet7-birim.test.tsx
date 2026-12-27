import { IDBFactory } from 'fake-indexeddb';
import { afterEach, it, vi } from 'vitest';
import { OfflineRuntime } from '../offline/runtime';
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
const row = { terminalId: 'k', membershipId: 'ali', opId: 'op', ticketId: 't', ticket: '#1', staffName: 'Ali', external: 'CHARGED' as const, confirmation: true as const,
  methodId: 'kart', expectedRemaining: 6000, amount: 6000, card: true, at: new Date(Date.now() - 180_000).toISOString() };
async function kur(ek: object, hub: object, cevap: (faz: string) => object | null, member = 'ali') {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: member, name: 'M' };
  await rt.printReviews.restore({ ...row, ...ek });
  (rt as never as { started: boolean }).started = true;
  vi.spyOn(rt.hub, 'route', 'get').mockReturnValue('hub');
  (rt.hub.mirror as never as { hub: object }).hub = { cloudReservations: true, ...hub };
  const giden: string[] = [];
  vi.spyOn(rt.hub, 'payCheck').mockImplementation(async (e, _t, faz) => { giden.push(`${faz}:${e.membershipId}`); return (cevap(faz!) ?? { kind: 'unreachable' }) as never; });
  const tur = () => (rt as never as { announceInterruptedCharges(): Promise<void> }).announceInterruptedCharges();
  return { rt, giden, tur, oku: async () => (await rt.printReviews.list('k')).map(r => [r.external, r.reservedHub, r.notifyingHub, r.chargeNotified]) };
}
const ok = { kind: 'accepted', response: { opId: 'op', cloudHeld: true } }; const ret = { kind: 'rejected', response: { opId: 'op', result: 'rejected' } };
it('B1 görev başka kasaya geçti: ayırma ve bildirim yeni ana kasaya gider mi', async () => {
  for (const [ad, ek] of [['ayrılmış', { reservedHub: true }], ['bildirilmiş', { reservedHub: true, chargeNotified: true }]] as const) {
    const o = await kur(ek, { chargeNotice: true, terminalId: 'YENI' }, faz => faz === 'hold' ? ok : ret);
    await o.tur(); await o.tur(); await o.tur(); console.log('B1', ad, JSON.stringify([o.giden, await o.oku()])); sessionStorage.clear();
  }
});
it('B2 bildirim kayıp, sonra ulaşır; ikinci tur yinelemez', async () => {
  let n = 0; const o = await kur({}, { chargeNotice: true }, faz => faz === 'hold' ? ok : n++ ? ok : null);
  await o.tur(); console.log('B2 1', JSON.stringify([o.giden, await o.oku()])); await o.tur(); await o.tur(); console.log('B2 3', JSON.stringify([o.giden, await o.oku()]));
});
it('B3 eski ana kasa: yalnız ayırma gider; ana kasa güncellenince bildirim gider', async () => {
  const o = await kur({}, {}, () => ok); await o.tur(); await o.tur(); console.log('B3 eski', JSON.stringify([o.giden, await o.oku()]));
  (o.rt.hub.mirror as never as { hub: object }).hub = { cloudReservations: true, chargeNotice: true }; await o.tur(); console.log('B3 yeni', JSON.stringify([o.giden, await o.oku()]));
});
it('B4 kasiyer değişti: özgün kasiyer kimliğiyle gider', async () => {
  const o = await kur({}, { chargeNotice: true }, () => ok, 'veli'); await o.tur(); console.log('B4', JSON.stringify([o.giden, await o.oku()]));
});
it('B5 ana kasadaki CHARGED satır sunucuda kapatılmış: kalkar mı', async () => {
  const o = await kur({ terminalId: 'k', originTerminalId: 'k2' }, {}, () => ok);
  vi.spyOn(o.rt, 'offline', 'get').mockReturnValue(false);
  vi.spyOn(o.rt, 'api').mockReturnValue({ opStatus: async () => ({ clientOpId: 'op', applied: false, ticketId: 't', abandoned: { at: 'x', byName: 'Y' } }) } as never);
  const [r] = await o.rt.printReviews.list('k');
  console.log('B5', await o.rt.inspectPaymentReview(r, 'ali'), await o.rt.inspectPaymentReview(r, 'ali', true), JSON.stringify(await o.oku()), await o.rt.verifyBeforePayment('t').catch(e => e.code));
});
