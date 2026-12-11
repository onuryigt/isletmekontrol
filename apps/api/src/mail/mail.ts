/**
 * E-posta gönderimi için takılabilir arayüz.
 *
 * Bu aşamada gerçek bir e-posta servisi bağlı değil. `MAIL_DRIVER`:
 *  - `log`  : e-postanın tamamını sunucu günlüğüne yazar (geliştirme).
 *  - `none` : hiçbir şey göndermez, yalnızca içeriksiz bir uyarı yazar.
 * Varsayılan: üretimde `none`, diğer ortamlarda `log`. Gerçek bir servis
 * (SMTP ya da bir sağlayıcı) eklemek için `MailSender` uygulayan bir sınıf
 * yazıp `mailSenderFromEnv` içine bağlamak yeterli.
 */
import { Logger } from '@nestjs/common';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

export class LogMailSender implements MailSender {
  private readonly logger = new Logger('Mail');

  async send(message: MailMessage) {
    this.logger.log(`E-posta (yalnızca günlük) → ${message.to}\nKonu: ${message.subject}\n\n${message.text}`);
  }
}

export class DisabledMailSender implements MailSender {
  private readonly logger = new Logger('Mail');

  async send(_message: MailMessage) {
    this.logger.warn('E-posta gönderimi kapalı (MAIL_DRIVER=none); bir e-posta gönderilmedi.');
  }
}

/** Testler için: gönderilenleri bellekte tutar. */
export class MemoryMailSender implements MailSender {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage) {
    this.sent.push(message);
  }
}

export function mailSenderFromEnv(env: NodeJS.ProcessEnv = process.env): MailSender {
  const driver = env.MAIL_DRIVER ?? (env.NODE_ENV === 'production' ? 'none' : 'log');
  switch (driver) {
    case 'log':
      return new LogMailSender();
    case 'none':
      return new DisabledMailSender();
    default:
      throw new Error(`Bilinmeyen MAIL_DRIVER: ${driver} (log ya da none olmalı).`);
  }
}

/** Uygulamanın web adresi (e-postadaki bağlantılar için). */
export function appUrl(env: NodeJS.ProcessEnv = process.env) {
  return (env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
}
