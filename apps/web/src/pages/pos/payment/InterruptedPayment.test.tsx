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

it('önceki kasiyerin sunucuda doğrulanan tahsilatını tekrar komut göndermeden çözer', async () => {
  const { rt, query } = await setup('other');
  query.mockResolvedValue(paid);
  const log = vi.spyOn(rt.log, 'add');
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(query).toHaveBeenCalledWith('op');
  expect(rt.engine.knownTicket('t')).toMatchObject({ version: 2 });
  expect(log).toHaveBeenCalledWith('report', expect.stringContaining('op · first → other'));
});

it.each([{ ...paid, clientOpId: 'x' }, { ...paid, ticket: { id: 'x' } },
  { ...paid, payment: { ...paid.payment, amount: 2000 } }, { ...paid, payment: { ...paid.payment, status: 'PENDING' } },
  { ...missing, cashDiff: {} }, { ...missing, print: {} }])('uyuşmayan sonuçta uyarı korunur %#', async reply => {
  const { rt, query } = await setup();
  query.mockResolvedValue(reply);
  expect(await rt.inspectPaymentReview(row, 'first')).toBe('cashDiff' in reply ? 'difference' : 'unknown');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it('erken olumsuz yanıtta iade seçeneği yoktur, geç olumsuz yanıtı da onay anında tekrar sorgular', async () => {
  const { rt, query } = await setup();
  query.mockResolvedValue(missing);
  expect(await rt.inspectPaymentReview({ ...row, at: new Date().toISOString() }, 'first')).toBe('unknown');
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  const refund = await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' });
  query.mockRejectedValue(new Error('kesinti'));
  await userEvent.click(refund);
  await waitFor(() => expect(screen.getByText('Kayıt güncellenemedi.')).toBeVisible());
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it.each([false, true])('kesintide yönetici yetkisi onay anında da geçerli olmalı (%s)', async keep => {
  const { rt, query } = await setup('manager', true);
  const log = vi.spyOn(rt.log, 'add');
  await rt.snapshots.saveOps('k', 'manager', { can: { approve: true } } as never);
  render(<InterruptedPayment rt={rt} terminalId="k" member="manager" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(screen.queryByText('Para alınmadı, işlemi kapat')).toBeNull();
  if (!keep) await rt.snapshots.saveOps('k', 'manager', null);
  await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, bağlantıyı bekle' }));
  if (keep) {
    await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toMatchObject([{ abandonBy: 'manager' }]));
    await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    expect(log).toHaveBeenCalledWith('report', expect.stringContaining('op · first → manager'));
  } else {
    await waitFor(() => expect(screen.getByText('Kayıt güncellenemedi.')).toBeVisible());
    expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  }
  expect(query).not.toHaveBeenCalled();
});

it.each([
  ['abandoned', { ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } }],
  ['recorded', paid],
  ['unknown', { ...paid, payment: { ...paid.payment, status: 'PENDING' } }],
  ['unknown', { ...paid, payment: { ...paid.payment, status: 'PENDING_DEVICE_VOID' } }],
  ['failed', { ...paid, payment: { ...paid.payment, status: 'VOIDED' } }],
  ['difference', { ...missing, ticketId: 't', abandoned: { at: row.at }, cashDiff: { id: 'c' } }],
  ['difference', { ...missing, cashDiff: { id: 'c' } }],
  ['unknown', { ...missing, ticketId: 'z', abandoned: { at: row.at } }],
  ['unknown', missing],
] as const)('karar sunucuya giderken yarışın sonucunu korur %s %#', async (result, reply) => {
  const { rt, query, abandon } = await setup();
  query.mockResolvedValue(missing);
  abandon.mockResolvedValue(reply);
  expect(await rt.inspectPaymentReview(row, 'first', true)).toBe(result);
  expect(abandon).toHaveBeenCalledWith('op', { ticketId: 't', startedByMembershipId: 'first', amount: 3500 });
});

it('eski sunucuda kapatma yoksa tahsilat kilidini korur', async () => {
  const { rt, query, abandon } = await setup();
  query.mockResolvedValue(missing);
  abandon.mockRejectedValue(new Error('404'));
  await expect(rt.inspectPaymentReview(row, 'first', true)).rejects.toThrow('404');
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('başkasının eksik ödemesi sunucu yetkili isteyince yalnız PIN ile kapanır', async () => {
  const { rt, query, abandon } = await setup('other');
  query.mockResolvedValue(missing);
  const approvers = vi.fn().mockResolvedValue([{ membershipId: 'manager', name: 'Müdür' }]);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, approvers } as never);
  abandon.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_ABANDON_APPROVAL_REQUIRED'))
    .mockResolvedValueOnce({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Müdür' } });
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
  await screen.findByText('Müdür');
  expect(approvers).toHaveBeenCalledWith('PAYMENT_ABANDONED');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toHaveLength(0));
  expect(abandon).toHaveBeenLastCalledWith('op', { ticketId: 't', amount: 3500,
    startedByMembershipId: 'first', approval: { membershipId: 'manager', pin: '1234' } });
  expect(JSON.stringify(sessionStorage)).not.toContain('1234');
});

it('ilk ödeme beklerken sonraki adisyonun kesinleşen kaydı da kontrol edilir', async () => {
  const { rt, query } = await setup();
  const second = { ...row, opId: 'op2', ticketId: 't2' };
  await rt.printReviews.confirm(second, async retain => retain());
  query.mockImplementation(async id => id === 'op' ? missing : {
    ...paid, clientOpId: 'op2', ticket: { ...paid.ticket, id: 't2' }, ticketId: 't2',
  });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await waitFor(async () => expect((await rt.printReviews.interrupted('k')).map(r => r.opId)).toEqual(['op']));
  expect(query).toHaveBeenCalledWith('op2');
});

it.each([[400, /Sunucu kapatma bilgilerini kabul etmedi/], [404, /Sunucuda kapatma işlemi bulunamadı/]] as const)(
  'kapatma yanıtı %i olunca neden gösterilir ve işlem kilitli kalır', async (status, text) => {
    const { rt, query, abandon } = await setup();
    query.mockResolvedValue(missing);
    abandon.mockRejectedValue(new ApiError(status, 'Kapatılamadı'));
    render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
    expect(await screen.findByText(text)).toHaveTextContent('Ödeme kilitli kaldı');
    await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  });

it.each(['ASK', 'CHARGED'] as const)('harici kart yeniden açıldığında çekim durumu korunur (%s)', async external => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.begin({ ...row, external, reservedHub: true, confirmation: true, methodId: 'kart', card: true, expectedRemaining: row.amount });
  rt.printReviews.finish('op');
  query.mockResolvedValue(missing);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  if (external === 'CHARGED') {
    expect(await screen.findByText(/Kart çekimi onaylandı/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Para alınmadı/ })).toBeNull();
  } else {
    expect(await screen.findByText(/Karttan para çekildi mi/)).toBeVisible();
    abandon.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
    const send = vi.spyOn(rt.results, 'save');
    await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
      opId: 'op', terminalId: 'k', ticketId: 't', cmd: expect.objectContaining({ amount: 3500, paymentMethodId: 'kart' }),
    }), { status: 'REJECTED' }));
  }
});

it.each(['not', 'MOBILE', 'tutar', 'hesap', 'yanıt kaybı', 'başka kasiyer'] as const)('harici çekim kaydında ilk işlem kimliği korunur (%s)', async durum => {
  const { rt, query } = await setup();
  const ticket = { id: 't', status: 'OPEN', version: 2, payments: [], lines: [], total: 3500, paidTotal: 0, remaining: 3500 } as unknown as Ticket;
  const entry = { ...row, card: durum !== 'MOBILE', confirmation: true as const, external: 'ASK' as const, scope: externalScope(ticket),
    methodId: 'kart', expectedRemaining: 3500, recovery: { mode: 'FULL' as const, tip: 0 } };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.begin(entry);
  rt.printReviews.finish('op');
  const latest = { ...ticket, version: 3, ticketNote: 'acele', id: durum === 'hesap' ? 'başka' : 't', total: durum === 'tutar' ? 4000 : 3500 };
  const payment = { ...paid.payment, paymentMethodId: 'kart' };
  query.mockResolvedValueOnce(missing).mockResolvedValue({ ...paid, payment,
    ticket: { ...ticket, version: 4, payments: [payment], status: 'PAID', paidTotal: 3500, remaining: 0 } });
  const command = vi.fn();
  if (durum === 'yanıt kaybı') command.mockRejectedValue(new TypeError('bağlantı'));
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, getTicket: async () => latest, command } as never);
  const attempt = rt.recordExternal(entry, durum === 'başka kasiyer' ? 'other' : 'first');
  if (durum === 'yanıt kaybı') await expect(attempt).rejects.toThrow();
  else expect(await attempt).toBe((durum === 'not' || durum === 'MOBILE'));
  if ((durum === 'not' || durum === 'MOBILE') || durum === 'yanıt kaybı') {
    expect(command).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledWith('t', { type: 'PAY', paymentMethodId: 'kart', clientOpId: 'op', version: 3, mode: 'FULL', amount: 3500, externalCardConfirmed: true });
  } else expect(command).not.toHaveBeenCalled();
  const reviews = await rt.printReviews.interrupted('k');
  if ((durum === 'not' || durum === 'MOBILE')) expect(reviews).toHaveLength(0);
  else expect(reviews).toMatchObject([{ opId: 'op', external: durum === 'başka kasiyer' ? 'ASK' : 'CHARGED' }]);
});

