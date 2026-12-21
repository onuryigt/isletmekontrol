/**
 * E-posta gönderimi için sağlayıcıdan bağımsız arayüz.
 *
 * Uygulama yalnızca `MailSender` arayüzünü bilir; hangi servisin
 * kullanılacağını `MAIL_DRIVER` seçer:
 *  - `log`      : e-postanın tamamını sunucu günlüğüne yazar (geliştirme).
 *  - `none`     : hiçbir şey göndermez, yalnızca içeriksiz bir uyarı yazar.
 *  - `smtp`     : herhangi bir SMTP sunucusu (Amazon SES SMTP, Brevo SMTP,
 *                 Google Workspace, Yandex vb.). SMTP_HOST, SMTP_PORT,
 *                 SMTP_USER, SMTP_PASS, isteğe bağlı SMTP_SECURE=true.
 *  - `resend`   : Resend API. RESEND_API_KEY.
 *  - `postmark` : Postmark API. POSTMARK_SERVER_TOKEN, isteğe bağlı
 *                 POSTMARK_MESSAGE_STREAM (varsayılan outbound).
 *  - `brevo`    : Brevo (eski Sendinblue) API. BREVO_API_KEY.
 * Gerçek sağlayıcılarda gönderen adres `MAIL_FROM` zorunludur
 * (ör. `İşletme Paneli <bildirim@alanadi.com>`); alan adının sağlayıcıda
 * doğrulanmış olması gerekir. İsteğe bağlı `MAIL_REPLY_TO`.
 * Varsayılan: üretimde `none`, diğer ortamlarda `log`.
 *
 * Yeni bir servis eklemek: `MailSender` uygulayan bir sınıf yazıp
 * `mailSenderFromEnv` içine bağlamak yeterli (bkz. providers.ts).
 */
import { operatingSettings } from '../platform/operating-settings';
import { Logger } from '@nestjs/common';

import { BrevoMailSender, parseAddress, PostmarkMailSender, ResendMailSender, SmtpMailSender } from './providers';

export interface MailMessage {
  to: string;
  subject: string;
  /** Düz metin gövde (her zaman). */
  text: string;
  /** İsteğe bağlı HTML gövde. */
  html?: string;
  /** Bu iletiye özel yanıt adresi (ör. destek talebi); yoksa `MAIL_REPLY_TO`. */
  replyTo?: string;
  /** İsteğe bağlı dosya ekleri (ör. rapor aboneliğinde XLSX). */
  attachments?: MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** Sağlayıcıların toplam ek sınırının altında kalmak için üst sınır (bayt). */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export interface MailSender {
  /** Sürücü adı: log, none, smtp, resend, postmark, brevo, memory. */
  readonly driver?: string;
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

/** Gerçekten dışarı e-posta gönderen bir sürücü mü (log/none/memory değil). */
export function sendsRealMail(sender: MailSender): boolean {
  return !!sender.driver && !['log', 'none', 'memory'].includes(sender.driver);
}

export class LogMailSender implements MailSender {
  readonly driver = 'log';
  private readonly logger = new Logger('Mail');

  async send(message: MailMessage) {
    this.logger.log(`E-posta (yalnızca günlük) → ${message.to}\nKonu: ${message.subject}\n\n${message.text}`);
  }
}

export class DisabledMailSender implements MailSender {
  readonly driver = 'none';
  private readonly logger = new Logger('Mail');

  async send(_message: MailMessage) {
    this.logger.warn('E-posta gönderimi kapalı (MAIL_DRIVER=none); bir e-posta gönderilmedi.');
  }
}

/** Testler için: gönderilenleri bellekte tutar. */
export class MemoryMailSender implements MailSender {
  readonly driver = 'memory';
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage) {
    this.sent.push(message);
  }
}

const DRIVERS = ['log', 'none', 'smtp', 'resend', 'postmark', 'brevo'];

function required(env: NodeJS.ProcessEnv, name: string, driver: string): string {
  const v = env[name]?.trim();
  if (!v) throw new Error(`MAIL_DRIVER=${driver} için ${name} gerekli.`);
  return v;
}

export function mailSenderFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): MailSender {
  const driver = (env.MAIL_DRIVER ?? (env.NODE_ENV === 'production' ? 'none' : 'log')).trim();
  if (driver === 'log') return new LogMailSender();
  if (driver === 'none') return new DisabledMailSender();
  if (!DRIVERS.includes(driver)) {
    throw new Error(`Bilinmeyen MAIL_DRIVER: ${driver} (${DRIVERS.join(', ')} olmalı).`);
  }
  const from = parseAddress(required(env, 'MAIL_FROM', driver));
  if (!from) throw new Error('MAIL_FROM geçersiz (ör. "İşletme Paneli <bildirim@alanadi.com>").');
  const replyTo = env.MAIL_REPLY_TO?.trim() || undefined;
  switch (driver) {
    case 'smtp': {
      const port = Number(env.SMTP_PORT ?? 587);
      if (!Number.isInteger(port) || port <= 0) throw new Error('SMTP_PORT geçersiz.');
      return new SmtpMailSender({
        host: required(env, 'SMTP_HOST', driver),
        port,
        secure: env.SMTP_SECURE === 'true' || port === 465,
        user: env.SMTP_USER?.trim() || undefined,
        pass: env.SMTP_PASS || undefined,
        from,
        replyTo,
      });
    }
    case 'resend':
      return new ResendMailSender({ apiKey: required(env, 'RESEND_API_KEY', driver), from, replyTo }, fetchImpl);
    case 'postmark':
      return new PostmarkMailSender(
        { serverToken: required(env, 'POSTMARK_SERVER_TOKEN', driver), from, replyTo, stream: env.POSTMARK_MESSAGE_STREAM?.trim() || 'outbound' },
        fetchImpl,
      );
    default:
      return new BrevoMailSender({ apiKey: required(env, 'BREVO_API_KEY', driver), from, replyTo }, fetchImpl);
  }
}

/** Uygulamanın web adresi (e-postadaki bağlantılar için). */
export function appUrl(env: NodeJS.ProcessEnv = process.env) {
  return (env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
}

/**
 * Personel adresi (platform ekibinin yönetim paneli, `STAFF_SITE_ADDRESS`,
 * ör. crm.alanadi.com). Boşsa null: platform ekibi de müşteri adresini
 * (`APP_URL`) kullanır. Şema yazılmamışsa https varsayılır.
 */
export function staffAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.STAFF_SITE_ADDRESS ?? '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/** Platform ekibine giden bağlantıların kökü: personel adresi, yoksa müşteri adresi. */
export function platformStaffUrl(env: NodeJS.ProcessEnv = process.env): string {
  return staffAppUrl(env) ?? appUrl(env);
}

/** E-postalarda görünen ürün adı (ürün adı kesinleşince `APP_NAME` ile verilir). */
export function appName(env?: NodeJS.ProcessEnv) {
  const value = operatingSettings()?.appName;
  if (env === undefined && value !== undefined) return value;
  env ??= process.env;
  return env.APP_NAME?.trim() || 'İşletme Paneli';
}
