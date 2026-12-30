import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket } from '../../../lib/pos';
import { type Method } from './paymentModel';
import { type PaymentDeps, usePayments } from './usePayments';

const cash: Method = { id: 'cash', kind: 'CASH', name: 'Nakit' };
const card: Method = { id: 'card', kind: 'CARD', name: 'Kart', terminalType: 'NONE', allowCloseWithoutIntegration: true };
const initial = {
  id: 'first', version: 5, status: 'OPEN', tableId: 'a', total: 5000, paidTotal: 0,
  lines: [{ id: 'l', name: 'Kahve', quantity: 1, total: 5000 }], payments: [],
} as unknown as Ticket;

function Pos({ deps, method }: { deps: PaymentDeps; method: Method }) {
  const p = usePayments(deps);
  return <><button onClick={() => p.quick(method)}>Öde</button><button onClick={p.openScreen}>Adisyon</button><button onClick={p.openSplit}>Paylaştır</button>{p.layer}</>;
}

async function open(method: Method, screenFirst: boolean | 'split' = false, currency?: string) {
  const run = vi.fn().mockResolvedValue(undefined);
  const deps = {
    currency, api: {}, methods: [method], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  await act(async () => { fireEvent.click(screen.getByText(screenFirst === 'split' ? 'Paylaştır' : screenFirst ? 'Adisyon' : 'Öde')); });
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(run).toHaveBeenCalledWith({ type: 'SET_STAGE', stage: 'PAYING' });
  run.mockClear();
  return { run, notify: deps.notify, update: (patch: Partial<Ticket>, flags: Partial<PaymentDeps> = {}) =>
    rerender(<Pos method={method} deps={{ ...deps, ...flags, server: { ...initial, ...patch } }} />) };
}

it.each([
  ['kilit kaybı', { readOnly: true }],
  ['yetki kaybı', { payAllowed: false }],
  ['kesinti', { online: false }],
  ['yerel kuyruğa geçiş', { queue: { active: true, allowCash: true, cardLater: false }, view: initial }],
] as [string, Partial<PaymentDeps>][])('bölme onayı %s sırasında eski seçimle işlem yapamaz', async (_, flags) => {
  const { run, update } = await open(cash, true);
  fireEvent.click(screen.getByRole('button', { name: /Kişi sayısına böl/ }));
  const dialog = { name: 'Kaç kişiye bölünsün?' };
  fireEvent.click(within(screen.getByRole('dialog', dialog)).getByRole('button', { name: '2 kişi' }));
  update({}, flags);
  const stale = screen.queryByRole('dialog', dialog);
  if (stale) await act(async () => { fireEvent.click(within(stale).getByRole('button', { name: 'Böl' })); });
  expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_SPLIT' }));
  expect(stale).toBeNull();
  expect(screen.getByRole('button', { name: /Yarıya böl/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Kişilere böl' })).toBeDisabled();
  update({});
  expect(screen.queryByRole('dialog', dialog)).toBeNull();
  expect(screen.getByRole('button', { name: /Yarıya böl/ })).toBeEnabled();
});

it.each([
  ['kilit kaybı', { readOnly: true }],
  ['yetki kaybı', { payAllowed: false }],
  ['kesinti', { online: false }],
  ['yerel sıra', { queue: { active: true, allowCash: true, cardLater: false } }],
] as [string, Partial<PaymentDeps>][])('kişi dağıtım taslağı %s sonrasında tekrar kaydedilemez', async (_, flags) => {
  const { run, update } = await open(cash, true);
  const ticket = { lines: [{ ...initial.lines[0], quantity: 2, unitPrice: 2500, unpaidNet: 5000 }] };
  update(ticket);
  fireEvent.click(screen.getByRole('button', { name: 'Kişilere böl' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kahve adetlerini paylaştır' }));
  const save = () => screen.getByRole('button', { name: 'Bölmeyi kaydet' });
  expect(save()).toBeEnabled();
  update(ticket, flags);
  update(ticket);
  expect(save()).toBeDisabled();
  fireEvent.click(save());
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Kahve adetlerini paylaştır' }));
  await act(async () => { fireEvent.click(save()); });
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'SET_SPLIT' }));
});

it('bölme onayı kasa meşgulken Enter ile gönderilmez, işlem bitince yalnız bir kez gönderilir', async () => {
  const { run, update } = await open(cash, true);
  fireEvent.click(screen.getByRole('button', { name: /Kişi sayısına böl/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Kaç kişiye bölünsün?' }));
  fireEvent.click(dialog.getByRole('button', { name: '2 kişi' }));
  update({}, { busy: true });
  const submit = dialog.getByRole('button', { name: 'Böl' });
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest('form')!);
  expect(run).not.toHaveBeenCalled();
  update({});
  await act(async () => { fireEvent.click(submit); });
  expect(run).toHaveBeenCalledExactlyOnceWith({ type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } });
});

it('adisyon bölme onayı açılış sırası bittiğinde kullanılabilir, önceki seçim taşınmaz', async () => {
  const { run, update } = await open(cash, 'split');
  const dialog = () => within(screen.getByRole('dialog', { name: 'Kaç kişiye bölünsün?' }));
  fireEvent.click(dialog().getByRole('button', { name: '3 kişi' }));
  update({}, { queue: { active: true, allowCash: true, cardLater: false }, view: initial });
  expect(dialog().getByRole('button', { name: 'Böl' })).toBeDisabled();
  update({ version: 6, payingAt: 'now' });
  expect(dialog().getByLabelText('Kişi sayısı')).toHaveValue('');
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole('button', { name: '2 kişi' }));
  await act(async () => { fireEvent.click(dialog().getByRole('button', { name: 'Böl' })); });
  expect(run).toHaveBeenCalledExactlyOnceWith({ type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } });
});

it.each(['kesinti', 'ayar', 'başka masa'] as const)('para üstü onayı yeni koşullara taşınmaz (%s)', async reason => {
  const { run, update } = await open({ ...cash, allowTip: true });
  update({}, { settings: { tipsEnabled: true } });
  fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: '55' } });
  const choice = () => screen.queryByRole('checkbox', { name: /Üstü kalsın/ });
  fireEvent.click(choice()!);
  expect(choice()).toBeChecked();
  if (reason === 'başka masa') {
    update({ id: 'other', tableId: 'b' });
    expect(screen.queryByRole('button', { name: /Ödemeyi al/ })).toBeNull();
  } else {
    update({}, reason === 'ayar' ? { settings: { tipsEnabled: false } } : {
      online: false, view: initial, queue: { active: true, allowCash: true, cardLater: false },
    });
    expect(choice()).toBeNull();
    expect(screen.getByLabelText('Para üstü')).toHaveTextContent('₺5,00');
    expect(screen.getByRole('button', { name: /Ödemeyi al/ })).toBeDisabled();
    update({}, { settings: { tipsEnabled: true } });
    expect(screen.getByRole('button', { name: /Ödemeyi al/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Para üstünü kontrol ettim/ }));
    expect(choice()).not.toBeChecked();
    expect(screen.getByRole('button', { name: /Ödemeyi al/ })).toBeEnabled();
  }
  expect(run).not.toHaveBeenCalled();
});