it.each([['not isterse', 2, true], ['başka nedenle reddederse', 1, false]] as const)(
  'çekilmiş kartın kaydında sunucu %s aynı işlem en çok bir kez notla yinelenir', async (_, sent, recorded) => {
  const { rt, query } = await setup();
  const ticket = { id: 't', status: 'OPEN', version: 2, payments: [], lines: [], total: 3500, paidTotal: 0, remaining: 3500 } as unknown as Ticket;
  const entry = { ...row, card: true, confirmation: true as const, external: 'ASK' as const, scope: externalScope(ticket),
    methodId: 'kart', expectedRemaining: 3500, recovery: { mode: 'FULL' as const, tip: 0 } };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.begin(entry);
  rt.printReviews.finish('op');
  query.mockResolvedValueOnce(missing).mockResolvedValue({ ...paid, payment: { ...paid.payment, paymentMethodId: 'kart' },
    ticket: { ...ticket, version: 3, payments: [{ ...paid.payment, paymentMethodId: 'kart' }], status: 'PAID', paidTotal: 3500, remaining: 0 } });
  const command = vi.fn().mockRejectedValueOnce(new ApiError(400, 'Ret', recorded ? 'POS_PAY_NOTE_REQUIRED' : 'POS_PAY_AMOUNT'));
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, getTicket: async () => ticket, command } as never);
  const attempt = rt.recordExternal(entry, 'first');
  if (recorded) expect(await attempt).toBe(true);
  else await expect(attempt).rejects.toMatchObject({ code: 'POS_PAY_AMOUNT' });
  expect(command).toHaveBeenCalledTimes(sent);
  if (recorded) expect(command.mock.calls[1]).toEqual(['t', { ...command.mock.calls[0][1], note: 'Sonradan kaydedildi' }]);
  expect(await rt.printReviews.interrupted('k')).toHaveLength(recorded ? 0 : 1);
});

it('eski belirsiz tahsilat yalnız kendi cihazında ve tek inceleme olarak geri gelir', async () => {
  const { rt } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.db.put('meta', [{ ...row, card: true }, { ...row, opId: 'other', terminalId: 'other' }], 'lostOps');
  rt.setTerminal('k', { businessId: 'b' });
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', card: true }]));
  expect(await rt.printReviews.interrupted('other')).toHaveLength(0);
  await expect(rt.printReviews.verify('k', 't')).rejects.toThrow();
});

it.each([[true, 'PAID'], [false, 'PAID'], [true, 'MERGED']] as const)('kapanmış adisyonda harici iade iki adımla teyit edilir, cihazdan para hareketi yapılmaz (card=%s, %s)', async (card, status) => {
  const { rt, query, abandon } = await setup();
  const entry = { ...row, card, external: 'CHARGED' as const, methodId: card ? 'card' : 'MOBILE', confirmation: true as const };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue(missing);
  abandon.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
  const command = vi.fn();
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, command,
    getTicket: async () => ({ id: 't', status, remaining: status === 'MERGED' ? 3500 : 0 }) } as never);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(screen.queryByText(/Çekmeceyi/)).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' }));
  expect(abandon).not.toHaveBeenCalled();
  await userEvent.click(await screen.findByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
  await waitFor(() => expect(abandon).toHaveBeenCalledWith('op', { ticketId: 't', startedByMembershipId: 'first', amount: 3500 }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(command).not.toHaveBeenCalled();
});

it('cihaz iadesi sırasında sunucu ödemeyi kaydettiyse inceleme ve uyarı yeniden açılışta korunur', async () => {
  const { rt, query, abandon } = await setup();
  const entry = { ...row, card: true, external: 'CHARGED' as const, methodId: 'card', confirmation: true as const };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue(missing);
  abandon.mockResolvedValue(paid);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon,
    getTicket: async () => ({ id: 't', status: 'OPEN', remaining: 100 }) } as never);
  expect(await rt.inspectPaymentReview(entry, 'first', true, undefined, true)).toBe('reviewReturn');
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', returnedBy: 'first' }]);
  query.mockResolvedValue(paid);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByText(/Çekim sunucuda kayıtlı/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Karttan çekildi|iadeyi bildir|Para alınmadı/ })).toBeNull();
  expect(abandon).toHaveBeenCalledTimes(1);
});

it.each(['açık', 'bekleyen', 'farklı adisyon', 'yanlış sorgu', 'eksik onay'] as const)('cihaz iadesi bildirimi engellenir (%s)', async reason => {
  const { rt, query, abandon } = await setup();
  const entry = { ...row, card: true, external: 'CHARGED' as const, methodId: 'card', confirmation: true as const };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue(reason === 'yanlış sorgu' ? { ...missing, ticketId: 'other' } : missing);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon,
    getTicket: async () => ({ id: reason === 'farklı adisyon' ? 'other' : 't', status: 'OPEN',
      remaining: reason === 'açık' ? row.amount : 0, pendingTotal: reason === 'bekleyen' ? row.amount : 0 }) } as never);
  expect(await rt.inspectPaymentReview(entry, 'first', true, undefined, reason !== 'eksik onay')).toBe('unknown');
  expect(abandon).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op' }]);
});

it('başka sekmede kart çekimi doğrulanınca eski ekrandan alınmadı göndermez', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  query.mockImplementationOnce(async () => {
    await rt.printReviews.markCharged(ask);
    return missing;
  });
  await rt.inspectPaymentReview(ask, 'first', true);
  expect(abandon).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

it('alınmadı kararı yoldayken eski sekme çekimi kaydedemez, bağlantı gelince kapatma yinelenir', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  query.mockResolvedValue(missing);
  abandon.mockImplementationOnce(async () => {
    await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
    throw new Error('Yanıt kayboldu');
  }).mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('Yanıt kayboldu');
  expect(await rt.inspectPaymentReview(ask, 'first', true)).toBe('abandoned');
});

it.each([400, 403, 404, 408, 409, 429, 500])('harici kart kapatma yanıtı %i iken yalnız kesin ret çekim kaydını açar', async status => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  query.mockResolvedValue(missing);
  abandon.mockRejectedValueOnce(new ApiError(status, 'İlk yanıt')).mockRejectedValue(new ApiError(403, 'İkinci yanıt'));
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('İlk yanıt');
  if ([400, 403, 404].includes(status)) {
    await rt.printReviews.markCharged(ask);
    expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
  } else {
    await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('İkinci yanıt');
    await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  }
});

it('iki sekme de kapatma isterse ilk ret ikinci istek sonuçlanmadan çekim kaydını açmaz', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  query.mockResolvedValue(missing);
  const reject: (() => void)[] = [];
  abandon.mockImplementation(() => new Promise((_, fail) => reject.push(() => fail(new ApiError(404, 'Yok')))));
  const close = () => expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('Yok');
  const first = close();
  await waitFor(() => expect(reject).toHaveLength(1));
  const second = close();
  await waitFor(() => expect(reject).toHaveLength(2));
  reject[0]();
  await first;
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  reject[1]();
  await second;
  await rt.printReviews.markCharged(ask);
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

it.each([403, 404])('kesintide ertelenen kart kapatması %i ile reddedilince otomatik tekrar durur, fiş kontrolü açılır', async status => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const,
    methodId: 'kart', recovery: { mode: 'FULL' as const, tip: 0 }, expectedRemaining: row.amount };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  await rt.printReviews.deferAbandon(ask, 'first');
  query.mockResolvedValue(missing);
  abandon.mockRejectedValue(new ApiError(status, 'Ret'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByRole('button', { name: /Karttan çekildi, kaydet/ });
  expect(abandon).toHaveBeenCalledOnce();
  const [saved] = await rt.printReviews.interrupted('k');
  expect(saved.abandonBy).toBeUndefined();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('ertelenen kararın ilk yanıtı kayıpsa sonraki ret yalnız otomatik tekrarı durdurur', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  await rt.printReviews.deferAbandon(ask, 'first');
  const [queued] = await rt.printReviews.interrupted('k');
  query.mockResolvedValue(missing);
  abandon.mockRejectedValueOnce(new Error('Ağ')).mockRejectedValue(new ApiError(403, 'Ret'));
  await expect(rt.inspectPaymentReview(queued, 'first', true)).rejects.toThrow('Ağ');
  expect((await rt.printReviews.interrupted('k'))[0].abandonBy).toBe('first');
  await expect(rt.inspectPaymentReview(queued, 'first', true)).rejects.toThrow('Ret');
  const [saved] = await rt.printReviews.interrupted('k');
  expect(saved.abandonBy).toBeUndefined();
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  expect(await rt.inspectPaymentReview(queued, 'first', true)).toBe('unknown');
  expect(abandon).toHaveBeenCalledTimes(2);
});

it('yanıtı kayıp kart kapatması ancak son denemeden iki dakika sonra kesin yok yanıtıyla çözülür', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  const start = Date.now();
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  query.mockResolvedValue(missing);
  abandon.mockRejectedValue(new Error('Ağ'));
  await expect(rt.inspectPaymentReview(ask, 'first', true)).rejects.toThrow('Ağ');
  const [locked] = await rt.printReviews.interrupted('k');
  time.mockReturnValue(start + 119_999);
  await rt.inspectPaymentReview(locked, 'first');
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  time.mockReturnValue(start + 120_000);
  query.mockRejectedValueOnce(new Error('Kesinti'));
  await rt.inspectPaymentReview(locked, 'first');
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  await rt.inspectPaymentReview(locked, 'first');
  await rt.printReviews.markCharged(ask);
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
  expect(abandon).toHaveBeenCalledOnce();
});

it('gecikmiş sorgu ve eski ret daha yeni kapatmanın kilidini kaldıramaz', async () => {
  const { rt, query } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  const start = Date.now();
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  expect(await rt.printReviews.claimExternalClose(ask)).toBe(true);
  const [before] = await rt.printReviews.interrupted('k');
  time.mockReturnValue(start + 120_000);
  query.mockImplementationOnce(async () => {
    expect(await rt.printReviews.claimExternalClose(before)).toBe(true);
    return missing;
  }).mockResolvedValue(missing);
  expect(await rt.inspectPaymentReview(before, 'first')).toBe('unknown');
  const [pending] = await rt.printReviews.interrupted('k');
  expect(pending.closingExternal).toBe(2);
  time.mockReturnValue(start + 240_000);
  expect(await rt.inspectPaymentReview(pending, 'first')).toBe('missing');
  const [fresh] = await rt.printReviews.interrupted('k');
  expect(await rt.printReviews.claimExternalClose(fresh)).toBe(true);
  await rt.printReviews.undoExternalClose(before, true);
  await expect(rt.printReviews.markCharged(fresh)).rejects.toThrow();
});

it('ertelenen nakit kapatması reddedilince yönetici onayı yeniden istenebilir', async () => {
  const { rt, query, abandon } = await setup('other');
  await rt.printReviews.deferAbandon(row, 'other');
  query.mockResolvedValue(missing);
  const approvers = vi.fn().mockResolvedValue([{ membershipId: 'manager', name: 'Müdür' }]);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, approvers } as never);
  abandon.mockRejectedValue(new ApiError(403, 'Onay', 'POS_ABANDON_APPROVAL_REQUIRED'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
  await screen.findByText('Müdür');
  expect(abandon).toHaveBeenCalledTimes(2);
  expect((await rt.printReviews.interrupted('k'))[0].abandonBy).toBeUndefined();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('ertelenen kart kapatması iki yanıtsız istekten sonra son denemeden itibaren doğrulama bekler', async () => {
  const { rt, query, abandon } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const, methodId: 'kart' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  await rt.printReviews.deferAbandon(ask, 'first');
  const start = Date.now();
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  const read = async () => (await rt.printReviews.interrupted('k'))[0];
  query.mockResolvedValue(missing);
  abandon.mockRejectedValue(new Error('Ağ'));
  await expect(rt.inspectPaymentReview(await read(), 'first', true)).rejects.toThrow('Ağ');
  time.mockReturnValue(start + 30_000);
  await expect(rt.inspectPaymentReview(await read(), 'first', true)).rejects.toThrow('Ağ');
  time.mockReturnValue(start + 120_000);
  expect(await rt.inspectPaymentReview(await read(), 'first', true)).toBe('unknown');
  await expect(rt.printReviews.markCharged(ask)).rejects.toThrow();
  time.mockReturnValue(start + 150_000);
  expect(await rt.inspectPaymentReview(await read(), 'first', true)).toBe('missing');
  expect((await read()).abandonBy).toBeUndefined();
  expect(abandon).toHaveBeenCalledTimes(2);
  await rt.printReviews.markCharged(ask);
});

it('kapatılmış işlemde çekim kaydı ve ana kasa kilidi yalnız cihaz iadesi teyidinden sonra kalkar', async () => {
  const { rt, query, abandon } = await setup();
  const charged = { ...row, card: true, external: 'CHARGED' as const, confirmation: true as const,
    methodId: 'kart', reservedHub: true, expectedRemaining: row.amount };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(charged);
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
  const save = vi.spyOn(rt.results, 'save');
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByText(/Kart çekildi ancak işlem kapatılmış/);
  expect(screen.queryByRole('button', { name: /Para alınmadı|Karttan çekildi, kaydet/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' }));
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  expect(save).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toHaveLength(0));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ opId: 'op' }), { status: 'REJECTED' });
  expect(abandon).not.toHaveBeenCalled();
});

it('eski sorgu sırasında başka sekme çekimi doğrularsa kapatıldı yanıtı ayırmayı bırakamaz', async () => {
  const { rt, query } = await setup();
  const ask = { ...row, card: true, external: 'ASK' as const, confirmation: true as const,
    methodId: 'kart', reservedHub: true, expectedRemaining: row.amount };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(ask);
  query.mockImplementation(async () => {
    await rt.printReviews.markCharged(ask);
    return { ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } };
  });
  const save = vi.spyOn(rt.results, 'save');
  expect(await rt.inspectPaymentReview(ask, 'first')).not.toBe('abandoned');
  expect(save).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

it('kayıp işlem taraması ana kasaya ayrılmamış kart çekimini kapatıldı yanıtıyla silemez', async () => {
  const { rt, query } = await setup();
  await rt.printReviews.remove('k', 'op');
  const charged = { ...row, card: true, external: 'CHARGED' as const, methodId: 'kart' };
  await rt.printReviews.restore(charged);
  await rt.rememberLostOp({ ...charged, label: 'Kart' });
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
  await rt.checkLostOps();
  expect(query).toHaveBeenCalledWith('op');
  expect(rt.hasLostPayment('t')).toBe(true);
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'CHARGED' }]);
});

