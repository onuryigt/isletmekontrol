import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import nodemailer from 'nodemailer';
import * as network from '../src/platform/public-address';
import { PrismaService } from '../src/db/prisma.service';
import { ChannelRuntime } from '../src/platform/channels.controller';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';

const cli = require('../scripts/platform-admin.js');
const path = '/platform/channels';
const mail = {
  revision:0, driver:'resend', from:'sender@example.org', replyTo:'reply@example.org',
  user:'', notifications:true, reason:'Gönderici hesabı denetimi', secret:'mail-secret-fake-key',
};
const sms = {
  revision:0, driver:'netgsm', from:'TEST', replyTo:'', user:'TESTUSER',
  notifications:false, reason:'Telefon doğrulama denetimi', secret:'sms-secret-fake-key',
};

describe('Firma gönderim kanalları',()=>{
  let app: INestApplication;
  const db = new Client({connectionString:testEnv().ownerUrl});
  async function staff(role:string) {
    const user = await signup(app,'Firma');
    await cli.run(testEnv().ownerUrl,{command:'ekle',email:user.email,role},()=>undefined);
    const api=as(app,user.token);
    const setup=await api.post('/platform/2fa/setup').send({password:'parola-12345'}).expect(200);
    const login=await api.post('/platform/2fa/confirm').send({code:totpCode(setup.body.secret,new Date())}).expect(200);
    const headers={'X-Platform-Session':login.body.platformSession};
    return {api,user, get:()=>api.get(path).set(headers),
      put:(kind:string,dto:object)=>api.put(path+'/'+kind).set(headers).send(dto),
      test:(kind:string,to:string,opts:object={})=>api.post(path+'/'+kind+'/test').set(headers).send({to,...opts})};
  }
  let owner: Awaited<ReturnType<typeof staff>>;
  beforeAll(async()=>{
    app=await createTestApp();
    await db.connect();
    owner=await staff('yonetici');
  });
  afterEach(()=>{jest.restoreAllMocks();});
  afterAll(async()=>{
    await app.close();
    await db.query('UPDATE platform_channels SET revision=0,sealed=NULL');
    await db.end();
  });

  it('sadece 2FA ile yetkili yönetici ayarları değiştirir, tenant bağlamında görüntülenemez',async()=>{
    const support=await staff('destek');
    const ops=await staff('operasyon');
    await owner.api.get(path).expect(401);
    await support.get().expect(403);
    await ops.get().expect(403);
    await support.put('mail',mail).expect(403);
    await ops.test('mail','demo@example.org').expect(403);
    const initial=await owner.get().expect(200);
    expect(initial.headers['cache-control']).toBe('no-store');
    expect(initial.body.mail).toMatchObject({source:'server',revision:0,secretSet:false});
    const prisma=app.get(PrismaService);
    for(const ctx of [{userId:support.user.userId},{userId:owner.user.userId,accountId:owner.user.accountId}, {accountId:ops.user.accountId}]) {
      await prisma.run(ctx,async tx=>{
        expect(await tx.$queryRaw`SELECT * FROM platform_channels`).toEqual([]);
        expect(await tx.$executeRaw`UPDATE platform_channels SET revision=revision`).toBe(0);
      });
    }
    await owner.put('push',mail).expect(400);
    await owner.put('mail',{...mail,secret:'invalid\nheader'}).expect(400);
    await owner.put('mail',{...mail,from:'bad'}).expect(400);
    await owner.put('mail',{...mail,reason:'        '}).expect(400);
    await owner.put('mail',{...mail,driver:'netgsm'}).expect(400);
    await owner.put('mail',{...mail,secret:'anahtar hatalı'}).expect(400);
    await owner.put('mail',{...mail,reason:'Anahtar '+mail.secret}).expect(400);
    await owner.put('sms',{...sms,dailyLimit:0}).expect(400);
    await owner.put('sms',{...sms,dailyLimit:100001}).expect(400);
    await owner.put('sms',{...sms,notifications:true}).expect(400);
    await owner.put('sms',{...sms,secret:undefined}).expect(400);
    await owner.test('sms','bad').expect(400);
  });

  it('şifreli kaydı çalışma anında uygular, çakışmayı reddeder, test iletileri sağlayıcı taklidine gider',async()=>{
    const fake=jest.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response('{"code":"00"}',{status:200}));
    const runtime=app.get(ChannelRuntime);
    const {mail:sender,sms:messenger}=runtime;
    const channels=runtime.bindNotifications(sender);
    const mailUpdate=await owner.put('mail',mail).expect(200);
    expect(mailUpdate.body).toMatchObject({driver:'resend',source:'panel',secretSet:true,notifications:true,revision:1});
    expect(mailUpdate.text).not.toContain(mail.secret);
    expect(sender.driver).toBe('resend');
    expect(channels.some(c=>c.name==='email')).toBe(true);
    await owner.put('mail',mail).expect(409);
    await owner.put('mail',{...mail,revision:1,driver:'brevo',secret:undefined}).expect(400);
    await owner.put('mail',{...mail,revision:1,notifications:false,secret:undefined}).expect(200);
    expect(channels.some(c=>c.name==='email')).toBe(false);
    await owner.put('sms',{...sms,dailyLimit:0}).expect(400);
    await owner.put('sms',{...sms,dailyLimit:324}).expect(200);
    expect(messenger.dailyLimit).toBe(324);
    expect(messenger.enabled).toBe(true);
    await owner.put('sms',{...sms,revision:1,user:'Different',secret:undefined}).expect(400);
    const config=await owner.get().expect(200);
    expect(config.body.sms).toMatchObject({revision:1,secretSet:true,driver:'netgsm'});
    const sealed=await db.query('SELECT sealed FROM platform_channels');
    expect(sealed.rows.every(row=>row.sealed.startsWith('p1.'))).toBe(true);
    expect(fake).not.toHaveBeenCalled();
    const to='test.recipient@example.org';
    const phone='905001234567';
    await owner.test('mail',to).expect(200);
    await owner.test('sms',phone).expect(200);
    expect(fake.mock.calls[0][1]?.headers).toMatchObject({Authorization:'Bearer '+mail.secret});
    expect(JSON.parse(String(fake.mock.calls[0][1]?.body))).toMatchObject({to:[to],from:mail.from});
    expect(JSON.parse(String(fake.mock.calls[1][1]?.body))).toMatchObject({no:phone.slice(2),msgheader:sms.from});
    fake.mockRejectedValueOnce(new Error('provider-private-info'));
    const failed=await owner.test('sms',phone).expect(502);
    const audit=await db.query("SELECT action,meta,reason FROM platform_audit_logs WHERE actor_user_id=$1 AND action LIKE 'channels.%'",[owner.user.userId]);
    expect(audit.rows).toContainEqual(expect.objectContaining({action:'channels.result',meta:{ok:false,revision:1,draft:false}}));
    expect(audit.rows.filter(r=>r.action==='channels.test')).toHaveLength(3);
    expect(audit.rows.filter(r=>r.action==='channels.saved')).toHaveLength(3);
    for(const secret of [mail.secret,sms.secret,'provider-private-info',to,phone]) {
      expect(config.text+JSON.stringify(sealed.rows)+failed.text+JSON.stringify(audit.rows)).not.toContain(secret);
    }
    await owner.put('sms',{...sms,revision:1,driver:'none',secret:undefined}).expect(200);
    expect(messenger.enabled).toBe(false);
    await owner.test('sms',phone).expect(400);
    await owner.put('mail',{...mail,revision:2,driver:'none',secret:undefined}).expect(200);
    expect(sender.driver).toBe('none');
    await owner.test('mail',to).expect(400);
    expect(fake).toHaveBeenCalledTimes(3);
  });

  it('anahtar kaybında OTP zorunlu kalır, bozuk kayıtlar yalnızca yeni erişim bilgileriyle onarılır',async()=>{
    const fake=jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('network disabled'));
    await db.query("UPDATE platform_channels SET revision=revision+1, sealed='private-bad-key'");
    const runtime=app.get(ChannelRuntime);
    await runtime.refresh();
    expect(runtime.sms.enabled).toBe(true);
    const broken=await owner.get().expect(200);
    expect(broken.text).not.toContain('private-bad-key');
    for(const kind of ['mail','sms']) {
      expect(broken.body[kind]).toMatchObject({unreadable:true,configured:false,secretSet:false});
    }
    const to='905001234567';
    await expect(runtime.sms.send({to,text:'Test'})).rejects.toThrow();
    await expect(runtime.mail.send({to:'test@example.org',subject:'Test',text:'Test'})).rejects.toThrow();
    await owner.test('sms',to).expect(400);
    await owner.test('mail','test@example.org').expect(400);
    const revision=broken.body.sms.revision;
    await owner.put('sms',{...sms,revision,secret:undefined}).expect(400);
    await owner.put('sms',{...sms,revision,dailyLimit:25}).expect(200);
    await owner.put('mail',{...mail,revision:broken.body.mail.revision}).expect(200);
    const fixed=await owner.get().expect(200);
    expect(fixed.body.mail).toMatchObject({configured:true,secretSet:true});
    expect(fixed.body.sms).toMatchObject({configured:true,secretSet:true,dailyLimit:25});
    expect(runtime.sms.driver).toBe('netgsm');
    expect(runtime.sms.enabled).toBe(true);
    expect(runtime.sms.dailyLimit).toBe(25);
    expect(runtime.mail.driver).toBe('resend');
    expect(fake).not.toHaveBeenCalled();
  });

  it('SMTP taslağı kanal değiştirmeden sınanır, güncel olmayan deneme engellenir ve parola sunucu değiştirilince taşınmaz',async()=>{
    const admin=await staff('yonetici');
    const before=(await admin.get().expect(200)).body;
    const revision=before.mail.revision;
    const draft={...mail,driver:'smtp',smtpHost:'smtp.example.org',smtpPort:587,user:'example',revision,secret:'draft-mail-password'};
    const to='recipient@example.org';
    const dns=jest.spyOn(network,'publicAddress').mockResolvedValue({address:'1.1.1.1',family:4});
    const sendMail=jest.fn().mockResolvedValue({accepted:[to],rejected:[]});
    const transport=jest.spyOn(nodemailer,'createTransport').mockReturnValue({sendMail,close:jest.fn()} as never);
    await admin.test('mail',to,{revision,draft:{...draft,revision:revision+1}}).expect(409);
    await admin.test('mail',to,{revision,draft}).expect(200,{ok:true});
    expect((await admin.get().expect(200)).body).toEqual(before);
    expect(app.get(ChannelRuntime).mail.driver).toBe(before.mail.driver);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({to,from:mail.from}));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(dns).toHaveBeenCalledWith(draft.smtpHost);
    const saved=await admin.put('mail',draft).expect(200);
    expect(saved.body).toMatchObject({revision:revision+1,driver:'smtp',smtpHost:draft.smtpHost,smtpPort:587,secretSet:true});
    expect(app.get(ChannelRuntime).mail.driver).toBe('smtp');
    await admin.test('mail',to,{revision}).expect(409);
    await admin.put('mail',{...draft,revision:revision+1,smtpHost:'other.example.org',secret:undefined}).expect(400);
    expect(transport).toHaveBeenCalledTimes(1);
    const audit=await db.query("SELECT action,meta,reason FROM platform_audit_logs WHERE actor_user_id=$1 AND action LIKE 'channels.%'",[admin.user.userId]);
    expect(audit.rows).toContainEqual(expect.objectContaining({action:'channels.result',meta:{ok:true,revision,draft:true}}));
    expect(saved.text+JSON.stringify(audit.rows)).not.toContain(draft.secret);
    expect(JSON.stringify(audit.rows)).not.toContain(to);
  });

  it('SMTP deneme sonucu anlaşılır nedenle döner; özel ağ adresi ve izinsiz kapı reddedilir',async()=>{
    const admin=await staff('yonetici');
    const revision=(await admin.get().expect(200)).body.mail.revision;
    const draft={...mail,driver:'smtp',smtpHost:'smtp.hostinger.com',smtpPort:465,user:'bildirim@example.org',revision,secret:'smtp-fake-password'};
    const to='recipient@example.org';
    await admin.test('mail',to,{revision,draft:{...draft,smtpPort:22}}).expect(400);
    await admin.test('mail',to,{revision,draft:{...draft,smtpPort:25}}).expect(400);
    await admin.test('mail',to,{revision,draft:{...draft,smtpHost:'localhost'}}).expect(400);
    // Ad özel ağ adresine çözülürse bağlantı kurulmaz.
    const sendMail=jest.fn();
    const transport=jest.spyOn(nodemailer,'createTransport').mockReturnValue({sendMail,close:jest.fn()} as never);
    const dns=jest.spyOn(network,'publicAddress').mockRejectedValueOnce(new Error('10.0.0.5'));
    const blocked=await admin.test('mail',to,{revision,draft}).expect(502);
    expect(blocked.body.code).toBe('CHANNEL_TEST_ADDRESS');
    expect(transport).not.toHaveBeenCalled();
    dns.mockResolvedValue({address:'1.1.1.1',family:4});
    sendMail.mockRejectedValueOnce(Object.assign(new Error('535 '+draft.secret),{code:'EAUTH',responseCode:535}));
    const auth=await admin.test('mail',to,{revision,draft}).expect(502);
    expect(auth.body).toMatchObject({code:'CHANNEL_TEST_AUTH',message:expect.stringMatching(/^Kimlik reddedildi/)});
    sendMail.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED'),{code:'ECONNECTION'}));
    const conn=await admin.test('mail',to,{revision,draft:{...draft,smtpPort:587}}).expect(502);
    expect(conn.body).toMatchObject({code:'CHANNEL_TEST_CONNECTION',message:expect.stringMatching(/^Bağlantı kurulamadı/)});
    sendMail.mockResolvedValueOnce({accepted:[to],rejected:[]});
    await admin.test('mail',to,{revision,draft}).expect(200,{ok:true});
    expect(auth.text+conn.text).not.toContain(draft.secret);
  });

  it('dış bağlantısı kapalı deneme kurulumunda neden adres değil deneme kurulumudur; hiçbir yere bağlanılmaz',async()=>{
    const admin=await staff('yonetici');
    const kinds=(await admin.get().expect(200)).body;
    const to='recipient@example.org';
    const draft={...mail,driver:'smtp',smtpHost:'smtp.hostinger.com',smtpPort:465,user:'bildirim@example.org',revision:kinds.mail.revision,secret:'smtp-fake-password'};
    const transport=jest.spyOn(nodemailer,'createTransport');
    const dns=jest.spyOn(network,'publicAddress').mockRejectedValue(new Error());
    const before=process.env.APP_ENVIRONMENT;
    process.env.APP_ENVIRONMENT='demo';
    try {
      const off=await admin.test('mail',to,{revision:draft.revision,draft}).expect(502);
      expect(off.body).toMatchObject({code:'CHANNEL_TEST_DEMO',reason:'demo',message:expect.stringMatching(/^Deneme kurulumunda e-posta gönderimi kapalı/)});
      // İç adres deneme kurulumunda da girilemez.
      await admin.test('mail',to,{revision:draft.revision,draft:{...draft,smtpHost:'localhost'}}).expect(400);
      expect(transport).not.toHaveBeenCalled();
      expect(dns).not.toHaveBeenCalled();
    } finally {
      if (before===undefined) delete process.env.APP_ENVIRONMENT; else process.env.APP_ENVIRONMENT=before;
    }
    const inner=await admin.test('mail',to,{revision:draft.revision,draft}).expect(502);
    expect(inner.body).toMatchObject({code:'CHANNEL_TEST_ADDRESS',message:expect.stringMatching(/^Sunucu adresi izinli değil/)});
  });

    it('özel SMS yapılandırması saklanır, adres değişikliği anahtarsız reddedilir',async()=>{
    const revision=(await owner.get().expect(200)).body.sms.revision;
    const draft={...sms,revision, driver:'http_sms', user:'', endpoint:'https://sms.example.org/send',auth:'api-key',
      fromField:'sender',textField:'message',toField:'phone',numberFormat:'local',successField:'status',successValue:'00'};
    await owner.put('sms',{...draft,endpoint:'https://localhost/'}).expect(400);
    const saved=await owner.put('sms',draft).expect(200);
    expect(saved.body).toMatchObject({driver:'http_sms',endpoint:draft.endpoint,secretSet:true,successValue:'00'});
    expect(saved.text).not.toContain(sms.secret);
    expect(app.get(ChannelRuntime).sms.driver).toBe('http_sms');
    await owner.put('sms',{...draft,revision:revision+1,secret:undefined,endpoint:draft.endpoint+'2'}).expect(400);
  });
});
