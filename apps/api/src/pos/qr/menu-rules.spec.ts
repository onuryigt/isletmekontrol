import { BadRequestException } from '@nestjs/common';
import { guestNameOf, hasWindow, viewAllows, windowOpen, windowText, withGuestName } from './menu-rules';
import { slugProblem, suggestSlug } from './menu-slug';

const TZ = 'Europe/Istanbul';
// 2026-12-21 Pazartesi; İstanbul UTC+3.
const at = (hm: string, day = '2026-12-21') => new Date(`${day}T${hm}:00+03:00`);

describe('QR menü kuralları', () => {
  it('saat aralığı ve günler şube saatine göre uygulanır', () => {
    const breakfast = { from: '08:00', to: '12:00' };
    expect(windowOpen(breakfast, at('07:59'), TZ)).toBe(false);
    expect(windowOpen(breakfast, at('08:00'), TZ)).toBe(true);
    expect(windowOpen(breakfast, at('12:00'), TZ)).toBe(false);
    expect(windowOpen({ ...breakfast, days: [6, 7] }, at('09:00'), TZ)).toBe(false);
    expect(windowOpen({ ...breakfast, days: [1] }, at('09:00'), TZ)).toBe(true);
    expect(windowOpen({ days: [2] }, at('09:00'), TZ)).toBe(false);
  });

  it('gece aralığında gün, aralığın başladığı gündür', () => {
    const night = { from: '22:00', to: '02:00', days: [7] };
    // Pazartesi 01:00 → Pazar gecesinin devamı.
    expect(windowOpen(night, at('01:00'), TZ)).toBe(true);
    expect(windowOpen(night, at('23:00'), TZ)).toBe(false);
    expect(windowOpen(night, at('23:00', '2026-12-20'), TZ)).toBe(true);
  });

  it('eksik aralık kısıt sayılmaz; metin okunur yazılır', () => {
    expect(hasWindow({ from: '08:00' })).toBe(false);
    expect(hasWindow({ from: '08:00', to: '08:00' })).toBe(false);
    expect(windowOpen({ from: '08:00' }, at('03:00'), TZ)).toBe(true);
    expect(windowText({ from: '08:00', to: '12:00', days: [6, 1] })).toBe('Pzt, Cmt · 08:00–12:00');
  });

  it('ad zorunluysa boş ad reddedilir, rakamlı ad (telefon) kabul edilmez', () => {
    expect(() => guestNameOf({ requireName: true }, '  ')).toThrow(BadRequestException);
    expect(guestNameOf({ requireName: false }, '')).toBeNull();
    expect(guestNameOf({ requireName: true }, '  Ayşe   Nur ')).toBe('Ayşe Nur');
    expect(() => guestNameOf({ requireName: true }, '0532 111 22 33')).toThrow('yalnız harflerle');
    expect(() => guestNameOf({ requireName: true }, 'a'.repeat(41))).toThrow(BadRequestException);
  });

  it('ad her satırın notunun başına yazılır', () => {
    const lines = withGuestName([{ menuItemId: 'a', quantity: 1 }, { menuItemId: 'b', quantity: 1, note: 'acısız' }] as never, 'Ali');
    expect(lines.map(l => l.note)).toEqual(['Ad: Ali', 'Ad: Ali · acısız']);
    expect(() => withGuestName([{ menuItemId: 'a', quantity: 1, note: 'x'.repeat(135) }] as never, 'Ali')).toThrow('140');
  });

  it('görünüm süzgeci: boş süzgeç hepsi, üst kategori alt kategorileri kapsar', () => {
    const parents = new Map<string, string | null>([['sicak', 'icecek'], ['icecek', null], ['tatli', null]]);
    const item = (cat: string | null) => ({ id: 'x', menuCategoryId: cat });
    expect(viewAllows(null, item('tatli'), parents)).toBe(true);
    expect(viewAllows({ categoryIds: [], itemIds: [] }, item('tatli'), parents)).toBe(true);
    expect(viewAllows({ categoryIds: ['icecek'], itemIds: [] }, item('sicak'), parents)).toBe(true);
    expect(viewAllows({ categoryIds: ['icecek'], itemIds: [] }, item('tatli'), parents)).toBe(false);
    expect(viewAllows({ categoryIds: ['icecek'], itemIds: ['x'] }, item('tatli'), parents)).toBe(true);
  });

  it('görünüm süzgeci derin ağaçta bütün alt ağacı kapsar; döngü takılmaz', () => {
    // İçecek › Sıcak › Kahve › Filtre (4 seviye)
    const parents = new Map<string, string | null>([['filtre', 'kahve'], ['kahve', 'sicak'], ['sicak', 'icecek'], ['icecek', null], ['tatli', null]]);
    const item = (cat: string | null) => ({ id: 'x', menuCategoryId: cat });
    expect(viewAllows({ categoryIds: ['icecek'], itemIds: [] }, item('filtre'), parents)).toBe(true);
    expect(viewAllows({ categoryIds: ['sicak'], itemIds: [] }, item('kahve'), parents)).toBe(true);
    expect(viewAllows({ categoryIds: ['kahve'], itemIds: [] }, item('sicak'), parents)).toBe(false);
    expect(viewAllows({ categoryIds: ['tatli'], itemIds: [] }, item('filtre'), parents)).toBe(false);
    expect(viewAllows({ categoryIds: ['tatli'], itemIds: [] }, item(null), parents)).toBe(false);
    const loop = new Map<string, string | null>([['a', 'b'], ['b', 'a']]);
    expect(viewAllows({ categoryIds: ['z'], itemIds: [] }, item('a'), loop)).toBe(false);
  });

  it('menü adresi kuralları: küçük harf, rakam, tek tire; ayrılmış adlar yok', () => {
    expect(slugProblem('kahve-dunyasi')).toBeNull();
    expect(slugProblem('Kahve')).not.toBeNull();
    expect(slugProblem('a--b')).not.toBeNull();
    expect(slugProblem('-ab')).not.toBeNull();
    expect(slugProblem('ab')).not.toBeNull();
    expect(slugProblem('panel')).toMatch(/ayrılmış/);
    expect(suggestSlug('Çiğköfte & Şiş Evi')).toBe('cigkofte-sis-evi');
  });
});
