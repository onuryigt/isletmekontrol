import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { toApiError } from '../src/api/client';
import { cleanCode, cleanPhone, formatPhone, isTurkishMobile, normalizePhone, phoneError, samePhone, usePhonePrompt, validPhoneCode } from '../src/lib/phone';
import { HomeScreen } from '../src/screens/HomeScreen';
import { PhoneScreen, VerifyPhoneScreen } from '../src/screens/PhoneScreen';
import { access, account, Call, fakeFetch, renderWithSession, seedSession, user } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };
const store = () => require('expo-secure-store').__store as Map<string, string>;

const ON = { required: true, codeLength: 6, ttlMinutes: 5, resendSeconds: 60, smsDelivered: true };
const OFF = { required: false, codeLength: 6, ttlMinutes: 5, resendSeconds: 60, smsDelivered: false };

function meWith(over: object) {
  return { user: { ...user, ...over }, accounts: [account] };
}

const sent = { sent: true, expiresAt: '2026-12-12T15:05:00Z', retryAfterSec: 60, smsDelivered: true };

describe('telefon yardımcıları', () => {
  it('numarayı sunucuyla aynı biçime çevirir ve yalnızca Türkiye cep numarasını kabul eder', () => {
    expect(normalizePhone('0532 123 45 67')).toBe('905321234567');
    expect(normalizePhone('+90 (532) 123-45-67')).toBe('905321234567');
    expect(normalizePhone('5321234567')).toBe('905321234567');
    expect(isTurkishMobile('0532 123 45 67')).toBe(true);
    expect(isTurkishMobile('0212 123 45 67')).toBe(false);
    expect(isTurkishMobile('+44 7700 900123')).toBe(false);
    expect(cleanPhone('0532-123-45-67')).toBe('05321234567');
    expect(samePhone('0532 123 45 67', '+905321234567')).toBe(true);
    expect(samePhone('0532 123 45 67', '0533 123 45 67')).toBe(false);
    expect(formatPhone('+905321234567')).toBe('0532 123 45 67');
  });

  it('doğrulama açıkken yurt dışı ve sabit hatları reddeder, kapalıyken eskisi gibi kabul eder', () => {
    expect(phoneError('', true)).toBe('Cep telefonunuzu yazın.');
    expect(phoneError('123', false)).toMatch(/05xx/);
    expect(phoneError('0212 123 45 67', true)).toMatch(/Yalnızca Türkiye cep telefonu/);
    expect(phoneError('0212 123 45 67', false)).toBeNull();
    expect(phoneError('0532-123-45-67', true)).toBeNull();
  });

  it('kod alanına yalnız 6 rakam girer', () => {
    expect(cleanCode('12 34-56 78')).toBe('123456');
    expect(validPhoneCode('123456')).toBe(true);
    expect(validPhoneCode('12345')).toBe(false);
  });

  it('sunucunun "bekleyin" süresini hataya taşır', async () => {
    const res = {
      status: 429,
      json: async () => ({ code: 'PHONE_CODE_RESEND_LIMIT', retryAfterSec: 42, message: 'Yeni kodu 42 saniye sonra isteyebilirsiniz.' }),
    } as unknown as Response;
    const err = await toApiError(res);
    expect(err.code).toBe('PHONE_CODE_RESEND_LIMIT');
    expect(err.retryAfterSec).toBe(42);
    expect(err.message).toBe('Yeni kodu 42 saniye sonra isteyebilirsiniz.');
  });
});

