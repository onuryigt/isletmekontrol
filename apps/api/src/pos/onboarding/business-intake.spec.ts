import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { descriptionForSetup, validatedProfile } from './business-intake';

describe('İşletme açıklamasından güvenli taslak', () => {
  const text = 'Kıyı Kahve bir kafe. Masada servis ve QR menü var.';
  const fields = { name: 'Kıyı Kahve', sector: 'kafe', services: ['tables', 'qr'] };

  it('yalnızca açıklamada geçen değerleri taslağa alır, boş alanı formda korur', () => {
    expect(validatedProfile(text, fields)).toEqual(fields);
    expect(validatedProfile(text, { ...fields, name: '' })).toEqual({ sector: 'kafe', services: fields.services });
  });

  it.each(['', 'Merhaba a@example.org', '0544 123 45 67', 'PIN: 985', '<html>', 'https://örnek.com', 'a '.repeat(250)])(
    'uygun olmayan girdi sağlayıcıya gitmez (%#)', input => {
      expect(() => descriptionForSetup(input)).toThrow(BadRequestException);
    },
  );

  it.each([null, { name: '', sector: '', services: [] }, { ...fields, sector: 'restoran' },
    { ...fields, taxNumber: 'test' }, { ...fields, services: ['api'] }, { ...fields, services: ['qr','qr'] },
    { ...fields, name: { value: 'Kıyı' } }, { ...fields, services: null }])(
    'geçersiz model yanıtını reddeder (%#)', result => {
      expect(() => validatedProfile(text, result)).toThrow(BadGatewayException);
    },
  );
});
