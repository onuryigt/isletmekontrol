/** Ayrı cihazda çekilen kart: ödeme kaydedilemezse ekran kartı yeniden çektirmez ve kaydın nasıl yapılacağını söyler. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import type { Method } from './paymentModel';
import { type PaymentDeps, usePayments } from './usePayments';

const initial = {
  id: 't', version: 5, status: 'OPEN', tableId: null, total: 5000, remaining: 5000, paidTotal: 0, customerLabel: null,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;
const kartlar: Method[] = [
  { id: 'kart', kind: 'CARD', name: 'Kart' },
  { id: 'yemek', kind: 'MEAL_CARD', name: 'Yemek kartı' },
  { id: 'mobil', kind: 'MOBILE', name: 'Mobil' },
  { id: 'cihazsiz', kind: 'CARD', name: 'Banka', terminalType: 'CARD', terminalAvailable: false } as Method,
];

function Pos({ deps }: { deps: PaymentDeps }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(deps.methods[0])}>Öde</button>{p.layer}</>;
}
async function ac(method: Method, runPay = vi.fn()) {
  const notify = vi.fn();
  const deps = {
    api: {}, methods: [method], ops: null, staff: [], server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run: vi.fn(), runPay, adopt: vi.fn(), notify, onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  return { notify, runPay, update: (patch: Partial<Ticket>) => rerender(<Pos deps={{ ...deps, server: { ...initial, ...patch } }} />) };
}
const kaydet = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cihazda onaylandı/ })); });
const yolGosterir = (text: unknown) => {
  expect(text).toMatch(/Kartı yeniden çekmeyin/);
  expect(text).toMatch(/ödeme geçmişi/i);
  expect(text).toMatch(/kartı çekmeden cihazdaki tutarı kaydedin/);
};

describe.each(kartlar)('$name ($id)', method => {
  it('hesap değişince pencere kartı yeniden çektirmez, kaydın yolunu söyler', async () => {
    const { update } = await ac(method);
    update({ version: 6, total: 6000, remaining: 6000 });
    yolGosterir(screen.getByRole('alert').textContent);
    expect(screen.queryByRole('button', { name: /Cihazda onaylandı/ })).toBeNull();
  });

  it.each([
    ['adisyon değişmiş', new ApiError(409, 'Adisyon başka bir işlemle değişti.', 'TICKET_VERSION', { ticket: { ...initial, version: 7 } })],
    ['adisyon kapanmış', new ApiError(409, 'Kapalı', 'TICKET_CLOSED', { ticket: { ...initial, status: 'PAID' } })],
    ['sonuç bilinmiyor', new ApiError(409, 'Ödemenin sonucu bilinmiyor.', 'POS_PAY_UNKNOWN')],
    ['önceki ödeme inceleniyor', new ApiError(409, 'Önceki işlem sorgulandı.', 'POS_PAY_REVIEW')],
  ])('kayıt reddedilirse uyarı ekranda kalır · %s', async (_, hata) => {
    const { notify } = await ac(method, vi.fn().mockRejectedValue(hata));
    await kaydet();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', sticky: true }));
    yolGosterir(notify.mock.calls[0][0].text);
  });

  it('yanıt başka adisyona aitse uyarı ekranda kalır', async () => {
    const { notify } = await ac(method, vi.fn().mockResolvedValue({ ticket: { ...initial, id: 'baska' }, queued: false }));
    await kaydet();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', sticky: true }));
    yolGosterir(notify.mock.calls[0][0].text);
  });
});

it('nakitte kart uyarısı çıkmaz', async () => {
  const { notify } = await ac({ id: 'nakit', kind: 'CASH', name: 'Nakit' }, vi.fn().mockRejectedValue(new ApiError(409, 'Değişti', 'TICKET_VERSION', { ticket: initial })));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
  expect(notify.mock.calls[0][0].text).not.toMatch(/Kartı yeniden/);
});

it('uyarı kasanın dilinde yazılır', async () => {
  localStorage.setItem('ik.pos.language', 'en');
  try {
    const { update } = await ac(kartlar[0]);
    update({ version: 6, total: 6000, remaining: 6000 });
    expect(screen.getByRole('alert')).toHaveTextContent(/Do not charge the card again/);
  } finally { localStorage.clear(); }
});

describe('kesintide elle çekilen kart, adisyon değişince', () => {
  const bagli = { id: 'bagli', kind: 'CARD', name: 'Banka', terminalType: 'CARD', allowCloseWithoutIntegration: true, fastPayment: true } as Method;
  async function kesintidenDon(method: Method, patch: Partial<Ticket>, kart = true) {
    const notify = vi.fn(); const run = vi.fn();
    const runPay = vi.fn().mockResolvedValue({ ticket: { ...initial, ...patch, paidTotal: 5000, remaining: 1000 }, queued: true });
    const queue = { active: true, allowCash: true, cardLater: true };
    const deps = {
      api: { getTicket: vi.fn().mockResolvedValue({ ...initial, ...patch }) }, methods: [method], ops: null, staff: [], server: initial, view: initial, queue,
      settings: {}, online: false, busy: false, readOnly: false, payAllowed: true, isDraft: () => false, run, runPay, adopt: vi.fn(), notify, onFatal: () => false, onPaid: vi.fn(),
    } as unknown as PaymentDeps;
    const { rerender } = render(<Pos deps={deps} />);
    await act(async () => { fireEvent.click(screen.getByText('Öde')); });
    await act(async () => { rerender(<Pos deps={{ ...deps, server: { ...initial, ...patch }, view: null, online: true, queue: { ...queue, active: false, cardLater: kart } }} />); });
    return { notify, run, runPay };
  }
  const yeni = { version: 6, total: 6000, remaining: 6000, lines: [{ ...initial.lines[0], total: 6000 }] } as Partial<Ticket>;

  it.each([bagli, kartlar[0]])('çekilen tutarı kart cihazına göndermeden kaydettirir · $id', async method => {
    const { runPay, run } = await kesintidenDon(method, yeni);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cihazda çekilen tutarı kaydet · ₺50,00/ })); });
    expect(runPay).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })); });
    expect(run).not.toHaveBeenCalled();
    expect(runPay).toHaveBeenCalledOnce();
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000, matchLater: true, expectedRemaining: 6000 }), expect.objectContaining({ queue: true }));
  });

  it.each([
    ['kalan daha az', { version: 6, paidTotal: 3000, remaining: 2000 }, true],
    ['başka adisyon', { id: 'baska' }, true],
    ['sonra eşleme kapalı', yeni, false],
  ] as [string, Partial<Ticket>, boolean][])('kaydedilemiyorsa bağlı cihazda aynı yöntemi seçtirmez · %s', async (_, patch, kart) => {
    await kesintidenDon(bagli, patch, kart);
    expect(screen.queryByRole('button', { name: /Cihazda çekilen tutarı/ })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/Kartı yeniden çekmeyin.*bu kart yöntemini yeniden seçmeyin/);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/aynı kart yöntemini yeniden seçin/);
  });
});