describe('Telefonum (doğrulama açık)', () => {
  it('kod gönderir, sayacı gösterir, kodla doğrular', async () => {
    await seedSession();
    let saved: Call | undefined;
    const f = fakeFetch({
      'GET /me': meWith({ phone: '05321234567', phoneVerified: false }),
      'GET /auth/phone/config': ON,
      'POST /me/phone/code': sent,
      'PUT /me/phone': (c) => {
        saved = c;
        return { body: { user: { ...user, phone: '05321234567', phoneVerified: true } } };
      },
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    expect(await screen.findByText('Doğrulanmadı')).toBeTruthy();
    expect(screen.getByText('Doğrula ya da değiştir')).toBeTruthy();
    // Doğrulanmamış numara alana hazır gelir: yalnızca kod istemek yeter.
    expect(screen.getByLabelText('Cep telefonu').props.value).toBe('05321234567');

    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText(/Yeniden gönder \(\d+ sn\)/)).toBeTruthy();
    expect(screen.getByText(/Kod 5 dakika geçerli/)).toBeTruthy();
    const codeCall = f.calls.find((c) => c.path === '/me/phone/code')!;
    expect(codeCall.body).toEqual({ phone: '05321234567', purpose: 'CHANGE' });
    expect(codeCall.headers['X-Account-Id']).toBeUndefined();

    await fireEvent.changeText(screen.getByLabelText('SMS kodu'), '12 34 56');
    await fireEvent.press(screen.getByText('Doğrula ve kaydet'));
    await waitFor(() => expect(saved?.body).toEqual({ phone: '05321234567', phoneCode: '123456' }));
    expect(saved?.headers['X-Account-Id']).toBeUndefined();
    expect(await screen.findByText('Telefonunuz doğrulandı.')).toBeTruthy();
    expect(await screen.findByText('Doğrulandı')).toBeTruthy();
  });

  it('kod istemeden kaydetmeye izin vermez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': meWith({ phone: null, phoneVerified: false }), 'GET /auth/phone/config': ON });
    await renderWithSession(<PhoneScreen />, f.impl);
    expect(await screen.findByText('Telefon ekle')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Cep telefonu'), '0532 123 45 67');
    await fireEvent.press(screen.getByText('Doğrula ve kaydet'));
    expect(await screen.findByText('Önce "Kod gönder" ile telefonunuza kod isteyin.')).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('yurt dışı numaraya kod istemez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': meWith({ phone: null, phoneVerified: false }), 'GET /auth/phone/config': ON });
    await renderWithSession(<PhoneScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Cep telefonu'), '+44 7700 900123');
    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText(/Yalnızca Türkiye cep telefonu/)).toBeTruthy();
    expect(f.calls.some((c) => c.path === '/me/phone/code')).toBe(false);
  });

  it('yanlış kodda sunucunun mesajını gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': meWith({ phone: '05321234567', phoneVerified: true }),
      'GET /auth/phone/config': ON,
      'POST /me/phone/code': sent,
      'PUT /me/phone': () => ({ status: 400, body: { code: 'PHONE_CODE_INVALID', message: 'Kod geçersiz veya süresi dolmuş. Yeni kod isteyin.' } }),
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    expect(await screen.findByText('Telefonu değiştir')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Cep telefonu'), '0533 111 22 33');
    await fireEvent.press(screen.getByText('Kod gönder'));
    await fireEvent.changeText(await screen.findByLabelText('SMS kodu'), '000000');
    await fireEvent.press(screen.getByText('Doğrula ve kaydet'));
    expect(await screen.findByText('Kod geçersiz veya süresi dolmuş. Yeni kod isteyin.')).toBeTruthy();
  });

  it('sunucu "bekleyin" derse süreyi düğmeye yazar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': meWith({ phone: null, phoneVerified: false }),
      'GET /auth/phone/config': ON,
      'POST /me/phone/code': () => ({ status: 429, body: { code: 'PHONE_CODE_RESEND_LIMIT', retryAfterSec: 45, message: 'Yeni kodu 45 saniye sonra isteyebilirsiniz.' } }),
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Cep telefonu'), '0532 123 45 67');
    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText('Yeni kodu 45 saniye sonra isteyebilirsiniz.')).toBeTruthy();
    expect(screen.getByText(/Yeniden gönder \(4\d sn\)/)).toBeTruthy();
  });

  it('SMS gönderilemezse ya da günlük sınır dolduysa mesajı gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': meWith({ phone: null, phoneVerified: false }),
      'GET /auth/phone/config': ON,
      'POST /me/phone/code': () => ({ status: 503, body: { code: 'SMS_DAILY_LIMIT', message: 'Şu an doğrulama kodu gönderilemiyor. Lütfen daha sonra tekrar deneyin.' } }),
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Cep telefonu'), '0532 123 45 67');
    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText(/Şu an doğrulama kodu gönderilemiyor/)).toBeTruthy();
    expect(screen.getByText('Kod gönder')).toBeTruthy();
  });

  it('numara değişince eski kod geçmez, yeniden kod ister', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': meWith({ phone: null, phoneVerified: false }), 'GET /auth/phone/config': ON, 'POST /me/phone/code': sent });
    await renderWithSession(<PhoneScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Cep telefonu'), '0532 123 45 67');
    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText(/Yeniden gönder/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Cep telefonu'), '0533 123 45 67');
    expect(screen.getByText('Kod gönder')).toBeTruthy();
    expect(screen.queryByText(/Kod 5 dakika geçerli/)).toBeNull();
  });

  it('test kurulumunda SMS gitmediğini söyler', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': meWith({ phone: null, phoneVerified: false }),
      'GET /auth/phone/config': { ...ON, smsDelivered: false },
      'POST /me/phone/code': { ...sent, smsDelivered: false },
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Cep telefonu'), '0532 123 45 67');
    await fireEvent.press(screen.getByText('Kod gönder'));
    expect(await screen.findByText(/Test kurulumu: SMS gerçekten gönderilmiyor/)).toBeTruthy();
  });
});

