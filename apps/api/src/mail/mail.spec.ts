import { appUrl, DisabledMailSender, LogMailSender, mailSenderFromEnv } from './mail';

describe('mailSenderFromEnv', () => {
  it('üretimde varsayılan olarak hiçbir şey göndermez', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'production' })).toBeInstanceOf(DisabledMailSender);
  });

  it('geliştirmede varsayılan olarak günlüğe yazar', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'development' })).toBeInstanceOf(LogMailSender);
  });

  it('MAIL_DRIVER açıkça seçilebilir, bilinmeyen değer reddedilir', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'production', MAIL_DRIVER: 'log' })).toBeInstanceOf(LogMailSender);
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'smtp' })).toThrow('MAIL_DRIVER');
  });

  it('uygulama adresinin sonundaki eğik çizgiyi atar', () => {
    expect(appUrl({ APP_URL: 'https://ornek.app/' })).toBe('https://ornek.app');
    expect(appUrl({})).toBe('http://localhost:5173');
  });
});