it.each(['yüzde', 'serbest'])('terminal bahşişi kapatınca önceden seçilen tutarla nakit almaz (%s)', async kind => {
  const { run, update } = await open({ ...cash, allowTip: true }, true);
  update({}, { settings: { tipsEnabled: true, tipPresets: [10] } });
  if (kind === 'yüzde') fireEvent.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  else fireEvent.change(screen.getByLabelText('Serbest bahşiş'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Nakit ile öde' }));
  const confirm = () => screen.queryByRole('button', { name: /Ödemeyi al/ });
  expect(confirm()).toBeEnabled();
  update({}, { settings: { tipsEnabled: false } });
  expect(confirm()).toBeNull();
  update({}, { settings: { tipsEnabled: true } });
  expect(confirm()).toBeNull();
  expect(run).not.toHaveBeenCalled();
});

it.each([true, false])('bahşiş kapandığında kart cihaz ayrımı (entegre %s)', async integrated => {
  const method: Method = { ...card, allowTip: true, terminalType: 'CARD', terminalAvailable: integrated };
  const { run, update } = await open(method, true);
  update({}, { settings: { tipsEnabled: true, tipPresets: [10] } });
  fireEvent.click(screen.getByRole('button', { name: 'Yüzde 10 bahşiş' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kart ile öde' }));
  const confirm = () => screen.queryByRole('button', { name: integrated ? /Terminale gönder/ : /Cihazda onaylandı, kaydet/ });
  expect(confirm()).toBeEnabled();
  update({}, { settings: { tipsEnabled: false } });
  if (integrated) {
    expect(confirm()).toBeNull();
    update({}, { settings: { tipsEnabled: true } });
    expect(confirm()).toBeNull();
  } else {
    // Bağımsız cihazda zaten çekilmiş kartın kaydını engelleme.
    expect(confirm()).toBeEnabled();
  }
  expect(run).not.toHaveBeenCalled();
});

describe.each([cash, card])('$name onayı', method => {
  it.each([
    ['aynı tutardaki başka masa', { id: 'other', tableId: 'b', payingAt: 'now' }, {}],
    ['kısmi tahsilat', { version: 6, paidTotal: 100 }, {}],
    ['aynı tutarda farklı ürün', { lines: [{ ...initial.lines[0], name: 'Çay' }] }, {}],
    ['aynı tutarda farklı adet', { lines: [{ ...initial.lines[0], quantity: 2 }] }, {}],
    ['satır tutarı değişti', { lines: [{ ...initial.lines[0], total: 2500 }] }, {}],
    ['kalem değişikliği', { version: 6 }, {}],
    ['kilit kaybı', {}, { readOnly: true }],
    ['yetki kaybı', {}, { payAllowed: false }],
    ['adisyon kapandı', { status: 'PAID' }, {}],
    ['bahşiş sınırı değişti', {}, { methods: [{ ...method, tipMaxPercent: 5 }] }],
    ['bahşiş izni değişti', {}, { methods: [{ ...method, allowTip: true }] }],
    ['ödeme yöntemi değişti', {}, { methods: [{ ...method, terminalType: 'CARD' }] }],
    ['yöntem kaldırıldı', {}, { methods: [] }],
  ] as [string, Partial<Ticket>, Partial<PaymentDeps>][])('%s sonrası eski onay işlem başlatamaz', async (_, patch, flags) => {
    const { run, update } = await open(method);
    update(patch, flags);
    const dialog = within(screen.getByRole('dialog'));
    const stale = dialog.queryByRole('button', { name: /Cihazda onaylandı|Ödemeyi al/ });
    if (stale) await act(async () => { fireEvent.click(stale); });
    expect(run).not.toHaveBeenCalled();
    expect(stale).toBeNull();
    expect(dialog.getByRole('alert')).toHaveTextContent(method === card ? /Kartı yeniden çekmeyin/ : /ödeme geçmişini kontrol edin/);
    update({});
    expect(dialog.getByRole('alert')).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: /Vazgeç/ }));
    expect(run).not.toHaveBeenCalled();
  });

  it('yalnızca masanın ödeme aşamasına geçişinde onay korunur', async () => {
    const { update } = await open(method);
    update({ version: 6, payingAt: 'now' });
    expect(screen.getByRole('button', { name: /Cihazda onaylandı|Ödemeyi al/ })).toBeEnabled();
  });
});

async function reconnect(method: Method, patch: Partial<Ticket> = {}, flags: Partial<PaymentDeps> = {}, source: Ticket = initial) {
  const run = vi.fn();
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...initial, ...patch, status: 'PAID' }, queued: true });
  const ticket = { ...source, payingAt: 'now' };
  const synced = { ...ticket, version: 9, ...patch };
  const getTicket = vi.fn().mockResolvedValue(synced);
  const queue = { active: true, allowCash: true, cardLater: true };
  const deps = {
    api: { getTicket }, methods: [method], ops: null, staff: [], server: ticket, view: ticket, queue, settings: {},
    online: false, busy: false, readOnly: false, payAllowed: true, isDraft: () => false,
    runPay, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  rerender(<Pos method={method} deps={{ ...deps, online: true, view: synced, server: synced, resolveTicket: flags.resolveTicket, resolveLine: flags.resolveLine }} />);
  // Son ürün gönderiliyor: kuyruk boş sayılır, ekranda henüz ürünsüz eski sunucu hesabı vardır.
  await act(async () => {
    rerender(<Pos method={method} deps={{ ...deps, online: true, busy: true, view: null, queue: { ...queue, active: false },
      server: { ...synced, version: 8, total: 2000, lines: [] } as Ticket, resolveTicket: flags.resolveTicket, resolveLine: flags.resolveLine }} />);
  });
  const beklerken = { metin: screen.getByRole('dialog').textContent, sorgu: getTicket.mock.calls.length };
  const erken = screen.queryByRole('button', { name: /Ödemeyi al|Cihaz kaydını|kontrol ediliyor/ });
  if (erken) await act(async () => { fireEvent.click(erken); fireEvent.submit(erken); });
  expect(runPay).not.toHaveBeenCalled();
  await act(async () => {
    rerender(<Pos method={method} deps={{ ...deps, server: synced, view: null,
      online: true, queue: { ...queue, active: false }, ...flags }} />);
  });
  return { run, runPay, getTicket, notify: deps.notify, beklerken };
}

