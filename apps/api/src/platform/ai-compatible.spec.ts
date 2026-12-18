import { EventEmitter } from 'node:events';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { compatibleRequest, normalizeBaseUrl } from './ai-compatible';
import * as network from './public-address';

const base = 'https://text.example.org/api/v1';
const key = 'private-test-credential';
afterEach(() => { jest.restoreAllMocks(); });

function fake(statusCode: number, body: string) {
  const dns = jest.spyOn(network, 'publicAddress').mockResolvedValue({address:'1.1.1.1', family:4});
  const sent = jest.fn();
  const request = jest.spyOn(https, 'request').mockImplementation(((_options:unknown, respond:(r:PassThrough)=>void) => {
    return Object.assign(new EventEmitter(), { end:(payload?:string) => {
      sent(payload);
      const response = Object.assign(new PassThrough(), {statusCode});
      respond(response);
      response.end(body);
    }});
  }) as never);
  return { dns, sent, request };
}

it('adresin sadece sunucu kısmını küçük harfe çevirir', () => {
  expect(normalizeBaseUrl('https://TEXT.Example.org:443/api/V1/')).toBe('https://text.example.org/api/V1');
  expect(normalizeBaseUrl('https://text.example.org/')).toBe('https://text.example.org');
});
it.each(['http://text.example.org','https://host.local','https://user:test@text.example.org',
  'https://127.0.0.1', 'https://text.example.org:8080',base+'?secret=1',base+'#secret',base+'/../other',
  base+'/%2e%2e/other',base+'//other', base+'/sk-abcdefgh123456789',base+'\\other', base+'\n'])
  ('güvensiz adres reddedilir %s', value => expect(() => normalizeBaseUrl(value)).toThrow());

it('GET kimlik kontrolünde yalnız çözümlenen IP kullanılır, sunucu adı TLS ile doğrulanır', async () => {
  const {dns, sent, request} = fake(200, '{"id":"vendor/name"}');
  await expect(compatibleRequest(base, key, '/models/vendor%2Fname')).resolves.toEqual({status:200,data:{id:'vendor/name'}});
  expect(dns).toHaveBeenCalledWith('text.example.org');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    hostname:'1.1.1.1', family:4, agent:false, port:443, servername:'text.example.org',
    minVersion:'TLSv1.2', rejectUnauthorized:true, method:'GET', path:'/api/v1/models/vendor%2Fname',
    headers:expect.objectContaining({Host:'text.example.org',Authorization:'Bearer '+key}),
  }), expect.any(Function));
  expect(sent).toHaveBeenCalledWith(undefined);
});

it('POST gövdesi UTF-8 uzunluğu ile gönderilir', async () => {
  const {request, sent} = fake(200, '{"choices":[]}');
  const payload = {model:'x',messages:[{role:'user',content:'Şube'}]};
  const result = await compatibleRequest(base, key, '/chat/completions', payload);
  expect(result).toEqual({status:200,data:{choices:[]}});
  expect(sent).toHaveBeenCalledWith(JSON.stringify(payload));
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    method:'POST',path:'/api/v1/chat/completions',
    headers:expect.objectContaining({'Content-Length':Buffer.byteLength(JSON.stringify(payload))}),
  }), expect.any(Function));
});

it.each([[302, '{"id":"ok"}'],[401, key],[200,'<html>'],[200,'"'+'a'.repeat(131072)+'"']] as const)
  ('yanıt %i yönlendirme, hata içeriği ve geçersiz veri taşınmaz', async (status, body) => {
    const {request} = fake(status,body);
    await expect(compatibleRequest(base, key, '/models/x')).resolves.toEqual({status,data:null});
    expect(request).toHaveBeenCalledTimes(1);
  });

it('yanlış yola ve özel DNS hedefine istek gönderilmez, hatalar gizlenir', async () => {
  const {request, dns} = fake(200,'{}');
  for (const path of ['/models/../x','/models/a%2F..%2Fb','/models/x?token=api','/chat/completions'])
    await expect(compatibleRequest(base, key, path)).rejects.toThrow();
  await expect(compatibleRequest(base, key, '/models/x', {})).rejects.toThrow();
  await expect(compatibleRequest(base+'/'+key, key, '/models/x')).rejects.toThrow();
  expect(dns).not.toHaveBeenCalled();
  dns.mockRejectedValueOnce(new Error(key));
  await expect(compatibleRequest(base, key, '/models/x')).rejects.toThrow('Yapay zekâ sağlayıcısına bağlanılamadı.');
  expect(request).not.toHaveBeenCalled();
});
