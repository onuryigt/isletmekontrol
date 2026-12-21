import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { MemoryMailSender } from '../src/mail/mail';
import { EmailChannel } from '../src/notifications/channels';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

/**
 * Şikâyet devri bildirimi e-postayla da gider (sahte posta sağlayıcısı):
 * "Müşteri şikâyetleri" kategorisinin e-postası varsayılan açık; kişi
 * kapatınca gitmez. Doğrulanmamış e-posta adresine gönderilmez.
 */
jest.setTimeout(120000);
describe('Şikâyet devri e-postası', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  const mail = new MemoryMailSender();
  const base = (k: DeliveryKit) => '/pos/complaints/' + k.branchId;
  const open = async (k: DeliveryKit) => (await k.api.post(base(k)).send({ source: 'PHONE', summary: 'Soğuk servis' }).expect(201)).body.id as string;
  const due = (id: string) => db.query("UPDATE pos_complaints SET due_at=now() - interval '1 minute' WHERE id=$1", [id]);
  // E-posta kanalı işlem tamamlanınca (onCommit) gönderir.
  const settle = async (n: number) => {
    for (let i = 0; i < 50 && mail.sent.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  };

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [new EmailChannel(mail)] });
    await app.listen(0, '127.0.0.1');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app, 'Şikâyet E-posta');
    await db.query('UPDATE users SET email_verified_at=now() WHERE id=$1', [a.owner.userId]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('süre aşımında sahibe e-posta gider; şikâyet özeti ve bağlantı içerir', async () => {
    mail.sent.length = 0;
    const id = await open(a);
    await due(id);
    await a.api.get(base(a) + '?tab=ESCALATED').expect(200);
    await settle(1);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe(a.owner.email);
    expect(mail.sent[0].subject).toContain('süresinde açıklanmadı');
    expect(mail.sent[0].text).toContain('Soğuk servis');
    expect(mail.sent[0].text).toContain(id);
  });

  it('kişi kategorinin e-postasını kapatınca yalnız uygulama içi bildirim oluşur', async () => {
    const prefs = (await a.api.get('/notifications/preferences').expect(200)).body;
    const cat = prefs.categories.find((c: { code: string }) => c.code === 'COMPLAINTS');
    expect(cat).toMatchObject({ inApp: true, push: true, email: true });
    await a.api.put('/notifications/preferences').send({ categories: [{ code: 'COMPLAINTS', inApp: true, push: true, email: false }] }).expect(200);
    mail.sent.length = 0;
    const id = await open(a);
    await due(id);
    await a.api.get(base(a) + '?tab=ESCALATED').expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(mail.sent).toEqual([]);
    const notes = (await db.query("SELECT link FROM notifications WHERE account_id=$1 AND kind='POS_COMPLAINT_ESCALATED'", [a.accountId])).rows;
    expect(notes.some((n: { link: string }) => n.link.includes(id))).toBe(true);
  });
});
