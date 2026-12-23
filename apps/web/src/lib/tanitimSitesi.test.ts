import { describe, expect, it } from 'vitest';

import { sunucudanAl } from './tanitimSitesi';

const YOLLAR = ['/', '/fiyatlar', '/kvkk'];

describe('tanıtım sayfasını sunucudan alma', () => {
  it('uygulama ekranından tanıtım sayfasına geçişte sayfayı sunucudan ister', () => {
    expect(sunucudanAl('/', '/menu/kiyi-kahve', YOLLAR, 'roofpos.com')).toBe(true);
    expect(sunucudanAl('/', '/index.html', YOLLAR, 'roofpos.com')).toBe(true);
    expect(sunucudanAl('/fiyatlar/', '/uye', YOLLAR, 'roofpos.com')).toBe(true);
  });

  it('sekme tanıtım sayfasıyla açıldıysa yeniden istemez, döngü olmaz', () => {
    expect(sunucudanAl('/', '/', YOLLAR, 'roofpos.com')).toBe(false);
    expect(sunucudanAl('/', '/fiyatlar/', YOLLAR, 'roofpos.com')).toBe(false);
  });

  it('uygulama ekranlarına ve öteki adreslere dokunmaz', () => {
    expect(sunucudanAl('/menu', '/uye', YOLLAR, 'roofpos.com')).toBe(false);
    for (const host of ['app.roofpos.com', 'menu.roofpos.com', 'kasa.example.com', 'localhost']) {
      expect(sunucudanAl('/', '/menu', YOLLAR, host)).toBe(false);
    }
  });
});
