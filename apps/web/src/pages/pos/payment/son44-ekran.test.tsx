import { externalScope, recoveryFields } from '../offline/externalReview';
import type { Ticket } from '../../../lib/pos';
import { ApiError } from '../../../api/client';
import { IDBFactory } from 'fake-indexeddb';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { OfflineRuntime } from '../offline/runtime';
import { InterruptedPayment } from './InterruptedPayment';

const row = { terminalId: 'k', membershipId: 'first', opId: 'op', ticketId: 't', ticket: '#12',
  amount: 3500, card: false, at: new Date(Date.now() - 180_000).toISOString() };
const paid = { clientOpId: 'op', applied: true, ticket: { id: 't', status: 'OPEN', version: 2 },
  payment: { id: 'pay', amount: 3500, status: 'SUCCESS' } };
const missing = { clientOpId: 'op', applied: false };
afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

async function setup(member = 'first', offline = false) {
  const rt = new OfflineRuntime({ idbFactory: new IDBFactory(), apiBase: '/api', getDeviceToken: () => 'device',
    getSessionToken: () => 'staff', fetchImpl: vi.fn() });
  rt.terminalId = 'k';
  rt.staff = { membershipId: member, name: 'Mert' };
  vi.spyOn(rt, 'offline', 'get').mockReturnValue(offline);
  const query = vi.fn();
  const abandon = vi.fn();
  vi.spyOn(rt, 'api').mockReturnValue({ opStatus: query, abandonPayment: abandon } as never);
  await rt.printReviews.confirm(row, async retain => retain());
  return { rt, query, abandon };
}
import { appendFileSync } from 'node:fs';
import { cleanup } from '@testing-library/react';
const yaz = (...a: unknown[]) => appendFileSync(process.env.CIKTI!, a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + '\n');
const T0 = { id: 't', tableId: 'a', status: 'OPEN', version: 2, payments: [], lines: [], total: 3500, paidTotal: 0, remaining: 3500 } as unknown as Ticket;
const kart = { ...row, card: true, external: 'CHARGED' as const, methodId: 'kart', confirmation: true as const, expectedRemaining: 3500,
  staffName: 'Ali', scope: externalScope(T0), recovery: recoveryFields({ mode: 'FULL' }) };
const kapali = { ...missing, acceptsStartedBy: false, ticketId: 't', abandoned: { at: row.at, byName: 'M' } };
async function kur(member: string, rows: object[], status: unknown, ticket: object = T0, over: object = {}) {
  const x = await setup(member);
  await x.rt.printReviews.remove('k', 'op');
  for (const r of rows) await x.rt.printReviews.restore(r as never);
  x.query.mockImplementation(async (id: string) => typeof status === 'function' ? status(id) : status);
  const command = vi.fn(async () => { throw new ApiError(500, 'x'); });
  vi.mocked(x.rt.api).mockReturnValue({ opStatus: x.query, abandonPayment: x.abandon, command, getTicket: async () => ticket, approvers: async () => [{ membershipId: 'manager', name: 'Müdür' }], ...over } as never);
  await x.rt.snapshots.saveOps('k', member, { can: { approve: true } } as never);
  return { ...x, command };
}
const bekle = (ms: number) => new Promise(r => setTimeout(r, ms));
async function ekran(ad: string, x: Awaited<ReturnType<typeof kur>>, member: string) {
  render(<InterruptedPayment rt={x.rt} terminalId="k" member={member} />);
  await bekle(600);
  const k = screen.queryByRole('button', { name: 'Kontrol et' });
  if (k) await userEvent.click(k);
  await bekle(600);
  const dugme = () => screen.queryAllByRole('button').map(b => b.textContent);
  yaz('##', ad, '| dugmeler', dugme(), '| uyari', screen.queryAllByRole('alert').map(a => a.textContent).slice(0, 2), '| kayit', (await x.rt.printReviews.interrupted('k')).map(r => [r.opId, r.external, r.returnedBy ?? null]));
  return dugme;
}
const kilit = async (x: Awaited<ReturnType<typeof kur>>) => x.rt.verifyBeforePayment('t').then(() => 'SERBEST', (e: ApiError) => 'KILITLI ' + e.code);
const durum = (status: string, m = 'kart', tip = 0) => { const iptal = status !== 'SUCCESS'; return ({ ...paid, type: 'PAY', ticketId: 't', cashDiff: null, print: null, payment: { ...paid.payment, status }, ticket: { ...T0, version: 3, paidTotal: iptal ? 0 : 3500, remaining: iptal ? 3500 : 0, payments: [{ id: 'pay', amount: 3500, status, paymentMethodId: m, tip }] } }); };
const yeter = { ...missing, acceptsStartedBy: true };

