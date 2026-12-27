import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { createPosDb } from './idb';
import { PrintReviews } from './printReview';

const item = { terminalId: 'k', opId: 'op', membershipId: 'm', ticketId: 'tmp', ticket: '#42', amount: 7500, card: true, at: new Date().toISOString() };
const page = () => new PrintReviews(createPosDb(null), id => id === 'tmp' ? 'synced' : id);
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('ilk bekleme sırasında yeniden yüklenen sekme ödemeyi tekrarlamaz, aynı hesabı incelemeye alır', async () => {
  const a = page();
  const pay = vi.fn(() => new Promise<void>(() => {}));
  void a.confirm(item, pay);
  const b = page();
  expect(pay).toHaveBeenCalledTimes(1);
  expect(await b.interrupted('k')).toEqual([{ ...item, confirmation: true }]);
  expect(await b.interrupted('other')).toEqual([]);
  await expect(b.verify('k', 'synced')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  await expect(b.confirm({ ...item, ticketId: 'synced', opId: 'other' }, pay)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  expect(pay).toHaveBeenCalledTimes(1);
  await b.verify('k', 'other');
  await b.remove('k', 'op');
  await b.verify('k', 'synced');
  expect(pay).toHaveBeenCalledTimes(1);
});

it('işlem kendi kontrolüne takılmaz, sonuçlanınca yenileme uyarısı kalmaz', async () => {
  const a = page();
  await a.confirm(item, () => a.verify('k', 'tmp'));
  expect(await page().interrupted('k')).toEqual([]);
  await expect(a.confirm(item, async () => { throw Error('ret'); })).rejects.toThrow('ret');
  expect(await page().interrupted('k')).toEqual([]);
});

it('kayıt yazılamıyorsa tahsilat başlamaz', async () => {
  const a = page();
  const pay = vi.fn(async () => true);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('dolu'); });
  await expect(a.confirm(item, pay)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  expect(pay).not.toHaveBeenCalled();
});

it('yanıt belirsiz ve kalıcı kayıt yoksa sekme yenilendiğinde aynı işlem incelemede kalır', async () => {
  await expect(page().confirm(item, async retain => {
    retain();
    throw new Error('yanıt yok');
  })).rejects.toThrow('yanıt yok');
  expect(await page().interrupted('k')).toEqual([{ ...item, confirmation: true }]);
  await expect(page().verify('k', 'tmp')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
});

it('kasa kapansa da belirsiz ödeme başka sekmede korunur, yetkili kararından sonra açılır', async () => {
  const f = new IDBFactory();
  const db = createPosDb(f);
  await new PrintReviews(db, id => id).confirm(item, async retain => retain());
  db.close();
  sessionStorage.clear();
  const reopened = new PrintReviews(createPosDb(f), id => id);
  expect(await reopened.interrupted('k')).toEqual([{ ...item, confirmation: true }]);
  const pay = vi.fn(async () => true);
  await expect(reopened.confirm({ ...item, opId: 'other' }, pay)).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  expect(pay).not.toHaveBeenCalled();
  await reopened.remove('k', item.opId);
  await reopened.confirm({ ...item, opId: 'new' }, pay);
  expect(pay).toHaveBeenCalledTimes(1);
});

it('eşzamanlı ikinci sekme ödeme başlatamaz ve ilk sekmenin baskı izi korunur', async () => {
  const f = new IDBFactory();
  const a = new PrintReviews(createPosDb(f), id => id);
  const b = new PrintReviews(createPosDb(f), id => id);
  await a.confirm(item, async () => {
    sessionStorage.clear();
    await a.verify('k', 'tmp');
    await expect(b.verify('k', 'tmp')).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
    await a.begin(item);
    a.finish(item.opId);
  });
  expect(await b.interrupted('k')).toEqual([item]);
});

it('ana kasa kendi nakdini engellemez, kart onayını ise diğer kasadan gizlemez', async () => {
  const db = createPosDb(new IDBFactory());
  const a = new PrintReviews(db, id => id);
  try {
    await a.confirm({ ...item, card: false }, async () => {
      expect(await a.pendingAmount('k', 'tmp')).toBeUndefined();
    });
    const hold = { ...item, opId: 'card', methodId: 'credit', expectedRemaining: item.amount, reservedHere: true, confirmation: true as const };
    await a.begin({ ...hold, external: 'ASK' });
    expect(await a.pendingAmount('k', 'tmp')).toBe(item.amount);
    await a.confirm({ ...hold, external: 'CHARGED' }, async () => {
      await a.verify('k', 'tmp');
      expect(await a.pendingAmount('k', 'tmp')).toBe(item.amount);
      expect(await a.pendingAmount('k', 'other')).toBeUndefined();
    });
    expect(await a.pendingAmount('k', 'tmp')).toBeUndefined();
  } finally { db.close(); }
});