it('kapatılmış çekimin cihaz iadesini başka kullanıcı teyit edemez', async () => {
  const { rt, query, abandon } = await setup('other');
  const charged = { ...row, card: true, external: 'CHARGED' as const, methodId: 'kart', confirmation: true as const };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(charged);
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Mert' } });
  expect(await rt.inspectPaymentReview(charged, 'other', true, undefined, true)).toBe('closedCharge');
  expect((await rt.printReviews.interrupted('k'))[0].returnedBy).toBeUndefined();
  expect(abandon).not.toHaveBeenCalled();
});

it('iki fark tutarını toplar, yeni tahsilat veya kapatma önermez', async () => {
  const { rt, query } = await setup();
  query.mockResolvedValue({ ...missing, cashDiff: { id: 'a', amount: 500, resolution: 'KEPT' },
    cashDiffRest: { id: 'b', amount: 1000, resolution: 'REFUNDED' } });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByText(/Görünen farkların toplamı.*15,00/)).toBeVisible();
  expect(screen.getByText(/Kasada kaldı.*5,00/)).toBeVisible();
  expect(screen.getByText(/İade edildi.*10,00/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Para alınmadı/ })).toBeNull();
});

async function recovered(member: string, acceptsStartedBy: boolean, mode: 'FULL' | 'ITEMS' | 'SPLIT' = 'FULL') {
  const { rt, query, abandon } = await setup(member);
  const ticket = { id: 't', tableId: 'a', status: 'OPEN', version: 2, payments: [], lines: [], total: 3500, paidTotal: 0, remaining: 3500 } as unknown as Ticket;
  const entry = { ...row, external: 'CHARGED' as const, methodId: 'mobile', confirmation: true as const,
    expectedRemaining: 3500, scope: externalScope(ticket), recovery: recoveryFields({ mode, tip: 75 }) };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue({ ...missing, acceptsStartedBy });
  const command = vi.fn(async () => {
    const receipt = { ...ticket, version: 3, status: 'PAID', paidTotal: 3500, remaining: 0,
      payments: [{ ...paid.payment, paymentMethodId: entry.methodId, tip: 75 }] };
    query.mockResolvedValue({ ...paid, ticket: receipt });
    return receipt;
  });
  const approvers = vi.fn().mockResolvedValue([{ membershipId: 'manager', name: 'Müdür' }]);
  vi.mocked(rt.api).mockReturnValue({ command, approvers, abandonPayment: abandon, opStatus: query, getTicket: async () => ticket } as never);
  return { rt, entry, ticket, command, approvers, abandon, query };
}

it.each(['FULL', 'SPLIT', 'ITEMS'] as const)('hesap değişince %s için tutar kaydını tekrar onaylatır', async mode => {
  const { rt, ticket, command } = await recovered('first', false, mode);
  ticket.tableId = 'b';
  ticket.total = ticket.remaining = 5100;
  if (mode === 'SPLIT') ticket.split = { mode: 'EQUAL', parts: 2, paidParts: 0, nextShare: 2550 };
  if (mode === 'ITEMS') ticket.split = { mode: 'ITEMS', groups: [] };
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Karttan çekildi, kaydet/ }));
  expect(await screen.findByText(/Hesap veya ödeme dağılımı değişti.*16,00/)).toBeVisible();
  if (mode === 'ITEMS') expect(screen.getByText(/Tutar kişiye veya ürüne yazılmayacak/)).toBeVisible();
  if (mode === 'SPLIT') expect(screen.getByText(/Eşit bölme sona erecek/)).toBeVisible();
  ticket.version++;
  ticket.total = ticket.remaining = 6100;
  await userEvent.click(await screen.findByRole('button', { name: /Tutar olarak kaydet/ }));
  expect(await screen.findByText(/Kayıttan sonra.*26,00/)).toBeVisible();
  expect(command).not.toHaveBeenCalled();
  await userEvent.click(await screen.findByRole('button', { name: /Tutar olarak kaydet/ }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toHaveLength(0));
  expect(command).toHaveBeenCalledExactlyOnceWith('t', { type: 'PAY', clientOpId: 'op', version: 3,
    mode: 'AMOUNT', amount: 3500, tip: 75, externalCardConfirmed: true, paymentMethodId: 'mobile' });
});

it('eski sunucuda başka çalışanın çekimini yazma yolu kapalıdır', async () => {
  const { rt, entry, command } = await recovered('other', false);
  expect(await rt.recordExternal(entry, 'other')).toBe(false);
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(screen.queryByRole('button', { name: /kaydet/ })).toBeNull();
  expect(command).not.toHaveBeenCalled();
});

it('başka kasiyerin tahsilatına ayrı yönetici onayı alır, ilk kimliği korur', async () => {
  const { rt, command, approvers, abandon } = await recovered('other', true);
  command.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Önceki kasiyerin çekimini kaydet/ }));
  await screen.findByText('Müdür');
  expect(approvers).toHaveBeenCalledWith('CHARGE_RECORD');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toHaveLength(0));
  expect(command).toHaveBeenCalledTimes(2);
  expect(command).toHaveBeenLastCalledWith('t', expect.objectContaining({ mode: 'AMOUNT', amount: 3500, tip: 75,
    clientOpId: 'op', startedByMembershipId: 'first', approval: { membershipId: 'manager', pin: '1234' } }));
  expect(abandon).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain('1234');
});

it('diğer kasiyer hatalı ekran bilgisiyle henüz teyitsiz işlemi çekildi sayamaz', async () => {
  const { rt, entry, command } = await recovered('other', true);
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore({ ...entry, external: 'ASK' });
  await expect(rt.recordExternal(entry, 'other')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ external: 'ASK' }]);
  expect(command).not.toHaveBeenCalled();
});