describe('Telefonum (doğrulama kapalı)', () => {
  it('kod istemeden eskisi gibi kaydeder', async () => {
    await seedSession();
    let saved: Call | undefined;
    const f = fakeFetch({
      'GET /me': meWith({ phone: '05321234567', phoneVerified: false }),
      'GET /auth/phone/config': OFF,
      'PUT /me/phone': (c) => {
        saved = c;
        return { body: { user: { ...user, phone: '05331234567', phoneVerified: false } } };
      },
    });
    await renderWithSession(<PhoneScreen />, f.impl);
    expect(await screen.findByText('Telefonu değiştir')).toBeTruthy();
    expect(screen.queryByText('Kod gönder')).toBeNull();
    expect(screen.queryByLabelText('SMS kodu')).toBeNull();
    expect(screen.queryByText('Doğrulanmadı')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Cep telefonu'), '0533 123 45 67');
    await fireEvent.press(screen.getByText('Kaydet'));
    await waitFor(() => expect(saved?.body).toEqual({ phone: '0533 123 45 67' }));
    expect(await screen.findByText('Telefonunuz kaydedildi.')).toBeTruthy();
  });

  it('ayar okunamazsa (eski sunucu) kapalı sayar', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': meWith({ phone: '05321234567' }) });
    await renderWithSession(<PhoneScreen />, f.impl);
    expect(await screen.findByText('Telefonu değiştir')).toBeTruthy();
    expect(screen.queryByText('Kod gönder')).toBeNull();
    // Ayar bir kez istenir; ekran açılıp kapandıkça yeniden denenmez.
    expect(f.calls.filter((c) => c.path === '/auth/phone/config')).toHaveLength(1);
  });
});

function PromptProbe() {
  const p = usePhonePrompt();
  return <Text testID="probe">{p.pending ? 'bekliyor' : p.show ? 'göster' : 'gösterme'}</Text>;
}

