import { fakeApi } from '../../../test/fakeApi';
import { createPosApi } from '../posApi';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GiftDesk } from './GiftDesk';
import { loadGift, pendingGift } from './giftLoad';
import type { GiftLoad, GiftView } from '../posApi';

beforeEach(() => localStorage.clear());
const initial: GiftView = { card: { id: 'card', number: 'ABC123456', groupName: 'Grup', balance: 1200, state: 'ACTIVE',
  usable: true, validHere: true, smsRequired: true, phoneEnd: '33', canLoad: true, canReverse: true, dailyAmount: null }, entries: [] };
const loaded = (id: string): GiftView => ({ entryId: id, card: { ...initial.card, balance: 3200 }, entries: [
  { id, kind: 'LOAD', kindLabel: 'Yükleme', method: 'CASH', methodLabel: 'Nakit', amount: 2000, balanceAfter: 3200, createdAt: '2026-12-25T09:20:00Z', reversed: false },
] });
function setup(view = initial) {
  const api = {
    giftLookup: vi.fn().mockResolvedValue(view),
    giftLoadStatus: vi.fn().mockResolvedValue({ recorded: false }),
    giftLoad: vi.fn().mockImplementation(async (_id: string, body: GiftLoad) => loaded(body.clientRequestId)),
    giftReverse: vi.fn().mockResolvedValue({ ...initial, entries: [{ ...loaded('load1').entries[0], reversed: true }] }),
    drawer: { get: vi.fn().mockResolvedValue({ closed: false, session: { id: 'session' } }) },
  };
  const show = (cashier = 'staff') => render(<GiftDesk api={api} terminal="term" cashier={cashier} currency="TRY" onFatal={() => false} close={vi.fn()} />);
  return { api, show };
}
async function scan() {
  fireEvent.change(screen.getByLabelText('Kart numarası'), { target: { value: 'abc-123456' } });
  fireEvent.click(screen.getByText('Kartı sorgula'));
  await screen.findByText(/Grup/);
}
async function submit() {
  fireEvent.change(screen.getByLabelText('Yükleme tutarı'), { target: { value: '20,00' } });
  fireEvent.click(screen.getByText('Nakit'));
  fireEvent.click(screen.getByText('Yüklemeyi incele'));
  const confirm = screen.getByText('İşlemi onayla');
  await act(async () => { fireEvent.click(confirm); fireEvent.click(confirm); });
}

