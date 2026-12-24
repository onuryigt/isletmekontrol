import {
  BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Header,
  HttpCode, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Post, Put,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ChannelSendError, CustomFields, customFields, SendFailure, smtpSender, httpSmsSender } from './custom-channels';
import { IsObject, ValidateNested, IsBoolean, IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateIf, isEmail } from 'class-validator';
import { isDemoEnvironment } from '../common/demo-egress';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { MailSender, mailSenderFromEnv, sendsRealMail } from '../mail/mail';
import { channelsFromEnv, EmailChannel, NotificationChannel } from '../notifications/channels';
import { smsDailyLimit } from '../phone/phone-verification.service';
import { SMS_SENDER, SmsSendError, SmsSender, smsSenderFromEnv } from '../phone/sms';
import { PhoneVerificationSwitch } from '../phone/verification-switch';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';
import { tmsg } from '../i18n/msg';

export type Kind = 'mail' | 'sms';
export class Settings extends CustomFields {
  @ValidateIf((_,v)=>v!==undefined) @IsInt() @Min(1) @Max(100000) dailyLimit?: number;
  @IsInt() @Min(0) revision!: number;
  @IsIn(['none','netgsm','smtp','http_sms','brevo','postmark','resend']) driver!: string;
  @IsString() @Length(0,254) from!: string;
  @IsString() @Length(0,254) replyTo!: string;
  @IsString() @Length(0,254) user!: string;
  @IsBoolean() notifications!: boolean;
  @ValidateIf((_,v) => v !== undefined) @IsString() @Length(1,512) @Matches(/^[^\r\n\0]+$/) secret?: string;
  @IsString() @Length(8,200) reason!: string;
}
class PhoneVerificationDto {
  @IsBoolean() enabled!: boolean;
  @IsString() @Length(8,200) reason!: string;
}
class TestRecipient {
  @ValidateIf((_,v)=>v!==undefined) @IsInt() @Min(0) revision?: number;
  @ValidateIf((_,v)=>v!==undefined) @IsObject() @ValidateNested() @Type(()=>Settings) draft?: Settings;
  @IsString() @Length(5,254) to!: string;
}
export type Config = Omit<Settings,'revision'|'reason'>;
export type Row = { kind: Kind; revision: number; sealed: string | null; phone_verification?: boolean };
export function checked(value: string): Kind {
  if (value !== 'mail' && value !== 'sms') throw new BadRequestException('Geçersiz kanal.');
  return value;
}
export function decode(row: Row) {
  return row.sealed ? openConnectionSecret<Config>('channel:'+row.kind,row.sealed) : null;
}
function email(value: string) {
  return isEmail(value) && !/[\r\n<>]/.test(value);
}
export function validateChannel(kind: Kind, dto: Settings, old: Config | null): Config {
  if (dto.reason.trim().length < 8) throw new BadRequestException('Değişiklik nedenini girin.');
  // The endpoint and field mapping are shown again in the panel. A URL path
  // must not become an accidental second, unmasked location for the key.
  const visible = [dto.endpoint,dto.smtpHost,dto.user,dto.from,dto.replyTo,dto.toField,dto.fromField,
    dto.textField,dto.successField,dto.successValue];
  if ([old?.secret,dto.secret].some(key=>key && (dto.reason.includes(key) ||
    visible.some(value => value === key || (key.length >= 8 && value?.includes(key))))))
    throw new BadRequestException('Parola veya anahtarı yalnızca gizli erişim alanına yazın.');
  const { driver, from, user, replyTo, notifications } = dto;
  const custom = customFields(dto,old);
  if (driver === 'none') return { driver, from:'', user:'', replyTo:'', notifications:false };
  const secret = dto.secret ?? (old?.driver === driver ? old.secret : undefined);
  if (kind==='mail' && driver !== 'smtp' && secret && /[^!-~]/.test(secret)) throw new BadRequestException('Geçersiz API anahtarı.');
  if (!secret?.trim()) throw new BadRequestException('Yeni sağlayıcı için erişim bilgisi gerekli.');
  if (kind === 'mail') {
    if (!['resend','brevo','postmark','smtp'].includes(driver) || !email(from) || (replyTo && !email(replyTo)) || (driver !== 'smtp' && user))
      throw new BadRequestException('Gönderici ve yanıt adreslerini kontrol edin.');
  } else if (!['netgsm','http_sms'].includes(driver) || !/^[a-zA-Z0-9 ]{3,11}$/.test(from) || from.trim().length < 3 ||
    replyTo || notifications || (driver==='netgsm' && (!/^[a-zA-Z0-9._-]{3,60}$/.test(user) || (user !== old?.user && !dto.secret))))
    throw new BadRequestException('SMS sağlayıcısını, kullanıcı kodunu ve onaylı başlığı kontrol edin.');
  return { ...custom, driver, from, replyTo, user, notifications, secret, dailyLimit: kind==='sms' ? dto.dailyLimit ?? old?.dailyLimit ?? smsDailyLimit() : undefined };
}
export function mailer(c: Config | null) {
  if (!c) return mailSenderFromEnv();
  if (c.driver==='smtp') return smtpSender(c);
  return mailSenderFromEnv({ MAIL_DRIVER:c.driver, MAIL_FROM:c.from, MAIL_REPLY_TO:c.replyTo,
    RESEND_API_KEY:c.secret, POSTMARK_SERVER_TOKEN:c.secret, BREVO_API_KEY:c.secret });
}
export function messenger(c: Config | null) {
  if (!c) return smsSenderFromEnv();
  if (c.driver==='http_sms') return httpSmsSender(c);
  return smsSenderFromEnv({ SMS_DRIVER:c.driver, NETGSM_HEADER:c.from, NETGSM_USERCODE:c.user, NETGSM_PASSWORD:c.secret });
}
export function describe(row: Row) {
  let c: Config | null;
  try { c = decode(row); } catch {
    return {revision:row.revision,source:'panel',unreadable:true,driver:'none',configured:false,
      from:'',replyTo:'',user:'',notifications:false,secretSet:false};
  }
  const driver = c?.driver ?? (row.kind === 'mail' ? mailer(null).driver : messenger(null).driver);
  return { smtpHost:c?.smtpHost, smtpPort:c?.smtpPort, endpoint:c?.endpoint, auth:c?.auth,
    numberFormat:c?.numberFormat, toField:c?.toField, textField:c?.textField, fromField:c?.fromField,
    successField:c?.successField, successValue:c?.successValue, dailyLimit:row.kind==='sms' ? c?.dailyLimit ?? smsDailyLimit() : undefined, revision:row.revision, source:c?'panel':'server', driver, configured:!!driver && !['none','log','memory'].includes(driver),
    from:c?.from ?? '', replyTo:c?.replyTo ?? '', user:c?.user ?? '', secretSet:!!c?.secret,
    notifications:c?.notifications ?? (row.kind === 'mail' && !!process.env.NOTIFICATION_CHANNELS?.split(',').some(x=>x.trim()==='email')) };
}
export async function read(tx: Tx, kind: Kind, lock=false) {
  const [row] = lock ? await tx.$queryRaw<Row[]>`SELECT * FROM platform_channels WHERE kind=${kind} FOR UPDATE`
    : await tx.$queryRaw<Row[]>`SELECT * FROM platform_channels WHERE kind=${kind}`;
  if (!row) throw new ConflictException('Kanal bulunamadı.');
  return row;
}

