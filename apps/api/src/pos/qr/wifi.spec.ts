import { guestWifi, wifiEscape, wifiPayload } from './wifi';

describe('QR menüde Wi-Fi karekodu (u-sadakat-qr 53)', () => {
  it('özel karakterler standart kaçışla yazılır', () => {
    expect(wifiEscape('a;b,c:d"e\\f')).toBe('a\\;b\\,c\\:d\\"e\\\\f');
    expect(wifiPayload('Kafe;Misafir', 'gizli:1')).toBe('WIFI:T:WPA;S:Kafe\\;Misafir;P:gizli\\:1;;');
    expect(wifiPayload('Açık ağ', null)).toBe('WIFI:T:nopass;S:Açık ağ;;');
  });

  it('kayıtlı ağlardan SVG karekod üretir, bozuk kaydı atlar', async () => {
    const out = await guestWifi([{ ssid: 'Bahçe', password: 'p', label: 'Dış' }, { password: 'kayıp' }, 'bozuk']);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ssid: 'Bahçe', password: 'p', label: 'Dış' });
    expect(Buffer.from(out[0].qr.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8')).toMatch(/^<svg/);
    expect(await guestWifi(null)).toEqual([]);
  });
});
