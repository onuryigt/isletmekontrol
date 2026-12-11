/**
 * Bildirimlerin uygulama dışına gönderildiği kanallar (takılabilir).
 *
 * Her bildirim önce uygulama içinde (zil ve liste) saklanır; bu her zaman
 * açıktır. `NOTIFICATION_CHANNELS` ile ek kanallar virgülle açılır:
 *  - `email`  : mevcut e-posta göndericisini (MAIL_DRIVER) kullanır. Gerçek
 *               e-posta servisi bağlanana kadar e-posta yalnızca günlüğe
 *               yazılır ya da hiç gönderilmez.
 *  - `webpush`: tarayıcı bildirimi. Henüz bir push servisi/anahtarı yok;
 *               bu sürücü hiçbir şey göndermez.
 *  - `sms`    : SMS. Henüz bir SMS sağlayıcısı yok; hiçbir şey göndermez.
 *  - `log`    : geliştirme için bildirimi günlüğe yazar.
 * Varsayılan: hiçbiri (yalnızca uygulama içi).
 *
 * Gerçek bir sağlayıcı eklemek: `NotificationChannel` uygulayan bir sınıf
 * yazıp `channelsFromEnv` içinde ilgili adın yerine bağlamak yeterli.
 */
import { Logger } from '@nestjs/common';

import type { MailSender } from '../mail/mail';

export interface OutgoingNotification {
  accountId: string;
  membershipId: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  recipient: { fullName: string; email: string; phone: string | null };
}

export interface NotificationChannel {
  readonly name: string;
  deliver(n: OutgoingNotification): Promise<void>;
}

export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');

export class EmailChannel implements NotificationChannel {
  readonly name = 'email';
  constructor(private readonly mail: MailSender) {}

  async deliver(n: OutgoingNotification) {
    await this.mail.send({
      to: n.recipient.email,
      subject: n.title,
      text: [n.title, n.body ?? '', '', 'Ayrıntılar için uygulamaya giriş yapın.'].join('\n'),
    });
  }
}

/** Sağlayıcısı henüz bağlanmamış kanal: hiçbir şey göndermez. */
export class NotConfiguredChannel implements NotificationChannel {
  private readonly logger = new Logger('Notifications');
  private warned = false;
  constructor(readonly name: string) {}

  async deliver(_n: OutgoingNotification) {
    if (!this.warned) {
      this.logger.warn(`"${this.name}" bildirim kanalı açık ama sağlayıcısı bağlı değil; gönderim yapılmıyor.`);
      this.warned = true;
    }
  }
}

export class LogChannel implements NotificationChannel {
  readonly name = 'log';
  private readonly logger = new Logger('Notifications');

  async deliver(n: OutgoingNotification) {
    this.logger.log(`Bildirim → ${n.recipient.fullName}: ${n.title}${n.body ? ` · ${n.body}` : ''}`);
  }
}

/** Testler için: gönderilenleri bellekte tutar. */
export class MemoryChannel implements NotificationChannel {
  readonly name = 'memory';
  readonly sent: OutgoingNotification[] = [];

  async deliver(n: OutgoingNotification) {
    this.sent.push(n);
  }
}

export function channelsFromEnv(mail: MailSender, env: NodeJS.ProcessEnv = process.env): NotificationChannel[] {
  const names = (env.NOTIFICATION_CHANNELS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(names)].map((name) => {
    switch (name) {
      case 'email':
        return new EmailChannel(mail);
      case 'webpush':
      case 'sms':
        return new NotConfiguredChannel(name);
      case 'log':
        return new LogChannel();
      default:
        throw new Error(`Bilinmeyen bildirim kanalı: ${name} (email, webpush, sms ya da log olmalı).`);
    }
  });
}