const DEMO_TEXT: Record<Kind,string> = {
  mail: tmsg('Deneme kurulumunda e-posta gönderimi kapalı. Ayarları gerçek kurulumda deneyin.'),
  sms: tmsg('Deneme kurulumunda SMS gönderimi kapalı. Ayarları gerçek kurulumda deneyin.'),
};
const FAILURE_TEXT: Record<Exclude<SendFailure,'demo'>,string> = {
  address: tmsg('Sunucu adresi izinli değil: yerel ya da özel ağ adreslerine bağlanılmaz.'),
  connection: tmsg('Bağlantı kurulamadı. Sunucu adını, bağlantı noktasını ve güvenli bağlantı seçimini kontrol edin.'),
  auth: tmsg('Kimlik reddedildi. Kullanıcı adını ve parolayı kontrol edin.'),
  rejected: tmsg('Gönderim doğrulanamadı. Sağlayıcı kayıtlarını kontrol edin.'),
};
/** Deneme hatasını kaba sınıfa indirger; sağlayıcı yanıtı dışarı taşınmaz. */
export function sendFailure(e: unknown): SendFailure {
  if (e instanceof ChannelSendError) return e.reason;
  if (e instanceof SmsSendError) {
    if (e.providerCode === '30') return 'auth';
    if (!e.providerCode && /ulaşılamadı/.test(e.message)) return 'connection';
  }
  return 'rejected';
}

