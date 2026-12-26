/**
 * Bildirimlerin uygulama dışına gönderildiği kanallar (takılabilir).
 *
 * Her bildirim önce uygulama içinde (zil ve liste) saklanır; bu her zaman
 * açıktır. `NOTIFICATION_CHANNELS` ile ek kanallar virgülle açılır:
 *  - `email`  : e-posta göndericisini (MAIL_DRIVER, bkz. mail/mail.ts)
 *               kullanır. Kişi hangi kategorilerin e-postayla geleceğini
 *               seçer (varsayılan: yalnızca Hesap).
 *  - `webpush`: tarayıcı bildirimi. Henüz bir push servisi/anahtarı yok;
 *               bu sürücü hiçbir şey göndermez.
 *  - `sms`    : SMS. Henüz bir SMS sağlayıcısı yok; hiçbir şey göndermez.
 *  - `push`   : telefon uygulamasına bildirim. Gönderici `PUSH_DRIVER` ile
 *               seçilir (bkz. push.ts); varsayılan hiçbir şey göndermez.
 *  - `log`    : geliştirme için bildirimi günlüğe yazar.
 * Varsayılan: hiçbiri (yalnızca uygulama içi).
 *
 * Gerçek bir sağlayıcı eklemek: `NotificationChannel` uygulayan bir sınıf
 * yazıp `channelsFromEnv` içinde ilgili adın yerine bağlamak yeterli.
 *
 * Sessiz saatlerde bekletilen bildirimler sonra tek seferde gider: kanal
 * `deliverDigest` uygularsa özet olarak (tek e-posta, tek telefon
 * bildirimi), uygulamazsa tek tek.
 */
import { Logger } from '@nestjs/common';

import { t, type Lang } from '../i18n/dictionary';
import type { MailSender } from '../mail/mail';
import { digestMail, notificationMail } from '../mail/templates';
import { PushSender, pushSenderFromEnv } from './push';

export interface OutgoingNotification {
  accountId: string;
  membershipId: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  /** Bildirimin neyle ilgili olduğu (telefon uygulaması ilgili ekranı açar). */
  entityType?: string | null;
  entityId?: string | null;
  /** `email` boşsa (kasa personeli) ya da `emailVerifiedAt` boşsa (adres doğrulanmamış) e-posta kanalı göndermez. Verilmezse doğrulanmış sayılır. */
  recipient: { fullName: string; email: string | null; phone: string | null; emailVerifiedAt?: Date | null };
  /** Kişinin bu hesapta kayıtlı telefonları (push adresleri). */
  devices: { token: string; platform: string }[];
  /** Alıcının dili (kanalın kendi sabit metinleri ve e-posta şablonu için). Yoksa Türkçe. */
  language?: Lang;
}

export interface DigestItem {
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: Date;
}

/** Sessiz saatlerde biriken bildirimler (en eski önce). */
export interface OutgoingDigest {
  accountId: string;
  membershipId: string;
  items: DigestItem[];
  recipient: OutgoingNotification['recipient'];
  devices: OutgoingNotification['devices'];
  /** Saatleri yazarken kullanılan saat dilimi (kişinin sessiz saat dilimi). */
  timeZone: string;
  /** Alıcının dili. Yoksa Türkçe. */
  language?: Lang;
}

export interface NotificationChannel {
  readonly name: string;
  deliver(n: OutgoingNotification): Promise<void>;
  /** Birden fazla bekleyen bildirimi tek gönderimde toplar. Yoksa tek tek gönderilir. */
  deliverDigest?(d: OutgoingDigest): Promise<void>;
}

/** Özetin kısa başlığı: "Sessiz saatlerde 3 bildirim". */
export function digestTitle(count: number, lang: Lang = 'tr'): string {
  return t(lang, 'Sessiz saatlerde {sayi} bildirim', { sayi: count });
}

/** Özetin kısa metni: ilk birkaç başlık. */
export function digestBody(items: DigestItem[], max = 3, lang: Lang = 'tr'): string {
  const titles = items.slice(-max).reverse().map((i) => i.title);
  const rest = items.length - titles.length;
  return rest > 0 ? t(lang, '{basliklar} ve {kalan} bildirim daha', { basliklar: titles.join(' · '), kalan: rest }) : titles.join(' · ');
}

export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');

export class EmailChannel implements NotificationChannel {
  readonly name = 'email';
  constructor(private readonly mail: MailSender) {}

  async deliver(n: OutgoingNotification) {
    if (!n.recipient.email || n.recipient.emailVerifiedAt === null) return;
    const m = notificationMail({ name: n.recipient.fullName, item: { title: n.title, body: n.body, link: n.link } }, n.language);
    await this.mail.send({ to: n.recipient.email, ...m });
  }

  async deliverDigest(d: OutgoingDigest) {
    if (!d.recipient.email || d.recipient.emailVerifiedAt === null) return;
    const m = digestMail({ name: d.recipient.fullName, items: d.items, timeZone: d.timeZone }, d.language);
    await this.mail.send({ to: d.recipient.email, ...m });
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

  async deliverDigest(d: OutgoingDigest) {
    this.logger.log(`Bildirim özeti → ${d.recipient.fullName}: ${d.items.length} bildirim (${d.items.map((i) => i.title).join(' · ')})`);
  }
}

/** Telefon uygulamasına bildirim: kişinin kayıtlı cihazlarına gönderir. */
export class PushChannel implements NotificationChannel {
  readonly name = 'push';
  /** Geçersiz adresleri kayıttan silmek için; NotificationsService bağlar. */
  onInvalidTokens?: (accountId: string, tokens: string[]) => Promise<void>;

  constructor(readonly sender: PushSender) {}

  async deliver(n: OutgoingNotification) {
    if (!n.devices.length) return;
    const data: Record<string, string> = { kind: n.kind, accountId: n.accountId };
    if (n.link) data.link = n.link;
    if (n.entityType) data.entityType = n.entityType;
    if (n.entityId) data.entityId = n.entityId;
    const result = await this.sender.send(n.devices.map((d) => ({ token: d.token, title: n.title, body: n.body, data })));
    if (result.invalidTokens.length && this.onInvalidTokens) await this.onInvalidTokens(n.accountId, result.invalidTokens);
  }

  /** Bekleyenler tek bildirim olarak gider; dokununca bildirim listesi açılır. */
  async deliverDigest(d: OutgoingDigest) {
    if (!d.devices.length) return;
    const data: Record<string, string> = { kind: 'DIGEST', accountId: d.accountId };
    const title = digestTitle(d.items.length, d.language);
    const body = digestBody(d.items, 3, d.language);
    const result = await this.sender.send(d.devices.map((x) => ({ token: x.token, title, body, data })));
    if (result.invalidTokens.length && this.onInvalidTokens) await this.onInvalidTokens(d.accountId, result.invalidTokens);
  }
}

/** Testler için: gönderilenleri bellekte tutar. */
export class MemoryChannel implements NotificationChannel {
  readonly name = 'memory';
  readonly sent: OutgoingNotification[] = [];
  readonly digests: OutgoingDigest[] = [];

  async deliver(n: OutgoingNotification) {
    this.sent.push(n);
  }

  async deliverDigest(d: OutgoingDigest) {
    this.digests.push(d);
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
      case 'push':
        return new PushChannel(pushSenderFromEnv(env));
      case 'log':
        return new LogChannel();
      default:
        throw new Error(`Bilinmeyen bildirim kanalı: ${name} (email, push, webpush, sms ya da log olmalı).`);
    }
  });
}
