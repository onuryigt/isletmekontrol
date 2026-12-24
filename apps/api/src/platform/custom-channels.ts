import { BadRequestException } from '@nestjs/common';
import { IsIn, IsInt, IsString, Length, ValidateIf } from 'class-validator';
import https from 'node:https';
import nodemailer from 'nodemailer';
import type { MailSender } from '../mail/mail';
import { SmsSendError, type SmsSender } from '../phone/sms';
import { publicAddress, validHostname } from './public-address';

const optional = () => ValidateIf((_, v) => v !== undefined);
export class CustomFields {
  @optional() @IsString() @Length(3,253) smtpHost?: string;
  @optional() @IsInt() @IsIn([465, 587, 2525]) smtpPort?: number;

  @optional() @IsString() @Length(1,512) endpoint?: string;
  @optional() @IsIn(['basic','bearer','api-key']) auth?: string;
  @optional() @IsIn(['90','+','local']) numberFormat?: string;
  @optional() @IsString() @Length(1,40) toField?: string;
  @optional() @IsString() @Length(1,40) textField?: string;
  @optional() @IsString() @Length(1,40) fromField?: string;
  @optional() @IsString() @Length(1,40) successField?: string;
  @optional() @IsString() @Length(1,80) successValue?: string;
}

type Config = CustomFields & {driver:string; user:string; from:string; replyTo:string; secret?:string};

function validEndpoint(value: string) {
  const match = /^https:\/\/([A-Za-z0-9.-]+)(?::443)?(\/[A-Za-z0-9/_~.-]*)?$/.exec(value);
  return !!match && validHostname(match[1]) && !/\/{2}|(?:^|\/)\.{1,2}(?:\/|$)/.test(match[2] ?? '');
}
function validField(value?: string) {
  return !!value && /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(value) && !Object.hasOwn(Object.prototype, value);
}
const account = /^[a-zA-Z0-9@._+-]+$/;
export function customFields(input: Config, previous: Config | null): CustomFields {
  const {driver,smtpHost,smtpPort,endpoint,auth,numberFormat,toField,textField,fromField,successField,successValue,user,secret} = input;
  const customMail = smtpHost !== undefined || smtpPort !== undefined;
  const customSms = [endpoint,auth,numberFormat,toField,textField,fromField,successField,successValue].some(x => x !== undefined);
  if ((driver !== 'smtp' && customMail) || (driver !== 'http_sms' && customSms))
    throw new BadRequestException('Seçili sağlayıcıya ait olmayan ayarları kaldırın.');
  if (driver !== 'smtp' && driver !== 'http_sms') return {};
  if (secret && (secret !== secret.trim() || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(secret)))
    throw new BadRequestException('Parola veya anahtarı kontrol edin.');
  if (!secret && (!previous || previous.driver !== driver || previous.user !== user || previous.from !== input.from ||
      previous.smtpHost !== smtpHost || previous.smtpPort !== smtpPort || previous.endpoint !== endpoint || previous.auth !== auth))
    throw new BadRequestException('Sağlayıcı veya gönderici değişince parola ya da anahtarı yeniden girin.');
  if (driver === 'smtp') {
    if (!smtpHost || !validHostname(smtpHost) || !smtpPort || ![465,587,2525].includes(smtpPort) || !account.test(user))
      throw new BadRequestException('SMTP sunucusu, güvenli bağlantı noktası ve kullanıcı adını kontrol edin.');
    return { smtpHost,smtpPort };
  }
  if (!endpoint || !validEndpoint(endpoint) || !auth || !numberFormat ||
    (auth === 'basic' ? !account.test(user) || user.length > 120 : !!user || (secret && /[^!-~]/.test(secret))))
    throw new BadRequestException('Herkese açık HTTPS adresi, kimlik doğrulama ve numara biçimini kontrol edin.');
  const fields = [toField,textField,fromField];
  if (![...fields,successField].every(validField) || new Set(fields).size !== 3 ||
      !successValue || successValue.trim() !== successValue || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(successValue))
    throw new BadRequestException('SMS alan adlarını ve başarı ölçütünü kontrol edin.');
  return { endpoint,auth,numberFormat,toField,textField,fromField,successField,successValue };
}

/**
 * Deneme gönderiminin ekranda gösterilecek nedeni. Sağlayıcının ham yanıtı,
 * adres ya da parola asla taşınmaz; yalnız kaba sınıf.
 */