describe('Kuyruk boşalınca ödeme onayı', () => {
  it('kesintide çekilmiş kartı otomatik çekmeden yalnız açık onayla eşleme kuyruğuna yazar', async () => {
    const { runPay, run } = await reconnect(card);
    expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
    expect(runPay).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })); });
    expect(run).not.toHaveBeenCalled();
    expect(runPay).toHaveBeenCalledOnce();
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ matchLater: true, amount: 5000, expectedRemaining: 5000 }),
      expect.objectContaining({ queue: true }));
  });

  it.each(['first', 'real'])('güvenilir kimlik ve aynı bakiye ile nakit açık kalır (%s)', async id => {
    const { runPay } = await reconnect(cash, { id }, { resolveTicket: key => key === 'first' ? id : key });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000 }), expect.objectContaining({ queue: false }));
  });

  it('kalan değiştiğinde eski tutarı almaz, güncel tutarı ayrıca onaylatır', async () => {
    const { runPay } = await reconnect(cash, { paidTotal: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Güncel tutarla devam et' }));
    expect(runPay).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 3000 }), expect.objectContaining({ queue: false }));
  });

  it.each([
    ['kalem', { lines: [{ ...initial.lines[0], id: 'other' }] }, {}],
    ['başka adisyon', { id: 'other' }, {}],
    ['başka masa', { tableId: 'other' }, {}],
    ['müşteri', { customerLabel: 'Farklı' }, {}],
    ['yöntem', {}, { methods: [{ ...cash, terminalType: 'CARD' }] }],
    ['yetki', {}, { payAllowed: false }],
  ] as [string, Partial<Ticket>, Partial<PaymentDeps>][])('%s değişince yeni onay sunulmaz', async (_, patch, flags) => {
    const { runPay } = await reconnect(cash, patch, flags);
    expect(screen.queryByRole('button', { name: /Ödemeyi al|Güncel tutarla/ })).toBeNull();
    expect(runPay).not.toHaveBeenCalled();
  });
});