it.each(['RETURNED', 'VOIDED', 'FAILED'])('D1 islenmis sonra %s (iade bildirilmemis)', async st => {
  for (const r of [{ ...row, confirmation: true }, { ...row, confirmation: true, methodId: 'kart', tip: 0 }, kart]) {
    const x = await kur('first', [r], durum(st));
    await ekran('D1 ' + st + ' ' + ('external' in r ? 'kart' : 'methodId' in r ? 'nakit' : 'nakit eski kayit'), x, 'first'); yaz('   ', await kilit(x)); cleanup();
  }
});
it.each(['SUCCESS', 'RETURNED', 'VOIDED'])('D2 cihaz iadesi bildirilmis, sunucu %s; arkada ikinci kayit', async st => {
  const x = await kur('first', [{ ...kart, returnedBy: 'first' }, { ...kart, opId: 'op2', ticketId: 't2', ticket: '#13' }],
    (id: string) => id === 'op' ? durum(st) : { ...yeter, clientOpId: id });
  await ekran('D2 ' + st, x, 'first'); yaz('   ', await kilit(x));
});
it('D3 iade bildirildi, kapatma yaniti kayip, kalan yeniden buyudu', async () => {
  const x = await kur('first', [{ ...kart, returnedBy: 'first' }], yeter);
  await ekran('D3', x, 'first'); yaz('   ', await kilit(x));
});
it.each(['PAID', 'CANCELLED', 'MERGED', 'OPEN az'])('D4 ceken yok, yonetici, adisyon %s', async st => {
  const t = st === 'OPEN az' ? { ...T0, version: 4, paidTotal: 2000, remaining: 1500 } : { ...T0, version: 4, status: st, remaining: 0 };
  for (const [who, name] of [['first', 'ceken'], ['manager', 'yonetici']] as const) {
    const x = await kur(who, [kart], yeter, t);
    const d = await ekran(`D4 ${st} ${name}`, x, who);
    const b = screen.queryByRole('button', { name: /çekimini kaydet/ });
    if (b) { await userEvent.click(b); await bekle(600); yaz('    basinca', d(), screen.queryAllByRole('alert').map(a => a.textContent), 'komut', x.command.mock.calls.length); }
    cleanup();
  }
});
it('D5 kapatilmis cekim, ceken yok', async () => {
  const x = await kur('manager', [kart], kapali);
  await ekran('D5', x, 'manager'); yaz('   ', await kilit(x));
});
it.each(['OPEN', 'PAID', 'CANCELLED'])('D6 ana kasa, ikinci kasadan bildirilen cekim (%s)', async st => {
  const { recovery: _r, scope: _s, ...ana } = kart;
  const x = await kur('manager', [{ ...ana, originTerminalId: 'k2' }], yeter, { ...T0, status: st });
  await ekran('D6 ' + st, x, 'manager'); yaz('   ', await kilit(x)); cleanup();
  const y = await kur('manager', [{ ...ana, external: undefined, originTerminalId: 'k2' }], yeter, { ...T0, status: st });
  await ekran('D6 cekildi bilgisi yok ' + st, y, 'manager');
});
it('D7 teyitsiz kart, ceken yok; eski lostOps', async () => {
  const x = await kur('manager', [{ ...kart, external: 'ASK' }], yeter);
  await ekran('D7 ASK yonetici', x, 'manager'); cleanup();
  const y = await kur('first', [{ ...row, card: true, confirmation: true }], yeter);
  await ekran('D7 lostOps', y, 'first');
});
it.each([[423, 'POS_PIN_LOCKED'], [409, 'POS_PIN_BUSY'], [403, 'POS_APPROVER_PIN_INVALID']] as const)('D8 onay PIN %i %s', async (s, c) => {
  const command = vi.fn().mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED')).mockRejectedValue(new ApiError(s, 'Sunucu iletisi ' + c, c));
  const x = await kur('manager2', [kart], yeter, T0, { command });
  const d = await ekran('D8 ' + c, x, 'manager2');
  await userEvent.click(screen.getByRole('button', { name: /çekimini kaydet/ })); await bekle(800);
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' })); await bekle(800);
  yaz('    sonra', d(), screen.queryAllByRole('alert').map(a => a.textContent), 'komut', command.mock.calls.length);
});

