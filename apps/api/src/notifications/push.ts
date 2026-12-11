/**
 * Telefon bildirimi (push) göndericileri.
 *
 * Telefon uygulaması (apps/mobile) giriş yapınca cihazın Expo push adresini
 * `POST /notifications/devices` ile kaydeder. `NOTIFICATION_CHANNELS` içinde
 * `push` açıksa her bildirim kişinin kayıtlı cihazlarına da gönderilir.
 *
 * `PUSH_DRIVER`:
 *  - `none` (varsayılan): hiçbir şey göndermez, bir kez uyarı yazar.
 *  - `log`  : gönderilecekleri sunucu günlüğüne yazar (geliştirme).
 *  - `expo` : Expo'nun push servisine gönderir. Uygulama mağazaya
 *             çıkmadan ve Expo/Apple/Google tarafı kurulmadan açılmamalı
 *             (bkz. docs/asama-6.md). İsteğe bağlı `EXPO_ACCESS_TOKEN`.
 */
import { Logger } from '@nestjs/common';

export interface PushMessage {
  token: string;
  title: string;
  body: string | null;
  data: Record<string, string>;
}

export interface PushResult {
  /** Artık geçerli olmayan (uygulama silinmiş vb.) adresler: kayıttan silinmeli. */
  invalidTokens: string[];
}

export interface PushSender {
  readonly driver: string;
  send(messages: PushMessage[]): Promise<PushResult>;
}

export class NonePushSender implements PushSender {
  readonly driver = 'none';
  private readonly logger = new Logger('Push');
  private warned = false;

  async send(_messages: PushMessage[]): Promise<PushResult> {
    if (!this.warned) {
      this.logger.warn('"push" bildirim kanalı açık ama PUSH_DRIVER seçilmemiş; telefonlara gönderim yapılmıyor.');
      this.warned = true;
    }
    return { invalidTokens: [] };
  }
}

export class LogPushSender implements PushSender {
  readonly driver = 'log';
  private readonly logger = new Logger('Push');

  async send(messages: PushMessage[]): Promise<PushResult> {
    for (const m of messages) this.logger.log(`Push → ${m.token.slice(0, 24)}…: ${m.title}`);
    return { invalidTokens: [] };
  }
}

/** Testler için. `invalid` içindeki adresler geçersiz sayılır. */
export class MemoryPushSender implements PushSender {
  readonly driver = 'memory';
  readonly sent: PushMessage[] = [];
  readonly invalid = new Set<string>();

  async send(messages: PushMessage[]): Promise<PushResult> {
    this.sent.push(...messages);
    return { invalidTokens: messages.map((m) => m.token).filter((t) => this.invalid.has(t)) };
  }
}

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Expo tek istekte en çok 100 mesaj kabul eder. */
const EXPO_BATCH = 100;

/** Expo push servisi. Yalnızca `PUSH_DRIVER=expo` ile açılır. */
export class ExpoPushSender implements PushSender {
  readonly driver = 'expo';
  private readonly logger = new Logger('Push');

  constructor(
    private readonly accessToken: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(messages: PushMessage[]): Promise<PushResult> {
    const invalidTokens: string[] = [];
    for (let i = 0; i < messages.length; i += EXPO_BATCH) {
      const batch = messages.slice(i, i + EXPO_BATCH);
      const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
      if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
      const res = await this.fetchImpl(EXPO_PUSH_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          batch.map((m) => ({ to: m.token, title: m.title, body: m.body ?? undefined, data: m.data, sound: 'default', priority: 'high' })),
        ),
      });
      if (!res.ok) {
        this.logger.error(`Expo push isteği başarısız: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
      (json.data ?? []).forEach((ticket, idx) => {
        if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') invalidTokens.push(batch[idx].token);
      });
    }
    return { invalidTokens };
  }
}

export function pushSenderFromEnv(env: NodeJS.ProcessEnv = process.env): PushSender {
  const driver = (env.PUSH_DRIVER ?? 'none').trim() || 'none';
  switch (driver) {
    case 'none':
      return new NonePushSender();
    case 'log':
      return new LogPushSender();
    case 'expo':
      return new ExpoPushSender(env.EXPO_ACCESS_TOKEN || undefined);
    default:
      throw new Error(`Bilinmeyen PUSH_DRIVER: ${driver} (none, log ya da expo olmalı).`);
  }
}

/** Expo push adresi biçimi. */
export function isExpoPushToken(token: string): boolean {
  return /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/.test(token);
}