it('hızlı satıştaki yerel adisyonun eşleştiği sunucu kaydını kontrol eder', async () => {
  const { getTicket, runPay } = await reconnect(card, { id: 'server' }, {
    resolveTicket: id => id === initial.id ? 'server' : id,
  }, { ...initial, tableId: null });
  expect(getTicket).toHaveBeenCalledWith('server');
  expect(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeEnabled();
  expect(runPay).not.toHaveBeenCalled();
});

describe('kesintide eklenen ürün gönderilirken', () => {
  const satir = initial.lines[0];
  const yerel = { ...initial, lines: [satir, { ...satir, id: 'tmp-1', name: 'Çay', menuItemId: 'cay', configKey: null, total: 1500 }], total: 6500 } as Ticket;
  const sunucu = { lines: [satir, { ...satir, id: 'k9', name: 'Çay', menuItemId: 'cay', configKey: 'cay|', total: 1500 }], total: 6500 } as Partial<Ticket>;
  const resolveLine = (id: string) => (id === 'tmp-1' ? 'k9' : id);

  it.each([cash, card])('$name penceresi açık kalır, "Adisyon değişti" demez; hesap gelince kayıt düğmesi çıkar', async method => {
    const { runPay, getTicket, beklerken } = await reconnect(method, sunucu, { resolveLine }, yerel);
    expect(beklerken.metin).toMatch(/Adisyon kontrol ediliyor/);
    expect(beklerken.metin).not.toMatch(/değişti/);
    expect(beklerken.sorgu).toBe(0);
    expect(getTicket).toHaveBeenCalledTimes(method === card ? 1 : 0);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: method === card ? /Cihaz kaydını doğruladım/ : /Ödemeyi al/ })); });
    expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 6500 }), expect.objectContaining({ queue: method === card }));
  });

  it('eklenen ürün sunucuda aynı satırla birleşirse de kart kaydedilebilir', async () => {
    const cay = { ...satir, name: 'Çay', menuItemId: 'cay' };
    const once = { ...initial, lines: [cay, { ...cay, id: 'tmp-1' }], total: 10_000 } as Ticket;
    await reconnect(card, { lines: [{ ...cay, quantity: 2, total: 10_000 }], total: 10_000 }, { resolveLine: id => (id === 'tmp-1' ? 'l' : id) }, once);
    expect(screen.getByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeEnabled();
  });

  it.each([
    ['başka ürün geldi', { ...sunucu, lines: [satir, { ...sunucu.lines![1], menuItemId: 'limonata' }] }],
    ['eşleşmeyen satır geldi', { ...sunucu, lines: [satir, { ...sunucu.lines![1], id: 'baska' }] }],
    ['adet farklı', { ...sunucu, lines: [satir, { ...sunucu.lines![1], quantity: 3 }] }],
  ] as [string, Partial<Ticket>][])('%s: eski onay sunulmaz', async (_, patch) => {
    const { runPay } = await reconnect(card, patch, { resolveLine }, yerel);
    expect(screen.queryByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeNull();
    expect(runPay).not.toHaveBeenCalled();
  });
});

it('kart eşlemesi dönüşte kapalıysa kayıt göndermez', async () => {
  const { runPay } = await reconnect(card, {}, { queue: { active: false, cardLater: false, allowCash: true } });
  expect(screen.queryByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeNull();
  expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
  expect(runPay).not.toHaveBeenCalled();
});

it.each(['kapalı', 'kesinti'])('kart doğrulanmadan önce güncel adisyon denetlenir · %s', async durum => {
  const getTicket = durum === 'kapalı' ? vi.fn().mockResolvedValue({ ...initial, status: 'PAID', version: 10 })
    : vi.fn().mockRejectedValue(new TypeError('offline'));
  const { runPay } = await reconnect(card, {}, { api: { getTicket } as unknown as PaymentDeps['api'] });
  expect(getTicket).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /Cihaz kaydını doğruladım/ })).toBeNull();
  expect(screen.getByText(/Kartı yeniden çekmeyin/)).toBeVisible();
  expect(runPay).not.toHaveBeenCalled();
});

