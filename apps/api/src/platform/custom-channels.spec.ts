import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import https from 'node:https';
import nodemailer from 'nodemailer';
import { validateChannel } from './channels.controller';
import { httpSmsSender, smtpFailure, smtpSender } from './custom-channels';
import * as network from './public-address';

const mail = {
  revision:0, reason:'SMTP ayarlarını deneme', driver:'smtp', user:'mail@example.org', from:'sender@example.org',
  replyTo:'reply@example.org', notifications:true, smtpHost:'smtp.example.org', smtpPort:587, secret:'test-only-mail',
};
const sms = {
  revision:0, reason:'SMS ayarlarını deneme', driver:'http_sms', user:'', from:'DENEME',
  replyTo:'', notifications:false, endpoint:'https://sms.example.org/send', auth:'bearer', numberFormat:'+',
  toField:'number', textField:'message', fromField:'sender', successField:'status', successValue:'00', secret:'test-only-sms',
};
const ip = '1.1.1.1';
const address = () => jest.spyOn(network,'publicAddress').mockResolvedValue({address:ip,family:4});
const outgoing = {to:'905001234567',text:'Deneme'};
afterEach(() => { jest.restoreAllMocks(); });

it('sunucu, hesap, kimlik yöntemi veya başlık değişince kayıtlı parola taşınmaz',()=>{
  const smtp = validateChannel('mail',mail,null);
  const api = validateChannel('sms',sms,null);
  expect(validateChannel('mail',{...mail, secret:undefined,notifications:false},smtp).secret).toBe(mail.secret);
  expect(validateChannel('sms',{...sms, secret:undefined,dailyLimit:55},api).secret).toBe(sms.secret);
  for (const change of [{smtpHost:'other.example.org'},{smtpPort:465},{user:'other'},{from:'other@example.org'}])
    expect(()=>validateChannel('mail',{...mail,...change,secret:undefined},smtp)).toThrow();
  for (const change of [{endpoint:sms.endpoint+'2'},{auth:'api-key'},{from:'OTHER'}])
    expect(()=>validateChannel('sms',{...sms,...change,secret:undefined},api)).toThrow();
});

it('güvensiz hedefleri ve geçersiz alanları reddeder',()=>{
  for (const endpoint of ['https://x.example.org/v1?secret=one','http://sms.example.org','https://127.0.0.1/',
    'https://user:secret@sms.example.org','https://sms.example.org:444','https://a.internal','https://a.example.org/../send'])
    expect(()=>validateChannel('sms',{...sms,endpoint},null)).toThrow();
  for (const change of [{endpoint:sms.endpoint+'/'+sms.secret},{successValue:sms.secret},{auth:'basic'},{textField:'sender'},{textField:'__proto__'},{toField:'constructor'},
    {successValue:' '},{user:'unused'},{smtpHost:'smtp.example.org'},{secret:'invalid bearer'}])
    expect(()=>validateChannel('sms',{...sms,...change},null)).toThrow();
  for (const change of [{smtpPort:25},{smtpHost:'localhost'},{user:''},{secret:'invalid\nline'}])
    expect(()=>validateChannel('mail',{...mail,...change},null)).toThrow();
});

it.each([465,587,2525])('SMTP %d alan adı doğrulanır, IP sabitlenir, sağlayıcı hataları gizlenir', async smtpPort => {
  const resolve=address();
  const sendMail=jest.fn().mockResolvedValueOnce({accepted:['test@example.org'],rejected:[]}).mockRejectedValueOnce(new Error(mail.secret));
  const close=jest.fn();
  const create=jest.spyOn(nodemailer,'createTransport').mockReturnValue({sendMail,close} as never);
  const sender=smtpSender({...mail,smtpPort});
  const msg={to:'test@example.org',subject:'Test',text:'İleti',replyTo:'custom@example.org'};
  await sender.send(msg);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    host:ip,port:smtpPort,secure:smtpPort===465,requireTLS:true,auth:{user:mail.user,pass:mail.secret},
    tls:expect.objectContaining({servername:mail.smtpHost,rejectUnauthorized:true}),disableUrlAccess:true,disableFileAccess:true,
  }));
  expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({...msg,from:mail.from}));
  await expect(sender.send(msg)).rejects.toThrow('SMTP gönderimi doğrulanamadı.');
  expect(close).toHaveBeenCalledTimes(2);
  resolve.mockRejectedValueOnce(new Error('DNS'));
  await expect(sender.send(msg)).rejects.toMatchObject({reason:'address',message:expect.not.stringContaining('DNS')});
  expect(create).toHaveBeenCalledTimes(2);
});

function fakePost(statusCode:number, responseBody:string) {
  const sent=jest.fn();
  const post=jest.spyOn(https,'request').mockImplementation(((_options:unknown,reply:(r:PassThrough)=>void)=>{
    const req=Object.assign(new EventEmitter(),{end:(body:string)=>{
      sent(JSON.parse(body));
      const response=Object.assign(new PassThrough(),{statusCode});
      reply(response);
      response.end(responseBody);
    }});
    return req;
  }) as never);
  return {sent,post};
}

it.each([
  ['bearer','90',outgoing.to,'Authorization','Bearer '+sms.secret],
  ['api-key','+','+'+outgoing.to,'X-API-Key',sms.secret],
  ['basic','local',outgoing.to.slice(2),'Authorization','Basic '+Buffer.from('account:'+sms.secret).toString('base64')],
])('özelleştirilmiş alan adları, %s yetkisi ve numara biçimi',async(auth,numberFormat,number,header,value)=>{
  address();
  const {sent,post}=fakePost(200,'{"status":"00"}');
  const provider=httpSmsSender({...sms,user:auth==='basic'?'account':'',auth,numberFormat});
  await expect(provider.send(outgoing)).resolves.toEqual({});
  expect(sent).toHaveBeenCalledWith({number,message:outgoing.text,sender:'DENEME'});
  expect(post).toHaveBeenCalledWith(expect.objectContaining({
    hostname:ip,path:'/send',servername:'sms.example.org',rejectUnauthorized:true,agent:false,port:443,
    headers:expect.objectContaining({Host:'sms.example.org',[header]:value}),
  }),expect.any(Function));
});

it.each([[302,'{"status":"00"}'],[500,'{}'],[200,'{"status":"01"}'],[200,'{"status":["00"]}'],
  [200,'not json'],[200,' '.repeat(32769)+'{"status":"00"}']] as const)('SMS yanıtı %i reddedilir',async(status,body)=>{
  address();
  const {post}=fakePost(status,body);
  await expect(httpSmsSender(sms).send(outgoing)).rejects.toThrow('SMS gönderimi doğrulanamadı.');
  expect(post).toHaveBeenCalledTimes(1);
});

it('deneme hatası kaba sınıfa indirgenir', () => {
  expect(smtpFailure(Object.assign(new Error(), {code:'EAUTH'}))).toBe('auth');
  expect(smtpFailure({responseCode:535})).toBe('auth');
  expect(smtpFailure({code:'ETIMEDOUT'})).toBe('connection');
  expect(smtpFailure(new Error('x'))).toBe('rejected');
});
