import { afterEach, describe, expect, it } from 'vitest';

import { applyOskKey } from '../pages/pos/OnScreenKeyboard';
import { commonPinLength } from '../pages/pos/PinScreen';
import { defaultFilter, diffBadge, endSession, filterFromSearch, filterToQuery, filterToSearch, flushSessionEnds, itemsText, methodForKey, methodKeys, payDirectly, pendingSessionEnds, statusSummary } from './posD1a';

afterEach(() => localStorage.clear());

describe('D1-10 kısayollar ve hızlı ödeme', () => {
  const methods = [
    { id: 'meal', kind: 'MEAL_CARD' as const, shortcut: 'F3' },
    { id: 'cash', kind: 'CASH' as const },
    { id: 'card', kind: 'CARD' as const, shortcut: 'F8' },
    { id: 'card2', kind: 'CARD' as const },
  ];
  it('panelde verilen tuşlar esas; boşta kalan F8/F9 ilk nakit/karta', () => {
    const keys = methodKeys(methods);
    expect(Object.fromEntries(keys)).toEqual({ meal: 'F3', card: 'F8', card2: 'F9' });
    expect(methodForKey(methods, 'F9')?.id).toBe('card2');
    expect(methodForKey(methods, 'F2')).toBeUndefined();
    // Ayrılmış tuşlar (eski kayıtta kalmış) yönteme verilmez.
    expect(Object.fromEntries(methodKeys([{ id: 'x', kind: 'OTHER', shortcut: 'F4' }, { id: 'y', kind: 'OTHER', shortcut: 'F6' }]))).toEqual({});
    expect(Object.fromEntries(methodKeys([{ id: 'c', kind: 'CASH' }, { id: 'k', kind: 'CARD' }]))).toEqual({ c: 'F8', k: 'F9' });
  });
  it('tek dokunuş: hızlı yöntem her zaman; hesaplayıcılı nakit asla; onay kapalıyken diğerleri', () => {
    expect(payDirectly({ kind: 'CARD', fastPayment: true }, true)).toBe(true);
    expect(payDirectly({ kind: 'CARD' }, true)).toBe(false);
    expect(payDirectly({ kind: 'CARD' }, false)).toBe(true);
    expect(payDirectly({ kind: 'CASH' }, false)).toBe(false);
    expect(payDirectly({ kind: 'CASH', showChangeCalculator: false }, true)).toBe(true);
    expect(payDirectly({ kind: 'CASH', fastPayment: true }, true)).toBe(true);
  });
});

describe('D1-2 süzgeç adreste', () => {
  const now = new Date(2026, 11, 13, 10);
  it('varsayılan bugün; adres gidiş-dönüş; geçersiz değerler düşer', () => {
    expect(defaultFilter(now)).toMatchObject({ from: '2026-12-13', to: '2026-12-13', page: 1 });
    const f = { ...defaultFilter(now), from: '2026-12-01', staff: 'm1', status: 'PAID' as const, page: 3 };
    const search = filterToSearch(f, '?x=1', { ekran: 'onceki' }, now);
    expect(search).toBe('?x=1&bas=2026-12-01&personel=m1&durum=PAID&sayfa=3&ekran=onceki');
    expect(filterFromSearch(search, now)).toEqual(f);
    expect(filterFromSearch('?bas=13.12.2026&durum=NOPE&sayfa=-2&no=abc', now)).toEqual(defaultFilter(now));
    expect(filterToSearch(defaultFilter(now), search, { ekran: null }, now)).toBe('?x=1');
    expect(filterToQuery(f, 20)).toBe('from=2026-12-01&to=2026-12-13&page=3&pageSize=20&staff=m1&status=PAID');
  });
  it('tutar ve işaretler adreste durur; tek tutar tam eşleşir, iki tutar aralıktır, geçersiz tutar gönderilmez', () => {
    const query = (patch: object) => Object.fromEntries(new URLSearchParams(filterToQuery({ ...defaultFilter(now), ...patch }, 20)));
    const f = { ...defaultFilter(now), amount: '250,00', marks: ['split' as const, 'refunded' as const] };
    const search = filterToSearch(f, '', {}, now);
    expect(filterFromSearch(search, now)).toEqual(f);
    expect(query(f)).toMatchObject({ amountMin: '25000', amountMax: '25000', split: 'yes', refunded: 'yes' });
    expect(query({ amount: '1.250,50', amountTo: '100' })).toMatchObject({ amountMin: '10000', amountMax: '125050' });
    expect(query({ amountTo: '99,9' })).toMatchObject({ amountMax: '9990' });
    expect(query({ amountTo: '99,9' })).not.toHaveProperty('amountMin');
    expect(query({ amount: '12,345' })).not.toHaveProperty('amountMin');
    expect(query({ amount: '99999999999' })).not.toHaveProperty('amountMin');
    expect(filterFromSearch('?tutar=-5&ust=x&ozellik=split,nope', now)).toEqual({ ...defaultFilter(now), marks: ['split'] });
  });
  it('ürünler sütunu ve ödeme farkı rozeti', () => {
    expect(itemsText([{ name: 'Çay', quantity: 2 }, { name: 'Simit', quantity: 1 }, { name: 'Su', quantity: 1 }, { name: 'Tost', quantity: 0.5 }])).toBe('2× Çay, Simit, Su +1');
    expect(diffBadge(0)).toBeNull();
    expect(diffBadge(100)).toEqual({ kind: 'over', label: 'Fazla ödeme' });
    expect(diffBadge(-1)).toEqual({ kind: 'under', label: 'Eksik ödeme' });
  });
});

