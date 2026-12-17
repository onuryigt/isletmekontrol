// Kasa.command tarafından çalıştırılır. Başka veritabanlarını veya servisleri kullanmaz.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

if (process.env.POS_DEMO !== 'local' || process.env.POS_MAC_DEMO !== '1' || process.env.NODE_ENV === 'production') {
  throw Error('Kasa.command ile başlatın.');
}
process.umask(0o077);
const base = resolve('.kasa');
mkdirSync(base, {recursive:true});
const bin = resolve(process.env.PRIVATE_RC6 === '1' ? 'deploy/private-rc6' : base, 'node_modules/@embedded-postgres', process.platform + '-' + process.arch, 'native/bin');
const data = resolve(base,'data');
const path = name => resolve(base,name);
const host = '127.0.0.1';
const dbPort = 34192;
const hosted = process.argv.includes('--private-preview') && !!process.env.CODEX_PREVIEW_HOST && process.platform === 'linux';
const webPort = hosted ? 3000 : 34190;
const site = 'http://127.0.0.1:' + webPort;
const key = name => {
  const file = path(name);
  if (!existsSync(file)) writeFileSync(file,randomBytes(32).toString('hex'),{flag:'wx'});
  const value = readFileSync(file,'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error('Yerel anahtar okunamadı.');
  return value;
};
const owner = key('owner');
const app = key('app');
const database = '@127.0.0.1:34192/postgres';
const env = {
  ...process.env, DELIVERY_PLATFORM_DRIVER:'fake', DELIVERY_BRIDGE_ORIGIN:'', POS_ONBOARDING_AI_BRANCHES:'', POS_ONBOARDING_OPENAI_KEY:'', NODE_ENV:'development', PORT:'34191', APP_URL:site,
  DATABASE_URL:'postgresql://postgres:'+owner+database,
  APP_DATABASE_URL:'postgresql://pos_demo_user:'+app+database, APP_DB_ROLE:'pos_demo_user',
  JWT_SECRET:key('jwt'), MAIL_DRIVER:'log', LOG_FORMAT:'text', PHONE_VERIFY_DRIVER:'none',
  PAYMENT_DRIVER:'fake', CARD_TERMINAL_DRIVER:'fake', FISCAL_DRIVER:'fake', SENTRY_DSN:'',
};
const log = openSync(path('kasa.log'),'a');
const children = [];
const stdio = ['ignore',log,log];
let started = false;
let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  for (const child of children.reverse()) child.kill('SIGTERM');
  if (started) {
    try { execFileSync(resolve(bin,'pg_ctl'),['-D',data,'-m','fast','-w','stop'],{stdio}); }
    catch { console.error('Veritabanı kapanışı için .kasa/kasa.log dosyasına bakın.'); }
  }
}
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>{stop();process.exit(0);});
process.once('exit',stop);
async function free(port) {
  await new Promise((ok,fail)=>{
    const server = createServer();
    server.once('error',()=>fail(Error(port+' numaralı bağlantı noktası dolu. Çalışan bir kasa varsa onu kullanın.')));
    server.listen(port,host,()=>server.close(ok));
  });
}
async function start(args,url,cwd=process.cwd()) {
  const child = spawn(process.execPath,args,{cwd,env,stdio});
  children.push(child);
  child.on('exit',()=>{ if(!closing){ console.error('Yerel servis kapandı. .kasa/kasa.log dosyasını kontrol edin.');process.exit(1); } });
  for(let i=0;i<120;i++){
    try {
      const r=await fetch(url,{signal:AbortSignal.timeout(1500)});
      if(r.ok) return;
    } catch {}
    await delay(500);
  }
  throw Error('Servis başlamadı. .kasa/kasa.log dosyasını kontrol edin.');
}
async function main() {
  for(const port of [webPort,34191,dbPort]) await free(port);
  console.log('Özel deneme veritabanı açılıyor…');
  if (!existsSync(resolve(data,'PG_VERSION'))) {
    execFileSync(resolve(bin,'initdb'),['-D',data,'-U','postgres','--pwfile='+path('owner'),'--auth=scram-sha-256','--encoding=UTF8','--locale=C'],{stdio});
  }
  execFileSync(resolve(bin,'pg_ctl'),['-D',data,'-l',path('postgres.log'),'-o',"-p 34192 -h 127.0.0.1 -k ''",'-w','start'],{stdio});
  started = true;
  const db = new pg.Client({connectionString:env.DATABASE_URL});
  await db.connect();
  try {
    const found = await db.query("SELECT 1 FROM pg_roles WHERE rolname='pos_demo_user'");
    if (!found.rowCount) await db.query("CREATE ROLE pos_demo_user LOGIN PASSWORD '"+app+"' NOSUPERUSER NOBYPASSRLS");
  } finally { await db.end(); }
  console.log('Tablolar ve kasa hazırlanıyor…');
  const options = {cwd:resolve('apps/api'),env,stdio};
  execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'migrate','deploy'],options);
  execFileSync(process.execPath,['scripts/apply-app-role.js'],options);
  await start(['dist/main.js'],'http://127.0.0.1:34191/health',options.cwd);
  const file = path('deneme.json');
  if (!existsSync(file) || process.argv.includes('--new')) {
    const result = execFileSync(process.execPath,['scripts/pos-demo.mjs'],{env,stdio:['ignore','pipe',log],encoding:'utf8'});
    JSON.parse(result);
    writeFileSync(file,result);
  }
  const account = JSON.parse(readFileSync(file,'utf8'));
  if (process.env.PRIVATE_RC6 === '1') {
    const { serve } = await import('../deploy/private-rc6/server.mjs');
    serve(account);
    return;
  }
  await start(['scripts/pos-preview.mjs',file,...(hosted ? ['--private-preview'] : [])],site+'/api/health');
  if (hosted) return;
  console.log('\nDeneme Kasa Sorumlusu    PIN  '+account.pin+'\n'+site+'/\n\nKasa açıkken bu pencereyi açık tutun. Bitince Control + C ile kapatın.');
  if(account.waiterPin) console.log('Deneme Garsonu    PIN  '+account.waiterPin);
  if(process.platform==='darwin' && process.stdout.isTTY && account.email?.endsWith('@example.invalid')) {
    console.log('\nYerel deneme paneli   '+site+'/giris\nÖrnek kullanıcı   '+account.email+'\nÖrnek parola   '+account.password);
    console.log('Menü asistanı   '+site+'/panel/satis-ekrani/katalog?kurulum=1\nBu pencereyi ve deneme parolasını paylaşmayın.');
  }
  if(process.platform==='darwin') execFileSync('/usr/bin/open',[site+'/']);
}
main().catch(error=>{
  console.error(error.message.split('\n')[0]);
  console.error('Başlatma durdu. Ayrıntılar .kasa/kasa.log dosyasında.');
  stop();
  process.exitCode=1;
});
