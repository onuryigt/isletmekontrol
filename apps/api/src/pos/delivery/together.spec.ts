import { placeName, together, type TogetherOrder } from './together';

const now = new Date('2027-01-05T12:00:00Z');
const at = (minutes: number) => new Date(+now + minutes * 60000);
let next = 1;
const row = (extra: Partial<TogetherOrder> = {}): TogetherOrder => ({
  id: 'p' + next, number: next++, status: 'READY', courier: 'OWN', shiftId: null, stopped: false, scheduled: false,
  createdAt: at(-20), readyAt: null, place: 'Caferağa', zone: null, zoneId: null, address: null, ...extra,
});
const shifts = [{ id: 'ali', full: false }, { id: 'veli', full: true }];

describe('adresin mahallesi', () => {
  it('mahalle alanı doluysa o, boşsa adresteki "… Mah." öncesi okunur', () => {
    expect(placeName({ neighborhood: 'Caferağa Mahallesi', address: 'Moda Cad. 4' })).toBe('Caferağa');
    expect(placeName({ neighborhood: '', address: 'Yeni Moda Mah. Bahariye Cad. No 4' })).toBe('Yeni Moda');
    expect(placeName({ neighborhood: null, address: 'Kadıköy, Caferağa mh Moda Cad.' })).toBe('Caferağa');
    expect(placeName({ address: 'Ada 5 No 12/3 Caferağa MAHALLESİ' })).toBe('Caferağa');
    expect(placeName({ address: 'Başmahalle Mah. 4' })).toBe('Başmahalle');
  });
  it('sayıyla başlayan ad korunur; kapı numarası ve cadde adı ada karışmaz', () => {
    const names: [string, string][] = [['50. Yıl Mah. 4', '50. Yıl'], ['75. Yıl Mah. 4', '75. Yıl'], ['19 Mayıs Mah. Gül Sok. 3', '19 Mayıs'], ['Gül Sok. No 3 19 Mayıs Mah.', '19 Mayıs'],
      ['Moda Cad. Caferağa Mah. No 5', 'Caferağa'], ['Gül Sokak 12/3 Yeni Moda Mah.', 'Yeni Moda'],
      ['19 Mayis Mah. 4', '19 Mayis'], ['29 Mayis Mah. 4', '29 Mayis'], ['75. Yil Mah.', '75. Yil'], ['Gul Sokagi Caferaga Mah.', 'Caferaga']];
    for (const [address, name] of names) expect(placeName({ address })).toBe(name);
    expect(placeName({ neighborhood: '19 Mayıs Mahallesi' })).toBe('19 Mayıs');
  });
  it('mahalle yazmıyorsa ya da ad anlaşılmıyorsa tahmin edilmez', () => {
    for (const address of ['Moda Cad. 4', 'Mah. 5', '', 'Eski postanenin karşısındaki büyük beyaz bina Caferağa Mah.']) expect(placeName({ address })).toBeNull();
  });
});

describe('birlikte gidecek paketler', () => {
  it('aynı mahallenin hazır paketleri, en eskisi üstte', () => {
    const one = row(), old = row({ createdAt: at(-40), place: 'CAFERAĞA', address: 'Moda Cad. 1' }), late = row({ createdAt: at(-5) });
    const r = together([one, late, old, row({ place: 'Moda' }), row({ place: null })], shifts, now).get(one.id);
    expect(r).toEqual({ by: 'PLACE', name: 'Caferağa', orders: [{ id: old.id, number: old.number, address: 'Moda Cad. 1' }, { id: late.id, number: late.number, address: null }], soon: [], couriers: [] });
  });
  it('başka kuryenin, platformun iptal ettiği ve ileri saatli paket önerilmez', () => {
    const one = row();
    const rows = [one, row({ courier: 'PLATFORM' }), row({ courier: 'MAXIJETT' }), row({ stopped: true }), row({ status: 'HANDOVER', shiftId: 'ali' }), row({ status: 'ACCEPTED', readyAt: at(5), scheduled: true })];
    expect(together(rows, shifts, now).size).toBe(0);
  });
  it('on dakika içinde hazır olacak paket ayrı yazılır, süresi bilinmeyen yazılmaz', () => {
    const one = row(), soon = row({ status: 'ACCEPTED', readyAt: at(6) }), due = row({ status: 'ACCEPTED', readyAt: at(-3) });
    // Çoktan hazır olması gereken paketin ne zaman çıkacağı bilinmez.
    const r = together([one, soon, due, row({ status: 'ACCEPTED', readyAt: at(-55) }), row({ status: 'ACCEPTED', readyAt: at(11) }), row({ status: 'ACCEPTED' })], shifts, now).get(one.id);
    expect(r).toMatchObject({ orders: [], soon: [{ number: due.number, minutes: 0 }, { number: soon.number, minutes: 6 }] });
  });
  it('o mahalleye çıkacak, yeri olan kurye önerilir', () => {
    const one = row(), a = row({ status: 'CALLED', shiftId: 'ali' }), b = row({ status: 'CALLED', shiftId: 'veli' });
    expect(together([one, a, b], shifts, now).get(one.id)).toMatchObject({ orders: [], couriers: [{ shiftId: 'ali', numbers: [a.number] }] });
  });
  it('ilçesi ya da teslimat bölgesi farklı aynı adlı mahalle ayrıdır', () => {
    const one = row({ place: 'Cumhuriyet (Şişli)' }), two = row({ place: 'Cumhuriyet (Kartal)' });
    expect(together([one, two], shifts, now).size).toBe(0);
    const a = row({ place: 'Yeni', zoneId: 'z1' }), b = row({ place: 'Yeni', zoneId: 'z2' }), c = row({ place: 'Yeni' });
    expect(together([a, b, c], shifts, now).get(a.id)).toMatchObject({ orders: [{ id: c.id }] });
  });
  it('mahalle bilinmiyorsa bölge; bölge mahalleyi bilen paketi mahallesinden ayırmaz', () => {
    const one = row({ place: null, zone: 'Yakın', zoneId: 'z' }), two = row({ place: 'Moda', zone: 'Yakın', zoneId: 'z' }), three = row({ place: 'Caferağa', zone: 'Yakın', zoneId: 'z' });
    const r = together([one, two, three], shifts, now);
    expect(r.get(one.id)).toMatchObject({ by: 'ZONE', name: 'Yakın', orders: [{ id: two.id }, { id: three.id }] });
    // İkisinin de mahallesi biliniyor ve farklı; yalnız mahallesi bilinmeyen aynı bölgedendir.
    expect(r.get(two.id)).toMatchObject({ by: 'ZONE', name: 'Yakın', orders: [{ id: one.id }] });
  });
  it('aynı kuryeye verilmiş paketler yola birlikte çıkar; adresi sorulmaz', () => {
    const one = row({ status: 'CALLED', shiftId: 'ali' }), two = row({ status: 'CALLED', shiftId: 'ali', place: 'Moda' });
    const r = together([one, two, row({ status: 'CALLED', shiftId: 'veli' }), row({ status: 'CALLED', shiftId: 'ali', stopped: true })], shifts, now);
    expect(r.get(one.id)).toEqual({ by: 'COURIER', name: null, orders: [{ id: two.id, number: two.number, address: null }], soon: [], couriers: [] });
  });
});
