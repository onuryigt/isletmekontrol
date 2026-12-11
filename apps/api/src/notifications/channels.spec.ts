import { MemoryMailSender } from '../mail/mail';
import { channelsFromEnv, EmailChannel, NotConfiguredChannel, PushChannel } from './channels';
import { ExpoPushSender, EXPO_PUSH_URL, isExpoPushToken, MemoryPushSender, NonePushSender, pushSenderFromEnv } from './push';
import { formatDayRange } from './format';

describe('bildirim kanalları', () => {
  it('varsayılan: yalnızca uygulama içi (dış kanal yok)', () => {
    expect(channelsFromEnv(new MemoryMailSender(), {})).toEqual([]);
  });

  it('kanallar ortam değişkeninden seçilir; bilinmeyen ad hata verir', () => {
    const list = channelsFromEnv(new MemoryMailSender(), { NOTIFICATION_CHANNELS: 'email, sms,email' });
    expect(list.map((c) => c.name)).toEqual(['email', 'sms']);
    expect(list[1]).toBeInstanceOf(NotConfiguredChannel);
    expect(() => channelsFromEnv(new MemoryMailSender(), { NOTIFICATION_CHANNELS: 'pigeon' })).toThrow('Bilinmeyen');
  });

  it('e-posta kanalı başlığı konu yapar', async () => {
    const mail = new MemoryMailSender();
    await new EmailChannel(mail).deliver({
      accountId: 'a',
      membershipId: 'm',
      kind: 'TASK_ASSIGNED',
      title: 'Size görev verildi',
      body: 'Merkez',
      link: null,
      recipient: { fullName: 'Ayşe', email: 'ayse@ornek.test', phone: null },
      devices: [],
    });
    expect(mail.sent[0]).toMatchObject({ to: 'ayse@ornek.test', subject: 'Size görev verildi' });
  });

  it('gün aralığı Türkçe yazılır', () => {
    expect(formatDayRange(new Date('2026-12-10'), new Date('2026-12-10'))).toContain('10 Aralık');
  });

  describe('telefon bildirimi (push)', () => {
    const base = {
      accountId: 'a',
      membershipId: 'm',
      kind: 'TASK_ASSIGNED',
      title: 'Size görev verildi',
      body: 'Merkez',
      link: '/m/gorevler',
      recipient: { fullName: 'Ayşe', email: 'ayse@ornek.test', phone: null },
    };

    it('push kanalı varsayılan olarak hiçbir şey göndermez; sürücü ortamdan seçilir', () => {
      const [ch] = channelsFromEnv(new MemoryMailSender(), { NOTIFICATION_CHANNELS: 'push' });
      expect(ch).toBeInstanceOf(PushChannel);
      expect((ch as PushChannel).sender).toBeInstanceOf(NonePushSender);
      expect(pushSenderFromEnv({ PUSH_DRIVER: 'expo' })).toBeInstanceOf(ExpoPushSender);
      expect(() => pushSenderFromEnv({ PUSH_DRIVER: 'güvercin' })).toThrow('Bilinmeyen');
    });

    it('kişinin her cihazına gönderir, geçersiz adresleri bildirir', async () => {
      const sender = new MemoryPushSender();
      sender.invalid.add('ExponentPushToken[eskiCihaz0000]');
      const ch = new PushChannel(sender);
      const removed: string[] = [];
      ch.onInvalidTokens = async (_a, tokens) => {
        removed.push(...tokens);
      };
      await ch.deliver({
        ...base,
        devices: [
          { token: 'ExponentPushToken[yeniCihaz0000]', platform: 'IOS' },
          { token: 'ExponentPushToken[eskiCihaz0000]', platform: 'ANDROID' },
        ],
      });
      expect(sender.sent).toHaveLength(2);
      expect(sender.sent[0]).toMatchObject({ title: 'Size görev verildi', data: { kind: 'TASK_ASSIGNED', link: '/m/gorevler', accountId: 'a' } });
      expect(removed).toEqual(['ExponentPushToken[eskiCihaz0000]']);
      await ch.deliver({ ...base, devices: [] });
      expect(sender.sent).toHaveLength(2);
    });

    it('Expo göndericisi doğru isteği yapar ve kaydı silinmiş cihazı ayıklar', async () => {
      const calls: { url: string; init: RequestInit }[] = [];
      const fakeFetch = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return {
          ok: true,
          json: async () => ({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }),
        };
      }) as unknown as typeof fetch;
      const sender = new ExpoPushSender('gizli', fakeFetch);
      const r = await sender.send([
        { token: 'ExponentPushToken[aaaaaaaaaaaa]', title: 'A', body: null, data: {} },
        { token: 'ExponentPushToken[bbbbbbbbbbbb]', title: 'B', body: 'b', data: {} },
      ]);
      expect(calls[0].url).toBe(EXPO_PUSH_URL);
      expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer gizli');
      expect(JSON.parse(calls[0].init.body as string)[1]).toMatchObject({ to: 'ExponentPushToken[bbbbbbbbbbbb]', title: 'B', body: 'b' });
      expect(r.invalidTokens).toEqual(['ExponentPushToken[bbbbbbbbbbbb]']);
    });

    it('push adresi biçimi denetlenir', () => {
      expect(isExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
      expect(isExpoPushToken('http://kotu.example')).toBe(false);
      expect(isExpoPushToken('ExponentPushToken[]')).toBe(false);
    });
  });
});
