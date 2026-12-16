import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {gateway} from './server.mjs';
import {derive} from './owner.mjs';

test('RC6 erişimi, oturum ve POS bağlantısı', async t=>{
  const real = process.env.RC6_LOCAL_CHECK==='1';
  const account = real ? JSON.parse(readFileSync('.kasa/deneme.json')) : {deviceToken:'ipt_test',pin:'1234'};
  const mock = http.createServer((req,res)=>{
    res.end(JSON.stringify({auth:req.headers.authorization, cookie:req.headers.cookie}));
  }).listen(0,'127.0.0.1');
  await once(mock,'listening');
  t.after(()=>mock.close());
  const password=randomBytes(22).toString('hex');
  const owner={username:'owner',salt:'test',hash:await derive(password,'test')};
  const server=gateway(owner,account,process.env.RC6_DIST,real?34191:mock.address().port).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const host='test.theroofoffice.com';
  const send=(path,headers={},body)=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port:server.address().port,path,
      method:body===undefined?'GET':'POST',headers:{host,'x-forwarded-proto':'https',origin:'https://'+host,...headers}},res=>{
      let text='';
      res.on('data',d=>text+=d).on('end',()=>resolve({code:res.statusCode,headers:res.headers,text}));
    });
    req.on('error',reject).end(body);
  });
  const form={'content-type':'application/x-www-form-urlencoded'};
  const login='username=owner&password='+password;
  assert.equal((await send('/giris')).headers['referrer-policy'],'same-origin');
  for(const path of ['/satis','/satis/paket','/m/kurye','/api/pos/stream','/api/health','/assets/main.js','/sw.js','/deneme'])
    assert.equal((await send(path)).code,401);
  assert.equal((await send('/')).headers.location,'/giris');
  assert.equal((await send('/giris',{host:'bad'})).code,403);
  assert.equal((await send('/giris',{...form,origin:'https://bad'},login)).code,403);
  assert.equal((await send('/giris',form,login+'x')).code,401);
  const result=await send('/giris',form,login);
  assert.equal(result.code,303);
  const data=result.headers['set-cookie'][0];
  for(const flag of ['Secure','HttpOnly','SameSite=Lax']) assert.ok(data.includes(flag));
  const cookie=data.split(';')[0];
  const page=await send('/satis',{cookie});
  assert.ok(page.text.includes(account.deviceToken));
  for (const path of ['/satis/paket','/m/kurye','/satis?ekran=masalar']) {
    const view=await send(path,{cookie});
    assert.equal(view.code,200);
    assert.equal(view.text===page.text,true);
  }
  assert.ok(page.headers['cache-control'].includes('no-store'));
  assert.equal((await send('/api/auth/signup',{cookie})).code,404);
  const authorization='Bearer '+account.deviceToken;
  const terminal=await send('/api/pos/terminal',{cookie,authorization});
  assert.equal(terminal.code,200);
  if (!real) assert.deepEqual(JSON.parse(terminal.text),{auth:authorization});
  assert.equal((await send('/cikis',{cookie},'')).code,303);
  assert.equal((await send('/api/pos/terminal',{cookie,authorization})).code,401);
  for(let i=0;i<6;i++) await send('/giris',form,'');
  assert.equal((await send('/giris',form,login)).code,429);
});
