/** Cari ve "diğer" ödemenin finans kalemi: havale yalnız gerçekten havaleyse seçilir. */
import type { LineRow } from '../../finance/finance-common';
import { freeLines, pickLine } from './closing-lines';

const line = (id: string, kind: LineRow['kind'], labelMatch: string[] = [], name = id): LineRow => ({ id, name, kind, labelMatch, sortOrder: 1, archived: false });
const base = [line('nakit', 'CASH'), line('kart', 'CARD'), line('havale', 'TRANSFER', [], 'Havale / EFT')];
const pick = (kind: string, name: string, lines = base, links: Parameters<typeof pickLine>[2] = []) => pickLine({ kind, name }, lines, links)?.id;

it('cari ve hediye çeki havale kalemine düşmez, adı havale olan düşer', () => {
  expect(pick('ACCOUNT', 'Cari')).toBeUndefined();
  expect(pick('OTHER', 'Hediye çeki')).toBeUndefined();
  expect(pick('OTHER', 'Havale')).toBe('havale');
  expect(pick('OTHER', 'Banka EFT')).toBe('havale');
  expect(pick('OTHER', 'FAST')).toBe('havale');
  expect(pick('OTHER', "EFT'ler")).toBe('havale');
  expect(pick('OTHER', 'Hafta sonu çeki')).toBeUndefined();
  // Havale değil, bir cüzdanın adıdır.
  expect(pick('OTHER', 'FastPay')).toBeUndefined();
});

it('işletmenin kendi kalemi önce gelir; cari genel "diğer" kalemine karışmaz', () => {
  const lines = [...base, line('diğer', 'OTHER', [], 'Diğer'), line('veresiye', 'OTHER', ['Cari'])];
  expect(pick('ACCOUNT', 'cari', lines)).toBe('veresiye');
  expect(pick('ACCOUNT', 'Firma', lines)).toBeUndefined();
  expect(pick('OTHER', 'Hediye çeki', lines)).toBe('diğer');
  expect(pick('ACCOUNT', 'Firma', [...lines, line('özel', 'OTHER', [], 'Cari hesap')])).toBe('özel');
});

it('yönteme panelden bağlanan kalem esastır, nakit kalemi olamaz', () => {
  const link = (closingLineId: string) => [{ kind: 'OTHER', name: 'Çek', closingLineId }];
  expect(pick('OTHER', 'Çek', base, link('havale'))).toBe('havale');
  expect(pick('OTHER', 'Çek', base, link('nakit'))).toBeUndefined();
});

it('gereken kalem bir kez açılır, cari kullanılmayan işletmede hiçbir şey açılmaz', async () => {
  const saved: any[] = [];
  const tx = { posPaymentMethod: { findMany: jest.fn(async () => []) }, closingPaymentLine: {
    createMany: jest.fn(async ({ data }: any) => { for (const d of data) if (!saved.some(s => s.systemKey === d.systemKey)) saved.push({ id: 'yeni-' + d.systemKey, archivedAt: null, ...d }); }),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => saved.find(s => s.systemKey === where.businessId_systemKey.systemKey)),
  } };
  await freeLines(tx as never, 'h', 'i', [...base], [{ kind: 'CASH', name: 'Nakit' }, { kind: 'MEAL_CARD', name: 'Multinet' }]);
  expect(tx.posPaymentMethod.findMany).not.toHaveBeenCalled();
  const lines = [...base];
  const of = await freeLines(tx as never, 'h', 'i', lines, [{ kind: 'ACCOUNT', name: 'Cari' }, { kind: 'ACCOUNT', name: 'Firma' }, { kind: 'OTHER', name: 'Çek' }]);
  expect(saved.map(s => [s.name, s.kind, s.labelMatch])).toEqual([['Cari hesap', 'OTHER', ['Cari hesap']], ['Diğer', 'OTHER', []]]);
  expect([of('ACCOUNT', 'Cari')?.id, of('ACCOUNT', 'Firma')?.id, of('OTHER', 'Çek')?.id]).toEqual(['yeni-ACCOUNT', 'yeni-ACCOUNT', 'yeni-OTHER']);
  expect(lines).toHaveLength(5);
  await freeLines(tx as never, 'h', 'i', [...base], [{ kind: 'ACCOUNT', name: 'Cari' }]);
  expect(saved).toHaveLength(2);
});

it('kalemler ödeme sırasına bakmadan hep aynı sırayla açılır, eşzamanlı iki kapanış kilitlenmez', async () => {
  const order = async (payments: { kind: string; name: string }[]) => {
    const opened: { systemKey: string }[] = [];
    const tx = { posPaymentMethod: { findMany: async () => [] }, closingPaymentLine: {
      createMany: async ({ data }: any) => { opened.push({ id: data[0].systemKey, archivedAt: null, ...data[0] }); },
      findUniqueOrThrow: async ({ where }: any) => opened.find(l => l.systemKey === where.businessId_systemKey.systemKey),
    } };
    await freeLines(tx as never, 'h', 'i', [...base], payments);
    return opened.map(l => l.systemKey);
  };
  const account = { kind: 'ACCOUNT', name: 'Cari' }, other = { kind: 'OTHER', name: 'Çek' };
  expect(await order([account, other])).toEqual(['ACCOUNT', 'OTHER']);
  expect(await order([other, account])).toEqual(['ACCOUNT', 'OTHER']);
});
