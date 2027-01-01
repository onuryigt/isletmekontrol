import { isBusinessOnly, normalizePartial, readLayer } from './settings';

const read = (tillLinks: unknown) => normalizePartial({ tillLinks } as never).tillLinks;

describe('kasa bağlantı düğmeleri', () => {
  it('web adresi ve uygulama bağlantısı kabul edilir, ad tek satıra iner', () => {
    expect(read([{ name: ' Kurye \n takip ', url: ' https://kurye.example/a?no={adisyon}&t={tutar} ', x: 1 }, { name: 'Sadakat', url: 'sadakat://ac/{kimlik}?m={masa}' }]))
      .toEqual([{ name: 'Kurye takip', url: 'https://kurye.example/a?no={adisyon}&t={tutar}' }, { name: 'Sadakat', url: 'sadakat://ac/{kimlik}?m={masa}' }]);
    expect(read([])).toEqual([]);
  });

  it.each([
    'javascript:alert(1)', 'javascript://%0aalert(1)', 'JavaScript://x', 'data://text/html,x', 'data:text/html,x', 'file:///etc/passwd', 'vbscript://x', 'blob:https://x', 'about://blank',
    'view-source:https://x', 'intent://x#Intent;end', 'content://x', 'chrome://settings', 'ms-settings://x', 'https://', 'https://{masa}.example', '{kimlik}://a', 'https://a.example/{parola}', 'https://kisi:gizli@a.example', 'kurye.example', '', 5,
  ])('güvenli olmayan ya da eksik adres reddedilir: %s', (url) => {
    expect(() => read([{ name: 'A', url }])).toThrow();
  });

  it('görüneceği ekranlar, renk ve boy saklanır; bilinmeyen ekran ve bozuk renk reddedilir', () => {
    const url = 'https://a.example';
    expect(read([{ name: 'A', url, screens: ['REFUND', 'PAYMENT', 'REFUND'], color: '#1e7d4f', wide: true }])).toEqual([{ name: 'A', url, screens: ['PAYMENT', 'REFUND'], color: '#1E7D4F', wide: true }]);
    expect(read([{ name: 'A', url, screens: [], wide: false, color: null }])).toEqual([{ name: 'A', url }]);
    for (const bad of [{ screens: ['LOGIN'] }, { screens: 'PAYMENT' }, { color: 'red' }, { wide: 1 }]) expect(() => read([{ name: 'A', url, ...bad }])).toThrow();
  });

  it('en çok 6 düğme, ad 1-30 karakter ve tekil', () => {
    const one = (name: string) => ({ name, url: 'https://a.example' });
    expect(() => read(Array.from({ length: 7 }, (_, i) => one(`D${i}`)))).toThrow();
    expect(() => read([one('')])).toThrow();
    expect(() => read([one('a'.repeat(31))])).toThrow();
    expect(() => read([one('Kurye'), one('KURYE')])).toThrow();
    expect(() => read([{ name: 'A', url: `https://a.example/${'x'.repeat(500)}` }])).toThrow();
  });

  it('yalnız işletme katmanında; bozuk kayıt sessizce düşer', () => {
    expect(isBusinessOnly('tillLinks')).toBe(true);
    expect(readLayer({ tillLinks: [{ name: 'A', url: 'javascript:1' }] })).toEqual({});
  });
});
