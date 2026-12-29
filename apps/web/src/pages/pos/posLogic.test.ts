import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../api/client';
import { cashButtons, type SaleItem, type SaleOptionGroup, type Ticket, type TicketLine } from '../../lib/pos';
import { CommandQueue } from './commandQueue';
import { classifyPosError, newOpId } from './posApi';
import { childRows } from './TicketPanel';
import { applyOptimistic, parseMoneyInput, vatOf } from './ticketModel';
import { createBarcodeBuffer } from './useBarcode';

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 't1', number: 7, status: 'OPEN', version: 1, orderType: 'TAKEAWAY', openedAt: '2026-12-13T09:00:00Z', openedByName: 'Ayşe', closedAt: null, closedByName: null,
  terminalName: 'Kasa 1', businessDate: '2026-12-13', total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [], ...over,
});

const noSleep = () => Promise.resolve();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('komut kuyruğu', () => {
  it('önceki komut tamamlanınca eski tahsilatı durdurur, sonraki komutu engellemez', async () => {
    const send = vi.fn(async (_id: string, body: { version: number }) => ({
      ticket: ticket({ version: body.version + 1 }), duplicate: false,
    }));
    const q = new CommandQueue(ticket({ version: 1 }), { open: vi.fn(), send });
    const first = q.run({ type: 'SET_STAGE', stage: 'PAYING' });
    const verify = vi.fn((current: Ticket) => {
      if (current.version !== 1) throw new Error('Değişti');
    });
    const payment = q.run({ type: 'PAY', paymentMethodId: 'cash' }, 'pay', verify);
    const next = q.run({ type: 'SET_STAGE', stage: 'ORDERING' });
    await first;
    await expect(payment).rejects.toThrow('Değişti');
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({ version: 2 }));
    await expect(next).resolves.toMatchObject({ version: 3 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'PAY' }));
    expect(q.pending).toBe(0);
  });

  it('yanıt kaybında ön kontrol bir kere çalışır ve aynı kimlik yeniden gönderilir', async () => {
    const verify = vi.fn();
    const send = vi.fn().mockRejectedValueOnce(new TypeError('lost'))
      .mockResolvedValueOnce({ ticket: ticket({ version: 2 }), duplicate: true });
    const q = new CommandQueue(ticket({ version: 1 }), { open: vi.fn(), send, sleep: noSleep });
    await q.run({ type: 'PAY', paymentMethodId: 'cash' }, 'same', verify);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][1].clientOpId).toBe('same');
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
  });

  it('adisyon yoksa önce açar, komutları sırayla ve sunucunun sürümüyle gönderir', async () => {
    const log: string[] = [];
    let version = 1;
    const q = new CommandQueue(null, {
      open: async (id) => {
        log.push(`open ${id}`);
        return { ticket: ticket({ version: 1 }), duplicate: false };
      },
      send: async (_tid, body) => {
        log.push(`${body.type} v${body.version}`);
        await new Promise((r) => setTimeout(r, 5));
        version++;
        return { ticket: ticket({ version }), duplicate: false };
      },
      sleep: noSleep,
    });
    const a = q.run({ type: 'ADD_ITEM', menuItemId: 'i1' });
    const b = q.run({ type: 'ADD_ITEM', menuItemId: 'i2' });
    expect(q.pending).toBe(2);
    await Promise.all([a, b]);
    expect(log[0]).toMatch(/^open [0-9a-f-]{36}$/);
    expect(log.slice(1)).toEqual(['ADD_ITEM v1', 'ADD_ITEM v2']);
    expect(q.ticket?.version).toBe(3);
    expect(q.pending).toBe(0);
  });

  it('ağ hatasında aynı clientOpId ile yeniden dener', async () => {
    const ids: string[] = [];
    let fails = 2;
    const sleep = vi.fn(noSleep);
    const q = new CommandQueue(ticket(), {
      open: async () => {
        throw new Error('çağrılmamalı');
      },
      send: async (_tid, body) => {
        ids.push(body.clientOpId);
        if (fails-- > 0) throw new ApiError(0, 'Sunucuya ulaşılamadı.');
        return { ticket: ticket({ version: 2 }), duplicate: true };
      },
      sleep,
    });
    const t = await q.run({ type: 'DISCARD' });
    expect(t.version).toBe(2);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('4xx hatası yeniden denenmez; kuyruk sonraki komutla sürer', async () => {
    const send = vi.fn(async (_tid: string, body: { type: string; version: number }) => {
      if (body.type === 'ADD_ITEM') throw new ApiError(400, 'Barkod bulunamadı: 123', 'POS_ITEM_NOT_FOUND');
      return { ticket: ticket({ version: body.version + 1 }), duplicate: false };
    });
    const q = new CommandQueue(ticket(), { open: vi.fn(), send, sleep: noSleep });
    await expect(q.run({ type: 'ADD_ITEM', barcode: '123' })).rejects.toThrow('Barkod bulunamadı');
    await expect(q.run({ type: 'SET_CUSTOMER', customer: null })).resolves.toMatchObject({ version: 2 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('409 sürüm çatışmasında gövdedeki adisyonu alır', async () => {
    const fresh = ticket({ version: 5, total: 4000 });
    const onTicket = vi.fn();
    const q = new CommandQueue(ticket(), {
      open: vi.fn(),
      send: async () => {
        throw new ApiError(409, 'Adisyon başka bir işlemle değişti; güncel hali yüklendi.', 'TICKET_VERSION', { ticket: fresh });
      },
      onTicket,
      sleep: noSleep,
    });
    await expect(q.run({ type: 'ADD_ITEM', menuItemId: 'i1' })).rejects.toMatchObject({ code: 'TICKET_VERSION' });
    expect(q.ticket).toEqual(fresh);
    expect(onTicket).toHaveBeenCalledWith(fresh);
  });

  it('açılış ağ hatasıyla düşerse sonraki denemede aynı açılış kimliği kullanılır', async () => {
    const openIds: string[] = [];
    let fail = true;
    const q = new CommandQueue(null, {
      open: async (id) => {
        openIds.push(id);
        if (fail) throw new ApiError(0, 'Sunucuya ulaşılamadı.');
        return { ticket: ticket(), duplicate: false };
      },
      send: async (_t, b) => ({ ticket: ticket({ version: b.version + 1 }), duplicate: false }),
      retryDelays: [],
      sleep: noSleep,
    });
    await expect(q.run({ type: 'ADD_ITEM', menuItemId: 'x' })).rejects.toThrow();
    fail = false;
    await q.run({ type: 'ADD_ITEM', menuItemId: 'x' });
    expect(openIds).toHaveLength(2);
    expect(openIds[0]).toBe(openIds[1]);
  });
});

describe('barkod tamponu', () => {
  it('hızlı dizi + Enter okuma sayılır', () => {
    const onScan = vi.fn();
    const b = createBarcodeBuffer({ onScan });
    let t = 1000;
    for (const ch of '8690000000017') b.key(ch, (t += 10));
    expect(b.key('Enter', (t += 10))).toBe(true);
    expect(onScan).toHaveBeenCalledWith('8690000000017');
  });

  it('insan hızında yazı okuma sayılmaz; yavaş karakter tamponu baştan başlatır', () => {
    const onScan = vi.fn();
    const b = createBarcodeBuffer({ onScan });
    let t = 0;
    for (const ch of '12345') b.key(ch, (t += 150));
    expect(b.key('Enter', (t += 150))).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
    // Yavaş "x" sonra hızlı dizi: yalnız hızlı kısım okunur.
    const onScan2 = vi.fn();
    const c = createBarcodeBuffer({ onScan: onScan2 });
    c.key('x', 0);
    for (const [i, ch] of [...'40063'].entries()) c.key(ch, 500 + i * 8);
    c.key('Enter', 545);
    expect(onScan2).toHaveBeenCalledWith('40063');
    expect(onScan).not.toHaveBeenCalled();
  });

  it('kısa dizi ve Shift gibi tuşlar okuma bitirmez', () => {
    const onScan = vi.fn();
    const b = createBarcodeBuffer({ onScan, minLength: 4 });
    b.key('A', 0);
    b.key('Shift', 5);
    b.key('B', 10);
    expect(b.key('Enter', 15)).toBe(false);
    b.key('Shift', 20);
    for (const [i, ch] of [...'AB12'].entries()) b.key(ch, 30 + i * 5);
    expect(b.key('Enter', 55)).toBe(true);
    expect(onScan).toHaveBeenCalledWith('AB12');
  });
});

describe('iyimser adisyon ve yardımcılar', () => {
  const items = new Map<string, SaleItem>([
    ['cay', { id: 'cay', categoryId: null, name: 'Çay', code: null, barcode: null, price: 1500, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [] }],
    ['latte', { id: 'latte', categoryId: null, name: 'Latte', code: null, barcode: null, price: 9000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'ITEM', groupIds: ['g-boy'], slots: [] }],
  ]);
  const groups = new Map<string, SaleOptionGroup>([
    ['g-boy', { id: 'g-boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-buyuk', name: 'Büyük', priceDelta: 1500, isDefault: true }] }],
  ]);

  it('yanıtı belirsiz eklemede yalnız yeni ve işlem listesiz kayıt tahsilatı durdurur', () => {
    const op = { opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } as const, sentFromVersion: 1 };
    const view = (over: Partial<Ticket>) => applyOptimistic(ticket(over), [op], items)!;
    expect(view({ version: 1 }).total).toBe(1500);
    expect(view({ version: 2, total: 7500, paidTotal: 1500, remaining: 6000 })).toMatchObject({
      total: 7500, paidTotal: 1500, remaining: 6000, localPriceIssue: 'INCOMPLETE',
    });
    const missing = view({ version: 2, appliedOps: [] });
    expect(missing.total).toBe(1500);
    expect(missing.localPriceIssue).toBeUndefined();
    const applied = view({ version: 2, appliedOps: ['O1'], total: 1500 });
    expect(applied.total).toBe(1500);
    expect(applied.localPriceIssue).toBeUndefined();
  });

  it('sürümsüz eski kuyrukta işlem listesi varsa o listeye göre hesaplar, yoksa tahsilatı durdurur', () => {
    const op = { opId: 'eski', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } as const, sentFromVersion: null };
    const view = (over: Partial<Ticket>) => applyOptimistic(ticket(over), [op], items)!;
    expect(view({ total: 1500 })).toMatchObject({ total: 1500, localPriceIssue: 'INCOMPLETE' });
    expect(view({ appliedOps: [] }).total).toBe(1500);
    const done = view({ total: 1500, appliedOps: ['eski'] });
    expect(done.total).toBe(1500);
    expect(done.localPriceIssue).toBeUndefined();
    const base = { ...ticket(), localOnly: true };
    const local = applyOptimistic(base, [op], items)!;
    expect(local.total).toBe(1500);
    expect(local.localPriceIssue).toBeUndefined();
  });

  it('bekleyen ürün ekleme satır ekler ya da adedi artırır; toplam ve KDV yeniden hesaplanır', () => {
    const a = applyOptimistic(null, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }], items)!;
    expect(a.lines).toHaveLength(1);
    expect(a.lines[0].pending).toBe(true);
    expect(a.total).toBe(1500);
    const b = applyOptimistic(null, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, { opId: 'o2', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }], items)!;
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0].quantity).toBe(2);
    expect(b.total).toBe(3000);
    expect(b.taxTotal).toBe(vatOf(3000, 1000));
  });

  it('seçimli ekleme ayrı bekleyen kalem olur (porsiyonlu ad ve fiyat); not ve adet iyimser uygulanır', () => {
    const line: TicketLine = {
      id: 'l1', menuItemId: 'latte', kind: 'ITEM', name: 'Latte (Büyük)', code: null, categoryName: null, unitPrice: 10_500, quantity: 1, total: 10_500, taxRateBp: 1000, addedByName: 'Ayşe',
      note: null, configKey: 'k', displayUnitPrice: 11_700, displayTotal: 11_700,
      // Sunucu 105,00 + 12,00 farkını hep alt satırıyla gönderir.
      children: [{ id: 'l1-1', menuItemId: null, kind: 'OPTION', name: 'Ek shot', quantity: 1, unitQuantity: 1, unitPrice: 1_200, total: 1_200, groupName: 'Ek', slotName: null, optionId: 'o-shot', priceDelta: 1_200, children: [] }],
    };
    const t = ticket({ lines: [line], total: 11_700 });
    const a = applyOptimistic(t, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte', options: [{ optionId: 'o-buyuk' }] } }], items, groups)!;
    expect(a.lines).toHaveLength(2);
    expect(a.lines[1]).toMatchObject({ name: 'Latte (Büyük)', pending: true, displayUnitPrice: 10_500, displayTotal: 10_500 });
    expect(a.total).toBe(11_700 + 10_500);
    const b = applyOptimistic(t, [{ opId: 'o2', cmd: { type: 'SET_QUANTITY', lineId: 'l1', quantity: 2 } }, { opId: 'o3', cmd: { type: 'SET_NOTE', lineId: 'l1', note: ' Sıcak ' } }], items, groups)!;
    expect(b.lines[0]).toMatchObject({ quantity: 2, displayTotal: 23_400, note: 'Sıcak' });
    expect(b.total).toBe(23_400);
    const c = applyOptimistic(t, [{ opId: 'o4', cmd: { type: 'UPDATE_LINE', lineId: 'l1', options: [] } }], items, groups)!;
    expect(c.lines[0].pending).toBe(true);
  });

  it('vatOf sunucuyla aynı: 110 TL %10 → 10 TL', () => {
    expect(vatOf(11_000, 1000)).toBe(1000);
    expect(vatOf(1500, 0)).toBe(0);
  });

  it.each(['12 50', '1\n200', '1\t200', '12.5,0', '1₺2', '₺1 ₺200', '1.000', '0.125', '0.250', '0.125,', '0 125', '00\u00a0125', '01.250,00', '9'.repeat(320), '90071992547409,92'])('bozuk veya sınırı aşan tutar kabul edilmez (%s)', (text) => {
    expect(parseMoneyInput(text)).toBeNull();
  });
  it.each([['1 200,50 ₺', 120050], ['₺1\u00a0200.50', 120050], ['1\u202f200', 120000], ['0,12', 12], ['0.12', 12], ['12.125,25', 1212525], ['12,', 1200], ['12.', 1200], ['12,50\r\n', 1250], ['90071992547409,91', Number.MAX_SAFE_INTEGER]] as const)('tek tutar kuruşuna kadar okunur (%s)', (text, cents) => {
    expect(parseMoneyInput(text)).toBe(cents);
  });
  it('para girişi Türkçe yazımı anlar', () => {
    expect(parseMoneyInput('200')).toBe(20_000);
    expect(parseMoneyInput('12,5')).toBe(1250);
    expect(parseMoneyInput('1.250,50')).toBe(125_050);
    expect(parseMoneyInput('₺ 20')).toBe(2000);
    expect(parseMoneyInput('abc')).toBeNull();
    expect(parseMoneyInput('')).toBeNull();
  });

  it('clientOpId UUID biçiminde; hata türleri sınıflanır', () => {
    expect(newOpId()).toMatch(UUID);
    const orig = globalThis.crypto.randomUUID;
    try {
      (globalThis.crypto as { randomUUID?: unknown }).randomUUID = undefined;
      expect(newOpId()).toMatch(UUID);
    } finally {
      (globalThis.crypto as { randomUUID?: unknown }).randomUUID = orig;
    }
    expect(classifyPosError(new ApiError(401, 'x', 'POS_TERMINAL_NOT_PAIRED'))).toBe('unpaired');
    expect(classifyPosError(new ApiError(401, 'x', 'POS_SESSION_REQUIRED'))).toBe('session');
    expect(classifyPosError(new ApiError(403, 'x', 'MODULE_DISABLED'))).toBe('module');
    expect(classifyPosError(new ApiError(403, 'x', 'POS_BRANCH_CLOSED'))).toBe('blocked');
    expect(classifyPosError(new ApiError(0, 'x'))).toBe('network');
    expect(classifyPosError(new ApiError(400, 'x', 'POS_ITEM_NOT_FOUND'))).toBe('other');
  });
});