describe('ilk girişte telefon doğrulama', () => {
  async function probe(routes: Record<string, object>) {
    await seedSession();
    const f = fakeFetch(routes);
    await renderWithSession(<PromptProbe />, f.impl);
    await waitFor(() => expect(screen.getByTestId('probe').props.children).not.toBe('bekliyor'));
    return screen.getByTestId('probe').props.children as string;
  }

  it('doğrulama açık ve telefon doğrulanmamışsa ekranı gösterir', async () => {
    expect(await probe({ 'GET /me': meWith({ phoneVerified: false }), 'GET /auth/phone/config': ON })).toBe('göster');
  });

  it('bu telefonda bir kez gösterildiyse yeniden göstermez', async () => {
    store().set('ik.phone-prompt.u1', '1');
    const f = fakeFetch({ 'GET /me': meWith({ phoneVerified: false }), 'GET /auth/phone/config': ON });
    await renderWithSession(<PromptProbe />, f.impl);
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('gösterme'));
  });

  it('doğrulama kapalıysa, telefon doğrulanmışsa ya da sunucu eskiyse göstermez', async () => {
    expect(await probe({ 'GET /me': meWith({ phoneVerified: false }), 'GET /auth/phone/config': OFF })).toBe('gösterme');
  });

  it('telefon zaten doğrulanmışsa göstermez', async () => {
    expect(await probe({ 'GET /me': meWith({ phone: '05321234567', phoneVerified: true }), 'GET /auth/phone/config': ON })).toBe('gösterme');
  });

  it('eski sunucu (doğrulama alanı yok) için göstermez', async () => {
    expect(await probe({ 'GET /me': meWith({}), 'GET /auth/phone/config': ON })).toBe('gösterme');
  });

  it('ekran açılınca bir daha gösterilmemek üzere işaretlenir; "Şimdi değil" ana ekrana döner', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': meWith({ phone: '05321234567', phoneVerified: false }), 'GET /auth/phone/config': ON });
    await renderWithSession(<VerifyPhoneScreen />, f.impl);
    expect(await screen.findByText('Telefonunuzu doğrulayın')).toBeTruthy();
    await waitFor(() => expect(store().get('ik.phone-prompt.u1')).toBe('1'));
    await fireEvent.press(screen.getByText('Şimdi değil'));
    expect(router().replace).toHaveBeenCalledWith('/');
  });

  it('kodla doğrulayınca ana ekrana geçer', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': meWith({ phone: '05321234567', phoneVerified: false }),
      'GET /auth/phone/config': ON,
      'POST /me/phone/code': sent,
      'PUT /me/phone': { user: { ...user, phone: '05321234567', phoneVerified: true } },
    });
    await renderWithSession(<VerifyPhoneScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Kod gönder'));
    await fireEvent.changeText(await screen.findByLabelText('SMS kodu'), '654321');
    await fireEvent.press(screen.getByText('Doğrula'));
    await waitFor(() => expect(router().replace).toHaveBeenCalledWith('/'));
  });
});

describe('ana ekranda telefon', () => {
  const base = { 'GET /me/access': access({ ATTENDANCE_SELF: 'OWN' }), 'GET /notifications/unread-count': { unread: 0 } };

  it('doğrulama açık ve telefon doğrulanmamışsa uyarı gösterir, Telefonum ekranına götürür', async () => {
    await seedSession();
    const f = fakeFetch({ ...base, 'GET /me': meWith({ phone: '05321234567', phoneVerified: false }), 'GET /auth/phone/config': ON });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText(/Telefonunuz doğrulanmadı/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Telefonumu doğrula'));
    expect(router().push).toHaveBeenCalledWith('/telefon');
  });

  it('doğrulama kapalıyken uyarı yok, Telefonum bağlantısı var', async () => {
    await seedSession();
    const f = fakeFetch({ ...base, 'GET /me': meWith({ phone: '05321234567', phoneVerified: false }), 'GET /auth/phone/config': OFF });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText('Giriş - çıkış')).toBeTruthy();
    expect(screen.queryByText(/Telefonunuz doğrulanmadı/)).toBeNull();
    await fireEvent.press(screen.getByText('Telefonum'));
    expect(router().push).toHaveBeenCalledWith('/telefon');
  });
});
