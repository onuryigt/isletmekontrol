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