describe('iyimser adisyon: bekleyen kalemin alt satırları (POS-2b)', () => {
  const sut: SaleOptionGroup = { id: 'g-sut', name: 'Süt', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-yulaf', name: 'Yulaf sütü', priceDelta: 1200, isDefault: false }, { id: 'o-inek', name: 'İnek sütü', priceDelta: 0, isDefault: true }] };
  const boy: SaleOptionGroup = { id: 'g-boy', name: 'Boy', prompt: null, kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-buyuk', name: 'Büyük', priceDelta: 1500, isDefault: true }] };
  const shot: SaleOptionGroup = { id: 'g-ek', name: 'Ekstra', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: 3, allowRepeat: true, options: [{ id: 'o-shot', name: 'Ekstra shot', priceDelta: 900, isDefault: false }] };
  const pisme: SaleOptionGroup = { id: 'g-pisme', name: 'Pişme', prompt: null, kind: 'OPTION', minSelect: 1, maxSelect: 1, allowRepeat: false, options: [{ id: 'o-az', name: 'Az pişmiş', priceDelta: 0, isDefault: false }] };
  const groups = new Map([sut, boy, shot, pisme].map((g) => [g.id, g]));
  const latte: SaleItem = { id: 'latte', categoryId: null, name: 'Latte', code: null, barcode: null, price: 9000, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: ['g-boy', 'g-sut', 'g-ek'], slots: [], splitOptionsPerUnit: true };
  const menu: SaleItem = {
    id: 'menu', categoryId: null, name: 'Öğle menüsü', code: null, barcode: null, price: 35_000, taxRateBp: 1000, color: null, sortOrder: 1, kind: 'SET', groupIds: [],
    slots: [{ id: 's-ana', name: 'Ana yemek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [{ menuItemId: 'burger', name: 'Burger', listPrice: 25_000, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: ['g-pisme'] }] }],
  };
  const items = new Map([latte, menu].map((i) => [i.id, i]));

  it('seçimli ekleme yanıt beklenmeden seçenek alt satırlarıyla görünür (porsiyon adda)', () => {
    const v = applyOptimistic(null, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte', quantity: 2, options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }, { optionId: 'o-shot', quantity: 2 }] } }], items, groups)!;
    const l = v.lines[0];
    expect(l).toMatchObject({ name: 'Latte (Büyük)', pending: true, quantity: 2, displayUnitPrice: 9000 + 1500 + 1200 + 1800 });
    expect(childRows(l.children).map((r) => [r.text, r.amount])).toEqual([
      ['+ Yulaf sütü', 2400],
      ['+ 2× Ekstra shot', 3600],
    ]);
  });

  it('menü ürünü: bileşen ve bileşen seçeneği girintili', () => {
    const v = applyOptimistic(null, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'menu', components: [{ slotId: 's-ana', menuItemId: 'burger', options: [{ optionId: 'o-az' }] }] } }], items, groups)!;
    expect(childRows(v.lines[0].children).map((r) => [r.text, r.depth])).toEqual([
      ['Ana yemek: Burger', 0],
      ['+ Az pişmiş', 1],
    ]);
  });

  it('adet boyunca dağıtılan ekleme: aynı seçimli adetler tek bekleyen kalem', () => {
    const v = applyOptimistic(null, [{ opId: 'o1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte', units: [{ options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }] }, { options: [{ optionId: 'o-buyuk' }, { optionId: 'o-inek' }] }, { options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }] }] } }], items, groups)!;
    expect(v.lines.map((l) => [l.quantity, childRows(l.children).map((r) => r.text).join(',')])).toEqual([
      [2, '+ Yulaf sütü'],
      [1, '+ İnek sütü'],
    ]);
    expect(v.itemCount).toBe(3);
    expect(v.total).toBe(2 * (10_500 + 1200) + 10_500);
  });

  it('düzenleme: seçim, adet ve not yanıt beklenmeden değişir', () => {
    const line: TicketLine = {
      id: 'l1', menuItemId: 'latte', kind: 'ITEM', name: 'Latte (Büyük)', code: null, categoryName: null, unitPrice: 10_500, quantity: 1, total: 10_500, taxRateBp: 1000, addedByName: 'Ayşe',
      note: null, configKey: 'k', children: [], displayUnitPrice: 10_500, displayTotal: 10_500,
    };
    const v = applyOptimistic(ticket({ lines: [line] }), [{ opId: 'o1', cmd: { type: 'UPDATE_LINE', lineId: 'l1', quantity: 3, options: [{ optionId: 'o-buyuk' }, { optionId: 'o-yulaf' }], note: 'Sıcak' } }], items, groups)!;
    expect(v.lines[0]).toMatchObject({ pending: true, quantity: 3, note: 'Sıcak', displayUnitPrice: 11_700, displayTotal: 35_100 });
    expect(childRows(v.lines[0].children).map((r) => r.text)).toEqual(['+ Yulaf sütü']);
    expect(v.total).toBe(35_100);
  });
});