it('onay sırasında eski sunucuya düşerse yönetici bilgisi gönderilmez', async () => {
  const { rt, entry, query, command } = await recovered('other', true);
  query.mockResolvedValue(missing);
  expect(await rt.recordExternal(entry, 'other', { approval: { membershipId: 'manager', pin: '1234' } })).toBe(false);
  expect(command).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

const reversedRow = { ...row, card: true, external: 'CHARGED' as const, methodId: 'card', confirmation: true as const, returnedBy: 'first' };

it.each(['VOIDED', 'RETURNED'])('cihaz iadesi yalnız aynı ödemenin doğrulanmış %s sonucu ile kapanır', async status => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(reversedRow);
  const payment = { ...paid.payment, status };
  const item = { ...payment, paymentMethodId: 'card' };
  const reply = { ...paid, payment, ticket: { ...paid.ticket, total: 3500, paidTotal: 0, remaining: 3500, lines: [], payments: [item] } };
  for (const payments of [[], [item, item], [{ ...item, paymentMethodId: 'other' }], [{ ...item, amount: 1 }], [{ ...item, status: 'SUCCESS' }], [{ ...item, id: 'other' }]]) {
    query.mockResolvedValue({ ...reply, ticket: { ...reply.ticket, payments } });
    expect(await rt.inspectPaymentReview(reversedRow, 'first')).not.toBe('reversed');
  }
  query.mockResolvedValue(reply);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(rt.engine.knownTicket('t')).toMatchObject({ remaining: 3500 });
  expect(abandon).not.toHaveBeenCalled();
});

it('iadesi uyuşmayan ilk kaydı kapatmadan sonraki kayda geçip geri döner', async () => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(reversedRow);
  await rt.printReviews.restore({ ...row, opId: 'other', ticketId: 't2', ticket: '#13', confirmation: true });
  query.mockImplementation(async id => id === 'op' ? paid : { ...missing, clientOpId: id });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByText(/Çekim sunucuda kayıtlı/)).toBeVisible();
  await userEvent.click(await screen.findByRole('button', { name: 'Sonraki kayıt' }));
  expect(await screen.findByText(/#13/)).toBeVisible();
  await userEvent.click(await screen.findByRole('button', { name: 'Sonraki kayıt' }));
  expect(await screen.findByText(/Çekim sunucuda kayıtlı/)).toBeVisible();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(2);
  expect(abandon).not.toHaveBeenCalled();
});

it('önceki kasiyerin kilitli kaydı kendi ödememe erişimi engellemez', async () => {
  const { rt, query, abandon } = await setup('other', true);
  await rt.printReviews.restore({ ...row, membershipId: 'other', opId: 'other', ticketId: 't2', ticket: '#13', confirmation: true });
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Sonraki kayıt' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByText(/#13/)).toBeVisible();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(2);
  expect(query).not.toHaveBeenCalled();
  expect(abandon).not.toHaveBeenCalled();
});

const askLegacy = { ...row, card: true, external: 'ASK' as const, methodId: 'kart', expectedRemaining: 3500, reservedHub: true, confirmation: true as const };
const missingRoute = new ApiError(404, 'Yok', undefined, { statusCode: 404, message: 'Cannot POST /api/pos/ops/op/abandon', error: 'Not Found' });

it('eski sunucuda yalnız kasiyerin çekilmediğini onayladığı kartı ikinci sorgudan sonra yerelde kapatır', async () => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(askLegacy);
  query.mockResolvedValue(missing);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, getTicket: async () => ({ id: 't', appliedOps: [] }) } as never);
  abandon.mockRejectedValue(missingRoute);
  const log = vi.spyOn(rt.log, 'add');
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(query.mock.invocationCallOrder.at(-1)).toBeGreaterThan(abandon.mock.invocationCallOrder[0]);
  expect(await rt.db.get('meta', 'hubCloudResult:k')).toMatchObject([{ hold: { opId: 'op' }, result: { status: 'REJECTED' } }]);
  expect(log).toHaveBeenCalledWith('report', expect.stringContaining('yerelde kapatıldı'));
});

it.each([paid, null, { ...missing, clientOpId: 'other' }, { ...missing, ticketId: 'wrong' }, { ...missing, cashDiff: {} },
  { ...missing, abandoned: { at: 'now' } }, { ...missing, payment: paid.payment }, { ...missing, print: {} }])(
  'eski sunucuda ikinci yanıt kesin değilse çekim kontrolü korunur (%#)', async reply => {
    const { rt, query, abandon } = await setup();
    await rt.printReviews.remove('k', 'op');
    await rt.printReviews.restore(askLegacy);
    query.mockResolvedValueOnce(missing).mockResolvedValueOnce(reply);
    vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, getTicket: async () => ({ id: 't', appliedOps: [] }) } as never);
    abandon.mockRejectedValue(missingRoute);
    await expect(rt.inspectPaymentReview(askLegacy, 'first', true)).rejects.toThrow('Yok');
    expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', external: 'ASK' }]);
    expect(await rt.db.get('meta', 'hubCloudResult:k')).toBeUndefined();
  });

it.each([{ id: 'elsewhere' }, { id: 't', appliedOps: ['OP'] }])('eski sunucuda adisyon kanıtı çelişkiliyse kasayı açmaz (%#)', async ticket => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(askLegacy);
  query.mockResolvedValue(missing);
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, abandonPayment: abandon, getTicket: async () => ticket } as never);
  abandon.mockRejectedValue(missingRoute);
  await expect(rt.inspectPaymentReview(askLegacy, 'first', true)).rejects.toThrow('Yok');
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', external: 'ASK' }]);
  expect(await rt.db.get('meta', 'hubCloudResult:k')).toBeUndefined();
});

it.each([
  [403, 'POS_APPROVER_PIN_INVALID', 'Yanlış PIN', /Onay PIN'i hatalı.*2 deneme/],
  [423, 'POS_PIN_LOCKED', 'PIN kilitli', /Çok fazla hatalı deneme/],
  [409, 'TICKET_VERSION', 'Adisyon değişti. Hesabı kontrol edin.', /Adisyon değişti. Hesabı kontrol edin/],
] as const)('başka kasiyerin kartını işlerken %i yanıtının nedenini gösterir, çekimi korur', async (status, code, message, expected) => {
  const { rt, command, abandon } = await recovered('other', true);
  command.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED'))
    .mockRejectedValueOnce(new ApiError(status, message, code, { attemptsLeft: 2 }));
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Önceki kasiyerin çekimini kaydet/ }));
  await screen.findByText('Müdür');
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  expect(await screen.findByText(expected)).toBeVisible();
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', external: 'CHARGED' }]);
  expect(command).toHaveBeenCalledTimes(2);
  expect(abandon).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain('1234');
});

it('kaynak kasa dönmezse ana kasada yalnız adisyon iptaliyle çekim kalkmaz, doğrulanmış iade çözebilir', async () => {
  const { rt, query, abandon } = await setup();
  const remote = { ...row, card: true, external: 'CHARGED' as const, methodId: 'card', confirmation: true as const,
    originTerminalId: 'source', expectedRemaining: 3500 };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(remote);
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  expect(await rt.inspectPaymentReview(remote, 'first', true, undefined, true)).toBe('unknown');
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  const payment = { ...paid.payment, status: 'RETURNED' };
  query.mockResolvedValue({ ...paid, payment, ticket: { ...paid.ticket, payments: [{ ...payment, paymentMethodId: 'card' }],
    total: 3500, paidTotal: 0, remaining: 3500, lines: [] } });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(abandon).not.toHaveBeenCalled();
});

