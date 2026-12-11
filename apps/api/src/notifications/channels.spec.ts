import { MemoryMailSender } from '../mail/mail';
import { channelsFromEnv, EmailChannel, NotConfiguredChannel } from './channels';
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
    });
    expect(mail.sent[0]).toMatchObject({ to: 'ayse@ornek.test', subject: 'Size görev verildi' });
  });

  it('gün aralığı Türkçe yazılır', () => {
    expect(formatDayRange(new Date('2026-12-10'), new Date('2026-12-10'))).toContain('10 Aralık');
  });
});
