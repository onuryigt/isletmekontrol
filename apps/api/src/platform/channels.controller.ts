import {
  BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Header,
  HttpCode, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Post, Put,
} from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateIf, isEmail } from 'class-validator';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { MailSender, mailSenderFromEnv, sendsRealMail } from '../mail/mail';
import { channelsFromEnv, EmailChannel, NotificationChannel } from '../notifications/channels';
import { smsDailyLimit } from '../phone/phone-verification.service';
import { SmsSendError, SmsSender, smsSenderFromEnv } from '../phone/sms';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

type Kind = 'mail' | 'sms';
class Settings {
  @ValidateIf((_,v)=>v!==undefined) @IsInt() @Min(1) @Max(100000) dailyLimit?: number;
  @IsInt() @Min(0) revision!: number;
  @IsIn(['none','netgsm','brevo','postmark','resend']) driver!: string;
  @IsString() @Length(0,254) from!: string;
  @IsString() @Length(0,254) replyTo!: string;
  @IsString() @Length(0,60) user!: string;
  @IsBoolean() notifications!: boolean;
  @ValidateIf((_,v) => v !== undefined) @IsString() @Length(1,512) @Matches(/^[^\r\n\0]+$/) secret?: string;
  @IsString() @Length(8,200) reason!: string;
}
class TestRecipient {
  @IsString() @Length(5,254) to!: string;
}
type Config = Omit<Settings,'revision'|'reason'>;
type Row = { kind: Kind; revision: number; sealed: string | null };
function checked(value: string): Kind {
  if (value !== 'mail' && value !== 'sms') throw new BadRequestException('Geçersiz kanal.');
  return value;
}
function decode(row: Row) {
  return row.sealed ? openConnectionSecret<Config>('channel:'+row.kind,row.sealed) : null;
}
function email(value: string) {
  return isEmail(value) && !/[\r\n<>]/.test(value);
}
export function validateChannel(kind: Kind, dto: Settings, old: Config | null): Config {
  if (dto.reason.trim().length < 8) throw new BadRequestException('Değişiklik nedenini girin.');
  if ([old?.secret,dto.secret].some(key=>key && dto.reason.includes(key)))
    throw new BadRequestException('Nedene parola ya da anahtar yazmayın.');
  const { driver, from, user, replyTo, notifications } = dto;
  if (driver === 'none') return { driver, from:'', user:'', replyTo:'', notifications:false };
  const secret = dto.secret ?? (old?.driver === driver ? old.secret : undefined);
  if (kind==='mail' && secret && /[^!-~]/.test(secret)) throw new BadRequestException('Geçersiz API anahtarı.');
  if (!secret?.trim()) throw new BadRequestException('Yeni sağlayıcı için erişim bilgisi gerekli.');
  if (kind === 'mail') {
    if (!['resend','brevo','postmark'].includes(driver) || !email(from) || (replyTo && !email(replyTo)) || user)
      throw new BadRequestException('Gönderici ve yanıt adreslerini kontrol edin.');
  } else if (driver !== 'netgsm' || !/^[a-zA-Z0-9 ]{3,11}$/.test(from) || from.trim().length < 3 ||
    !/^[a-zA-Z0-9._-]{3,60}$/.test(user) || replyTo || notifications || (user !== old?.user && !dto.secret))
    throw new BadRequestException('Netgsm kullanıcı kodu, parola ve onaylı başlığı kontrol edin.');
  return { driver, from, replyTo, user, notifications, secret, dailyLimit: kind==='sms' ? dto.dailyLimit ?? old?.dailyLimit ?? smsDailyLimit() : undefined };
}
function mailer(c: Config | null) {
  if (!c) return mailSenderFromEnv();
  return mailSenderFromEnv({ MAIL_DRIVER:c.driver, MAIL_FROM:c.from, MAIL_REPLY_TO:c.replyTo,
    RESEND_API_KEY:c.secret, POSTMARK_SERVER_TOKEN:c.secret, BREVO_API_KEY:c.secret });
}
function messenger(c: Config | null) {
  if (!c) return smsSenderFromEnv();
  return smsSenderFromEnv({ SMS_DRIVER:c.driver, NETGSM_HEADER:c.from, NETGSM_USERCODE:c.user, NETGSM_PASSWORD:c.secret });
}
function describe(row: Row) {
  let c: Config | null;
  try { c = decode(row); } catch {
    return {revision:row.revision,source:'panel',unreadable:true,driver:'none',configured:false,
      from:'',replyTo:'',user:'',notifications:false,secretSet:false};
  }
  const driver = c?.driver ?? (row.kind === 'mail' ? mailer(null).driver : messenger(null).driver);
  return { dailyLimit:row.kind==='sms' ? c?.dailyLimit ?? smsDailyLimit() : undefined, revision:row.revision, source:c?'panel':'server', driver, configured:!!driver && !['none','log','memory'].includes(driver),
    from:c?.from ?? '', replyTo:c?.replyTo ?? '', user:c?.user ?? '', secretSet:!!c?.secret,
    notifications:c?.notifications ?? (row.kind === 'mail' && !!process.env.NOTIFICATION_CHANNELS?.split(',').some(x=>x.trim()==='email')) };
}
async function read(tx: Tx, kind: Kind, lock=false) {
  const [row] = lock ? await tx.$queryRaw<Row[]>`SELECT * FROM platform_channels WHERE kind=${kind} FOR UPDATE`
    : await tx.$queryRaw<Row[]>`SELECT * FROM platform_channels WHERE kind=${kind}`;
  if (!row) throw new ConflictException('Kanal bulunamadı.');
  return row;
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
  constructor(private db: PrismaService) {
    const runtime = this;
    this.mail = { get driver(){ return runtime.emailSender.driver; }, send: m => this.emailSender.send(m) };
    this.sms = { get dailyLimit(){ return runtime.dailyLimit; }, get driver(){ return runtime.smsSender.driver; }, get enabled(){ return runtime.smsSender.enabled; }, send: m => this.smsSender.send(m) };
  }
  bindNotifications(mail: MailSender) {
    this.channels = channelsFromEnv(mail);
    return this.channels;
  }
  apply(row: Row) {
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
  constructor(private db: PrismaService, private runtime: ChannelRuntime) {}
  @Get() @PlatformOnly('ADMIN') @Header('Cache-Control','no-store')
  get(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.db.run(actor, async tx => {
      await platformAudit(tx, actor.userId, { action:'channels.viewed' });
      return { mail:describe(await read(tx,'mail')), sms:describe(await read(tx,'sms')) };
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
      const [saved] = await tx.$queryRaw<Row[]>`UPDATE platform_channels SET revision=revision+1, sealed=${sealed} WHERE kind=${kind} RETURNING *`;
      await platformAudit(tx,actor.userId,{ action:'channels.saved',reason:dto.reason.trim(),targetType:kind,
        meta:{driver:config.driver,revision:saved.revision,notifications:config.notifications,secretChanged:!!dto.secret} });
      return saved;
    });
    this.runtime.apply(row);
    return describe(row);
  }
  @Post(':kind/test') @HttpCode(200) @PlatformOnly('ADMIN')
  @RateLimit({name:'platform-channel-test',limit:3,windowSec:60,by:['user']})
  async test(@CurrentPlatformAdmin() actor:PlatformActor,@Param('kind') key:string,@Body() body:TestRecipient) {
    const kind=checked(key);
    if (kind === 'mail' ? !email(body.to) : !/^905\d{9}$/.test(body.to)) throw new BadRequestException('Alıcı geçersiz.');
    const row=await this.db.run(actor,async tx=>{
      const current=await read(tx,kind);
      if (!describe(current).configured) throw new BadRequestException('Önce sağlayıcıyı etkinleştirin.');
      await platformAudit(tx,actor.userId,{action:'channels.test',targetType:kind,meta:{revision:current.revision}});
      return current;
    });
    let ok=false;
    try {
      const c=decode(row);
      if (kind==='mail') {
        const mail=mailer(c);
        if (!sendsRealMail(mail)) throw new Error();
        await mail.send({to:body.to,subject:'Bağlantı testi',text:'Firma yönetimi e-posta denemesi.'});
      } else await messenger(c).send({to:body.to,text:'Firma yonetimi SMS denemesi.'});
      ok=true;
    } catch { /* Never surface a provider payload or credential. */ }
    await this.db.run(actor,tx=>platformAudit(tx,actor.userId,{action:'channels.result',targetType:kind,meta:{ok,revision:row.revision}}));
    if (!ok) throw new BadGatewayException('Gönderim doğrulanamadı. Sağlayıcı kayıtlarını kontrol edin.');
    return {ok};
  }
}