it('sonucu bilinmeyen tahsilatı tekrar göndermez, sunucu uyarısını gösterir', async () => {
  const { runPay, notify } = await reconnect(cash);
  const text = 'Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.';
  runPay.mockRejectedValueOnce(new ApiError(0, text, 'POS_PAY_UNKNOWN'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ })); });
  expect(notify).toHaveBeenCalledWith({ severity: 'warning', text });
  expect(runPay).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('salt okunur hale gelen adisyondan vazgeçmek masa aşamasını değiştirmez', async () => {
  const { update, run } = await open(cash);
  update({ version: 6, payingAt: 'now' }, { readOnly: true });
  fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
  expect(run).not.toHaveBeenCalled();
});

it.each([true, false])('ana kasaya bağlı masada kart yolu aşama kuyruğuna düşmez (hızlı %s)', async quick => {
  const run = vi.fn().mockResolvedValue(undefined);
  const prepareExternal = vi.fn().mockResolvedValue(undefined);
  const deps = {
    api: {}, methods: [card], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: { confirmPayment: true }, online: true, busy: false, readOnly: false, payAllowed: true,
    queue: { active: false, hubCash: true, shared: true, allowCash: true, cardLater: false },
    prepareExternal, isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  function Sale() {
    const p = usePayments(deps);
    return <><button onClick={() => quick ? p.quick(card) : p.openScreen()}>Öde</button>{p.layer}</>;
  }
  render(<Sale />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  expect(run).not.toHaveBeenCalled();
  if (quick) expect(prepareExternal).toHaveBeenCalledWith(card.id, 5000, initial, expect.objectContaining({ mode: 'FULL' }));
  else expect(screen.getByRole('dialog')).toBeVisible();
});

it.each(['beklerken', 'yanıt anında', 'pencere açılınca'])('kart ayırması yalnız hiç gösterilmeyen pencere için bırakılır (ekran %s kapandı)', async phase => {
  const shown = phase === 'pencere açılınca';
  let accept!: () => void;
  const prepareExternal = vi.fn(() => new Promise<void>(resolve => { accept = resolve; }));
  const cancelExternal = vi.fn();
  const runPay = vi.fn();
  const deps = {
    api: {}, methods: [card], ops: null, staff: { name: 'Kasiyer' }, server: initial,
    settings: { confirmPayment: true }, online: true, busy: false, readOnly: false, payAllowed: true,
    queue: { active: false, hubCash: true, shared: true, allowCash: true, cardLater: false },
    prepareExternal, cancelExternal, isDraft: () => false, run: vi.fn(), runPay, adopt: vi.fn(),
    notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const ui = render(<Pos deps={deps} method={card} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  expect(prepareExternal).toHaveBeenCalledOnce();
  if (shown) {
    await act(async () => { accept(); });
    expect(screen.getByRole('dialog')).toBeVisible();
  }
  if (phase === 'yanıt anında') {
    await act(async () => { accept(); await Promise.resolve(); ui.unmount(); });
  } else {
    ui.unmount();
    if (!shown) await act(async () => { accept(); });
  }
  expect(cancelExternal).toHaveBeenCalledTimes(shown ? 0 : 1);
  if (!shown) expect(cancelExternal).toHaveBeenCalledWith();
  expect(runPay).not.toHaveBeenCalled();
});

describe('yöntem kuralı', () => {
  it('tek dokunuş nakit onay istemini atlamaz', async () => {
    const { run } = await open({ ...cash, fastPayment: true, showChangeCalculator: false, askConfirm: true });
    expect(screen.getByText(/Emin misiniz/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    expect(run.mock.calls.some(([cmd]) => cmd.type === 'PAY')).toBe(false);
  });

  it('zorunlu not boşluk kabul etmez, hazır not kısmi tahsilatla gider', async () => {
    const { run } = await open({ ...cash, noteMode: 'REQUIRED', notePresets: ['Avans'] });
    const submit = screen.getByRole('button', { name: /Ödemeyi al/ });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /Ödeme notu/ }), { target: { value: '   ' } });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Avans' }));
    expect(run).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: '20' } });
    run.mockResolvedValue({ ...initial, paidTotal: 2000 });
    fireEvent.click(screen.getByRole('button', { name: /kalanı bırak/ }));
    await waitFor(() => expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', note: 'Avans', amount: 2000 })));
  });

  it('yöntem zorunlu nota geçince eski pencere tahsil edemez', async () => {
    const { run, update } = await open(cash);
    update({}, { methods: [{ ...cash, noteMode: 'REQUIRED' }] });
    const button = screen.queryByRole('button', { name: /Ödemeyi al/ });
    if (button) fireEvent.click(button);
    expect(run.mock.calls.some(([cmd]) => cmd.type === 'PAY')).toBe(false);
  });
});

it('yöntem kuralı: sunucu not isterse kendiliğinden tekrar ödemez, aynı tutarla not bekler', async () => {
  const { run } = await open(cash);
  run.mockRejectedValueOnce(new ApiError(400, 'Not girin', 'POS_PAY_NOTE_REQUIRED'));
  fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ }));
  const field = await screen.findByRole('textbox', { name: /Ödeme notu/ });
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Ödemeyi al/ })).toBeDisabled();
  fireEvent.change(field, { target: { value: '  Grup  ' } });
  run.mockResolvedValue({ ...initial, status: 'PAID', paidTotal: 5000 });
  fireEvent.click(screen.getByRole('button', { name: /Ödemeyi al/ }));
  await waitFor(() => expect(run).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000, note: 'Grup' })));
});

