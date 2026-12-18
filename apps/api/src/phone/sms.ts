/**
 * SMS gönderimi için sağlayıcıdan bağımsız arayüz.
 *
 * Uygulama yalnızca `SmsSender` arayüzünü bilir; hangi servisin
 * kullanılacağını `SMS_DRIVER` seçer:
 *  - `none`   : SMS yok, telefon doğrulaması kapalı (varsayılan). Kayıt ve
 *               yeni hesap telefonu kodsuz kabul eder (eski davranış).
 *  - `log`    : doğrulama açık, SMS metni (kodla birlikte) yalnızca sunucu
 *               günlüğüne yazılır. Test sunucusu ve geliştirme içindir:
 *               gerçek kullanıcılar kodu göremez.
 *  - `netgsm` : Netgsm OTP SMS (REST v2). NETGSM_USERCODE, NETGSM_PASSWORD,
 *               NETGSM_HEADER (BTK onaylı gönderici adı) zorunlu.
 *  - `memory` : yalnızca testler (gönderilenleri bellekte tutar).
 *
 * Yeni bir sağlayıcı eklemek (ör. İleti Merkezi, Twilio): `SmsSender`
 * uygulayan bir sınıf yazıp `smsSenderFromEnv` içine bağlamak yeterli.
 * Sağlayıcı yalnızca `send` işlevini sağlar; kod üretme, süre, deneme ve
 * gönderim sınırları `PhoneVerificationService` içindedir.
 */
import { Logger } from '@nestjs/common';

export interface SmsMessage {
  /** Normalleştirilmiş numara, ülke koduyla: 905321234567. */
  to: string;
  /** Düz metin. Doğrulama kodları Türkçe karaktersiz ve 160 karakterin altında yazılır. */
  text: string;
}

export interface SmsSender {
  readonly dailyLimit?: number;
  /** Sürücü adı: none, log, netgsm, memory. */
  readonly driver: string;
  /** Telefon doğrulaması açık mı (`none` dışındaki her sürücüde açık). */
  readonly enabled: boolean;
  /** Gönderir; başarısızsa `SmsSendError` fırlatır. */
  send(message: SmsMessage): Promise<{ messageId?: string }>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');

/** Sağlayıcının gönderimi reddetmesi ya da ulaşılamaması. */
export class SmsSendError extends Error {
  constructor(
    message: string,
    /** Sağlayıcının hata kodu (varsa). */
    readonly providerCode?: string,
    /** Kalıcı hata mı (hesap, gönderici adı, numara): tekrar denemek çözmez. */
    readonly permanent = false,
  ) {
    super(message);
    this.name = 'SmsSendError';
  }
}

/** Numara günlükte tam görünmesin: 90532*****67. */
export function maskPhone(phone: string): string {
  if (phone.length < 7) return '*'.repeat(phone.length);
  return `${phone.slice(0, 5)}${'*'.repeat(phone.length - 7)}${phone.slice(-2)}`;
}

export class DisabledSmsSender implements SmsSender {
  readonly driver = 'none';
  readonly enabled = false;
  async send(): Promise<{ messageId?: string }> {
    throw new SmsSendError('SMS gönderimi kapalı (SMS_DRIVER=none).', undefined, true);
  }
}

export class LogSmsSender implements SmsSender {
  readonly driver = 'log';
  readonly enabled = true;
  private readonly logger = new Logger('Sms');

  async send(message: SmsMessage) {
    this.logger.log(`SMS (yalnızca günlük) → ${maskPhone(message.to)}: ${message.text}`);
    return {};
  }
}

/** Testler için: gönderilenleri bellekte tutar; `failNext` ile bir sonraki gönderim başarısız olur. */
export class MemorySmsSender implements SmsSender {
  readonly driver = 'memory';
  readonly enabled = true;
  readonly sent: SmsMessage[] = [];
  failNext = false;

  async send(message: SmsMessage) {
    if (this.failNext) {
      this.failNext = false;
      throw new SmsSendError('Test: gönderim başarısız.', '100');
    }
    this.sent.push(message);
    return { messageId: String(this.sent.length) };
  }

