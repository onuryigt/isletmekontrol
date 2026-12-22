import { DEMO_PASSWORD } from './demo-data';
import { readDemoPasswords } from './demo-passwords';

describe('Deneme kurulumu parolaları', () => {
  it('iki satırı okur', () => {
    expect(readDemoPasswords('mavi kapı 4412\nsarı pencere 87\n')).toEqual({ owner: 'mavi kapı 4412', staff: 'sarı pencere 87' });
  });

  it.each([
    ['boş', ''],
    ['tek satır', 'mavi kapı 4412\n'],
    ['kısa', 'kisa\nsarı pencere 87'],
    ['örnek parola', `${DEMO_PASSWORD}\nsarı pencere 87`],
    ['örnek parolanın benzeri', `sarı pencere 87\n${DEMO_PASSWORD.toUpperCase()}!`],
    ['aynı', 'mavi kapı 4412\nmavi kapı 4412'],
    ['basit', 'aaaaaaaaaaaaaa\nsarı pencere 87'],
  ])('%s girdiyi reddeder ve parolayı yazmaz', (_, input) => {
    let message = '';
    try { readDemoPasswords(input); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/parola/i);
    expect(message).not.toContain(DEMO_PASSWORD);
    expect(message).not.toContain('sarı pencere');
  });
});
