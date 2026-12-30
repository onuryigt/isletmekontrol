import { runWithRequestLanguage } from '../i18n/language';
import { describeDevice, deviceOnScreen } from './device';

const inLanguage = <T>(language: string, fn: () => T) => runWithRequestLanguage({ headers: { 'accept-language': language } }, undefined, fn);

describe('cihaz adı', () => {
  it('ekranda isteğin dilinde, kayıtta Türkçe yazılır', () => {
    const read = (ua: string | null) => inLanguage('en', () => [deviceOnScreen(ua).label, describeDevice(ua).label]);
    expect(read('curl/8.0')).toEqual(['Unknown browser', 'Bilinmeyen tarayıcı']);
    expect(read('curl/8.0 (Windows)')).toEqual(['Unknown browser · Windows', 'Bilinmeyen tarayıcı · Windows']);
    expect(read('Expo/1 (iPhone)')).toEqual(['Mobile app · iOS', 'Mobil uygulama · iOS']);
    expect(read(null)).toEqual(['Unknown device', 'Bilinmeyen cihaz']);
    expect(read('Mozilla/5.0 (Windows NT 10.0) Chrome/120')).toEqual(['Chrome · Windows', 'Chrome · Windows']);
    expect(deviceOnScreen('curl/8.0').label).toBe('Bilinmeyen tarayıcı');
  });
});
