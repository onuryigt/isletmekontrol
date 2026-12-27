import { IDBFactory } from 'fake-indexeddb';
import { afterEach, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });
const at = new Date(Date.now() - 180_000).toISOString();
const row = { terminalId: 'k', membershipId: 'ali', opId: 'op', ticketId: 't', ticket: '#1', staffName: 'Ali', external: 'ASK' as const, reservedHub: true, confirmation: true as const,
  methodId: 'kart', expectedRemaining: 6000, amount: 6000, card: true, at, scope: 'x', recovery: { mode: 'FULL' as const, tip: 0 } };
const bilet = { id: 't', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, remaining: 6000, payments: [], lines: [], items: [] };
it.each(['eski sunucu', 'yeni sunucu'])('SK iki sekme: B alınmadı der, A çekimi onaylar (%s)', async ad => {
  const depo = new IDBFactory(); let kapali = false; const cmd: unknown[] = [];
  const api = { opStatus: async () => kapali ? { clientOpId: 'op', applied: false, ticketId: 't', abandoned: { at: 'x', byName: 'Y' } } : { clientOpId: 'op', applied: false },
    getTicket: async () => bilet, command: async (_: string, b: unknown) => { cmd.push(b); return bilet; },
    abandonPayment: async () => { if (ad === 'eski sunucu') throw new ApiError(404, 'x', undefined, { statusCode: 404, message: 'Cannot POST /api/pos/ops/op/abandon' }); kapali = true; return { clientOpId: 'op', applied: false, ticketId: 't', abandoned: { at: 'x', byName: 'Y' } }; } };
  const ac = () => { const rt = new OfflineRuntime({ idbFactory: depo, apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's', fetchImpl: vi.fn() }); rt.terminalId = 'k'; rt.staff = { membershipId: 'ali', name: 'Ali' }; vi.spyOn(rt, 'offline', 'get').mockReturnValue(false); vi.spyOn(rt, 'api').mockReturnValue(api as never); return rt; };
  const A = ac(); const B = ac(); await A.printReviews.begin(row as never);
  const [b] = await B.printReviews.interrupted('k'); const r = await B.inspectPaymentReview(b, 'ali', true); console.log('SK', ad, 'B karar', r); if (r === 'localRejected' || r === 'abandoned') await B.finishPaymentReview(b);
  console.log('SK', ad, 'A onay', await A.printReviews.confirm({ ...row, external: 'CHARGED' } as never, async () => 'PAY gitti').catch(e => e.code));
  A.printReviews.finish('op');
  const son = await A.printReviews.interrupted('k'); console.log('SK', ad, 'A kayıt', JSON.stringify(son.map(x => [x.external, x.amount])), 'B kayıt (aynı sessionStorage)', 'DB', JSON.stringify(await A.db.get('meta', 'paymentPrintReview:k')));
  if (son[0]) {
    console.log('SK', ad, 'sorgu', await A.inspectPaymentReview(son[0], 'ali').catch(e => 'HATA ' + e.code), 'kaydet', await A.recordExternal(son[0], 'ali').catch(e => 'HATA ' + e.code), 'komut', cmd.length, 'cannotRecord', await A.cannotRecordCharge(son[0], 'ali').catch(e => 'HATA ' + e.code));
    console.log('SK', ad, 'iade', await A.inspectPaymentReview(son[0], 'ali', true, undefined, true).catch(e => 'HATA ' + e.code), 'yeni ödeme', await A.verifyBeforePayment('t').then(() => 'açık').catch(e => e.code));
  }
});