// Keep injected sender references stable. Changes propagate to other API replicas without restarting.
@Injectable()
export class ChannelRuntime implements OnModuleInit, OnModuleDestroy {
  private versions = { mail:-1, sms:-1 };
  private emailSender: MailSender = mailer(null);
  private dailyLimit = smsDailyLimit();
  private smsSender: SmsSender = messenger(null);
  private timer?: NodeJS.Timeout;
  private channels: NotificationChannel[] = [];
  readonly mail: MailSender;
  readonly sms: SmsSender;
  constructor(private db: PrismaService, private phoneSwitch: PhoneVerificationSwitch) {
    const runtime = this;
    this.mail = { get driver(){ return runtime.emailSender.driver; }, send: m => this.emailSender.send(m) };
    this.sms = { get dailyLimit(){ return runtime.dailyLimit; }, get driver(){ return runtime.smsSender.driver; }, get enabled(){ return runtime.smsSender.enabled; }, send: m => this.smsSender.send(m) };
  }
  bindNotifications(mail: MailSender) {
    this.channels = channelsFromEnv(mail);
    return this.channels;
  }
  apply(row: Row) {
    // Kayıtta SMS doğrulaması anahtarı sürümden bağımsız (gizli değil, ayrı yazılır).
    if (row.kind === 'sms' && row.phone_verification !== undefined) this.phoneSwitch.enabled = row.phone_verification;
    if (row.revision <= this.versions[row.kind]) return;
    let c: Config | null;
    try { c = decode(row); } catch {
      // Lost keys must not bypass phone verification or revert to an old provider.
      if (row.kind === 'sms') this.smsSender = { driver:'unavailable',enabled:true,
        async send(){ throw new SmsSendError('SMS erişim bilgileri okunamıyor.'); } };
      else this.emailSender = { driver:'none',async send(){ throw new Error('E-posta erişim bilgileri okunamıyor.'); } };
      Logger.error('CHANNEL_DECRYPT_FAILED ' + row.kind);
      this.versions[row.kind] = row.revision;
      return;
    }
    if (row.kind === 'mail') {
      this.emailSender = mailer(c);
      if (c) {
        const index = this.channels.findIndex(x=>x.name==='email');
        if (index >= 0 && !c.notifications) this.channels.splice(index,1);
        if (index < 0 && c.notifications) this.channels.push(new EmailChannel(this.mail));
      }
    } else { this.smsSender = messenger(c); this.dailyLimit = c?.dailyLimit ?? smsDailyLimit(); }
    this.versions[row.kind] = row.revision;
  }
  async refresh() {
    const rows = await this.db.run({}, tx => tx.$queryRaw<Row[]>`SELECT * FROM platform_channels`);
    if (rows.length !== 2) throw new Error('Kanal ayarları okunamadı.');
    for (const row of rows) this.apply(row);
  }
  async onModuleInit() {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh().catch(() => Logger.error('CHANNEL_REFRESH_FAILED')),15000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }
}