it.each([true, false])('ana kasada kaynağı belirtilen çekimde ikinci işlem önerilmez (isim: %s)', async named => {
  const { rt, query, abandon } = await setup();
  await rt.printReviews.remove('k', 'op');
  const remote = { ...row, card: true, external: 'CHARGED' as const, confirmation: true as const,
    originTerminalId: 'private-id', originTerminalName: named ? 'Teras 2' : undefined, methodId: 'card' };
  await rt.printReviews.restore(remote);
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Çekimi bildiren kasa');
  if (named) expect(dialog).toHaveTextContent('Teras 2');
  expect(dialog).not.toHaveTextContent('private-id');
  expect(dialog).toHaveTextContent('Kasaya erişemiyorsanız');
  expect(dialog).not.toHaveTextContent('Ödeme kaydı kontrol ediliyor.');
  expect(screen.queryByRole('button', { name: /kaydet|iptal veya iadeyi bildir|Para alınmadı/i })).toBeNull();
  expect(abandon).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it.each([false, true])('diğer kasada kart penceresi hâlâ açıkken ana kasa ayırmayı kapatamaz (kesinti: %s)', async offline => {
  const { rt, query, abandon } = await setup('first', offline);
  await rt.printReviews.remove('k', 'op');
  const reserve = { ...row, card: true, confirmation: true as const,
    originTerminalId: 'source', originTerminalName: 'Teras', methodId: 'card', expectedRemaining: 3500 };
  await rt.printReviews.restore(reserve);
  query.mockResolvedValue(missing);
  abandon.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  if (offline) {
    await expect(rt.printReviews.deferAbandon(reserve, 'first')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    expect((await rt.printReviews.interrupted('k'))[0].abandonBy).toBeUndefined();
  } else {
    expect(await rt.inspectPaymentReview(reserve, 'first', true)).toBe('unknown');
    expect(abandon).not.toHaveBeenCalled();
  }
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Teras');
  expect(screen.queryByRole('button', { name: /Para alınmadı/ })).toBeNull();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('eski ana kasanın sıraya aldığı kapatma farklı kasiyer girince de kaynak kasaya engel olmaz', async () => {
  const { rt, query, abandon } = await setup('other');
  const old = { ...row, card: true, confirmation: true as const,
    originTerminalId: 'source', methodId: 'card', abandonBy: 'first' };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(old);
  query.mockResolvedValue(missing);
  await rt.inspectPaymentReview(old, 'other');
  expect(abandon).not.toHaveBeenCalled();
  const rows = await rt.printReviews.interrupted('k');
  expect(rows).toHaveLength(1);
  expect(rows[0].abandonBy).toBeUndefined();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('inceleme açıkken kasiyer değişirse önceki kasiyerin kapatma ekranı devredilmez', async () => {
  const { rt, query, abandon } = await setup();
  query.mockResolvedValue(missing);
  const view = render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByRole('button', { name: 'Para alınmadı, işlemi kapat' })).toBeVisible();

  query.mockClear().mockRejectedValue(new Error('Yeni oturum henüz doğrulanamadı'));
  rt.staff = { membershipId: 'other', name: 'Ada' };
  view.rerender(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await waitFor(() => expect(query).toHaveBeenCalledWith('op'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Kontrol et' })).toBeNull();
  expect(abandon).not.toHaveBeenCalled();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

async function remoteReview(member: string, supported = true) {
  const ctx = await recovered(member, supported);
  const { rt, entry, command, query, ticket } = ctx;
  const remote = { ...entry, paymentCurrency: 'TRY', originTerminalId: 'remote', originTerminalName: 'Teras', card: true,
    scope: undefined, recovery: undefined };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(remote);
  command.mockImplementation(async () => {
    const receipt = { ...ticket, version: 3, status: 'PAID', paidTotal: 3500, remaining: 0,
      payments: [{ ...paid.payment, paymentMethodId: entry.methodId, tip: 0 }] };
    query.mockResolvedValue({ ...paid, ticket: receipt });
    return receipt;
  });
  return { ...ctx, remote };
}

it.each(['first', 'other', 'ayırma'])('uzak çekimde %s tutarı görüp yönetici PIN’i vermeden kayıt oluşmaz', async scenario => {
  const member = scenario === 'ayırma' ? 'other' : scenario;
  const { rt, command, approvers, abandon, remote } = await remoteReview(member);
  if (scenario === 'ayırma') {
    await rt.printReviews.remove('k', 'op');
    await rt.printReviews.restore({ ...remote, external: undefined });
  }
  render(<InterruptedPayment rt={rt} terminalId="k" member={member} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Yetkiliyle çöz|Karttan çekildi/ }));
  expect(await screen.findByText(/Bahşiş ve kişi dağılımı/)).toBeVisible();
  await userEvent.click(await screen.findByRole('button', { name: /Fişi doğruladım.*35,00/ }));
  await screen.findByText('Müdür');
  expect(approvers).toHaveBeenCalledWith('CHARGE_RECORD');
  expect(command).not.toHaveBeenCalled();
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(command).toHaveBeenCalledTimes(1);
  expect(command).toHaveBeenCalledWith('t', { type: 'PAY', version: 2, mode: 'AMOUNT', amount: 3500,
    paymentMethodId: 'mobile', externalCardConfirmed: true, clientOpId: 'op', startedByMembershipId: 'first',
    approval: { membershipId: 'manager', pin: '1234' } });
  expect(abandon).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain('1234');
});

it.each(['eski', 'onaysız', 'değişen', 'fazla'])('uzak çekimde %s kayıt gönderilmez', async why => {
  const { rt, remote, ticket, command } = await remoteReview('first', why !== 'eski');
  let key: string | undefined;
  const preview = () => rt.recordExternal(remote, 'first', { onChange: change => { key = change.key; } });
  expect(await preview()).toBe(false);
  if (why !== 'eski') expect(key).toBeTruthy();
  if (why === 'değişen') ticket.version++;
  if (why === 'fazla') ticket.remaining = 2500;
  expect(await rt.recordExternal(remote, 'first', { accepted: key, approval: why === 'onaysız' ? undefined :
    { membershipId: 'manager', pin: '1234' } })).toBe(false);
  expect(command).not.toHaveBeenCalled();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('uzak çekimde yönetici PIN ekranındayken adisyon değişirse eski onay kullanılamaz', async () => {
  const { rt, ticket, command, abandon } = await remoteReview('first');
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Yetkiliyle çöz/ }));
  await userEvent.click(await screen.findByRole('button', { name: /Fişi doğruladım/ }));
  await screen.findByText('Müdür');
  ticket.version++;
  ticket.total = ticket.remaining = 4100;
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  expect(await screen.findByText(/₺41,00/)).toHaveTextContent('₺6,00');
  expect(command).not.toHaveBeenCalled();
  expect(abandon).not.toHaveBeenCalled();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('uzak çekimde işlem diğer kasada kapanmışsa açık kalan onay ekranı tahsilat yazamaz', async () => {
  const { rt, remote, query, command } = await remoteReview('other');
  let accepted: string | undefined;
  await rt.recordExternal(remote, 'other', { onChange: change => { accepted = change.key; } });
  expect(accepted).toBeTruthy();
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  expect(await rt.recordExternal(remote, 'other', { accepted, approval: { membershipId: 'manager', pin: '1234' } })).toBe(false);
  expect(command).not.toHaveBeenCalled();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

const deviceReport = { at: '2026-12-27T10:10:00Z', byName: 'Ada', approvedBy: 'Müdür' };
const returnedOp = { ...missing, acceptsDeviceReturn: true, ticketId: 't',
  abandoned: { at: deviceReport.at, byName: 'Ada', returnedOnDevice: deviceReport } };

it.each([true, false])('cihaz iade beyanı yalnız fiş kontrolü ve yetkili PIN’inden sonra iletilir (önce kapalı: %s)', async closed => {
  const { rt, query, abandon, command } = await remoteReview('other');
  query.mockResolvedValue(closed ? { ...returnedOp, abandoned: { ...returnedOp.abandoned, returnedOnDevice: null } } :
    { ...missing, acceptsDeviceReturn: true, acceptsStartedBy: true });
  abandon.mockResolvedValue(returnedOp);
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' }));
  expect(screen.queryByRole('button', { name: /Yetkiliyle çöz/ })).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
  await screen.findByText('Müdür');
  expect(abandon).not.toHaveBeenCalled();
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(abandon).toHaveBeenCalledTimes(1);
  expect(abandon).toHaveBeenCalledWith('op', { ticketId: 't', startedByMembershipId: 'first', amount: 3500,
    returnedOnDevice: true, approval: { membershipId: 'manager', pin: '1234' } });
  expect(command).not.toHaveBeenCalled();
});

it('cihaz iade beyanı kaynak kasaya ulaşınca ikinci iade istemez', async () => {
  const { rt, query, abandon, command } = await recovered('first', true);
  query.mockResolvedValue(returnedOp);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(abandon).not.toHaveBeenCalled();
  expect(command).not.toHaveBeenCalled();
});

it.each([null, { ...deviceReport, approvedBy: '' }, { ...deviceReport, at: 'geçersiz' }])('cihaz iade beyanı eksikse kilit kalkmaz %#', async proof => {
  const { rt, remote, query, abandon } = await remoteReview('first');
  query.mockResolvedValue({ ...missing, acceptsDeviceReturn: true });
  abandon.mockResolvedValue({ ...returnedOp, abandoned: { ...returnedOp.abandoned, returnedOnDevice: proof } });
  expect(await rt.inspectPaymentReview(remote, 'first', true, { membershipId: 'manager', pin: '1234' }, true)).toBe('unknown');
  expect(abandon).toHaveBeenCalledOnce();
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('cihaz iade beyanı yanıtı kaybolunca ikinci kayıt engellenir ve düz kapatma yeterli olmaz', async () => {
  const { rt, remote, query, abandon, command } = await remoteReview('other');
  query.mockResolvedValue({ ...missing, acceptsStartedBy: true, acceptsDeviceReturn: true });
  abandon.mockRejectedValueOnce(new Error('Yanıt kayboldu'));
  await expect(rt.inspectPaymentReview(remote, 'other', true, { membershipId: 'manager', pin: '1234' }, true))
    .rejects.toThrow('Yanıt kayboldu');
  const [pending] = await rt.printReviews.interrupted('k');
  expect(pending.returnedBy).toBe('other');
  expect(JSON.stringify(pending)).not.toContain('1234');
  await expect(rt.recordExternal(remote, 'other')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  query.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  expect(await rt.inspectPaymentReview(pending, 'other')).toBe('unknown');
  query.mockResolvedValue(paid);
  expect(await rt.inspectPaymentReview(pending, 'other')).toBe('reviewReturn');
  query.mockResolvedValue(returnedOp);
  expect(await rt.inspectPaymentReview(pending, 'other')).toBe('reversed');
  expect(abandon).toHaveBeenCalledOnce();
  expect(command).not.toHaveBeenCalled();
});

const transferredPayment = { ...paid, ticket: null, ticketId: 't', hidden: true, type: 'PAY',
  payment: { ...paid.payment, paymentMethodId: 'card', tip: 75 } };
const transferredRow = { ...row, card: true, methodId: 'card', tip: 75, confirmation: true as const };
it.each(['lost', 'interrupted'])('devredilen adisyon yalnız ödeme kanıtıyla çözülür, adisyon istenmez (%s)', async mode => {
  const { rt, query, abandon } = await setup();
  const getTicket = vi.fn();
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, getTicket, abandonPayment: abandon } as never);
  const events = vi.fn();
  rt.onUi(events);
  await rt.printReviews.remove('k', 'op');
  await rt.rememberLostOp({ ...transferredRow, label: 'Kart' });
  const before = { ...paid.ticket, lines: [], payments: [] } as unknown as Ticket;
  rt.engine.noteTicket(before);
  await rt.snapshots.saveTicket(before);
  expect(await rt.snapshots.ticket('t')).not.toBeNull();
  query.mockResolvedValue(transferredPayment);
  if (mode === 'lost') await rt.checkLostOps();
  else {
    render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
    await waitFor(() => expect(rt.hasLostPayment('t')).toBe(false), { timeout: 1500 });
  }
  expect(rt.hasLostPayment('t')).toBe(false);
  expect(await rt.printReviews.interrupted('k')).toEqual([]);
  expect(await rt.snapshots.ticket('t')).toBeNull();
  expect(rt.engine.knownTicket('t')).toBeUndefined();
  expect(events).toHaveBeenCalledWith(expect.objectContaining({ type: 'toast', text: expect.stringMatching(/Ödeme işlendi.*başka/) }));
  expect(getTicket).not.toHaveBeenCalled();
  expect(abandon).not.toHaveBeenCalled();
});

it.each([{ hidden: false }, { ticketId: 'başka' }, { type: 'ADD_ITEM' }, { clientOpId: 'başka' },
  { cashDiff: { amount: 1 } }, { payment: { ...paid.payment } },
  ...[{ amount: 500 }, { tip: 0 }, { status: 'PENDING' }, { paymentMethodId: 'başka' }, { paymentMethodId: null }].map(change =>
    ({ payment: { ...transferredPayment.payment, ...change } })),
])('devredilen adisyon için eksik veya farklı kanıt kilidi açmaz %#', async change => {
  const { rt, query } = await setup();
  query.mockResolvedValue({ ...transferredPayment, ...change });
  await rt.rememberLostOp({ ...transferredRow, label: 'Kart' });
  await rt.checkLostOps();
  expect(rt.hasLostPayment('t')).toBe(true);
  expect(await rt.inspectPaymentReview(transferredRow, 'first')).toBe('cashDiff' in change ? 'difference' : 'unknown');
});

it('devir sırasında kasiyer değişirse yeni kasiyere bildirim bırakmaz ve kilidi kaldırmaz', async () => {
  const { rt, query } = await setup();
  await rt.rememberLostOp({ ...transferredRow, label: 'Kart' });
  query.mockResolvedValue(transferredPayment);
  const events = vi.fn();
  rt.onUi(events);
  vi.spyOn(rt.snapshots, 'removeTicket').mockImplementation(async () => {
    rt.staff = { membershipId: 'next', name: 'Ada' };
  });
  await rt.checkLostOps();
  expect(rt.snapshots.removeTicket).toHaveBeenCalledWith('t');
  expect(rt.hasLostPayment('t')).toBe(true);
  expect(events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'paymentTransferred' }));
  expect(events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'toast' }));
});

it('devredilen adisyonda doğrulanmış cihaz iadesi tekrar ödeme mesajı vermeden kapanır', async () => {
  const { rt, entry, ticket, query } = await recovered('first', true);
  const getTicket = vi.fn();
  vi.mocked(rt.api).mockReturnValue({ opStatus: query, getTicket } as never);
  query.mockResolvedValue({ ...returnedOp, hidden: true, ticket: null });
  rt.engine.noteTicket(ticket);
  const events = vi.fn();
  rt.onUi(events);
  expect(await rt.inspectPaymentReview({ ...entry, originTerminalId: 'source' }, 'first')).toBe('reversed');
  expect(getTicket).not.toHaveBeenCalled();
  expect(rt.engine.knownTicket('t')).toBeUndefined();
  expect(events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'toast' }));
});

it('devirde kalan tutar ve sürüm olmadan ana kasa ayırmasını sonuçlandırmaz', async () => {
  const { rt, query } = await setup();
  query.mockResolvedValue(transferredPayment);
  expect(await rt.inspectPaymentReview({ ...transferredRow, reservedHub: true, external: 'CHARGED',
    expectedRemaining: 4000 }, 'first')).toBe('unknown');
});

it.each(['kapalı', 'az', 'kapatılmış işlem'])('başka kasiyerin çekiminde %s için kaydet yerine yetkili iade beyanı sunar', async why => {
  const { rt, ticket, command, query, abandon } = await recovered('other', true);
  ticket.remaining = 500;
  if (why === 'kapalı') ticket.status = 'PAID';
  query.mockResolvedValue(why === 'kapatılmış işlem'
    ? { ...returnedOp, abandoned: { ...returnedOp.abandoned, returnedOnDevice: null } }
    : { ...missing, acceptsDeviceReturn: true, acceptsStartedBy: true });
  abandon.mockResolvedValue(returnedOp);
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  const action = await screen.findByRole('button', { name: 'Cihazdaki iptal veya iadeyi bildir' });
  expect(screen.queryByRole('button', { name: /çekimini kaydet/ })).toBeNull();
  await userEvent.click(action);
  await userEvent.click(await screen.findByRole('button', { name: /Cihaz fişini kontrol ettim/ }));
  await screen.findByText('Müdür');
  expect(abandon).not.toHaveBeenCalled();
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(abandon).toHaveBeenCalledTimes(1);
  expect(command).not.toHaveBeenCalled();
});

it('yöntem düzeltilen tek ödeme yalnız kendi işlem, adisyon, tutar ve bahşişiyle sonuçlanır', async () => {
  const { rt, entry, ticket, query, command } = await recovered('first', true);
  const saved = { ...paid.payment, paymentMethodId: 'cash', tip: 75 };
  const result = { ...paid, ticketId: 't', ticket: { ...ticket, payments: [saved] } };
  for (const bad of [{ clientOpId: 'other' }, { ticketId: 'other' }, { ticketId: undefined },
    { ticket: { ...ticket, payments: [saved, saved] } }, { ticket: { ...ticket, payments: [{ ...saved, tip: 0 }] } },
    { payment: { ...paid.payment, amount: 3501 } }]) {
    query.mockResolvedValue({ ...result, ...bad });
    expect(await rt.inspectPaymentReview(entry, 'first')).toBe('unknown');
  }
  query.mockResolvedValue(result);
  expect(await rt.inspectPaymentReview(entry, 'first')).toBe('recorded');
  expect(command).not.toHaveBeenCalled();
});

it('değişen adisyonda cihaz onayı saklanır, başka adisyonun kilidi açılır', async () => {
  const { rt } = await setup();
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.begin(askLegacy);
  await rt.printReviews.retainCharge('k', 'op');
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{ opId: 'op', external: 'CHARGED', notifyingHub: true }]);
  await expect(rt.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  await rt.verifyBeforePayment('next');
  expect(await rt.printReviews.claimExternalCancel('k', 'op')).toBe(false);
});

it('nakit alındı beyanında yalnız ilk kimlik ve aynı bakiyeyle kayıt yapılır', async () => {
  const { rt, query, abandon } = await setup();
  const entry = { ...row, simpleCash: true, confirmation: true as const, methodId: 'cash', expectedRemaining: 3500 };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue(missing);
  const ticket = { id: 't', status: 'OPEN', remaining: 3501, version: 4, payments: [] };
  const command = vi.fn(async () => {
    query.mockResolvedValue({ ...paid, ticket: { ...ticket, status: 'PAID', version: 5,
      payments: [{ ...paid.payment, paymentMethodId: 'cash' }], remaining: 0 } });
  });
  vi.mocked(rt.api).mockReturnValue({ command, getTicket: async () => ticket, opStatus: query } as never);
  expect(await rt.recoverCash(entry, 'first')).toBe(false);
  expect(command).not.toHaveBeenCalled();
  ticket.remaining = 3500;
  expect(rt.canRecoverCash(entry, 'other')).toBe(false);
  expect(rt.canRecoverCash({ ...entry, simpleCash: false }, 'first')).toBe(false);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(command).toHaveBeenCalledTimes(1);
  expect(command).toHaveBeenCalledWith('t', expect.objectContaining({
    clientOpId: 'op', paymentMethodId: 'cash', offline: true, amount: 3500, expectedRemaining: 3500, version: 4,
  }));
  expect(abandon).not.toHaveBeenCalled();
});

it('cihaz iadesinin kaydı yarıda kalırsa bakiye artsa da kapatma tekrar denenebilir', async () => {
  const { rt, entry, abandon, ticket, command } = await recovered('first', true);
  ticket.remaining = 500;
  abandon.mockRejectedValueOnce(new TypeError('yanıt yok')).mockResolvedValueOnce({
    ...missing, ticketId: 't', abandoned: { at: row.at, byName: 'Ada' },
  });
  await expect(rt.inspectPaymentReview(entry, 'first', true, undefined, true)).rejects.toThrow('yanıt yok');
  ticket.remaining = 5000;
  const [saved] = await rt.printReviews.interrupted('k');
  expect(saved.returnedBy).toBe('first');
  expect(await rt.cannotRecordCharge(saved, 'first')).toBe(true);
  expect(await rt.inspectPaymentReview(saved, 'first', true, undefined, true)).toBe('abandoned');
  expect(command).not.toHaveBeenCalled();
  expect(abandon).toHaveBeenCalledTimes(2);
});

it.each(['onay', 'hesap değişti'] as const)('diğer sekme ayırmayı sildiyse çekim sekme kapanınca da incelemede kalır (%s)', async mode => {
  const idbFactory = new IDBFactory();
  const open = () => new OfflineRuntime({ apiBase: '/api', idbFactory, fetchImpl: vi.fn(), getDeviceToken: () => 'dev', getSessionToken: () => null });
  const a = open();
  const b = open();
  b.setTerminal('k');
  const pay = vi.fn(async () => 'gönderildi');
  try {
    await a.printReviews.begin(askLegacy);
    await b.printReviews.remove('k', 'op', askLegacy);
    if (mode === 'onay') {
      await expect(a.printReviews.confirm({ ...askLegacy, external: 'CHARGED' }, pay)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    } else {
      await a.printReviews.retainCharge('k', 'op');
    }
    expect(pay).not.toHaveBeenCalled();
    sessionStorage.clear();
    const [saved, ...others] = await b.printReviews.interrupted('k');
    expect(others).toEqual([]);
    expect(saved).toMatchObject({ opId: 'op', ticketId: 't', external: 'CHARGED', amount: askLegacy.amount, confirmation: true, notifyingHub: true });
    await expect(b.verifyBeforePayment('t')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    await b.verifyBeforePayment('other');
    expect(await b.printReviews.guardAbandoned(saved)).toBe('charged');
    await expect(b.printReviews.remove('k', 'op', askLegacy)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    expect(await b.printReviews.list('k')).toHaveLength(1);
  } finally { a.stop(); b.stop(); }
});

it.each(['VOIDED', 'RETURNED'])('yöntemi düzeltilip %s olan ödeme kayıp işlemi çözer, yeniden tahsil edilmez', async status => {
  const { rt, query, abandon } = await setup();
  const payment = { ...transferredPayment.payment, paymentMethodId: 'cash', status };
  const ticket = { ...paid.ticket, payments: [payment], remaining: 3500 };
  const result = { ...paid, ticketId: 't', type: 'PAY', ticket, payment };
  const entry = { ...transferredRow, label: 'Kart' };
  await rt.rememberLostOp(entry);
  for (const change of [{ clientOpId: 'x' }, { ticketId: undefined }, { payment: { ...payment, id: 'x' } },
    { payment: { ...payment, paymentMethodId: 'third' } }, { payment: { ...payment, amount: 3501 } },
    { ticket: { ...ticket, payments: [{ ...payment, tip: 0 }] } }]) {
    query.mockResolvedValue({ ...result, ...change });
    expect(await rt.inspectPaymentReview(entry, 'first')).toBe('unknown');
    await rt.checkLostOps();
    expect(rt.hasLostPayment('t')).toBe(true);
  }
  query.mockResolvedValue(result);
  expect(await rt.inspectPaymentReview(entry, 'first')).toBe(status === 'RETURNED' ? 'reversed' : 'failed');
  await rt.checkLostOps();
  expect(rt.hasLostPayment('t')).toBe(false);
  expect(abandon).not.toHaveBeenCalled();
});

it.each(['VOIDED', 'RETURNED'])('gizli adisyonda %s tahsil edildi diye gösterilmez', async status => {
  const { rt, query } = await setup();
  const events = vi.fn();
  rt.onUi(events);
  query.mockResolvedValue({ ...transferredPayment, payment: { ...transferredPayment.payment, status } });
  expect(await rt.inspectPaymentReview(transferredRow, 'first')).toBe(status === 'RETURNED' ? 'reversed' : 'failed');
  expect(events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'toast', text: expect.stringMatching(/Ödeme işlendi/) }));
});

it.each(['SUCCESS', 'VOIDED', 'RETURNED'])('devredilen ve yöntemi değişen %s yalnız ilk yöntem kanıtıyla çözülür', async status => {
  const { rt, query, abandon } = await setup();
  const payment = { ...transferredPayment.payment, paymentMethodId: 'cash', status };
  for (const change of [{}, { originalPaymentMethodId: 'other' }, { originalPaymentMethodId: 'card', tip: 0 }]) {
    query.mockResolvedValue({ ...transferredPayment, payment: { ...payment, ...change } });
    expect(await rt.inspectPaymentReview(transferredRow, 'first')).toBe('unknown');
  }
  query.mockResolvedValue({ ...transferredPayment, payment: { ...payment, originalPaymentMethodId: 'card' } });
  expect(await rt.inspectPaymentReview(transferredRow, 'first')).toBe(
    status === 'SUCCESS' ? 'recorded' : status === 'RETURNED' ? 'reversed' : 'failed');
  expect(abandon).not.toHaveBeenCalled();
});

async function lostCash(member = 'first', share = false, supports = true) {
  const ctx = await setup(member);
  const { rt, query } = ctx;
  const split = { mode: 'EQUAL' as const, parts: 2, paidParts: 0, nextShare: 3500 };
  const entry = { ...row, simpleCash: !share, confirmation: true as const, methodId: 'cash',
    expectedRemaining: share ? 7000 : 3500, ...(share && { cashShare: split }), tip: 50, tendered: 4000 };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(entry);
  query.mockResolvedValue({ ...missing, acceptsCashStarter: supports });
  const ticket = { id: 't', status: 'OPEN', remaining: entry.expectedRemaining, version: 4,
    lines: [], payments: [], split: share ? { ...split } : null };
  const command = vi.fn(async () => {
    query.mockResolvedValue({ ...paid, ticket: { ...ticket, version: ticket.version + 1,
      payments: [{ ...paid.payment, paymentMethodId: 'cash', tip: 50 }], remaining: ticket.remaining - entry.amount } });
  });
  const approvers = vi.fn().mockResolvedValue([{ membershipId: 'manager', name: 'Müdür' }]);
  vi.mocked(rt.api).mockReturnValue({ command, approvers, getTicket: async () => ticket, opStatus: query } as never);
  return { ...ctx, ticket, command, entry };
}

it('nakit payı aynı sırada ve aynı işlemle kaydeder, başka paya taşımaz', async () => {
  const { rt, ticket, command, entry } = await lostCash('first', true);
  ticket.split!.paidParts = 1;
  expect(await rt.recoverCash(entry, 'first')).toBe(false);
  expect(command).not.toHaveBeenCalled();
  ticket.split!.paidParts = 0;
  expect(await rt.recoverCash(entry, 'first')).toBe(true);
  expect(command).toHaveBeenCalledWith('t', expect.objectContaining({
    mode: 'SPLIT', clientOpId: 'op', amount: 3500, expectedRemaining: 7000, tip: 50, tendered: 4000,
  }));
  expect(command).not.toHaveBeenCalledWith('t', expect.objectContaining({ offline: true }));
});

it('nakit payı kaydedilirken sunucu not isterse aynı pay notla bir kez yinelenir', async () => {
  const { rt, command, entry } = await lostCash('first', true);
  command.mockRejectedValueOnce(new ApiError(400, 'Not', 'POS_PAY_NOTE_REQUIRED'));
  expect(await rt.recoverCash(entry, 'first')).toBe(true);
  expect(command).toHaveBeenCalledTimes(2);
  expect(command).toHaveBeenLastCalledWith('t', expect.objectContaining({ mode: 'SPLIT', clientOpId: 'op', amount: 3500, note: 'Sonradan kaydedildi' }));
});

it('nakit tutarını artan hesaba yalnız güncel sürümün onayıyla kaydeder', async () => {
  const { rt, ticket, command, entry } = await lostCash();
  ticket.remaining = 5600;
  let accepted = '';
  const onChange = (next: { key: string }) => { accepted = next.key; };
  expect(await rt.recoverCash(entry, 'first', { onChange })).toBe(false);
  expect(accepted).toBeTruthy();
  ticket.version++;
  expect(await rt.recoverCash(entry, 'first', { accepted, onChange })).toBe(false);
  expect(command).not.toHaveBeenCalled();
  expect(await rt.recoverCash(entry, 'first', { accepted })).toBe(true);
  expect(command).toHaveBeenCalledWith('t', expect.objectContaining({
    mode: 'AMOUNT', clientOpId: 'op', amount: 3500, expectedRemaining: 5600, tip: 50, version: 5,
  }));
});

it('nakit devrinde sunucu desteği yoksa ilk kasiyere yönlendirir', async () => {
  const { rt, entry, command } = await lostCash('other', false, false);
  expect(await rt.recoverCash(entry, 'other')).toBe(false);
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await screen.findByText(/Nakdi alan kasiyer/);
  expect(screen.queryByRole('button', { name: /Para alındı, kaydet/ })).toBeNull();
  expect(command).not.toHaveBeenCalled();
});

it('nakit devrinde yetkili PIN ile ilk kasiyeri ve işlem numarasını korur', async () => {
  const { rt, command } = await lostCash('other');
  command.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  await screen.findByText('Müdür');
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toHaveLength(0));
  expect(command).toHaveBeenLastCalledWith('t', expect.objectContaining({
    startedByMembershipId: 'first', amount: 3500, clientOpId: 'op', approval: { membershipId: 'manager', pin: '1234' },
  }));
});

it('değişen nakit bakiyesinde kasiyer yeni kalanı görmeden PAY gönderilmez', async () => {
  const { rt, ticket, command } = await lostCash();
  ticket.remaining = 5600;
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  const confirm = await screen.findByRole('button', { name: /Yeni bakiyeyi onayla/ });
  expect(screen.getByText(/Kayıttan sonra/)).toHaveTextContent(/56,00.*21,00/);
  expect(command).not.toHaveBeenCalled();
  await userEvent.click(confirm);
  await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
  expect(command).toHaveBeenCalledWith('t', expect.objectContaining({ clientOpId: 'op', amount: 3500, tendered: 4000, expectedRemaining: 5600 }));
});

it('nakit devri yetki penceresi açıkken destek kalkarsa komutu göndermeden kilidi korur', async () => {
  const { rt, command, entry, query } = await lostCash('other');
  query.mockResolvedValue(missing);
  expect(await rt.recoverCash(entry, 'other', { approval: { membershipId: 'manager', pin: '1234' } })).toBe(false);
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  expect(command).not.toHaveBeenCalled();
});

it('nakit devrinde değişen tutar bildirimi kaydı korur, yeni bakiye gösterir ve yeniden PIN ister', async () => {
  const { rt, command, ticket } = await lostCash('other');
  command.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_CHARGE_APPROVAL_REQUIRED'))
    .mockImplementationOnce(async () => {
      ticket.remaining = 6200;
      ticket.version++;
      throw new ApiError(409, 'Tutar değişti', 'POS_CASH_AMOUNT_CHANGED', { amount: 6200 });
    });
  render(<InterruptedPayment rt={rt} terminalId="k" member="other" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  await screen.findByText('Müdür');
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  expect(await screen.findByText(/Yeni bakiye /)).toHaveTextContent('62,00');
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  await userEvent.click(await screen.findByRole('button', { name: /Yeni bakiyeyi onayla/ }));
  await screen.findByText('Müdür');
  expect(screen.getByRole('button', { name: 'Onayla' })).toBeDisabled();
  expect(command).toHaveBeenCalledTimes(2);
});

it.each([400,403,404,423,500])('cihaz iade beyanı %i dönerse yalnız kesin reddedilen yeni işaret geri alınır', async status => {
  const { rt, remote, query, abandon } = await remoteReview('other');
  query.mockResolvedValue({ ...missing, acceptsStartedBy: true, acceptsDeviceReturn: true });
  abandon.mockRejectedValueOnce(new ApiError(status, 'Yanıt'));
  await expect(rt.inspectPaymentReview(remote, 'other', true, { membershipId: 'manager', pin: '1234' }, true)).rejects.toMatchObject({ status });
  const [pending] = await rt.printReviews.interrupted('k');
  expect(pending.returnedBy).toBe(status >= 500 ? 'other' : undefined);
  expect(pending.awaitingDeviceReport).toBe(status >= 500 ? true : undefined);
  expect(pending.external).toBe('CHARGED');
});
it('yanıt kaybından sonraki yanlış PIN ilk beyanı geri almaz', async () => {
  const { rt, remote, query, abandon } = await remoteReview('other');
  query.mockResolvedValue({ ...missing, acceptsStartedBy: true, acceptsDeviceReturn: true });
  abandon.mockRejectedValueOnce(new Error('Kopuk')).mockRejectedValueOnce(new ApiError(403, 'Yanlış'));
  const submit = () => rt.inspectPaymentReview(remote, 'other', true, { membershipId: 'manager', pin: '1234' }, true);
  await expect(submit()).rejects.toThrow('Kopuk');
  await expect(submit()).rejects.toThrow('Yanlış');
  expect(await rt.printReviews.interrupted('k')).toMatchObject([{returnedBy: 'other', awaitingDeviceReport: true}]);
});

it.each([false, true])('uzak ayırmayı yalnız yönetici kapatır, sonradan çekim bildirildiyse korur (%s)', async late => {
  const { rt, remote, abandon, command } = await remoteReview('first');
  const pending = { ...remote, external: undefined };
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore(pending);
  abandon.mockResolvedValue({ ...missing, ticketId: 't', abandoned: { at: 'now' } });
  expect(await rt.inspectPaymentReview(pending, 'first', true)).toBe('unknown');
  if (late) {
    await rt.printReviews.noteRemoteCharge('k', () => true);
    expect(await rt.inspectPaymentReview(pending, 'first', true, { membershipId: 'manager', pin: '1234' })).toBe('unknown');
    expect(abandon).not.toHaveBeenCalled();
    return;
  }
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Cihazda çekim olmadığını/ }));
  await screen.findByText('Müdür');
  expect(abandon).not.toHaveBeenCalled();
  for (const name of '1234') await userEvent.click(screen.getByRole('button', { name }));
  await userEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(async () => expect(await rt.printReviews.interrupted('k')).toEqual([]));
  expect(abandon).toHaveBeenCalledWith('op', { ticketId: 't', startedByMembershipId: 'first', amount: 3500,
    approval: { membershipId: 'manager', pin: '1234' } });
  expect(command).not.toHaveBeenCalled();
});

it('ana kasa kapanınca sunucuya hiç gönderilmeyen çekim hemen sorgulanır, belirsiz deneme bekler', async () => {
  const { rt, query } = await setup('first');
  await rt.printReviews.remove('k', 'op');
  const ask = { ...askLegacy, at: new Date().toISOString() };
  await rt.printReviews.begin(ask);
  await rt.printReviews.retainCharge('k', 'op');
  query.mockResolvedValue(missing);
  const [saved] = await rt.printReviews.interrupted('k');
  expect(await rt.inspectPaymentReview(saved, 'first')).toBe('missing');
  await rt.printReviews.markCharged(saved, true, true);
  const [retry] = await rt.printReviews.interrupted('k');
  expect(await rt.inspectPaymentReview(retry, 'first')).toBe('unknown');
});

it('onaylı veya paylaştırılmış nakit düz tutara çevrilmez, kasiyere güvenli çıkış gösterilir', async () => {
  const { rt, query } = await setup('first');
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore({ ...row, methodId: 'cash', simpleCash: false, manualCash: true });
  query.mockResolvedValue(missing);
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  expect(await screen.findByText(/Nakdi aldıysanız/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Para alındı, kaydet/ })).toBeNull();
});

it.each(['terminal', 'kasiyer', 'kilit'])('kayıp yanıt sorgusu sürerken %s değişirse önceki hesabı yayımlamaz', async change => {
  const { rt, query } = await setup();
  try {
    await rt.rememberLostOp({ ...row, label: 'Nakit' });
    let finish!: () => void;
    const started = new Promise<void>(resolve => {
      query.mockImplementationOnce(() => new Promise(done => { finish = () => done(paid); resolve(); }));
    });
    const checking = rt.checkLostOps();
    await started;
    if (change === 'terminal') rt.setTerminal('second');
    if (change === 'kasiyer') rt.staff = { membershipId: 'other', name: 'Ayşe' };
    if (change === 'kilit') rt.onLock();
    finish();
    await checking;
    expect(rt.engine.knownTicket(row.ticketId)).toBeFalsy();
    expect(rt.hasLostPayment(row.ticketId)).toBe(true);
    expect(await rt.printReviews.list('k')).toMatchObject([{ opId: 'op' }]);
    await rt.checkLostOps();
    expect(query).toHaveBeenCalledOnce();
    rt.setTerminal('k');
    rt.registerSession({ sessionToken: 'staff', expiresAt: new Date(Date.now() + 60000).toISOString(),
      staff: { membershipId: 'first', name: 'Mert', initials: 'M' } });
    query.mockResolvedValue(paid);
    await rt.checkLostOps();
    expect(rt.engine.knownTicket(row.ticketId)?.version).toBe(2);
    expect(rt.hasLostPayment(row.ticketId)).toBe(false);
  } finally { rt.stop(); }
});

it('ödeme sonucu cihaza kaydedilirken görevli değişirse ekrana ve bildirimlere taşımaz', async () => {
  const { rt, query } = await setup();
  try {
    await rt.rememberLostOp({ ...row, label: 'Nakit' });
    query.mockResolvedValue(paid);
    const ticket = vi.fn();
    const events = vi.fn();
    rt.onTicket(ticket);
    rt.onUi(events);
    vi.spyOn(rt.snapshots, 'saveTicket').mockImplementationOnce(async () => {
      rt.staff = { membershipId: 'other', name: 'Ayşe' };
    });
    await rt.checkLostOps();
    expect(rt.snapshots.saveTicket).toHaveBeenCalledOnce();
    expect(ticket).not.toHaveBeenCalled();
    expect(events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'toast' }));
    expect(rt.hasLostPayment(row.ticketId)).toBe(true);
  } finally { rt.stop(); }
});

it('ana kasanın sonuç denetimi kilitlenirse bekler, yeni girişte aynı işlemi doğrular', async () => {
  const { rt, query } = await setup();
  try {
    const key = 'hubChecks:k';
    const pending = [{ opId: 'op', ticketId: 't', version: 2 }];
    await rt.db.put('meta', pending, key);
    query.mockImplementationOnce(async () => { rt.onLock(); return paid; });
    const ticket = vi.fn();
    rt.onTicket(ticket);
    await rt.checkLostOps();
    expect(query).toHaveBeenCalledOnce();
    expect(ticket).not.toHaveBeenCalled();
    expect(await rt.db.get('meta', key)).toEqual(pending);
    rt.registerSession({ sessionToken: 'staff', expiresAt: new Date(Date.now() + 60000).toISOString(),
      staff: { membershipId: 'first', name: 'Mert', initials: 'M' } });
    query.mockResolvedValue(paid);
    await rt.checkLostOps();
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(await rt.db.get('meta', key)).toEqual([]);
  } finally { rt.stop(); }
});

it.each(['görevli değişti', 'aynı görevli tekrar girdi'])('elle ödeme kontrolünde kayıt sırasında %s ise eski adisyonu göstermez', async change => {
  const { rt, query } = await setup();
  try {
    query.mockResolvedValue(paid);
    const listener = vi.fn();
    rt.onTicket(listener);
    vi.spyOn(rt.snapshots, 'saveTicket').mockImplementationOnce(async () => {
      rt.onLock();
      rt.registerSession({ sessionToken: 'staff', expiresAt: new Date(Date.now() + 60000).toISOString(),
        staff: { membershipId: change === 'görevli değişti' ? 'other' : 'first', name: 'Mert', initials: 'M' } });
    });
    const result = await rt.inspectPaymentReview(row, 'first');
    expect(rt.snapshots.saveTicket).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
    expect(result).toBe('unknown');
    expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
    expect(await rt.inspectPaymentReview(row, rt.staff!.membershipId)).toBe('recorded');
    expect(listener).toHaveBeenCalledOnce();
  } finally { rt.stop(); }
});

it('uzak cihaz iadesi kaydedilirken kilitlenirse adisyonu kilitli ekrana göndermez', async () => {
  const { rt, entry, ticket, query } = await recovered('first', true);
  try {
    vi.mocked(rt.api).mockReturnValue({ opStatus: query, getTicket: async () => ticket } as never);
    query.mockResolvedValue(returnedOp);
    const listener = vi.fn();
    rt.onTicket(listener);
    vi.spyOn(rt.snapshots, 'saveTicket').mockImplementationOnce(async () => rt.onLock());
    expect(await rt.inspectPaymentReview({ ...entry, originTerminalId: 'source' }, 'first')).toBe('unknown');
    expect(rt.snapshots.saveTicket).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
  } finally { rt.stop(); }
});

it.each(['pay', 'kişi', 'bölme bitti'])('bölme değişince kayıp nakdi yalnız güncel tutar onayı ile kaydeder (%s)', async reason => {
  const { rt, ticket, command } = await lostCash('first', true);
  if (reason === 'pay') { ticket.split!.paidParts++; ticket.remaining = 3500; }
  if (reason === 'kişi') ticket.split!.parts = 3;
  if (reason === 'bölme bitti') ticket.split = null;
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  expect(command).not.toHaveBeenCalled();
  await userEvent.click(await screen.findByRole('button', { name: /Yeni bakiyeyi onayla ve kaydet/ }));
  expect(command).toHaveBeenCalledOnce();
  expect(command).toHaveBeenCalledWith('t', expect.objectContaining({
    mode: 'AMOUNT', clientOpId: 'op', amount: 3500, expectedRemaining: ticket.remaining, tendered: 4000, tip: 50,
  }));
  expect(command).not.toHaveBeenCalledWith('t', expect.objectContaining({ offline: true }));
  await waitFor(() => expect(screen.queryByText(/Ödeme kayıtları okunamadı/)).toBeNull());
});

it.each(['az', 'kapalı'])('nakit hesaba yazılamıyorsa yönetici kontrolüne yönlendirir (%s)', async reason => {
  const { rt, ticket, command } = await lostCash();
  ticket.remaining = reason === 'az' ? 3000 : 0;
  if (reason === 'kapalı') ticket.status = 'PAID';
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  expect(await screen.findByText(/Nakdi aldıysanız/)).toBeVisible();
  expect(command).not.toHaveBeenCalled();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
});

it('nakit kaydına erişim reddedilince yetkili personele yönlendirir ve kayıt kalır', async () => {
  const { rt, command } = await lostCash();
  command.mockRejectedValueOnce(new ApiError(403, 'Yetki yok', 'FORBIDDEN'));
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  await userEvent.click(await screen.findByRole('button', { name: /Para alındı, kaydet/ }));
  expect(await screen.findByText(/Yetkili personel giriş/)).toBeVisible();
  expect(await rt.printReviews.interrupted('k')).toHaveLength(1);
  expect(command).toHaveBeenCalledOnce();
});

it.each([['EUR', '€35,00'], [undefined, '35,00']] as const)('yarım kalan kart işleminde kayıt birimini korur (%s)', async (paymentCurrency, display) => {
  const { rt, remote } = await remoteReview('first');
  await rt.printReviews.remove('k', 'op');
  await rt.printReviews.restore({ ...remote, paymentCurrency });
  render(<InterruptedPayment rt={rt} terminalId="k" member="first" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Kontrol et' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent(display);
  expect(dialog).not.toHaveTextContent('₺');
});