it.each(['kesinti', 'ana kasa', 'kur reddi'] as const)('döviz normal nakit kuyruğuna düşmez (%s)', async reason => {
  const { update } = await open(cash, false, 'TRY');
  const runPay = vi.fn().mockRejectedValue(new ApiError(409, 'Kur güncellendi', 'POS_CURRENCY_RATE_CHANGED'));
  const refreshRates = vi.fn().mockResolvedValue(undefined);
  const flags = { runPay, refreshRates, currency: 'TRY', currencyRates: [{ code: 'EUR', rate: 40 }] };
  update({}, flags);
  fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: '2' } });
  const submit = () => screen.getByRole('button', { name: /Ödemeyi al/ });
  expect(submit()).toBeEnabled();
  if (reason === 'kur reddi') {
    fireEvent.click(submit());
    await waitFor(() => expect(refreshRates).toHaveBeenCalledTimes(1));
    expect(runPay).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ foreign: { code: 'EUR', rate: 40, amount: 200 } }),
      expect.objectContaining({ queue: false, cashFallback: false }));
    expect(submit()).toBeDisabled();
  } else {
    update({}, { ...flags, online: reason === 'ana kasa', view: initial,
      queue: { active: reason === 'kesinti', allowCash: true, cardLater: false, hubCash: reason === 'ana kasa' } });
    expect(submit()).toBeDisabled();
    fireEvent.click(submit());
    expect(runPay).not.toHaveBeenCalled();
  }
});

it.each([true, false])('ana para birimi değişen kasa eski nakit onayını kullanamaz (döviz %s)', async foreign => {
  const { run, update } = await open(cash, false, 'TRY');
  const runPay = vi.fn();
  const rates = { runPay, currencyRates: [{ code: 'EUR', rate: 40 }] };
  update({}, { ...rates, currency: 'TRY' });
  if (foreign) fireEvent.click(screen.getByRole('button', { name: 'EUR' }));
  fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: foreign ? '2' : '100' } });
  const submit = () => screen.queryByRole('button', { name: /Ödemeyi al/ });
  expect(submit()).toBeEnabled();
  for (const currency of ['USD', 'TRY']) {
    update({}, { ...rates, currency });
    expect(submit()).toBeNull();
    expect(screen.getByText(/Para birimi değişti/)).toBeVisible();
  }
  expect(run).not.toHaveBeenCalled();
  expect(runPay).not.toHaveBeenCalled();
});

it('kısmi nakitte işlem etiketi, alınan ve kalan aynı işletme birimindedir', async () => {
  const { update, notify } = await open(cash, false, 'EUR');
  const runPay = vi.fn().mockResolvedValue({ ticket: { ...initial, version: 6, paidTotal: 2000, remaining: 3000,
    payments: [{ id: 'p', kind: 'CASH', paymentMethodId: cash.id, amount: 2000, status: 'SUCCESS' }] }, paymentId: 'p' });
  update({}, { runPay });
  fireEvent.change(screen.getByLabelText('Alınan nakit'), { target: { value: '20' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /al, kalanı bırak/ })); });
  expect(runPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 2000 }), expect.objectContaining({ label: expect.stringContaining('€20,00') }));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: '€20,00 alındı · kalan €30,00' }));
});

