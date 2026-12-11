import { appName, appUrl, DisabledMailSender, LogMailSender, mailSenderFromEnv, sendsRealMail } from './mail';
import { BrevoMailSender, PostmarkMailSender, ResendMailSender, SmtpMailSender } from './providers';

describe('mailSenderFromEnv', () => {
  it('üretimde varsayılan olarak hiçbir şey göndermez', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'production' })).toBeInstanceOf(DisabledMailSender);
  });

  it('geliştirmede varsayılan olarak günlüğe yazar', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'development' })).toBeInstanceOf(LogMailSender);
  });

  it('MAIL_DRIVER açıkça seçilebilir, bilinmeyen değer reddedilir', () => {
    expect(mailSenderFromEnv({ NODE_ENV: 'production', MAIL_DRIVER: 'log' })).toBeInstanceOf(LogMailSender);
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'sendgrid' })).toThrow('Bilinmeyen MAIL_DRIVER');
  });

  it('gerçek sağlayıcılar gönderen adresi ve anahtarı ister', () => {
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'smtp' })).toThrow('MAIL_FROM');
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'smtp', MAIL_FROM: 'bildirim@ornek.app' })).toThrow('SMTP_HOST');
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'resend', MAIL_FROM: 'bildirim@ornek.app' })).toThrow('RESEND_API_KEY');
    expect(() => mailSenderFromEnv({ MAIL_DRIVER: 'resend', MAIL_FROM: 'adres değil', RESEND_API_KEY: 'k' })).toThrow('MAIL_FROM geçersiz');
  });

  it('sağlayıcıyı seçer', () => {
    const from = { MAIL_FROM: 'İşletme Paneli <bildirim@ornek.app>' };
    expect(mailSenderFromEnv({ ...from, MAIL_DRIVER: 'smtp', SMTP_HOST: 'smtp.ornek.app' })).toBeInstanceOf(SmtpMailSender);
    expect(mailSenderFromEnv({ ...from, MAIL_DRIVER: 'resend', RESEND_API_KEY: 'k' })).toBeInstanceOf(ResendMailSender);
    expect(mailSenderFromEnv({ ...from, MAIL_DRIVER: 'postmark', POSTMARK_SERVER_TOKEN: 'k' })).toBeInstanceOf(PostmarkMailSender);
    expect(mailSenderFromEnv({ ...from, MAIL_DRIVER: 'brevo', BREVO_API_KEY: 'k' })).toBeInstanceOf(BrevoMailSender);
  });

  it('günlüğe yazan ya da kapalı gönderici gerçek e-posta sayılmaz', () => {
    expect(sendsRealMail(new LogMailSender())).toBe(false);
    expect(sendsRealMail(new DisabledMailSender())).toBe(false);
    expect(sendsRealMail(mailSenderFromEnv({ MAIL_DRIVER: 'resend', MAIL_FROM: 'a@b.co', RESEND_API_KEY: 'k' }))).toBe(true);
  });

  it('uygulama adresinin sonundaki eğik çizgiyi atar', () => {
    expect(appUrl({ APP_URL: 'https://ornek.app/' })).toBe('https://ornek.app');
    expect(appUrl({})).toBe('http://localhost:5173');
  });

  it('uygulama adı ayarlanabilir', () => {
    expect(appName({})).toBe('İşletme Paneli');
    expect(appName({ APP_NAME: 'Örnek' })).toBe('Örnek');
  });
});