  /** Numaraya giden son SMS'teki 6 haneli kod. */
  lastCode(to: string): string | undefined {
    const msg = [...this.sent].reverse().find((m) => m.to === to);
    return msg?.text.match(/\b(\d{6})\b/)?.[1];
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

/**
 * Netgsm OTP SMS: `POST https://api.netgsm.com.tr/sms/rest/v2/otp`, temel
 * kimlik doğrulama (abone no + API parolası), gövde `{ msgheader, msg, no }`.
 * Yanıt `{ code, description, jobid }`; `code` "00" başarıdır.
 *
 * OTP paketi Netgsm'den ayrıca alınır; OTP mesajları hızlı hattan gider ve
 * İYS (ticari ileti) kapsamında değildir. Türkçe karakter ve 160 karakteri
 * aşan metin kabul edilmez (hata 20).
 *
 * Not: Gerçek hesapla denenmedi; Netgsm'in kendi JavaScript kitaplığındaki
 * (`@netgsm/sms`) uç ve hata kodlarına göre yazıldı. Hesap açılınca test
 * sunucusunda bir kez denenmeli (bkz. docs/asama-19.md).
 */
export class NetgsmSmsSender implements SmsSender {
  readonly driver = 'netgsm';
  readonly enabled = true;
  static readonly URL = 'https://api.netgsm.com.tr/sms/rest/v2/otp';

  /** Kalıcı hatalar: tekrar denemek düzeltmez, ayar ya da numara sorunu. */
  private static readonly PERMANENT = new Set(['20', '30', '40', '41', '50', '51', '52', '60', '70']);
  private static readonly MESSAGES: Record<string, string> = {
    '20': 'Mesaj metni hatalı ya da çok uzun',
    '30': 'Kullanıcı adı/parola hatalı, API yetkisi yok ya da IP kısıtı',
    '40': 'Gönderici adı (NETGSM_HEADER) sistemde tanımlı değil',
    '41': 'Gönderici adı (NETGSM_HEADER) geçerli değil',
    '50': 'Numara hatalı',
    '51': 'Numara hatalı',
    '52': 'Numara hatalı',
    '60': 'OTP paketi/kredisi yok',
    '70': 'İstek parametreleri hatalı',
    '100': 'Netgsm sistem hatası',
    '101': 'Netgsm sistem hatası',
  };

  constructor(
    private readonly cfg: { usercode: string; password: string; header: string; timeoutMs?: number },
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
  ) {}

  async send(message: SmsMessage) {
    const auth = Buffer.from(`${this.cfg.usercode}:${this.cfg.password}`).toString('base64');
    let res: { status: number; text(): Promise<string> };
    try {
      res = await this.fetchFn(NetgsmSmsSender.URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
        // Netgsm yerel biçimi bekler: 5xxxxxxxxx (ülke kodu olmadan).
        body: JSON.stringify({ msgheader: this.cfg.header, msg: message.text, no: message.to.replace(/^90/, '') }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      });
    } catch (e) {
      throw new SmsSendError(`Netgsm'e ulaşılamadı: ${(e as Error).message}`);
    }
    const raw = await res.text().catch(() => '');
    let data: { code?: unknown; description?: unknown; jobid?: unknown; jobId?: unknown } = {};
    try {
      data = JSON.parse(raw);
    } catch {
      throw new SmsSendError(`Netgsm yanıtı okunamadı (HTTP ${res.status}).`);
    }
    const code = typeof data.code === 'string' ? data.code : data.code != null ? String(data.code) : '';
    if (code === '00' && (res.status === 200 || res.status === 406)) {
      const id = data.jobid ?? data.jobId;
      return { messageId: id != null ? String(id) : undefined };
    }
    const known = NetgsmSmsSender.MESSAGES[code];
    throw new SmsSendError(
      `Netgsm gönderimi reddetti: ${known ?? (typeof data.description === 'string' ? data.description : `HTTP ${res.status}`)} (kod ${code || '-'}).`,
      code || undefined,
      NetgsmSmsSender.PERMANENT.has(code),
    );
  }
}

const DRIVERS = ['none', 'log', 'netgsm'];

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new Error(`SMS_DRIVER=netgsm için ${name} gerekli.`);
  return v;
}

export function smsSenderFromEnv(env: NodeJS.ProcessEnv = process.env): SmsSender {
  // Eski ad (4. aşama): PHONE_VERIFY_DRIVER=none.
  const driver = (env.SMS_DRIVER ?? env.PHONE_VERIFY_DRIVER ?? 'none').trim();
  switch (driver) {
    case 'none':
      return new DisabledSmsSender();
    case 'log':
      return new LogSmsSender();
    case 'netgsm': {
      const header = required(env, 'NETGSM_HEADER');
      return new NetgsmSmsSender({ usercode: required(env, 'NETGSM_USERCODE'), password: required(env, 'NETGSM_PASSWORD'), header });
    }
    default:
      throw new Error(`Bilinmeyen SMS_DRIVER: ${driver}. Seçenekler: ${DRIVERS.join(', ')}.`);
  }
}