@Controller('platform/channels')
export class PlatformChannelsController {
  constructor(private db: PrismaService, private runtime: ChannelRuntime,
    @Inject(SMS_SENDER) private sms: SmsSender) {}
  private phoneVerification(row: Row) {
    // available: SMS sağlayıcısı açık mı (anahtar ancak o zaman açılabilir).
    return { enabled: !!row.phone_verification, available: this.sms.enabled, active: !!row.phone_verification && this.sms.enabled };
  }
  @Get() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  get(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run(actor, async tx => {
      await platformAudit(tx, actor.userId, { action:'channels.viewed' });
      const sms = await read(tx,'sms');
      return { mail:describe(await read(tx,'mail')), sms:describe(sms), phoneVerification:this.phoneVerification(sms) };
    });
  }
  @Put(':kind') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  async put(@CurrentPlatformAdmin() actor: PlatformActor, @Param('kind') key:string, @Body() dto:Settings) {
    const kind = checked(key);
    const row = await this.db.run(actor, async tx => {
      const prev = await read(tx,kind,true);
      if (prev.revision !== dto.revision) throw new ConflictException('Bu ayar değişti. Yenileyin.');
      let old: Config | null;
      try { old = decode(prev); } catch { old = null; }
      const config = validateChannel(kind,dto,old);
      if (kind==='mail') mailer(config); else messenger(config);
      const sealed = sealConnectionSecret('channel:'+kind,config);
      // SMS kapatılınca kayıtta SMS doğrulaması da kapanır (sağlayıcısız açık kalmasın).
      const offVerification = kind==='sms' && config.driver==='none';
      const [saved] = await tx.$queryRaw<Row[]>`UPDATE platform_channels SET revision=revision+1, sealed=${sealed},
        phone_verification=phone_verification AND NOT ${offVerification} WHERE kind=${kind} RETURNING *`;
      await platformAudit(tx,actor.userId,{ action:'channels.saved',reason:dto.reason.trim(),targetType:kind,
        meta:{driver:config.driver,revision:saved.revision,notifications:config.notifications,secretChanged:!!dto.secret} });
      return saved;
    });
    this.runtime.apply(row);
    return describe(row);
  }
  /** "Kayıtta telefon numarasını SMS ile doğrula" anahtarı. Kapalıyken doğrulamalar e-postayla yapılır. */
  @Put('sms/verification') @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  async setPhoneVerification(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: PhoneVerificationDto) {
    if (dto.reason.trim().length < 8) throw new BadRequestException('Değişiklik nedenini girin.');
    if (dto.enabled && !this.sms.enabled)
      throw new BadRequestException('SMS sağlayıcısı kapalıyken telefon doğrulaması açılamaz. Önce SMS sağlayıcısını kurun.');
    const row = await this.db.run(actor, async tx => {
      const prev = await read(tx,'sms',true);
      const [saved] = await tx.$queryRaw<Row[]>`UPDATE platform_channels SET phone_verification=${dto.enabled} WHERE kind='sms' RETURNING *`;
      if (!!prev.phone_verification !== dto.enabled)
        await platformAudit(tx,actor.userId,{ action:'channels.phone_verification',reason:dto.reason.trim(),targetType:'sms',
          meta:{enabled:dto.enabled} });
      return saved;
    });
    this.runtime.apply(row);
    return this.phoneVerification(row);
  }
  @Post(':kind/test') @HttpCode(200) @PlatformOnly('ADMIN')
  @RateLimit({name:'platform-channel-test',limit:3,windowSec:60,by:['user']})
  async test(@CurrentPlatformAdmin() actor:PlatformActor,@Param('kind') key:string,@Body() body:TestRecipient) {
    const kind=checked(key);
    if (kind === 'mail' ? !email(body.to) : !/^905\d{9}$/.test(body.to)) throw new BadRequestException('Alıcı geçersiz.');
    const {row, draft}=await this.db.run(actor,async tx=>{
      const current=await read(tx,kind);
      if ((body.revision !== undefined && body.revision !== current.revision) ||
          (body.draft && body.draft.revision !== current.revision))
        throw new ConflictException('Bu ayar değişti. Yenileyin.');
      let draft: Config | undefined;
      if (body.draft) {
        let prior: Config | null;
        try { prior=decode(current); } catch { prior=null; }
        draft=validateChannel(kind,body.draft,prior);
      }
      if (draft ? draft.driver==='none' : !describe(current).configured)
        throw new BadRequestException('Önce sağlayıcıyı etkinleştirin.');
      await platformAudit(tx,actor.userId,{action:'channels.test',targetType:kind,meta:{revision:current.revision,draft:!!draft}});
      return {row:current,draft};
    });
    let ok=false;
    let failure: SendFailure = 'rejected';
    // Dışarıya bağlanamayan kurulumda her adres aynı yerde takılır: gönderim denenmez, ayar suçlanmaz.
    if (isDemoEnvironment()) failure = 'demo';
    else try {
      const c=draft ?? decode(row);
      if (kind==='mail') {
        const mail=mailer(c);
        if (!sendsRealMail(mail)) throw new Error();
        await mail.send({to:body.to,subject:'Bağlantı testi',text:'Firma yönetimi e-posta denemesi.'});
      } else await messenger(c).send({to:body.to,text:'Firma yonetimi SMS denemesi.'});
      ok=true;
    } catch (e) { failure = sendFailure(e); /* Never surface a provider payload or credential. */ }
    await this.db.run(actor,tx=>platformAudit(tx,actor.userId,{action:'channels.result',targetType:kind,meta:{ok,revision:row.revision,draft:!!draft}}));
    if (!ok) throw new BadGatewayException({ statusCode:502, code:'CHANNEL_TEST_'+failure.toUpperCase(), reason:failure, message:failure==='demo' ? DEMO_TEXT[kind] : FAILURE_TEXT[failure] });
    return {ok};
  }
}