export type SendFailure = 'address' | 'connection' | 'auth' | 'rejected' | 'demo';
export class ChannelSendError extends Error {
  constructor(readonly reason: SendFailure, message: string) { super(message); }
}
const CONNECTION = new Set(['ECONNECTION','ETIMEDOUT','ESOCKET','EDNS','ECONNREFUSED','ECONNRESET','ETLS','EHOSTUNREACH','ENOTFOUND','EPROTOCOL']);
export function smtpFailure(e: unknown): SendFailure {
  const err = e as { code?: unknown; responseCode?: unknown };
  if (err?.code === 'EAUTH' || err?.responseCode === 535 || err?.responseCode === 534) return 'auth';
  if (typeof err?.code === 'string' && CONNECTION.has(err.code)) return 'connection';
  return 'rejected';
}

export function smtpSender(config: Config): MailSender {
  return { driver: 'smtp', async send(m) {
    let address: string;
    try { ({address} = await publicAddress(config.smtpHost!)); }
    catch { throw new ChannelSendError('address','SMTP sunucusu herkese açık bir adrese çözülmüyor.'); }
    try {
      const transport = nodemailer.createTransport({
        host: address, port: config.smtpPort!, secure: config.smtpPort === 465,
        requireTLS: true, tls: { servername: config.smtpHost, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
        auth: {user: config.user, pass: config.secret}, disableFileAccess: true, disableUrlAccess: true,
      });
      try {
        const result = await transport.sendMail({
          from:config.from, to:m.to, replyTo:m.replyTo ?? (config.replyTo || undefined),
          subject:m.subject, text:m.text, html:m.html,
        });
        if (!result.accepted?.length || result.rejected?.length) throw new Error();
      } finally { transport.close(); }
    } catch (e) { throw new ChannelSendError(smtpFailure(e),'SMTP gönderimi doğrulanamadı. Sunucuyu ve yetkileri kontrol edin.'); }
  }};
}

// Resolve on every send. Use only the approved address for the connection,
// while validating the certificate against the configured DNS name. No redirects.
async function postSms(c: Config, payload: string) {
  const url = new URL(c.endpoint!);
  const {address, family} = await publicAddress(url.hostname);
  const credentials = c.auth === 'basic' ? 'Basic ' + Buffer.from(c.user + ':' + c.secret).toString('base64') :
    c.auth === 'api-key' ? c.secret! : 'Bearer ' + c.secret;
  return new Promise<void>((resolve, reject) => {
    const req = https.request({
      method: 'POST', path: url.pathname, hostname:address, port:443, family, agent:false,
      servername:url.hostname, rejectUnauthorized:true, minVersion:'TLSv1.2', signal:AbortSignal.timeout(10000),
      headers:{ Host:url.hostname, 'Content-Type':'application/json', Accept:'application/json',
        'Content-Length':Buffer.byteLength(payload), [c.auth === 'api-key' ? 'X-API-Key' : 'Authorization']:credentials },
    }, response => {
      response.on('error', reject);
      if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
        response.destroy();
        return reject(new Error());
      }
      let length = 0;
      const chunks: Buffer[] = [];
      response.on('data', (chunk:Buffer) => {
        length += chunk.length;
        if (length > 32768) { response.destroy(); reject(new Error()); return; }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const value = parsed && Object.hasOwn(parsed,c.successField!) ? parsed[c.successField!] : undefined;
          if (!['number','boolean','string'].includes(typeof value) || String(value) !== c.successValue) throw new Error();
          resolve();
        } catch { reject(new Error()); }
      });
    });
    req.on('error',reject);
    req.end(payload);
  });
}

export function httpSmsSender(c: Config): SmsSender {
  return { driver:'http_sms',enabled:true, async send({to,text}) {
    try {
      if (!/^905\d{9}$/.test(to)) throw new Error();
      const number = c.numberFormat === 'local' ? to.slice(2) : c.numberFormat === '+' ? '+' + to : to;
      await postSms(c, JSON.stringify({[c.toField!]:number, [c.textField!]:text, [c.fromField!]:c.from}));
      return {};
    } catch { throw new SmsSendError('SMS gönderimi doğrulanamadı. Bağlantı ve başarı ölçütünü kontrol edin.'); }
  }};
}
