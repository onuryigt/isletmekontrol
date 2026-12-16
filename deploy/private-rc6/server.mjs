import express from 'express';
import {readFileSync} from 'node:fs';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {request} from 'node:http';
import {derive} from './owner.mjs';

const host = 'test.theroofoffice.com';
const origin = 'https://' + host;
const cookie = '__Host-rc6';
const lifetime = 8*3600;
const login = readFileSync(new URL('login.html',import.meta.url),'utf8');

export function gateway(owner,account,dist='apps/web/dist',port=34191) {
  const {deviceToken,pin} = account;
  if (!/^ipt_[\w.-]+$/.test(deviceToken) || !/^\d{4}$/.test(pin)) throw Error('Terminal geçersiz');
  const page = readFileSync(dist+'/index.html','utf8').replace('<head>',`<head><script>
    if (localStorage.getItem('ik.pos.terminal') !== '${deviceToken}') localStorage.removeItem('ik.pos.session');
    localStorage.setItem('ik.pos.terminal','${deviceToken}');
    sessionStorage.setItem('ik.demo.pin','${pin}');
    addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  </script>`);
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  const sessions = new Map();
  let attempts = [];
  let busy = false;
  function revoke(id) {
    const state = sessions.get(id);
    if (!state) return;
    sessions.delete(id);
    clearTimeout(state.timer);
    for(const stream of state.streams) stream.destroy();
  }
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow',
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin',
      'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
    if(req.headers.host !== host || req.headers['x-forwarded-proto'] !== 'https') return res.sendStatus(403);
    if(!['GET','HEAD'].includes(req.method) && req.headers.origin !== origin) return res.sendStatus(403);
    if(req.method==='GET' && req.path==='/' && req.headers['sec-fetch-site']==='cross-site') return res.redirect(303,'/giris');
    if(req.path!=='/giris' && req.headers['sec-fetch-site'] && !['none','same-origin'].includes(req.headers['sec-fetch-site']))
      return res.sendStatus(403);
    req.sid = req.headers.cookie?.match(/(?:^|;\s*)__Host-rc6=([a-f0-9]{64})(?:;|$)/)?.[1];
    next();
  });
  app.get('/giris',(_req,res)=>res.send(login));
  app.post('/giris',express.urlencoded({extended:false,limit:'2kb'}),async(req,res)=>{
    const error = (code,msg)=>res.status(code).send(login.replace('<!--error-->','<p role="alert">'+msg+'</p>'));
    attempts = attempts.filter(time=>Date.now()-time<60000);
    if (busy || attempts.length >= 8) return error(429,'Bir dakika bekleyip yeniden deneyin.');
    attempts.push(Date.now());
    const {username,password} = req.body ?? {};
    if(typeof password !== 'string') return res.sendStatus(400);
    busy=true;
    try {
      const hash = await derive(password,owner.salt);
      if(!timingSafeEqual(hash,Buffer.from(owner.hash,'hex')) || username !== owner.username)
        return error(401,'Kullanıcı adı veya şifre hatalı.');
    } finally { busy=false; }
    revoke(req.sid);
    const id = randomBytes(32).toString('hex');
    sessions.set(id,{streams:new Set(),timer:setTimeout(()=>revoke(id),lifetime*1000).unref()});
    res.cookie(cookie,id,{secure:true,httpOnly:true,sameSite:'lax',maxAge:lifetime*1000});
    res.redirect(303,'/satis');
  });
  app.post('/cikis',(req,res)=>{
    if(sessions.has(req.sid)) res.set('Clear-Site-Data','"cache", "storage"');
    revoke(req.sid);
    res.clearCookie(cookie,{secure:true,httpOnly:true,sameSite:'lax'});
    res.redirect(303,'/giris');
  });
  app.use((req,res,next)=>{
    if(sessions.has(req.sid)) return next();
    if(req.method==='GET' && (req.path==='/' || req.headers.accept?.includes('text/html')))
      return res.redirect(303,'/giris');
    res.sendStatus(401);
  });
  app.use('/api',(req,res)=>{
    const path = req.url;
    if(!/^\/(pos\/|health(?:\?|$))/.test(path) || /(?:\\|\.\.|%2e|%2f|%5c)/i.test(path.split('?')[0]))
      return res.sendStatus(404);
    const headers = {};
    for(const key of ['authorization','x-pos-session','x-pos-version','x-account-id','content-type','accept','last-event-id'])
      if(req.headers[key]) headers[key]=req.headers[key];
    const upstream = request({hostname:'127.0.0.1',port,path,method:req.method,headers},response=>{
      res.status(response.statusCode);
      if(response.headers['content-type']) res.set('Content-Type',response.headers['content-type']);
      response.on('error',()=>res.destroy()).pipe(res);
    });
    const {streams} = sessions.get(req.sid);
    streams.add(upstream);
    res.on('close',()=>{streams.delete(upstream);upstream.destroy();});
    upstream.on('error',()=>{if(!res.headersSent && !res.destroyed) res.sendStatus(502);else res.destroy();});
    req.pipe(upstream);
  });
  app.get('/sw.js',(_req,res)=>res.sendStatus(404));
  app.get(['/satis','/satis/paket','/m/kurye'],(_req,res)=>res.type('html').send(page));
  app.use(express.static(dist,{index:false,redirect:false,cacheControl:false,etag:false,lastModified:false}));
  app.get('/',(_req,res)=>res.redirect('/satis'));
  app.use((_err,_req,res,_next)=>res.sendStatus(400));
  return app;
}

export function serve(account) {
  const owner = JSON.parse(readFileSync('.kasa/access.json','utf8'));
  gateway(owner,account).listen(8106,'0.0.0.0');
}
