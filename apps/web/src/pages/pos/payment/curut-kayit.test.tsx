import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); });
const T = { id: 't', tableId: 'm1', status: 'OPEN', version: 2, total: 9000, paidTotal: 0, remaining: 9000, guestCount: 2, lines: [], payments: [] };
const R = { terminalId: 'k', membershipId: 'ali', staffName: 'Ali', opId: 'op1', ticketId: 't', ticket: '#7', external: 'CHARGED', confirmation: true, methodId: 'kart', tip: 0,
  expectedRemaining: 9000, amount: 7000, card: true, at: new Date(Date.now() - 400_000).toISOString(), scope: 'baska', recovery: { mode: 'AMOUNT', tip: 0 } };
const uyu = (n = 350) => new Promise(r => setTimeout(r, n));
type S = { ticket: object; kapali: boolean; ucYok: boolean; kapatKayip: boolean; yeni: boolean; pinHata?: ApiError; istek: string[] };
function ac(depo: IDBFactory, member: string, S: S) {
  const rt = new OfflineRuntime({ idbFactory: depo, apiBase: '/api', getDeviceToken: () => 'd', getSessionToken: () => 's-' + member, fetchImpl: vi.fn() });
  rt.terminalId = 'k'; rt.staff = { membershipId: member, name: member }; vi.spyOn(rt, 'offline', 'get').mockReturnValue(false);
  const st = () => S.kapali ? { clientOpId: 'op1', applied: false, ticketId: 't', payment: null, cashDiff: null, print: null, abandoned: { at: R.at, byName: 'M' } } : { clientOpId: 'op1', applied: false, ...(S.yeni && { acceptsStartedBy: true }) };
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: async () => st(), getTicket: async () => S.ticket, approvers: async () => [{ membershipId: 'mudur', name: 'Müdür' }],
    command: async () => { S.istek.push('PAY'); throw S.pinHata ?? new ApiError(500, 'x'); },
    abandonPayment: async () => { S.istek.push('KAPAT'); if (S.ucYok) throw new ApiError(404, 'x', undefined, { statusCode: 404, message: 'Cannot POST /api/pos/ops/op1/abandon' }); if (S.kapatKayip) throw new TypeError('Failed to fetch'); S.kapali = true; return st(); } } as never);
  return rt;
}
const temel = (o: Partial<S> = {}): S => ({ ticket: T, kapali: false, ucYok: false, kapatKayip: false, yeni: true, istek: [], ...o });
async function goster(ad: string, rt: OfflineRuntime, member: string, S: S) {
  cleanup(); render(<InterruptedPayment rt={rt} terminalId="k" member={member} />); await uyu(700);
  const b = screen.queryByRole('button', { name: 'Kontrol et' }); if (b) { fireEvent.click(b); await uyu(); } await ozet(ad, rt, S);
}
const ozet = async (ad: string, rt: OfflineRuntime, S: S) => console.log('CUR', ad, JSON.stringify({ dugme: screen.queryAllByRole('button').map(b => b.textContent), uyari: screen.queryAllByRole('alert').map(a => a.textContent?.slice(0, 90)), kayit: (await rt.printReviews.interrupted('k')).map(r => [r.external, r.returnedBy ?? null]), hesap: await rt.verifyBeforePayment('t').then(() => 'SERBEST', e => e.code), istek: S.istek }));
const tik = async (n: RegExp) => { const b = screen.queryByRole('button', { name: n }); if (!b) return false; fireEvent.click(b); await uyu(600); return true; };
const az = { ...T, version: 5, paidTotal: 7500, remaining: 1500 };
it.each([['kapanmış', { ...T, status: 'PAID', paidTotal: 9000, remaining: 0 }, false], ['kalan az', az, false], ['işlem kapatılmış', T, true]] as const)('V1 yönetici: hesap %s', async (ad, ticket, kapali) => {
  const S = temel({ ticket, kapali }); const depo = new IDBFactory(); const m = ac(depo, 'mudur', S); await m.printReviews.restore(R as never);
  await m.snapshots.saveOps('k', 'mudur', { can: { approve: true } } as never);
  await goster('V1 ' + ad + ' yönetici', m, 'mudur', S); console.log('CUR kaydet', await tik(/çekimini kaydet/)); await ozet('V1 ' + ad + ' yönetici bastı', m, S);
  await goster('V1 ' + ad + ' ilk kasiyer döndü', ac(depo, 'ali', S), 'ali', S); await tik(/iadeyi bildir/); await tik(/tamamland/); await ozet('V1 ' + ad + ' ilk kasiyer iade bildirdi', ac(depo, 'ali', S), S);
});
it.each([true, false])('V2 iade bildirildi (kapatma ucu yok: %s), sonra kalan büyüdü', async ucYok => {
  const S = temel({ ticket: az, ucYok, kapatKayip: !ucYok, yeni: !ucYok }); const rt = ac(new IDBFactory(), 'ali', S); await rt.printReviews.restore(R as never);
  await goster('V2', rt, 'ali', S); await tik(/iadeyi bildir/); await tik(/tamamland/); await ozet('V2 bildirildi', rt, S);
  S.ticket = { ...T, version: 9, total: 18000, paidTotal: 7500, remaining: 10500 }; S.kapatKayip = false; await goster('V2 kalan büyüdü', rt, 'ali', S);
  S.ticket = { ...az, version: 12 }; await goster('V2 kalan yeniden azaldı', rt, 'ali', S); await tik(/iadeyi bildir/); await tik(/tamamland/); await ozet('V2 yeniden denendi', rt, S);
});
it('V3 iki sekme, ayrı sekme belleği; sekme kapanınca iz', async () => {
  const S = temel({ ucYok: true, yeni: false }); const depo = new IDBFactory(); const A = ac(depo, 'ali', S); const B = ac(depo, 'ali', S);
  const ask = { ...R, external: 'ASK', reservedHub: true, scope: undefined }; await A.printReviews.begin(ask as never);
  const [b] = await B.printReviews.interrupted('k'); const karar = await B.inspectPaymentReview(b, 'ali', true); await B.finishPaymentReview(b);
  const a = await A.printReviews.confirm({ ...ask, external: 'CHARGED' } as never, async () => 'gitti').catch(e => e.code); A.printReviews.finish('op1');
  console.log('CUR V3 B', karar, 'A', a, 'db', JSON.stringify(await A.db.get('meta', 'paymentPrintReview:k')), 'A bellek', sessionStorage.length);
  await goster('V3 A penceresi', A, 'ali', S); await tik(/kaydet/); await ozet('V3 A kaydet bastı', A, S);
  sessionStorage.clear(); const C = ac(depo, 'ali', S); await goster('V3 sekme kapanıp açıldı', C, 'ali', S);
});
it.each([[423, 'POS_PIN_LOCKED'], [409, 'TICKET_VERSION']] as const)('V4 yönetici kaydederken %i %s', async (n, c) => {
  const S = temel({ pinHata: new ApiError(n, 'Sunucunun açıklaması', c) }); const m = ac(new IDBFactory(), 'mudur', S); await m.printReviews.restore(R as never);
  await goster('V4 ' + c, m, 'mudur', S); await tik(/çekimini kaydet/); await tik(/Tutar olarak kaydet/); await ozet('V4 ' + c + ' sonra', m, S);
});
it('V5 eski kart kaydı (external yok), iki sunucu', async () => {
  for (const ucYok of [true, false]) { const S = temel({ ucYok, yeni: !ucYok }); const rt = ac(new IDBFactory(), 'ali', S); const { external: _, recovery: _r, scope: _s, ...eski } = R; void _; void _r; void _s; await rt.printReviews.restore(eski as never);
    await goster('V5 ucYok ' + ucYok, rt, 'ali', S); await tik(/Para alınmadı/); await ozet('V5 kapatma sonrası', rt, S); sessionStorage.clear(); }
});