it('çift onayda tek yükleme yapar ve açık kasayı gönderir', async () => {
  const { api, show } = setup();
  api.giftLoad.mockImplementationOnce(async (_id: string, body: GiftLoad) => ({
    ...loaded(body.clientRequestId), cashLimit: { mode: 'WARN', limit: 1800, cashTotal: 2000, over: 200 },
  }));
  show(); await scan(); await submit();
  expect(screen.getByText(/Nakit sınırı aşıldı/)).toBeVisible();
  expect(api.giftLoad).toHaveBeenCalledTimes(1);
  expect(api.giftLoad).toHaveBeenCalledWith('card', { sessionId: 'session', amount: 2000, method: 'CASH', clientRequestId: expect.any(String) });
  expect(pendingGift('term', 'card')).toBeNull();
  expect(screen.getByText(/Bakiye.*32,00/)).toBeVisible();
});
it('yanıt kaybolunca başka kasiyer yeniden yükleyemez, aynı kasiyer aynı numarayla döner', async () => {
  const { api, show } = setup();
  api.giftLoad.mockRejectedValueOnce(new TypeError());
  const ui = show(); await scan(); await submit();
  const first = api.giftLoad.mock.calls[0][1];
  expect(JSON.stringify(localStorage)).not.toContain(initial.card.number);
  ui.unmount();
  const other = show('second'); await scan();
  expect(screen.getByText('Aynı yüklemeyi kontrol et')).toBeDisabled();
  other.unmount();
  show(); await scan();
  fireEvent.click(screen.getByText('Aynı yüklemeyi kontrol et'));
  fireEvent.click(screen.getByText('İşlemi onayla'));
  await screen.findByText(/Yükleme doğrulandı/);
  expect(api.giftLoad.mock.calls[1][1]).toEqual(first);
  expect(pendingGift('term', 'card')).toBeNull();
});
it('geri almada sebep ve ikinci onay gerekir, aynı satır tekrar kullanılamaz', async () => {
  const { api, show } = setup(loaded('load1'));
  show(); await scan();
  fireEvent.click(screen.getByText('Geri al'));
  expect(screen.getByText('Geri almayı incele')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Geri alma sebebi'), { target: { value: 'Yanlış tutar' } });
  fireEvent.click(screen.getByText('Geri almayı incele'));
  expect(api.giftReverse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('İşlemi onayla'));
  await screen.findByText('Yükleme geri alındı.');
  expect(api.giftReverse).toHaveBeenCalledWith('load1', { reason: 'Yanlış tutar', sessionId: 'session' });
  expect(screen.queryByText('Geri al')).toBeNull();
});
it.each([{ dailyAmount: 500 }, { usable: false }, { validHere: false }, { canLoad: false }])('kısıtlı karta yükleme sunmaz (%#)', async changes => {
  const { show } = setup({ ...initial, card: { ...initial.card, ...changes } });
  show(); await scan();
  expect(screen.queryByLabelText('Yükleme tutarı')).toBeNull();
});
it('kapanmış kasada yükleme ve geri alma kapalı', async () => {
  const { api, show } = setup(loaded('load1'));
  api.drawer.get.mockResolvedValue({ closed: true, session: null });
  show(); await scan();
  expect(screen.getByText('Geri al')).toBeDisabled();
  expect(screen.getByText('Yüklemeyi incele')).toBeDisabled();
});
it('yanlış tutarı başarı saymaz, belirsiz kaydın üstüne ikinci yükleme yazmaz', async () => {
  const api = { giftLoad: vi.fn().mockResolvedValue(loaded('old')) };
  const a = { sessionId: 'session', method: 'CASH' as const, amount: 1500, cashier: 'staff', clientRequestId: 'old' };
  await expect(loadGift(api, 'term', initial, a, false, () => true, null)).rejects.toThrow();
  await expect(loadGift(api, 'term', initial, { ...a, clientRequestId: 'new' }, false, () => true, null)).rejects.toThrow();
  expect(api.giftLoad).toHaveBeenCalledTimes(1);
  expect(pendingGift('term', 'card')).toEqual(a);
});

it('eski sekme aynı kartın onayını yeni bir yükleme olarak göndermez', async () => {
  const { api, show } = setup();
  show(); await scan();
  const first = { sessionId: 'session', method: 'CASH' as const, amount: 2000, cashier: 'staff', clientRequestId: 'first' };
  await loadGift(api, 'term', initial, first, false, () => true, null);
  await submit();
  expect(api.giftLoad).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Yükleme kaydedildi.')).toBeNull();
});

it.each(['confirmed', 'reversed', 'otherAmount', 'otherMethod', 'otherId'] as const)(
  'vardiya değişince yalnız birebir eşleşen hareket beklemeyi kaldırır (%s)', async mode => {
    const { api, show } = setup();
    api.giftLoad.mockRejectedValueOnce(new TypeError());
    const ui = show(); await scan(); await submit();
    const first = api.giftLoad.mock.calls[0][1];
    ui.unmount();
    const history = loaded(first.clientRequestId);
    const entry = history.entries[0];
    if (mode === 'reversed') entry.reversed = true;
    if (mode === 'otherAmount') entry.amount++;
    if (mode === 'otherMethod') entry.method = 'CARD';
    if (mode === 'otherId') entry.id = 'other';
    api.giftLookup.mockResolvedValue({ card: history.card, entries: history.entries });
    api.drawer.get.mockResolvedValue({ closed: false, session: { id: 'next' } });
    const next = show('second'); await scan();
    expect(screen.queryByLabelText('Yükleme tutarı')).toBeNull();
    expect(screen.queryByText('Geri al')).toBeNull();
    if (mode === 'confirmed' || mode === 'reversed') {
      expect(screen.getByText(mode === 'confirmed' ? /Yükleme doğrulandı/ : /Daha önce geri alınmış/)).toBeVisible();
      expect(pendingGift('term', 'card')).toBeNull();
      next.unmount();
      show('second'); await scan();
      expect(screen.getByLabelText('Yükleme tutarı')).toBeEnabled();
    } else {
      expect(screen.getByText('Aynı yüklemeyi kontrol et')).toBeDisabled();
      expect(pendingGift('term', 'card')?.clientRequestId).toBe(first.clientRequestId);
    }
    expect(api.giftLoad).toHaveBeenCalledTimes(1);
    expect(api.giftReverse).not.toHaveBeenCalled();
  },
);

it.each(['ok', 'reversed', 'absent', 'wrongCard', 'wrongMethod', 'wrongAmount', 'missingFlag'] as const)(
  'son hareketlerde bulunmayan yüklemeyi yazmadan eski istek numarasıyla doğrular (%s)', async mode => {
    const { api, show } = setup();
    api.giftLoad.mockRejectedValueOnce(new TypeError());
    const ui = show(); await scan(); await submit();
    const { clientRequestId } = api.giftLoad.mock.calls[0][1];
    ui.unmount();
    api.giftLoadStatus.mockResolvedValue(mode === 'absent' ? { recorded: false } : {
      recorded: true, cardId: mode === 'wrongCard' ? 'another' : 'card',
      amount: mode === 'wrongAmount' ? 1999 : 2000, method: mode === 'wrongMethod' ? 'CARD' : 'CASH',
      reversed: mode === 'missingFlag' ? undefined : mode === 'reversed',
      gift: mode === 'ok' ? { name: 'Cheesecake', code: '012345', expiresAt: '2027-01-14T09:00:00Z' } : null,
    });
    show('second'); await scan();
    expect(!!screen.queryByText(/Cheesecake.*012345/)).toBe(mode === 'ok');
    expect(api.giftLoadStatus).toHaveBeenCalledExactlyOnceWith(clientRequestId);
    expect(api.giftLoad).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Yükleme tutarı')).toBeNull();
    if (mode === 'ok' || mode === 'reversed') {
      expect(screen.getByText(mode === 'ok' ? /Yükleme doğrulandı/ : /Daha önce geri alınmış/)).toBeVisible();
      expect(pendingGift('term', 'card')).toBeNull();
    } else {
      expect(screen.getByText('Aynı yüklemeyi kontrol et')).toBeDisabled();
      expect(pendingGift('term', 'card')?.clientRequestId).toBe(clientRequestId);
    }
  },
);

it('işlem numarasıyla yalnız oturumlu okuma yapar', async () => {
  const fake = fakeApi({ 'GET /pos/gift-cards/loads/request-1': { recorded: false } });
  const api = createPosApi({ fetchImpl: fake.fetchImpl, getDeviceToken: () => 'device', getSessionToken: () => 'staff' });
  await expect(api.giftLoadStatus('request-1')).resolves.toEqual({ recorded: false });
  expect(fake.calls).toMatchObject([{ method: 'GET', headers: { 'X-Pos-Session': 'staff' }, body: undefined }]);
});

it('durum sorgusu süren yüklemeyi beklediyse eski bakiyeyi göstermez', async () => {
  const { api, show } = setup();
  api.giftLoad.mockRejectedValueOnce(new TypeError());
  const ui = show(); await scan(); await submit();
  ui.unmount();
  api.giftLoadStatus.mockImplementation(async () => {
    api.giftLookup.mockResolvedValue({ ...initial, card: { ...initial.card, balance: 3200 } });
    return { recorded: true, cardId: 'card', amount: 2000, method: 'CASH', reversed: false };
  });
  show(); await scan();
  expect(screen.getByText(/Bakiye/)).toHaveTextContent('32,00');
  expect(api.giftLoad).toHaveBeenCalledTimes(1);
});

it.each(['ok', 'duplicate', 'otherCard', 'otherAmount', 'otherMethod', 'notReversed', 'missing', 'unavailable', 'conflict'] as const)(
  'geri alma satırı yüklemeyi son 20 hareketten çıkarırsa işlem numarasıyla doğrular (%s)', async mode => {
    const other = Array.from({ length: 19 }, (_, i) => ({ ...loaded('other' + i).entries[0], reversed: true }));
    const { api, show } = setup({ ...loaded('load1'), entries: [...other, ...loaded('load1').entries] });
    api.giftReverse.mockResolvedValue({ ...initial, duplicate: mode === 'duplicate', entries: [
      { ...other[0], kind: 'LOAD_BACK', id: 'back', amount: -2000 },
      ...other.slice(1), mode === 'conflict' ? loaded('load1').entries[0] : other[0],
    ] });
    api.giftLoadStatus.mockResolvedValue({ recorded: mode !== 'missing', cardId: mode === 'otherCard' ? 'other' : 'card',
      amount: mode === 'otherAmount' ? 1900 : 2000, method: mode === 'otherMethod' ? 'CARD' : 'CASH', reversed: mode !== 'notReversed' });
    if (mode === 'unavailable') api.giftLoadStatus.mockRejectedValueOnce(new TypeError());
    show(); await scan();
    fireEvent.click(screen.getByText('Geri al'));
    fireEvent.change(screen.getByLabelText('Geri alma sebebi'), { target: { value: 'Hatalı' } });
    fireEvent.click(screen.getByText('Geri almayı incele'));
    fireEvent.click(screen.getByText('İşlemi onayla'));
    if (mode === 'ok' || mode === 'duplicate') {
      await screen.findByText(mode === 'ok' ? /Yükleme geri alındı/ : /Daha önce geri alınmış/);
      expect(screen.getByText(/Bakiye.*12,00/)).toBeVisible();
    } else await screen.findByText(/Sonuç doğrulanamadı/);
    expect(api.giftReverse).toHaveBeenCalledTimes(1);
    if (mode === 'conflict') expect(api.giftLoadStatus).not.toHaveBeenCalled();
    else expect(api.giftLoadStatus).toHaveBeenCalledWith('load1');
  });

it('ilk yüklemenin hediyesini ve kodunu söyler', async () => {
  const { api, show } = setup();
  api.giftLoad.mockImplementationOnce(async (_id: string, body: GiftLoad) => ({
    ...loaded(body.clientRequestId), gift: { name: 'Cheesecake', code: '012345', expiresAt: '2027-01-14T09:00:00Z' },
  }));
  show(); await scan();
  expect(screen.queryByText(/hediye/)).toBeNull();
  await submit();
  expect(screen.getByText('İlk yükleme hediyesi: Cheesecake. Kod: 012345')).toBeVisible();
});

it('yanıtı kaybolan yükleme son hareketlerde bulunursa hediye kodu yine yazar; kod okunamazsa yükleme doğrulanmış kalır', async () => {
  for (const status of [{ recorded: true, cardId: 'card', amount: 2000, method: 'CASH', reversed: false, gift: { name: 'Cheesecake', code: '012345', expiresAt: '2027-01-14T09:00:00Z' } }, null]) {
    localStorage.clear();
    const { api, show } = setup();
    api.giftLoad.mockRejectedValueOnce(new TypeError());
    const ui = show(); await scan(); await submit();
    const { clientRequestId } = api.giftLoad.mock.calls[0][1];
    ui.unmount();
    api.giftLookup.mockResolvedValue(loaded(clientRequestId));
    if (status) api.giftLoadStatus.mockResolvedValue(status); else api.giftLoadStatus.mockRejectedValue(new TypeError());
    const next = show(); await scan();
    expect(screen.getByText(/Yükleme doğrulandı/)).toBeVisible();
    expect(!!screen.queryByText(/Cheesecake.*012345/)).toBe(!!status);
    expect(pendingGift('term', 'card')).toBeNull();
    next.unmount();
  }
});
