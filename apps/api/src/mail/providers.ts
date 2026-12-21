/**
 * E-posta sağlayıcı bağdaştırıcıları. Her biri `MailSender` arayüzünü
 * uygular; hangisinin kullanılacağını `MAIL_DRIVER` seçer (bkz. mail.ts).
 *
 * HTTP API'leri (Resend, Postmark, Brevo) için istek biçimi sağlayıcıların
 * belgelerine göre yazıldı ve testlerde sahte `fetch` ile denetlenir; gerçek
 * bir hesapla henüz denenmedi. İlk canlı kullanımda bir deneme e-postası
 * gönderilmeli. Hata olursa istek atar; çağıran günlüğe yazar (alıcı ya da
 * içerik günlüğe yazılmaz).
 */
import type { MailMessage, MailSender } from './mail';

export interface Address {
  name?: string;
  email: string;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** "Ad <adres@alan.com>" ya da "adres@alan.com". Geçersizse null. */
export function parseAddress(value: string): Address | null {
  const v = value.trim();
  const m = /^(.*)<([^<>]+)>$/.exec(v);
  if (m) {
    const email = m[2].trim();
    const name = m[1].trim().replace(/^"(.*)"$/, '$1');
    return EMAIL_RE.test(email) ? { email, ...(name ? { name } : {}) } : null;
  }
  return EMAIL_RE.test(v) ? { email: v } : null;
}

/** RFC 5322 "Ad <adres>" (ad tırnak içinde). */
export function formatAddress(a: Address): string {
  return a.name ? `"${a.name.replace(/["\\]/g, '')}" <${a.email}>` : a.email;
}

export class MailProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
  ) {
    super(`${provider} e-posta isteği başarısız: HTTP ${status}`);
  }
}

interface CommonOptions {
  from: Address;
  replyTo?: string;
}

async function postJson(fetchImpl: typeof fetch, provider: string, url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetchImpl(url, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new MailProviderError(provider, res.status);
}

/** Resend (https://resend.com). */
export class ResendMailSender implements MailSender {
  readonly driver = 'resend';
  static readonly URL = 'https://api.resend.com/emails';

  constructor(
    private readonly opts: CommonOptions & { apiKey: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: MailMessage) {
    await postJson(this.fetchImpl, 'Resend', ResendMailSender.URL, { Authorization: `Bearer ${this.opts.apiKey}` }, {
      from: formatAddress(this.opts.from),
      to: [m.to],
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      ...((m.replyTo ?? this.opts.replyTo) ? { reply_to: m.replyTo ?? this.opts.replyTo } : {}),
      ...(m.attachments?.length
        ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType })) }
        : {}),
    });
  }
}

/** Postmark (https://postmarkapp.com). */
export class PostmarkMailSender implements MailSender {
  readonly driver = 'postmark';
  static readonly URL = 'https://api.postmarkapp.com/email';

  constructor(
    private readonly opts: CommonOptions & { serverToken: string; stream: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: MailMessage) {
    await postJson(this.fetchImpl, 'Postmark', PostmarkMailSender.URL, { 'X-Postmark-Server-Token': this.opts.serverToken }, {
      From: formatAddress(this.opts.from),
      To: m.to,
      Subject: m.subject,
      TextBody: m.text,
      ...(m.html ? { HtmlBody: m.html } : {}),
      ...((m.replyTo ?? this.opts.replyTo) ? { ReplyTo: m.replyTo ?? this.opts.replyTo } : {}),
      MessageStream: this.opts.stream,
      ...(m.attachments?.length
        ? { Attachments: m.attachments.map((a) => ({ Name: a.filename, Content: a.content.toString('base64'), ContentType: a.contentType })) }
        : {}),
    });
  }
}

/** Brevo, eski adıyla Sendinblue (https://www.brevo.com). */
export class BrevoMailSender implements MailSender {
  readonly driver = 'brevo';
  static readonly URL = 'https://api.brevo.com/v3/smtp/email';

  constructor(
    private readonly opts: CommonOptions & { apiKey: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: MailMessage) {
    await postJson(this.fetchImpl, 'Brevo', BrevoMailSender.URL, { 'api-key': this.opts.apiKey }, {
      sender: { email: this.opts.from.email, ...(this.opts.from.name ? { name: this.opts.from.name } : {}) },
      to: [{ email: m.to }],
      subject: m.subject,
      textContent: m.text,
      ...(m.html ? { htmlContent: m.html } : {}),
      ...((m.replyTo ?? this.opts.replyTo) ? { replyTo: { email: (m.replyTo ?? this.opts.replyTo)! } } : {}),
      ...(m.attachments?.length ? { attachment: m.attachments.map((a) => ({ name: a.filename, content: a.content.toString('base64') })) } : {}),
    });
  }
}

export interface SmtpOptions extends CommonOptions {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
}

/** Bağlantıyı test edebilmek için nodemailer'ın yalnızca kullandığımız kısmı. */
export interface SmtpTransport {
  sendMail(mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
    replyTo?: string;
    attachments?: { filename: string; content: Buffer; contentType: string }[];
  }): Promise<unknown>;
}

/**
 * Herhangi bir SMTP sunucusu (nodemailer). Amazon SES, Brevo ve çoğu
 * kurumsal e-posta SMTP ile de kullanılabilir.
 */
export class SmtpMailSender implements MailSender {
  readonly driver = 'smtp';
  private transport?: SmtpTransport;

  constructor(
    private readonly opts: SmtpOptions,
    transport?: SmtpTransport,
  ) {
    this.transport = transport;
  }

  private getTransport(): SmtpTransport {
    if (!this.transport) {
      // Yalnızca SMTP seçilince yüklenir.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const nodemailer = require('nodemailer') as typeof import('nodemailer');
      this.transport = nodemailer.createTransport({
        host: this.opts.host,
        port: this.opts.port,
        secure: this.opts.secure,
        ...(this.opts.user ? { auth: { user: this.opts.user, pass: this.opts.pass ?? '' } } : {}),
      });
    }
    return this.transport;
  }

  async send(m: MailMessage) {
    await this.getTransport().sendMail({
      from: formatAddress(this.opts.from),
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      ...((m.replyTo ?? this.opts.replyTo) ? { replyTo: m.replyTo ?? this.opts.replyTo } : {}),
      ...(m.attachments?.length ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })) } : {}),
    });
  }
}