describe('hızlı nakit tutarları', () => {
  it('yalnız borcu karşılayan tutarlar çıkar; 500 ve 1.000 TL borç büyüyünce listeye girer', () => {
    expect(cashButtons(50_000)).toEqual([50_000, 60_000, 100_000]);
    expect(cashButtons(13_000)).toEqual([13_000, 14_000, 15_000, 20_000, 50_000, 100_000]);
    expect(cashButtons(1_500)).toEqual([1_500, 2_000, 5_000, 10_000, 15_000, 20_000]);
    expect(cashButtons(110_000)).toEqual([110_000, 120_000, 150_000, 200_000]);
    expect(cashButtons(0)).toEqual([]);
    for (const due of [1, 9_999, 15_050, 20_000, 99_999, 250_000]) {
      expect(cashButtons(due)[0]).toBe(due);
      expect(cashButtons(due).every((v) => v >= due)).toBe(true);
    }
  });
});

it('isimli açılış yanıtı kaybolursa aynı isteği tekrarlar, yeni ürünü belirsiz hesaba eklemez', async () => {
  const open = vi.fn().mockRejectedValueOnce(new ApiError(0, 'Bağlantı kesildi'))
    .mockResolvedValueOnce({ ticket: ticket({ customerName: 'Ece' }), duplicate: true });
  const send = vi.fn();
  const queue = new CommandQueue(null, { open, send, retryDelays: [] });
  await expect(queue.run({ type: 'SET_INFO', customerName: 'Ece' })).rejects.toThrow();
  const pending = ['tea', 'coffee'].map(menuItemId => queue.run({ type: 'ADD_ITEM', menuItemId }));
  await Promise.all(pending.map(job => expect(job).rejects.toThrow('Önceki isimli')));
  expect(open.mock.calls[0][1]).toBe('Ece');
  expect(open.mock.calls[1]).toEqual(open.mock.calls[0]);
  expect(queue.ticket?.customerName).toBe('Ece');
  expect(send).not.toHaveBeenCalled();
});