it.each([['kart', 'edit', 0, undefined], ['nakit', 'edit', 0, undefined], ['kart', 'kart', 200, 0], ['kart', 'kart', 200, 200]] as const)('H1 odeme sunucuda, kasiyer sonra yontemi duzeltmis ya da bahsis (%s %s %s)', async (tur, m, tip, kayitTip) => {
  const r = tur === 'kart' ? { ...kart, ...(kayitTip !== undefined && { tip: kayitTip, recovery: { mode: 'FULL', tip: kayitTip } }) } : { ...row, confirmation: true, methodId: 'nakit', tip: 0 };
  const x = await kur('first', [r], durum('SUCCESS', m, tip));
  await ekran(`H1 ${tur} sunucudaki yontem ${m} bahsis ${tip}/${kayitTip}`, x, 'first'); yaz('   ', await kilit(x));
});
it('H2 yontem duzeltme rememberLostOp yolu', async () => {
  const x = await kur('first', [], durum('SUCCESS', 'edit'));
  await x.rt.rememberLostOp({ opId: 'op', ticketId: 't', terminalId: 'k', methodId: 'nakit', tip: 0, amount: 3500, card: false, label: 'Ödeme', at: row.at, membershipId: 'first' });
  await x.rt.checkLostOps(); await ekran('H2', x, 'first'); yaz('   ', await kilit(x));
});
const yol404 = () => new ApiError(404, 'Yok', undefined, { statusCode: 404, message: 'Cannot POST /api/pos/ops/op/abandon', error: 'Not Found' });
it.each(['PAID', 'CANCELLED', 'OPEN az'])('H3 ESKI SUNUCU: cihaz iadesi bildirilir, kapatma ucu yok (%s)', async st => {
  const t = st === 'OPEN az' ? { ...T0, version: 4, paidTotal: 2000, remaining: 1500 } : { ...T0, version: 4, status: st, remaining: 0 };
  const x = await kur('first', [kart], missing, t);
  x.abandon.mockRejectedValue(yol404());
  const d = await ekran('H3 ' + st, x, 'first');
  for (const n of [/iadeyi bildir/, /tamamland/]) { const b = screen.queryByRole('button', { name: n }); if (b) { await userEvent.click(b); await bekle(500); } }
  yaz('    iade sonrasi', d(), screen.queryAllByRole('alert').map(a => a.textContent), (await x.rt.printReviews.interrupted('k')).map(r => [r.opId, r.external, r.returnedBy ?? null]), await kilit(x), 'kapatma', x.abandon.mock.calls.length);
});
it('H4 iade bildirildi, kapatma yaniti kayip, hesap yine az: yeniden denenebiliyor mu', async () => {
  const t = { ...T0, version: 4, paidTotal: 2000, remaining: 1500 };
  const x = await kur('first', [{ ...kart, returnedBy: 'first' }], yeter, t);
  await ekran('H4', x, 'first'); yaz('   ', await kilit(x));
});
it('H5 kart ASK, eski sunucu, tek kasa; prepareExternal yalniz iki kasada', async () => {
  const x = await kur('first', [{ ...row, card: true, confirmation: true, methodId: 'kart', tip: 0 }], missing);
  x.abandon.mockRejectedValue(yol404());
  const d = await ekran('H5 lostOps kart eski sunucu', x, 'first');
  const b = screen.queryByRole('button', { name: /Para alınmadı/ }); if (b) { await userEvent.click(b); await bekle(500); }
  yaz('    sonra', d(), screen.queryAllByRole('alert').map(a => a.textContent), await kilit(x));
});