describe('D1-13 oturum bitirme kuyruğu', () => {
  const net = (e: unknown) => e instanceof TypeError;
  it('çevrimdışıyken kuyruğa; bağlanınca gönderilir, ağ hatası kuyrukta kalır, başka hata düşer', async () => {
    const sent: string[] = [];
    expect(await endSession('a', async (t) => sent.push(t), net, false)).toBe('queued');
    expect(await endSession('b', async () => Promise.reject(new TypeError('x')), net, true)).toBe('queued');
    expect(await endSession('c', async () => Promise.reject(new Error('400')), net, true)).toBe('dropped');
    expect(pendingSessionEnds()).toEqual(['a', 'b']);
    let fail = 'b';
    expect(await flushSessionEnds(async (t) => (t === fail ? Promise.reject(new TypeError('x')) : sent.push(t)), net)).toBe(1);
    expect(pendingSessionEnds()).toEqual(['b']);
    fail = '';
    expect(await flushSessionEnds(async (t) => sent.push(t), net)).toBe(1);
    expect(pendingSessionEnds()).toEqual([]);
    expect(sent).toEqual(['a', 'b']);
  });
});

describe('D1-15 durum göstergesi', () => {
  it('öncelik internet > köprü > cihaz; sorunsuzken uyarı yok', () => {
    expect(statusSummary({ internet: 'ok', bridge: 'none', device: 'none' }).alert).toBeNull();
    expect(statusSummary({ internet: 'offline', bridge: 'down', device: 'down' }).alert).toMatchObject({ part: 'internet', severity: 'error', text: 'Çevrimdışı' });
    expect(statusSummary({ internet: 'degraded', bridge: 'down', device: 'down' }).alert).toMatchObject({ part: 'internet', text: 'Yeniden bağlanıyor' });
    expect(statusSummary({ internet: 'ok', bridge: 'down', device: 'down' }).alert).toMatchObject({ part: 'bridge' });
    expect(statusSummary({ internet: 'ok', bridge: 'ok', device: 'down' }).alert).toMatchObject({ part: 'device' });
    // Yetenek bildirilmemiş köprü "köprü yok"; çevrimdışıyken kuyruk sayısı.
    expect(statusSummary({ internet: 'ok', bridge: 'unknown', device: 'none' }, { bridge: 'Bar köprüsü' }).parts[1].text).toBe('köprü yok (Bar köprüsü yetenek bildirmedi)');
    expect(statusSummary({ internet: 'ok', bridge: 'none', device: 'none' }).parts[1].text).toBe('köprü yok');
    expect(statusSummary({ internet: 'offline', bridge: 'none', device: 'none', queued: 3 }).alert?.text).toBe('Çevrimdışı · kuyrukta 3 işlem');
    expect(statusSummary({ internet: 'offline', bridge: 'none', device: 'none', queued: 0 }).alert?.text).toBe('Çevrimdışı');
  });
});

describe('D1-12 ve D1-11 yardımcıları', () => {
  it('ekran klavyesi tuşları', () => {
    expect(applyOskKey('ab', 'back')).toBe('a');
    expect(applyOskKey('ab', 'space')).toBe('ab ');
    expect(applyOskKey('ab', 'i', { upper: true })).toBe('abİ');
    expect(applyOskKey('12,5', ',', { layout: 'numeric' })).toBe('12,5');
    expect(applyOskKey('abc', 'd', { maxLength: 3 })).toBe('abc');
  });
  it('ortak PIN hane sayısı yalnız hepsi biliniyor ve aynıysa', () => {
    expect(commonPinLength([{ pinLength: 4 }, { pinLength: 4 }])).toBe(4);
    expect(commonPinLength([{ pinLength: 4 }, { pinLength: 6 }])).toBeNull();
    expect(commonPinLength([{ pinLength: 4 }, {}])).toBeNull();
    expect(commonPinLength([])).toBeNull();
  });
});