async function openAccountConfirmation() {
  const method: Method = { id: 'cari', kind: 'ACCOUNT', name: 'Cari' };
  const run = vi.fn().mockResolvedValue(undefined);
  const deps = {
    currency: 'EUR', api: { pickAccounts: async () => ({ items: [{ id: 'a', name: 'Deneme', balance: 0 }] }) },
    methods: [method], ops: null, can: { accountsEnabled: true }, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  fireEvent.click(screen.getByText('Öde'));
  fireEvent.click(await screen.findByRole('button', { name: /^Deneme,/ }));
  expect(await screen.findByRole('dialog', { name: 'Cari hesaba yazılsın mı?' })).toHaveTextContent('€50,00');
  run.mockClear();
  return { run, deps, changeCurrency: () => rerender(<Pos deps={{ ...deps, currency: 'USD' }} method={method} />) };
}

it('yönetici PIN girerken birim değişirse cari ödeme ikinci kez gönderilmez', async () => {
  const { run, deps, changeCurrency } = await openAccountConfirmation();
  run.mockRejectedValueOnce(new ApiError(403, 'Onay gerekli', 'POS_APPROVAL_REQUIRED', {
    action: 'ACCOUNT_LIMIT', approvers: [{ membershipId: 'mgr', name: 'Mine' }],
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Hesaba yaz' }));
  const keys = within(await screen.findByRole('group', { name: 'Onay PIN tuş takımı' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'PAY', partyId: 'a' }));
  changeCurrency();
  for (const name of ['1', '2', '3', '4']) fireEvent.click(keys.getByRole('button', { name }));
  await act(async () => { fireEvent.click(keys.getByRole('button', { name: 'Onayla' })); });
  expect(run).toHaveBeenCalledTimes(1);
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning', text: expect.stringContaining('ödeme geçmişini kontrol edin') }));
});

it('cari onayı açıkken terminal birimi değişirse tutar yeni birimle yazılmaz', async () => {
  const { run, deps, changeCurrency } = await openAccountConfirmation();
  changeCurrency();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
  expect(run).not.toHaveBeenCalled();
});

it('hediye kartı tutarları avro görünür, birim değişince açık onay geçersiz olur', async () => {
  const method: Method = { id: 'gift', kind: 'ACCOUNT', provider: 'GIFT_CARD', name: 'Hediye kartı' };
  const run = vi.fn().mockResolvedValue(undefined);
  const card = { id: 'gift', number: 'AB123456', groupName: 'Bahçe', balance: 8500, state: 'ACTIVE', usable: true, validHere: true, smsRequired: false };
  const deps = {
    currency: 'EUR', cashierId: 'staff', api: { giftLookup: async () => ({ card }) },
    methods: [method], ops: null, staff: { name: 'Kasiyer' }, server: initial,
    settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run, adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const { rerender } = render(<Pos deps={deps} method={method} />);
  fireEvent.click(screen.getByText('Öde'));
  const field = await screen.findByLabelText('Kartı okutun veya numarayı girin');
  fireEvent.change(field, { target: { value: card.number } });
  fireEvent.keyDown(field, { key: 'Enter' });
  const confirm = await screen.findByRole('button', { name: /Ödemeyi onayla/ });
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Hediye kartı · €50,00');
  expect(screen.getByText(/Bakiye ·/)).toHaveTextContent('€85,00');
  expect(screen.getByText(/Ödemeden sonra/)).toHaveTextContent('€35,00');
  expect(confirm).toHaveTextContent('€50,00');
  run.mockClear();
  rerender(<Pos deps={{ ...deps, currency: 'USD' }} method={method} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
  expect(run).not.toHaveBeenCalled();
});

it.each([{ currency: 'TRY' }, { cashierId: 'staff-2' }])('cari tahsilat taslağını yeni oturuma taşımaz (%o)', async patch => {
  const account = { id: 'a', name: 'Deneme Cari', balance: -15000, canDiscount: true };
  const api = { accounts: async () => ({ items: [account] }), account: async () => ({ account, entries: [] }), collect: vi.fn() };
  const deps = {
    currency: 'EUR', api, cashierId: 'staff', methods: [cash], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    isDraft: () => false, run: vi.fn(), adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  function Register({ data }: { data: PaymentDeps }) {
    const payment = usePayments(data);
    return <><button onClick={payment.openAccounts}>Cari aç</button>{payment.layer}</>;
  }
  const { rerender } = render(<Register data={deps} />);
  fireEvent.click(screen.getByText('Cari aç'));
  fireEvent.click(await screen.findByText(account.name));
  fireEvent.change(await screen.findByLabelText('Tutar'), { target: { value: '150' } });
  expect(screen.getByText('Tahsil et')).toBeEnabled();
  fireEvent.change(screen.getByLabelText('İndirim (EUR)'), { target: { value: '10' } });
  expect(screen.getByText(/Net tahsilat/)).toHaveTextContent('€140,00');
  rerender(<Register data={{ ...deps, ...patch }} />);
  expect(screen.queryByText('Tahsil et')).toBeNull();
  expect(deps.notify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'warning' }));
  fireEvent.click(screen.getByText('Cari aç'));
  fireEvent.click(await screen.findByText(account.name));
  expect(await screen.findByLabelText('Tutar')).toHaveValue('');
  expect(api.collect).not.toHaveBeenCalled();
});

it.each(['üyesiz', 'üye', 'başka masa', 'bağlantı yok'])('paket kart çekiminden önce üyelik doğrulanır (%s)', async scenario => {
  const prepareExternal = vi.fn().mockResolvedValue(undefined);
  const onPackageMemberRequired = vi.fn();
  let finish!: (data: unknown) => void;
  const productPackages = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const deps = {
    api: { productPackages }, packageSale: true, onPackageMemberRequired, methods: [card], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: { confirmPayment: true }, online: true, busy: false, readOnly: false, payAllowed: true,
    queue: { active: false, hubCash: true, shared: true, allowCash: true, cardLater: false },
    prepareExternal, isDraft: () => false, run: vi.fn(), adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const view = render(<Pos deps={deps} method={card} />);
  const pay = screen.getByText('Öde');
  act(() => { pay.click(); pay.click(); });
  expect(prepareExternal).not.toHaveBeenCalled();
  expect(productPackages.mock.calls).toEqual([[initial.id]]);
  if (scenario === 'başka masa') view.rerender(<Pos deps={{ ...deps, server: { ...initial, id: 'other' } }} method={card} />);
  if (scenario === 'bağlantı yok') view.rerender(<Pos deps={{ ...deps, online: false }} method={card} />);
  await act(async () => finish({ member: scenario === 'üyesiz' ? null : { id: 'm' } }));
  expect(prepareExternal).toHaveBeenCalledTimes(scenario === 'üye' ? 1 : 0);
  expect(onPackageMemberRequired).toHaveBeenCalledTimes(scenario === 'üyesiz' ? 1 : 0);
});

it('paket üyesi eksikse eski menüde bile kart cihazına tutar gitmez', () => {
  const prepareExternal = vi.fn();
  const productPackages = vi.fn();
  const onPackageMemberRequired = vi.fn();
  const deps = {
    api: { productPackages }, packageSale: false, onPackageMemberRequired, methods: [card], ops: null, staff: { name: 'Kasiyer' },
    server: { ...initial, requiresPackageMember: true }, settings: { confirmPayment: true }, online: true, busy: false, readOnly: false, payAllowed: true,
    queue: { active: false, hubCash: true, shared: true, allowCash: true, cardLater: false },
    prepareExternal, isDraft: () => false, run: vi.fn(), adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  render(<Pos deps={deps} method={card} />);
  fireEvent.click(screen.getByText('Öde'));
  expect(onPackageMemberRequired).toHaveBeenCalledWith(initial.id);
  expect(productPackages).not.toHaveBeenCalled();
  expect(prepareExternal).not.toHaveBeenCalled();
});

it.each([cash, card])('paket tahsilatı kesintide üyeyi doğrulamadan başlamaz ($kind)', method => {
  const notify = vi.fn();
  const runPay = vi.fn();
  const deps = {
    api: {}, methods: [method], ops: null, staff: { name: 'Kasiyer' },
    server: { ...initial, requiresPackageMember: true }, view: initial, settings: {}, online: false,
    busy: false, readOnly: false, payAllowed: true, packageSale: false,
    queue: { active: true, allowCash: true, cardLater: true },
    runPay, isDraft: () => false, run: vi.fn(), adopt: vi.fn(), notify, onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const view = render(<Pos deps={deps} method={method} />);
  for (const patch of [{}, { server: initial, packageSale: true }]) {
    view.rerender(<Pos deps={{ ...deps, ...patch }} method={method} />);
    fireEvent.click(screen.getByText('Öde'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/Paket/) }));
    notify.mockClear();
  }
  expect(runPay).not.toHaveBeenCalled();
});

it.each([true, false])('paket tahsilatı için açılan nakit penceresi bağlantı gidince kuyruğa düşmez (paket %s)', async packageSale => {
  const runPay = vi.fn().mockResolvedValue({ ticket: initial, queued: true });
  const deps = {
    api: {}, methods: [cash], ops: null, staff: { name: 'Kasiyer' },
    server: initial, settings: {}, online: true, busy: false, readOnly: false, payAllowed: true,
    packageSale, runPay, isDraft: () => false, run: vi.fn().mockResolvedValue(undefined), adopt: vi.fn(), notify: vi.fn(), onFatal: () => false, onPaid: vi.fn(),
  } as unknown as PaymentDeps;
  const view = render(<Pos deps={deps} method={cash} />);
  await act(async () => { fireEvent.click(screen.getByText('Öde')); });
  const confirm = () => screen.getByRole('button', { name: /Ödemeyi al/ });
  expect(confirm()).toBeEnabled();
  view.rerender(<Pos deps={{ ...deps, online: false, view: initial, queue: { active: true, allowCash: true, cardLater: true } }} method={cash} />);
  if (packageSale) {
    expect(screen.queryByRole("button", { name: /Ödemeyi al/ })).toBeNull();
    expect(screen.getByText(/Paket satışı için bağlantıyı/)).toBeVisible();
  } else {
    expect(confirm()).toBeEnabled();
    await act(async () => { fireEvent.click(confirm()); });
  }
  expect(runPay).toHaveBeenCalledTimes(packageSale ? 0 : 1);
});
